"""Turn one audio or video file into text with times, or say honestly why not.

Run as a child process, once per file: python transcribe.py <file> <json options>.
It prints one JSON object. A child per file means a job can be stopped at its
deadline, a crash in a decoder cannot take the service down, and the models'
memory (1.5 to 3.1 GB) is given back as soon as the file is done.

The steps: the file's packets are listed to know how much sound it holds, ffmpeg
decodes it to 16 kHz mono and the two are compared, a voice detector keeps only the parts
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
# What was read is checked against what the file holds. One stretch longer than
# GONE_S that did not come back is enough to refuse the file, and so are
# MISSING_S (or MISSING_PART of the sound) in small pieces. Whole files of 23
# kinds differ by 0.07 s at most; files joined end to end lose up to 0.03 s at
# each join, which JOIN_S allows for.
GONE_S = 0.6
MISSING_S = 1.0
MISSING_PART = 0.03
JOIN_S = 0.04
# A clock that jumps back by more than this starts again: another recording
# begins there. Less is rounding.
JUMP_S = 0.1
# In these ffmpeg's jump to a place in the file lands elsewhere, or stops where
# the first of several recordings ends, so they are read from their beginning.
FROM_THE_START = {"ogg", "mpegts", "mpeg"}
# Here sound follows sound, so bytes that are in no packet were passed over.
# The other kinds have a table of their packets, or stuffing between them.
BARE = {"mp3", "aac", "ac3", "eac3", "flac", "amr"}
CLOSE_PACKED = BARE | {"ogg", "matroska,webm"}
# What a file of a kind that says where it ends begins with. See files_after().
BEGINNINGS = {b"RIFF", b"RF64", b"riff", b"FORM", b"caff", b"\x30\x26\xb2\x75", b"\x1a\x45\xdf\xa3"}

# How sure the language check must be of a language that is not read, before it
# overrules the one the caller named. Measured on FLEURS, 18 clips of about ten
# seconds per language: one of 396 in the 25 languages would be refused wrongly,
# and none of 132 files of three clips. In Norwegian 16 of 18 and 5 of 6 are
# refused, the others get a note.
SURE = 0.6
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
    done = subprocess.run(args, stdin=subprocess.DEVNULL, preexec_fn=_limits,
                          env={"PATH": os.environ.get("PATH", "")}, **{"stderr": subprocess.DEVNULL, **kw})
    if done.returncode < 0:
        # Out of time or memory, or crashed: what it wrote may be a part, and looks like the whole.
        raise Refusal("failed")
    return done


SAFE = ["-protocol_whitelist", "file,pipe", "-format_whitelist", CONTAINERS]
# How far ffprobe looks for the first sound of a video, 5 seconds if it is not told. Without it the packets have no length.
LOOK = ["-analyzeduration", "3600M", "-probesize", "100M"]


def seconds_of(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def probe(path):
    """(the length the file gives for itself, or None; when its clock starts; its kind; its first sound track)."""
    out = _tool(["ffprobe", "-v", "warning", *SAFE, "-show_entries",
                 "format=duration,start_time,format_name:stream=index,codec_type", "-of", "json", path],
                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        info = json.loads(out.stdout)
    except ValueError:
        info = {}
    streams = info.get("streams", [])
    if out.returncode != 0 or not streams:
        raise Refusal("unreadable")
    track = next((s["index"] for s in streams if s.get("codec_type") == "audio"), None)
    if track is None:
        raise Refusal("no_audio_track")
    form = info.get("format", {})
    stated = seconds_of(form.get("duration"))
    # Worked out from the size and the first seconds: not something the file says.
    guessed = b"Estimating duration from bitrate" in out.stderr
    stated = stated if stated and 0 < stated < 1e7 and not guessed else None
    return stated, seconds_of(form.get("start_time")) or 0.0, form.get("format_name"), track


class Held:
    """The sound a file holds, from the times of its packets, without decoding any of it.

    The measure for what the decoder gives back. A part with no packets is a
    part with no sound, and a clock that starts again is another recording,
    which comes after the one before it.
    """

    def __init__(self, at, lasts):
        known = lasts[lasts > 0]
        lasts = np.where(lasts > 0, lasts, np.median(known) if known.size else 0.0)
        # A packet without a time follows the one before it.
        run = np.concatenate(([0.0], np.cumsum(lasts)[:-1]))
        timed = np.maximum.accumulate(np.where(np.isnan(at), -1, np.arange(len(at))))
        at = np.where(timed < 0, run, at[timed] + run - run[timed])
        back = at[:-1] + lasts[:-1] - at[1:]
        self.recordings = 1 + int((back > JUMP_S).sum())
        self.longest_gap = float(-back.min()) if back.size else 0.0
        self.at = at + np.concatenate(([0.0], np.cumsum(np.where(back > JUMP_S, back, 0))))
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


def files_after(path, end):
    """Whether whole files follow the sound, which ffmpeg passes over without a word.

    Files of some kinds say where they end, so when several are put after each
    other only the first is read (of WebM the first two), and nothing in its
    packets shows it. Looks for another beginning of the same kind after the last
    packet.
    """
    with open(path, "rb") as f:
        first = f.read(12)
        sign, kind = (first[4:8], b"") if first[4:8] == b"ftyp" else (first[:4], first[8:12])
        if sign != b"ftyp" and sign not in BEGINNINGS:
            return False
        if sign not in (b"RIFF", b"FORM"):
            kind = b""
        f.seek(end)
        rest = f.read()
    at = rest.find(sign)
    while at >= 0 and rest[at + 8 : at + 8 + len(kind)] != kind:
        at = rest.find(sign, at + 1)
    return at >= 0


def several_films(path):
    """Whether an MP4 or QuickTime file has more than one description of its sound (`moov`).

    Of several such files after each other ffmpeg reads the first, or mixes up
    the times of their pieces and leaves some out.
    """
    descriptions, at, size = 0, 0, os.path.getsize(path)
    with open(path, "rb") as f:
        while at + 8 <= size:
            f.seek(at)
            head = f.read(16)
            long = int.from_bytes(head[:4])
            descriptions += head[4:8] == b"moov"
            if long == 1:
                long = int.from_bytes(head[8:])
            if long < 8:
                break  # to the end of the file, or not a box at all
            at += long
    return descriptions > 1


def same_number_twice(path):
    """Whether two recordings in an Ogg file have the same serial number, as a file joined to itself has.

    ffmpeg takes them for one, and the beginning of the second for a second of sound.
    """
    with open(path, "rb") as f:
        numbers = re.findall(rb"OggS\x00[\x02\x03].{8}(.{4})", f.read(), re.S)
    return len(numbers) > len(dict.fromkeys(numbers))


def element(data, at):
    """What stands in a Matroska element whose length begins at `at`."""
    first = data[at]
    more = 8 - first.bit_length()
    size = int.from_bytes(data[at : at + 1 + more]) - (1 << 7 * (more + 1))
    return data[at + 1 + more : at + 1 + more + size]


def other_settings(path):
    """Whether the recordings in a WebM or Matroska file need the decoder set up differently.

    ffmpeg sets it up once, for the first, and turns the sound of the others into noise.
    """
    with open(path, "rb") as f:
        data = f.read()
    found = set()
    for begin in re.finditer(rb"\x1a\x45\xdf\xa3", data):
        # As far as the first sound.
        head = data[begin.start() : begin.start() + 100_000].partition(b"\x1f\x43\xb6\x75")[0]
        codec = re.search(rb"A_[A-Z][A-Z0-9_/]*", head)
        if codec:
            # These two cannot be read without what stands here (CodecPrivate); the others carry it in each packet.
            needs = codec[0] in (b"A_VORBIS", b"A_AAC")
            found.add((codec[0], element(head, head.find(b"\x63\xa2") + 2) if needs else b""))
    return len(found) > 1


def tags(path):
    """(first byte, bytes) of the titles and pictures written between or after the sound (ID3 and APE tags)."""
    with open(path, "rb") as f:
        data = f.read()
    found = []
    for m in re.finditer(rb"ID3[\x02-\x04]\x00.([\x00-\x7f]{4})", data, re.S):
        a, b, c, d = m[1]
        found.append((m.start(), 10 + (a << 21 | b << 14 | c << 7 | d)))
    for m in re.finditer(rb"APETAGEX.{4}(.{4})", data, re.S):
        found.append((m.start(), 32 + int.from_bytes(m[1], "little")))
    return found


def passed_over(path, kind, places, seconds):
    """Whether bytes worth more than GONE_S of sound lie between the packets, or after them.

    ffmpeg looks for the next packet it can read after a damaged place and says
    nothing, and the times it gives then run on as if nothing were missing.
    `places` are (first byte, bytes) of every packet in the file.
    """
    if kind not in CLOSE_PACKED or not places or not seconds:
        return False
    limit = max(1500, GONE_S * sum(size for _, size in places) / seconds)
    if kind in BARE:
        places = places + tags(path)
    places = sorted(places)
    if kind != "matroska,webm":  # which may end with an index and attachments
        places.append((os.path.getsize(path), 0))
    end = places[0][0]
    with open(path, "rb") as f:
        for first, size in places:
            if first - end > limit:
                f.seek(end)
                # In WebM the next of several recordings may begin there.
                if kind != "matroska,webm" or b"\x1a\x45\xdf\xa3" not in f.read(first - end):
                    return True
            # All packets of an Ogg page give the place of the page.
            end = max(end, first) + size
    return False


def held(path, clock, kind, track):
    """What the sound track holds, by its packets. `clock` is the file's own time at its beginning."""
    out = _tool(["ffprobe", "-v", "error", *SAFE, *LOOK, "-show_entries",
                 "packet=stream_index,pts_time,duration_time,size,pos,flags", "-of", "csv=p=0", path],
                stdout=subprocess.PIPE).stdout
    at, lasts, others, own, track = [], [], [], [], str(track).encode()
    for line in out.splitlines():
        stream, pts, duration, size, pos, flags = line.split(b",")[:6]
        if pos != b"N/A":
            (own if stream == track else others).append((int(pos), int(size)))
        # D: cut away by the file's own edit list, or the encoder's run-up.
        if stream == track and b"D" not in flags:
            at.append(np.nan if pts == b"N/A" else float(pts) - clock)
            lasts.append(np.nan if duration == b"N/A" else float(duration))
    if not at:
        raise Refusal("unreadable")
    at, lasts = np.array(at), np.array(lasts)
    if kind.startswith("mov,") and not np.isnan(lasts).all():
        # MP4 writes a pause as a longer last packet before it.
        usual = np.nanpercentile(lasts, 95)
        lasts[lasts > 2 * usual] = usual
    holds = Held(at, lasts)
    if kind == "flac" and (holds.recordings > 1 or holds.longest_gap > GONE_S):
        # It has no pauses, so a gap is a damaged place. Where one follows another, up to 0.3 s is lost at the join.
        raise Refusal("not_whole")
    end = max((first + size for first, size in own + others), default=0)
    if kind in BARE - {"flac"} and own:
        # What cannot be read is at times handed on as part of the packet before it.
        usual = 3 * int(np.percentile([size for _, size in own], 95))
        own = [(first, min(size, usual)) for first, size in own]
    if kind.startswith("mov,") and several_films(path) or kind == "ogg" and same_number_twice(path):
        raise Refusal("not_whole")
    if files_after(path, end) or passed_over(path, kind, own + others, holds.sound):
        raise Refusal("not_whole")
    if holds.recordings > 1 and kind == "matroska,webm" and other_settings(path):
        raise Refusal("not_whole")
    if holds.recordings > 1 and abs(clock_total(path, holds) - holds.total) > allowed(holds):
        raise Refusal("not_whole")
    return holds


def allowed(holds):
    return MISSING_S + JOIN_S * (holds.recordings - 1)


def one_clock(late):
    """A filter that keeps the file's clock running on where it starts again.

    st(0) is how far the clock was put forward, st(1) where the last piece ended.
    With `late` the first sound is put `late` seconds in, whatever ffmpeg says.
    """
    first = "0" if late is None else f"{late}/TB-PTS"
    return (f"asetpts='st(0,if(eq(N,0),{first},ld(0)+if(lt(PTS+ld(0),ld(1)-{JUMP_S}/TB),ld(1)-PTS-ld(0),0)));"
            "st(1,PTS+ld(0)+NB_SAMPLES/SR/TB);PTS+ld(0)'")


def first_sound(holds):
    return max(0.0, float(holds.at[0]))


def clock_total(path, holds):
    """The length of a file of several recordings when all of it is decoded, which shows one that cannot be."""
    out = _tool(["ffmpeg", "-nostdin", "-v", "error", "-nostats", "-progress", "pipe:1", *SAFE,
                 "-dts_delta_threshold", "3600", "-i", path, "-map", "0:a:0", "-vn", "-sn", "-dn",
                 "-af", one_clock(first_sound(holds)), "-f", "null", "-"], stdout=subprocess.PIPE).stdout
    ends = re.findall(rb"out_time_us=(\d+)", out)
    return int(ends[-1]) / 1e6 if ends else 0.0


def decode(path, start, seconds, late=None):
    """(at most `seconds` of sound from `start`, as floats; for each sample, whether it was in the file; whether
    ffmpeg read it without complaint).

    On the file's own clock: where it holds no sound (a paused recording, a
    video whose sound starts late) there is silence, so a second of sound is
    always a second of the file. Where the clock starts again, the next
    recording follows the one before it. With `late` the file is read from its
    beginning and cut afterwards, and its sound starts `late` seconds in.
    """
    source = ["-ss", str(start)] if late is None else ["-dts_delta_threshold", "3600"]
    begin = 0 if late is None else start
    # The second channel is the mark of sound that was in the file: the silence
    # that aresample puts in the gaps does not have it.
    sound = (f"{one_clock(late)},atrim=start={begin},asetpts=PTS-{begin}/TB,"
             f"aformat=sample_fmts=s16:sample_rates={RATE}:channel_layouts=mono,aeval=val(0)|0.5:c=stereo,aformat=sample_fmts=s16,"
             "aresample=async=1:first_pts=0")
    done = _tool(["ffmpeg", "-nostdin", "-v", "error", *SAFE, *source, "-i", path, "-map", "0:a:0", "-vn", "-sn", "-dn",
                  "-af", sound, "-t", str(seconds), "-f", "s16le", "-"], stdout=subprocess.PIPE)
    both = np.frombuffer(done.stdout[: len(done.stdout) // 4 * 4], np.int16).reshape(-1, 2)[: int(seconds * RATE)]
    audio = both[:, 0].astype(np.float32) / 32768
    return audio, both[:, 1] > 8192, done.returncode == 0


def longest(marks):
    """The length of the longest run of True."""
    edges = np.flatnonzero(np.diff(np.concatenate(([0], marks.astype(np.int8), [0]))))
    return int((edges[1::2] - edges[::2]).max()) if edges.size else 0


def read_sound(path, start, seconds, kind, holds):
    """(the sound from `start`, whether ffmpeg complained), or a refusal when it is not all there."""
    if kind not in FROM_THE_START and holds.recordings == 1:
        try:
            return read_checked(path, start, seconds, holds, None)
        except Refusal:
            if not start:
                raise
        # The jump to `start` went wrong: some WAV files give a false number of bytes per second.
    return read_checked(path, start, seconds, holds, first_sound(holds))


def read_checked(path, start, seconds, holds, late):
    length = min(seconds, holds.total - start)
    expected = holds.between(start, start + length)
    audio, real, clean = decode(path, start, seconds, late)
    if not audio.size and expected > MISSING_S:
        raise Refusal("unreadable")
    there = real[:: RATE // 100]
    gone = longest(holds.marks(start, len(there)) & ~there) / 100
    missing = expected - int(real.sum()) / RATE
    if (gone > GONE_S or missing > max(allowed(holds), MISSING_PART * expected)
            or abs(length - len(audio) / RATE) > allowed(holds)):
        raise Refusal("not_whole")
    return audio, not clean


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

    m = WhisperModel(f"{MODELS}/language", device="cpu", compute_type="int8", cpu_threads=1, num_workers=3,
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


def transcribe(path, start=None, max_seconds=900, language=None):
    stated, clock, kind, track = probe(path)
    holds = held(path, clock, kind, track)
    window = max_seconds + GRACE_S
    offset = start or 0
    if offset >= holds.total:
        if stated and offset < stated:
            raise Refusal("no_speech", checked_seconds=0)  # the picture goes on, the sound does not
        raise Refusal("start_past_end", total_seconds=round(holds.total, 1))
    more = holds.total - offset > window
    if more and start is None:
        raise Refusal("too_long", total_seconds=round(holds.total, 1))
    try:
        audio, damaged = read_sound(path, offset, window + 1, kind, holds)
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
    notes = []
    # Packets are counted to the last one that is there; a file that is cut off still gives its full length.
    left = (stated or 0) - offset
    if not more and stated and stated - holds.total > max(5, 0.02 * left):
        notes.append("file_ends_early")
    if damaged:
        notes.append("partly_unreadable")
    if doubt:
        notes.append("other_language")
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
        "notes": notes,
    }


if __name__ == "__main__":
    try:
        result = transcribe(sys.argv[1], **json.loads(sys.argv[2]))
    except Refusal as r:
        result = r.body
    print(json.dumps(result, ensure_ascii=False))
