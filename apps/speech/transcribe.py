"""Turn one audio or video file into text with times, or say honestly why not.

Run as a child process, once per file: python transcribe.py <file> <json options>.
It prints one JSON object. A child per file means a job can be stopped at its
deadline, a crash in a decoder cannot take the service down, and its memory is
given back as soon as the file is done: 15 minutes of speech without a pause
used 3.1 to 4.0 GB, so the service needs 6.

The steps: a walk through the file's bytes shows whether anything is missing
(whole.py), ffmpeg decodes it to 16 kHz mono and is held to what the walk found,
a voice detector keeps only the parts where someone speaks (speech models invent
sentences when fed silence or music), the language is worked out, and the speech
is read in pieces of up to 30 seconds. Nothing here logs what was said.
"""
import json
import os
import re
import resource
import signal
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # the child runs with -I, which leaves it out
import whole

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
# The kinds of file that are read, each with a walk in whole.py, the name ffmpeg
# has for it, and the ways of writing sound in it that were tested. ffmpeg may
# open only these, and only from the local file: a playlist could otherwise name
# other files or addresses.
KINDS = {
    "mp3": ("mp3", {"mp3"}),
    "mov": ("mov", {"aac", "alac"}),
    "wav": ("wav", {"pcm_u8", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "pcm_f64le", "pcm_alaw", "pcm_mulaw"}),
    "ogg": ("ogg", {"opus", "vorbis"}),
    "matroska": ("matroska", {"opus", "vorbis", "aac", "mp3"}),
    "flac": ("flac", {"flac"}),
}
PIECE_S = 30
GAP_S = 1.0
# What was decoded is checked against what the file holds. One stretch longer
# than GONE_S that did not come back is enough to refuse the file, and so are
# MISSING_S (or MISSING_PART of the sound) in small pieces.
GONE_S = 0.6
MISSING_S = 1.0
MISSING_PART = 0.03
# ffmpeg says two or three lines of each packet it cannot decode, a fiftieth of
# a second of sound. One such packet is told to the caller, more refuse the file.
FEW = 4
# A clock that jumps back by more than this has started again. Less is rounding.
JUMP_S = 0.1
# The caller is told when more than this is without sound between 0 on the file's
# clock and its end, all places together. Lost, muted or never recorded look the same.
UNHEARD_S = 0.7
# Sound that is there but has no noise in it, only zeros, counts from this length on.
STILL_S = 0.7
# A file whose clock starts later than this was cut from a live stream, or carries the time of day.
DAY_S = 86_400
# Places named one by one to the caller. More are given together.
PLACES = 5
# Processor time for finding a file's parts. Ordinary files of 100 MB took 2 seconds, one made of empty parts 45.
WALK_S = 20
# Packets of AAC last this many samples, or twice as many (HE-AAC).
AAC_SAMPLES = (480, 512, 960, 1024, 1920, 2048)
# MP3 frames lean on the ones before them.
LEAD_FRAMES = 12

# How sure the language check must be of a language that is not read, before it
# overrules the one the caller named. Measured on FLEURS, 18 clips of about ten
# seconds per language: one of 450 in the 25 languages would be refused wrongly,
# and none of 150 files of three clips. In Norwegian 16 of 18 and 5 of 6 are
# refused. The rest are heard as one of the 25: with that one named, they are
# read as it without a note (3 of 18 clips when Swedish was named).
SURE = 0.5
# Heard for each other by the check. Maltese is always heard as Arabic.
ALIKE = {"hr": {"bs", "sr"}, "mt": {"ar"}}
# The check hears Latin in unclear speech. Nobody speaks it.
NOT_SPOKEN = {"la"}


class Refusal(Exception):
    def __init__(self, code, **facts):
        super().__init__(code)
        self.body = {"error": {"code": code, **facts}}


def _limits():
    resource.setrlimit(resource.RLIMIT_AS, (2 << 30, 2 << 30))
    resource.setrlimit(resource.RLIMIT_CPU, (240, 240))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def _tool(args, **kw):
    given = {} if "input" in kw else {"stdin": subprocess.DEVNULL}
    done = subprocess.run(args, preexec_fn=_limits, env={"PATH": os.environ.get("PATH", "")},
                          **{"stderr": subprocess.DEVNULL, **given, **kw})
    if done.returncode < 0:
        # Out of time or memory, or crashed: what it wrote may be a part, and looks like the whole.
        raise Refusal("failed")
    return done


def safe(kind):
    return ["-protocol_whitelist", "file,pipe", "-format_whitelist", KINDS[kind][0], "-f", KINDS[kind][0]]


# How far ffprobe looks for the first sound of a video, 5 seconds if it is not told. Without it the packets have no length.
LOOK = ["-analyzeduration", "3600M", "-probesize", "100M"]


def seconds_of(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def probe(path, kind):
    """What ffprobe says of the first sound track."""
    out = _tool(["ffprobe", "-v", "error", *safe(kind), "-show_entries",
                 "format=duration,start_time:stream=index,codec_type,codec_name,sample_rate", "-of", "json", path],
                stdout=subprocess.PIPE)
    try:
        info = json.loads(out.stdout)
    except ValueError:
        info = {}
    streams = info.get("streams", [])
    if out.returncode != 0 or not streams:
        raise Refusal("unreadable")
    sound = [s for s in streams if s.get("codec_type") == "audio"]
    if not sound:
        raise Refusal("no_audio_track")
    if sound[0].get("codec_name") not in KINDS[kind][1]:
        raise Refusal("format")
    return {"track": sound[0]["index"], "tracks": len(sound), "codec": sound[0]["codec_name"],
            "others": {s.get("codec_name", "") for s in streams if s.get("codec_type") != "audio"},
            "rate": seconds_of(sound[0].get("sample_rate")) or 0,
            "clock": seconds_of(info.get("format", {}).get("start_time")) or 0.0,
            "stated": seconds_of(info.get("format", {}).get("duration")) or 0.0}


class Held:
    """The sound a file holds, from the times of its packets, without decoding any of it.

    The measure for what the decoder gives back. A part with no packets is a
    part with no sound.
    """

    def __init__(self, at, lasts):
        known = lasts[lasts > 0]
        lasts = np.where(lasts > 0, lasts, np.median(known) if known.size else 0.0)
        # A packet without a time follows the one before it.
        run = np.concatenate(([0.0], np.cumsum(lasts)[:-1]))
        timed = np.maximum.accumulate(np.where(np.isnan(at), -1, np.arange(len(at))))
        self.at = np.where(timed < 0, run, at[timed] + run - run[timed])
        # How far the clock jumps back: packets on top of each other, or another recording.
        back = self.at[:-1] + lasts[:-1] - self.at[1:]
        self.back = float(back.max()) if back.size else 0.0
        self.overlap = float(np.clip(back, 0, None).sum())
        # Some files round a packet's length down to whole milliseconds, its time not.
        step = np.append(np.diff(self.at), lasts[-1])
        self.until = self.at + np.where((step > 0) & (step < lasts + 0.003), step, lasts)
        self.total = float(self.until.max())
        self.sound = self.between(0, self.total)

    def between(self, a, b):
        """Seconds of sound from a to b."""
        return float(np.clip(np.minimum(self.until, b) - np.maximum(self.at, a), 0, None).sum())

    def marks(self, a, n):
        """For each of n hundredths of a second from a, whether there is sound."""
        edges = np.zeros(n + 1, np.int32)
        for sign, when in ((1, self.at), (-1, self.until)):
            np.add.at(edges, np.clip(np.round((when - a) * 100), 0, n).astype(np.int64), sign)
        return np.cumsum(edges)[:n] > 0


def held(path, kind, walk, info):
    """What the sound track holds, by its packets, once ffmpeg's list of them is the same as the walk's."""
    if walk.frames is not None:
        return Held(np.arange(walk.packets) * walk.frame_s, np.full(walk.packets, walk.frame_s))
    out = _tool(["ffprobe", "-v", "error", *safe(kind), *LOOK, "-select_streams", str(info["track"]), "-show_entries",
                 "packet=pts_time,duration_time,pos,flags", "-of", "csv=p=0", path], stdout=subprocess.PIPE).stdout
    at, lasts, packets, last = [], [], 0, 0
    for line in out.splitlines():
        pts, duration, pos, flags = line.split(b",")[:4]
        packets += 1
        if pos != b"N/A":
            last = max(last, int(pos))
        # D: cut away by the file's own edit list, or the encoder's run-up.
        if b"D" not in flags:
            at.append(np.nan if pts == b"N/A" else float(pts) - info["clock"])
            lasts.append(np.nan if duration == b"N/A" else float(duration))
    if not at:
        raise Refusal("not_whole")
    at, lasts = np.array(at), np.array(lasts)
    if kind == "mov":
        # MP4 writes a pause as a longer last packet before it.
        usual = np.nanpercentile(lasts, 95) if not np.isnan(lasts).all() else 0
        lasts[lasts > 2 * usual] = usual
    holds = Held(at, lasts)
    if holds.back > JUMP_S or holds.overlap > MISSING_S:
        raise Refusal("not_whole")
    if info["codec"] == "aac" and info["rate"]:
        samples = float(np.nanmedian(lasts)) * info["rate"]
        if not any(abs(samples - n) < 0.05 * n for n in AAC_SAMPLES):
            raise Refusal("not_whole")
    if kind in ("wav", "flac"):
        if abs(holds.total - walk.seconds) > JUMP_S:
            raise Refusal("not_whole")
        if kind == "flac":
            with open(path, "rb") as f:
                f.seek(last)
                if not whole.flac_ends(f.read()):
                    raise Refusal("not_whole")
        return holds
    fewer = walk.packets - packets
    # The last packet may be half there when the file is cut off.
    fits = 0 <= fewer <= walk.cut
    if kind == "mov":
        gone = walk.missing + walk.hidden
        fits = fewer == 0 or fewer > 0 and gone and fewer * walk.seconds / walk.packets < gone + MISSING_S
    if not fits:
        raise Refusal("not_whole")
    return holds


def flac_is_whole(path, walk):
    """Whether all of a FLAC file decodes to exactly the sound its MD5 sum was made of."""
    bits = {8: "s8", 16: "s16le", 24: "s24le"}.get(walk.bits)
    if not bits or not int(walk.md5, 16):
        raise Refusal("format")
    out = _tool(["ffmpeg", "-nostdin", "-v", "error", *safe("flac"), "-i", path, "-map", "0:a:0", "-c:a", f"pcm_{bits}",
                 "-f", "md5", "-"], stdout=subprocess.PIPE).stdout
    return out.strip() == b"MD5=" + walk.md5.encode()


def first_sound(holds):
    return max(0.0, float(holds.at[0]))


def complaints(said, others):
    """How often ffmpeg complained of anything but the picture, which it looks at too."""
    picture = re.compile(rb"\[[^]]*(" + b"|".join(re.escape(o.encode()) for o in others | {"libdav1d"} if o) + rb")\b[^]]*\]")
    return sum(1 for line in said.splitlines() if line.strip() and not picture.match(line))


def decode(path, start, seconds, kind, others, late=None):
    """(at most `seconds` of sound from `start`; for each sample, whether it was in the file; how often
    ffmpeg complained).

    On the file's own clock: where it holds no sound (a paused recording, a
    video whose sound starts late) there is silence, so a second of sound is
    always a second of the file. With `late` the file is read from its
    beginning and cut afterwards, and its sound starts `late` seconds in;
    without it ffmpeg jumps to `start`.
    """
    source = ["-ss", str(start)] if late is None else ["-dts_delta_threshold", "3600"]
    begin = 0 if late is None else start
    clock = "" if late is None else f"asetpts=PTS-STARTPTS+{late}/TB,"
    # The second channel is the mark of sound that was in the file: the silence
    # that aresample puts in the gaps does not have it.
    sound = (f"{clock}atrim=start={begin},asetpts=PTS-{begin}/TB,"
             f"aformat=sample_fmts=s16:sample_rates={RATE}:channel_layouts=mono,aeval=val(0)|0.5:c=stereo,aformat=sample_fmts=s16,"
             "aresample=async=1:first_pts=0")
    done = _tool(["ffmpeg", "-nostdin", "-v", "error", *safe(kind), *source, "-i", path, "-map", "0:a:0", "-vn", "-sn", "-dn",
                  "-af", sound, "-t", str(seconds), "-f", "s16le", "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    both = np.frombuffer(done.stdout[: len(done.stdout) // 4 * 4], np.int16).reshape(-1, 2)[: int(seconds * RATE)]
    audio = both[:, 0].astype(np.float32) / 32768
    return audio, both[:, 1] > 8192, complaints(done.stderr, others) + (done.returncode != 0)


def runs(marks):
    """(first, last) of each run of True."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], marks.astype(np.int8), [0]))))
    return list(zip(edges[::2].tolist(), edges[1::2].tolist()))


def unheard(walk, info, holds, audio, real, start, last):
    """The seconds without sound between 0 on the file's clock and its end, or None when they are few.

    One account for every kind of file: what is missing before the first sound,
    in the gaps of the part that was read, and after the last sound.
    """
    gaps = ~real
    # Zeros, or one value repeated: no sound either, not even noise.
    still = np.append(np.diff(audio) == 0, False)[: len(audio)] | (np.abs(audio) < 2.5 / 32768)
    for a, b in runs(still):
        if b - a >= STILL_S * RATE:
            gaps[a:b] = True
    places = [[start + a / RATE, start + b / RATE] for a, b in runs(gaps)]
    before = info["clock"] if 0 < info["clock"] < DAY_S else 0.0
    heard = start + len(audio) / RATE if last else holds.total
    after = max(0.0, holds.total - heard, (walk.until or 0) - info["clock"] - heard)
    # A gap beside what is missing at the start or the end is one place with it.
    if before and places and places[0][0] < 0.05:
        before += places.pop(0)[1]
    if last and after and places and places[-1][1] > heard - 0.05:
        a, b = places.pop()
        after += b - a
    between = sum(b - a for a, b in places)
    # Missing by the file's own count, and not seen on its clock: MP3 and WAV have none. Where there is
    # one the count is the rougher of the two.
    unplaced = max(0.0, walk.missing - after - (holds.total - holds.sound))
    if walk.until is not None and unplaced < 1:
        unplaced = 0.0
    total = before + between + after + unplaced
    if total <= UNHEARD_S:
        return None
    some = lambda s: round(s, 1) if s >= 0.1 else 0
    return {"seconds": some(total), "start": some(before), "end": some(after), "unplaced": some(unplaced),
            "between": some(between), "count": len(places),
            "places": [[round(a, 1), round(b, 1)] for a, b in (places if len(places) <= PLACES else [places[0], places[-1]])]}


def decode_frames(path, start, seconds, walk):
    """The same for MP3, from its frames alone: what stands between them cannot disturb, and no place has to be searched for."""
    begin = max(0, int(start / walk.frame_s) - LEAD_FRAMES)
    last = min(walk.packets, int((start + seconds) / walk.frame_s) + 2)
    first, ends = walk.frames[begin:last], walk.frames[begin:last] + walk.sizes[begin:last]
    breaks = np.flatnonzero(first[1:] != ends[:-1]) + 1
    sound = []
    with open(path, "rb") as f:
        for a, b in zip([0, *breaks], [*breaks, len(first)]):
            f.seek(int(first[a]))
            sound.append(f.read(int(ends[b - 1] - first[a])))
    # Through a pipe: this process may write no file, not even one in memory.
    done = _tool(["ffmpeg", "-v", "error", *safe("mp3"), "-i", "pipe:0", "-map", "0:a:0", "-vn",
                  "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, input=b"".join(sound))
    audio = np.frombuffer(done.stdout[: len(done.stdout) // 2 * 2], np.int16).astype(np.float32) / 32768
    bad = complaints(done.stderr, set()) + (done.returncode != 0)
    if abs(len(audio) / RATE - len(first) * walk.frame_s) > GONE_S:
        raise Refusal("not_whole")
    lead = round((start - begin * walk.frame_s) * RATE)
    audio = audio[lead:][: int(seconds * RATE)]
    return audio, np.ones(len(audio), bool), bad == 0


def read_sound(path, start, seconds, kind, walk, holds, info):
    """The sound from `start`, for each sample whether it was in the file, and whether all of it could be read.

    Or a refusal when it is not all there."""
    if walk.frames is not None:
        return decode_frames(path, start, seconds, walk)
    if kind != "ogg" and start:
        try:
            return read_checked(path, start, seconds, kind, walk, holds, info, None)
        except Refusal:
            pass  # the jump to `start` went wrong: read from the beginning
    return read_checked(path, start, seconds, kind, walk, holds, info, first_sound(holds))


def read_checked(path, start, seconds, kind, walk, holds, info, late):
    length = min(seconds, holds.total - start)
    expected = holds.between(start, start + length)
    audio, real, bad = decode(path, start, seconds, kind, info["others"], late)
    there = real[:: RATE // 100]
    gone = max((b - a for a, b in runs(holds.marks(start, len(there)) & ~there)), default=0) / 100
    missing = expected - int(real.sum()) / RATE
    if bad > FEW or gone > GONE_S or (missing > max(MISSING_S, MISSING_PART * expected)
            or abs(length - len(audio) / RATE) > MISSING_S):
        raise Refusal("not_whole")
    # In a file that is cut off the last packet may be half there, and the caller is told of the cut.
    return audio, real, bad == 0 or walk.cut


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
    """(language, how sure from 0 to 1) of the file, from its three longest pieces (Whisper base, MIT).

    A smaller listening model took Norwegian for Swedish, and the main model
    writes Norwegian down as something close to Swedish without a doubt, so
    this check is what keeps a made-up translation from being sold.
    """
    from faster_whisper import WhisperModel

    # Not int8: how sure it is then depends on the processor. One Norwegian clip gave 0.52 to 0.64, and
    # was refused on some machines and read on others.
    m = WhisperModel(f"{MODELS}/language", device="cpu", compute_type="float32", cpu_threads=1, num_workers=3,
                     local_files_only=True)
    longest = sorted(pieces, key=lambda p: p[0] - p[1])[:3]
    with ThreadPoolExecutor(min(3, THREADS)) as pool:
        heard = list(pool.map(lambda p: m.detect_language(audio[p[0] : min(p[1], p[0] + 30 * RATE)])[2], longest))
    total = {}
    for lang, p in (found for piece in heard for found in piece):
        lang = "no" if lang == "nn" else lang
        total[lang] = total.get(lang, 0) + p
    top = max(total, key=total.get)
    return top, total[top] / len(heard)


def check_language(asked, heard, sure):
    """The language to read in, and whether to tell the caller that it sounds like another."""
    if asked is None:
        if heard not in LANGUAGES:
            raise Refusal("unsupported_language", heard=heard)
        return heard, False
    if heard == asked or heard in ALIKE.get(asked, ()) or heard in NOT_SPOKEN:
        return asked, False
    if heard not in LANGUAGES and sure >= SURE:
        raise Refusal("unsupported_language", heard=heard, asked=asked)
    return asked, True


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


@contextmanager
def processor_time(seconds):
    """Give up on a file made of so many small parts that finding them would hold up every other caller."""
    def stop(*_):
        raise whole.Unproven
    signal.signal(signal.SIGPROF, stop)
    signal.setitimer(signal.ITIMER_PROF, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_PROF, 0)


def proven(path):
    """(walk, what ffprobe says, packets, kind) of a file whose every byte has a place, or a refusal."""
    with open(path, "rb") as f:
        data = f.read()
    try:
        with processor_time(WALK_S):
            kind = whole.kind_of(data)
            if not kind:
                raise Refusal("format")
            info = probe(path, kind)
            walk = whole.walk(data, kind)
    except whole.NotWhole:
        raise Refusal("not_whole") from None
    except whole.Unproven:
        raise Refusal("format") from None
    if kind == "flac" and not flac_is_whole(path, walk):
        raise Refusal("not_whole")
    return walk, info, held(path, kind, walk, info), kind


def to_tell(walk, info, holds, audio, real, start, last, clean):
    """What the caller must know about a file that is read but may not be all there. `last`: the file ends with this part."""
    lacks = unheard(walk, info, holds, audio, real, start, last)
    notes = ["unheard"] if lacks else []
    if walk.cut and not (lacks and (lacks["end"] or lacks["unplaced"])):
        notes.append("breaks_off")
    elif not walk.cut and not walk.ends:
        # MP3 and WAV have no clock, so nothing shows a piece lost from the middle either.
        notes.append("no_end_mark" if walk.until is not None else "no_length")
    if info["clock"] >= DAY_S:
        notes.append("odd_clock")
    if walk.hidden:
        notes.append("trimmed")
    if not clean:
        notes.append("partly_unreadable")
    if info["tracks"] > 1:
        notes.append("more_tracks")
    return {"notes": notes, "unheard": lacks, "hidden_seconds": round(walk.hidden, 1) or None}


def transcribe(path, start=None, max_seconds=900, language=None):
    walk, info, holds, kind = proven(path)
    window = max_seconds + GRACE_S
    offset = start or 0
    if offset >= holds.total:
        if offset < info["stated"] - 0.1:
            raise Refusal("no_speech", checked_seconds=0)  # the picture goes on, the sound does not
        raise Refusal("start_past_end", total_seconds=round(holds.total, 1))
    more = holds.total - offset > window
    if more and start is None:
        raise Refusal("too_long", total_seconds=round(holds.total, 1))
    try:
        audio, real, clean = read_sound(path, offset, window + 1, kind, walk, holds, info)
    except Refusal as r:
        if more and start is not None:
            r.body["error"]["next_start_seconds"] = offset + max_seconds
        raise
    audio = audio[: int(window * RATE)]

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
    next_start = round(offset + covered_to, 2) if more else None
    speech_s = sum(b - a for a, b in speech) / RATE
    if speech_s < 0.5:
        raise Refusal("no_speech", checked_seconds=round(covered_to, 1), next_start_seconds=next_start)
    pieces = join_pieces(speech)

    heard, sure = spoken_language(audio, pieces)
    language, doubt = check_language(language, heard, sure)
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
        raise Refusal("no_speech", checked_seconds=round(covered_to, 1), next_start_seconds=next_start)
    confidence = float(np.exp(np.mean(probs))) if probs else 0.0
    if confidence < reader.enough:
        raise Refusal("not_understood", next_start_seconds=next_start)
    upto = round(covered_to * RATE)
    told = to_tell(walk, info, holds, audio[:upto], real[:upto], offset, not more, clean)
    if doubt:
        told["notes"].append("other_language")
    return {
        "language": language,
        "heard_language": heard,
        "segments": segments,
        "confidence": round(confidence, 3),
        "start_seconds": offset,
        "covered_seconds": round(covered_to, 1),
        "speech_seconds": round(speech_s, 1),
        "total_seconds": round(holds.total, 1),
        "next_start_seconds": next_start,
        **told,
    }


if __name__ == "__main__":
    try:
        result = transcribe(sys.argv[1], **json.loads(sys.argv[2]))
    except Refusal as r:
        result = r.body
    print(json.dumps(result, ensure_ascii=False))
