"""Turn one audio or video file into text with times, or say honestly why not.

Run as a child process, once per file: python transcribe.py <file> <json options>.
It prints one JSON object. A child per file means a job can be stopped at its
deadline, a crash in a decoder cannot take the service down, and the models'
memory (about 1.5 GB) is given back as soon as the file is done.

The steps: ffmpeg decodes to 16 kHz mono, a voice detector keeps only the parts
where someone speaks (speech models invent sentences when fed silence or
music), the language is worked out, and the speech is read in pieces of up to
30 seconds. Nothing here logs what was said.
"""
import json
import os
import re
import resource
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np

RATE = 16_000
MODELS = os.environ.get("SPEECH_MODELS", "/models")
# Pieces read side by side, each on one core with the same copy of the model. One
# piece spread over four cores used 3.3 times the processor time for the same text.
THREADS = int(os.environ.get("SPEECH_THREADS", "4"))

# The 25 languages of the main model. Swedish is read by a second model made
# by the National Library of Sweden, which makes far fewer mistakes in it.
LANGUAGES = "bg cs da de el en es et fi fr hr hu it lt lv mt nl pl pt ro ru sk sl sv uk".split()

# A file may run this much past the limit, so a few extra seconds never cost a
# second call and a part can end where the speaker pauses.
GRACE_S = 10
# ffmpeg may open only these, and only from the local file: a playlist could
# otherwise name other files or addresses.
CONTAINERS = "mp3,wav,w64,flac,ogg,mov,matroska,aac,aiff,caf,asf,avi,mpegts,mpeg,amr,au,flv,ac3,eac3"
PIECE_S = 30
GAP_S = 1.0


class Refusal(Exception):
    def __init__(self, code, **facts):
        super().__init__(code)
        self.body = {"error": {"code": code, **facts}}


def _limits():
    resource.setrlimit(resource.RLIMIT_AS, (2 << 30, 2 << 30))
    resource.setrlimit(resource.RLIMIT_CPU, (120, 120))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def _tool(args, **kw):
    return subprocess.run(args, stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, preexec_fn=_limits,
                          env={"PATH": os.environ.get("PATH", "")}, **kw)


SAFE = ["-protocol_whitelist", "file,pipe", "-format_whitelist", CONTAINERS]


def probe(path):
    """The length the file gives for itself (None when it gives none)."""
    out = _tool(["ffprobe", "-v", "error", *SAFE, "-show_entries", "format=duration:stream=codec_type",
                 "-of", "json", path], stdout=subprocess.PIPE)
    try:
        info = json.loads(out.stdout)
    except ValueError:
        info = {}
    streams = [s.get("codec_type") for s in info.get("streams", [])]
    if out.returncode != 0 or not streams:
        raise Refusal("unreadable")
    if "audio" not in streams:
        raise Refusal("no_audio_track")
    try:
        stated = float(info["format"]["duration"])
    except (KeyError, TypeError, ValueError):
        return None
    return stated if 0 < stated < 1e7 else None


def decode(path, start, seconds):
    """At most `seconds` of sound from `start`, as floats. Measured by decoding, never taken from the header."""
    want = int(seconds * RATE) * 2
    args = ["ffmpeg", "-nostdin", "-v", "error", *SAFE, "-ss", str(start), "-i", path, "-map", "0:a:0",
            "-vn", "-sn", "-dn", "-t", str(seconds), "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"]
    raw = _tool(args, stdout=subprocess.PIPE).stdout[:want]
    return np.frombuffer(raw[: len(raw) // 2 * 2], np.int16).astype(np.float32) / 32768


def find_speech(audio):
    """[(first sample, last sample)] of the parts where someone speaks.

    Silero VAD 6 (MIT), the copy inside faster-whisper. The older copy that
    sherpa-onnx offers skipped whole sentences in quiet recordings.
    """
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    found = get_speech_timestamps(audio, VadOptions(
        min_silence_duration_ms=400, min_speech_duration_ms=250, speech_pad_ms=200, max_speech_duration_s=PIECE_S - 5))
    return [(s["start"], min(s["end"], len(audio))) for s in found]


def join_pieces(speech):
    """Neighbouring parts joined into pieces of up to PIECE_S, which the models read better than fragments."""
    pieces = []
    for a, b in speech:
        if pieces and a - pieces[-1][1] <= GAP_S * RATE and b - pieces[-1][0] <= PIECE_S * RATE:
            pieces[-1] = (pieces[-1][0], max(b, pieces[-1][1]))
        else:
            pieces.append((max(a, pieces[-1][1]) if pieces else a, b))
    return pieces


def spoken_language(audio, pieces):
    """The language of the file, from its three longest pieces (Whisper base, MIT).

    A smaller listening model took Norwegian for Swedish, and the main model
    writes Norwegian down as something close to Swedish without a doubt, so
    this check is what keeps a made-up translation from being sold.
    """
    from faster_whisper import WhisperModel

    m = WhisperModel(f"{MODELS}/language", device="cpu", compute_type="int8", cpu_threads=1, num_workers=3,
                     local_files_only=True)
    longest = sorted(pieces, key=lambda p: p[0] - p[1])[:3]
    with ThreadPoolExecutor(min(3, THREADS)) as pool:
        heard = list(pool.map(lambda p: m.detect_language(audio[p[0] : min(p[1], p[0] + 30 * RATE)])[2], longest))
    total = {}
    for lang, p in (found for piece in heard for found in piece):
        lang = "no" if lang == "nn" else lang
        total[lang] = total.get(lang, 0) + p
    return max(total, key=total.get)


def split_sentences(tokens, times, offset, end):
    """Tokens with times to segments, cut at sentence ends and at pauses."""
    out, cur, since = [], "", 0.0
    for i, (tok, t) in enumerate(zip(tokens, times)):
        new_word = tok.startswith((" ", "\u2581"))
        ended = re.search(r"[.!?\u2026]$", cur) is not None
        paused = i > 0 and t - times[i - 1] > 1.5
        if cur and new_word and (ended or paused or t - since > 20):
            out.append([since, times[i - 1], cur])
            cur = ""
        if not cur:
            since = t
        cur += tok.replace("\u2581", " ")
    if cur.strip():
        out.append([since, times[-1], cur])
    return [{"start": round(offset + a, 2), "end": round(min(offset + b + 0.3, end), 2), "text": c.strip()}
            for a, b, c in out if c.strip()]


class Main:
    """NVIDIA Parakeet TDT 0.6B v3 (CC BY 4.0), 25 European languages."""

    # Under this mean certainty the text is not worth giving. Measured on clips
    # of ten seconds: 0.88 to 1.00 for languages the model knows, phone quality
    # included, and 0.39 to 0.79 for Japanese and Arabic, which it does not.
    enough = 0.7

    def __init__(self):
        import sherpa_onnx as so

        d = f"{MODELS}/main"
        self.r = so.OfflineRecognizer.from_transducer(
            f"{d}/encoder.int8.onnx", f"{d}/decoder.int8.onnx", f"{d}/joiner.int8.onnx", f"{d}/tokens.txt",
            num_threads=1, model_type="nemo_transducer")

    def read(self, sound, offset):
        s = self.r.create_stream()
        s.accept_waveform(RATE, sound)
        self.r.decode_stream(s)
        q = s.result
        if not q.text.strip():
            return [], []
        probs = list(q.ys_log_probs)
        return split_sentences(q.tokens, q.timestamps, offset, offset + len(sound) / RATE), probs


class Swedish:
    """KB-Whisper small (Apache-2.0), National Library of Sweden."""

    # Whisper's certainty runs lower than the main model's: 0.77 on clear speech.
    enough = 0.5

    def __init__(self):
        from faster_whisper import WhisperModel

        self.m = WhisperModel(f"{MODELS}/swedish", device="cpu", compute_type="int8", cpu_threads=1,
                              num_workers=THREADS, local_files_only=True)

    def read(self, sound, offset):
        found, _ = self.m.transcribe(sound, language="sv", beam_size=1, temperature=[0.0, 0.2, 0.4],
                                     condition_on_previous_text=False, no_speech_threshold=0.6)
        end = offset + len(sound) / RATE
        out, probs = [], []
        for s in found:
            # Whisper loops when it has nothing to read; its own check is the compression ratio.
            if not s.text.strip() or s.compression_ratio > 2.4:
                continue
            out.append({"start": round(offset + s.start, 2), "end": round(min(offset + s.end, end), 2),
                        "text": s.text.strip()})
            probs += [s.avg_logprob] * max(1, len(s.tokens))
        return out, probs


def transcribe(path, start=None, max_seconds=900, language=None):
    stated = probe(path)
    window = max_seconds + GRACE_S
    audio = decode(path, start or 0, window + 1)
    length = len(audio) / RATE
    if length < 0.1:
        if start and decode(path, 0, 1).size:
            raise Refusal("start_past_end", total_seconds=round(stated, 1) if stated else None)
        raise Refusal("unreadable")
    more = length > window
    if more and start is None:
        raise Refusal("too_long", total_seconds=round(stated, 1) if stated and stated > window else None)
    audio = audio[: int(window * RATE)]
    offset = start or 0

    speech = find_speech(audio)
    covered_to = len(audio) / RATE
    if more:
        # End this part at the first pause after the limit, so no word is cut in two.
        limit = max_seconds * RATE
        cut = next((b for (a, b), nxt in zip(speech, speech[1:] + [(len(audio), 0)]) if b >= limit and nxt[0] > b), None)
        if not any(a < limit < b for a, b in speech):
            cut = limit
        cut = min(int(cut or limit), len(audio))
        speech = [(a, min(b, cut)) for a, b in speech if a < cut]
        covered_to = cut / RATE
    speech_s = sum(b - a for a, b in speech) / RATE
    if speech_s < 0.5:
        raise Refusal("no_speech", checked_seconds=round(covered_to, 1))
    pieces = join_pieces(speech)

    if language is None:
        language = spoken_language(audio, pieces)
        if language not in LANGUAGES:
            raise Refusal("unsupported_language", heard=language)
    reader = Swedish() if language == "sv" else Main()
    segments, probs = [], []
    with ThreadPoolExecutor(THREADS) as pool:
        read = list(pool.map(lambda p: reader.read(audio[p[0] : p[1]], offset + p[0] / RATE), pieces))
    for found, p in read:
        segments += found
        probs += p
    for this, following in zip(segments, segments[1:]):
        this["end"] = max(this["start"], min(this["end"], following["start"]))
    if not segments:
        raise Refusal("no_speech", checked_seconds=round(covered_to, 1))
    confidence = float(np.exp(np.mean(probs))) if probs else 0.0
    if confidence < reader.enough:
        raise Refusal("not_understood", heard=language)
    notes = []
    expected = (stated or 0) - offset
    if not more and expected - length > max(5, 0.02 * expected):
        notes.append("file_ends_early")
    return {
        "language": language,
        "segments": segments,
        "confidence": round(confidence, 3),
        "start_seconds": offset,
        "covered_seconds": round(covered_to, 1),
        "speech_seconds": round(speech_s, 1),
        "total_seconds": round(offset + length, 1) if not more else (round(stated, 1) if stated else None),
        "next_start_seconds": round(offset + covered_to, 2) if more else None,
        "notes": notes,
    }


if __name__ == "__main__":
    try:
        result = transcribe(sys.argv[1], **json.loads(sys.argv[2]))
    except Refusal as r:
        result = r.body
    print(json.dumps(result, ensure_ascii=False))
