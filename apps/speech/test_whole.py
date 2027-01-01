"""Is a file that lost sound ever sold as complete? python -m unittest test_whole

Every second of the test files has a tone of its own, so a lost second shows.
Each way of writing each accepted kind of file is joined, cut, holed, zeroed and
overwritten at places chosen by a seeded generator. What comes out must have
every second, or be refused, or come with a note that names what is missing.
And ordinary files must come out whole.

CASES is the number of damaged files for each way of writing, SEED the generator's
seed: CASES=40 SEED=7 python -m unittest test_whole. Needs ffmpeg, not the models.
"""
import functools
import os
import pathlib
import random
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import wave

import numpy as np

import server
import transcribe
import whole

CASES = int(os.environ.get("CASES", "6"))
SEED = int(os.environ.get("SEED", "1"))
RATE = transcribe.RATE
WORK = pathlib.Path(tempfile.mkdtemp())

COVER = ["-i", "COVER", "-map", 0, "-map", 1, "-c:v", "copy", "-disposition:v", "attached_pic"]
PICTURE = ["-f", "lavfi", "-i", "testsrc=s=160x120:r=10", "-map", 0, "-map", 1, "-shortest"]
# What the file is called, and how ffmpeg is told to write it.
WAYS = {
    "cbr.mp3": ["-b:a", "64k"],
    "vbr.mp3": ["-q:a", 5, "-ar", 44100, "-ac", 2],
    "bare.mp3": ["-b:a", "48k", "-write_xing", 0, "-id3v2_version", 0],
    "cover.mp3": [*COVER, "-b:a", "64k", "-write_id3v1", 1, "-metadata", "title=x"],
    "aac.m4a": ["-b:a", "64k"],
    "cover.m4a": [*COVER, "-b:a", "64k", "-movflags", "faststart", "-metadata", "title=x"],
    "alac.m4a": ["-c:a", "alac"],
    "picture.mp4": [*PICTURE, "-c:v", "mpeg4", "-b:a", "64k", "-movflags", "faststart"],
    "live.mp4": [*PICTURE, "-c:v", "mpeg4", "-b:a", "64k", "-movflags", "frag_keyframe+empty_moov", "-g", 20],
    "dash.mp4": ["-b:a", "64k", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-frag_duration", 1000000],
    "picture.mov": [*PICTURE, "-c:v", "mjpeg", "-c:a", "aac", "-b:a", "96k"],
    "s16.wav": [],
    "stereo24.wav": ["-c:a", "pcm_s24le", "-ac", 2, "-metadata", "title=x"],
    "float.wav": ["-c:a", "pcm_f32le"],
    "phone.wav": ["-c:a", "pcm_mulaw", "-ar", 8000],
    "opus.ogg": ["-c:a", "libopus", "-b:a", "24k"],
    "vorbis.ogg": ["-c:a", "libvorbis", "-ar", 44100, "-ac", 2],
    "opus.webm": ["-c:a", "libopus", "-b:a", "24k"],
    "picture.webm": [*PICTURE, "-c:v", "libvpx", "-b:v", "80k", "-c:a", "libvorbis", "-ar", 48000],
    "live.webm": ["-c:a", "libopus", "-b:a", "24k", "-live", 1],
    "picture.mkv": [*PICTURE, "-c:v", "mpeg4", "-c:a", "aac", "-b:a", "64k"],
    "mp3.mkv": ["-c:a", "libmp3lame", "-b:a", "64k"],
    "s16.flac": [],
    "s24.flac": ["-sample_fmt", "s32", "-ar", 48000, "-ac", 2],
}


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-nostdin", "-y", "-v", "error", *map(str, args)], check=True)


def pitch(second):
    return 300 + 53 * second


def tones(first, n):
    """A sound in which second `first` + i has a tone of its own."""
    path = WORK / f"tones-{first}-{n}.wav"
    if not path.exists():
        t = np.arange(RATE) / RATE
        fade = np.minimum(1, np.minimum(t, 1 - t) * 50)
        sound = np.concatenate([np.sin(2 * np.pi * pitch(first + i) * t) * fade for i in range(n)])
        with wave.open(str(path), "wb") as w:
            w.setparams((1, 2, RATE, 0, "NONE", ""))
            w.writeframes((sound * 9000).astype("<i2").tobytes())
    return path


@functools.cache
def cover():
    path = WORK / "cover.png"
    ffmpeg("-f", "lavfi", "-i", "nullsrc=s=300x300,geq=random(1)*255:128:128", "-frames:v", 1, path)
    return path


@functools.cache
def written(way, first, n):
    """The bytes of a healthy file with n seconds of tones."""
    path = WORK / f"{first}-{n}-{way}"
    args = [cover() if a == "COVER" else a for a in WAYS[way]]
    ffmpeg("-i", tones(first, n), *args, path)
    return path.read_bytes()


def seconds_in(audio, upto):
    """{second: where its tone begins} of the tones that are heard for a tenth of a second or more."""
    n = RATE // 20
    rows = audio[: len(audio) // n * n].reshape(-1, n)
    t = np.arange(n) / RATE
    waves = np.exp(-2j * np.pi * np.outer(t, [pitch(s) for s in range(upto)]))
    power = np.abs(rows @ waves) ** 2 * 2 / n / np.maximum((rows**2).sum(1), 1e-3)[:, None]
    clear = power > 0.7
    return {s: float(np.flatnonzero(clear[:, s])[0]) / 20 for s in range(upto) if clear[:, s].sum() >= 2}


class Refused(Exception):
    pass


def read(data, start=0, name="file"):
    """(sound, what the caller is told) of these bytes, or Refused."""
    path = WORK / name
    path.write_bytes(data)
    try:
        walk, info, holds, kind = transcribe.proven(str(path))
        audio, clean = transcribe.read_sound(str(path), start, 900, kind, walk, holds, info)
    except transcribe.Refusal as r:
        raise Refused(r.body["error"]["code"]) from None
    return audio, {**transcribe.to_tell(walk, info, audio, start, clean), "total": holds.total}


def unsaid(lost, held, told):
    """The lost seconds that no note names. `held` are all seconds that were in the file, in order."""
    notes = told["notes"]
    left = [s for s in lost]
    if "sound_missing" in notes:
        # By how much, or, where the file does not say how long it was, that its end is gone.
        if told["missing_seconds"]:
            left = left[max(0, int(told["missing_seconds"] + 1.5)) :]
        else:
            left = [s for s in left if s not in held[len(held) - len(lost) :]]
    if "no_end_mark" in notes:
        left = [s for s in left if s not in held[len(held) - len(lost) :]]
    if "silent_parts" in notes:
        quiet = sum(b - a for a, b in told["silent"])
        left = left[int(quiet + 1.2) :]
    return left


# Names of parts, near which a few wrong bytes do the most harm.
NAMES = re.compile(rb"moov|moof|mdat|trak|traf|trun|tfhd|tfdt|stts|stsc|stsz|stco|elst|mdhd|OggS|data|fmt |fLaC|Xing|Info|ID3"
                   rb"|\x1f\x43\xb6\x75|\x15\x49\xa9\x66|\x16\x54\xae\x6b|\x18\x53\x80\x67|\xff[\xe2-\xff][\x10-\xef]")


def damaged(rng, way):
    """(what was done, the bytes, the seconds that should be in them)."""
    n = rng.randint(6, 14)
    data = written(way, 0, n)
    held = list(range(n))
    size = len(data)
    a = rng.randrange(size)
    long = max(1, int(size * 10 ** rng.uniform(-5, -0.4)))
    b = min(size, a + long)
    ways = ["join", "join other", "cut", "cut head", "hole", "zero", "zero 8", "overwrite", "overwrite 8", "zero name", "overwrite name", "flip", "insert", "copy"]
    # Sound of a WAV file put over other sound of it is a healthy file with another content: nothing can show it.
    what = rng.choice(ways[:-1] if way.endswith(".wav") else ways)
    if what in ("join", "join other"):
        m = rng.randint(2, 8)
        other = way if what == "join" else rng.choice([w for w in WAYS if w != way])
        parts = [data, written(other, n, m)]
        held = list(range(n + m))
        if rng.random() < 0.3:
            parts.append(written(way, n + m, 3))
            held = list(range(n + m + 3))
        return f"{what} {other}", b"".join(parts), held
    if what.endswith("name"):
        a = max(0, rng.choice(list(NAMES.finditer(data))).start() + rng.randint(-8, 12))
    done = {
        "zero name": lambda: data[:a] + bytes(8) + data[a + 8 :],
        "overwrite name": lambda: data[:a] + rng.randbytes(4) + data[a + 4 :],
        "flip": lambda: data[:a] + bytes([data[a] ^ 1 << rng.randrange(8)]) + data[a + 1 :],
        "cut": lambda: data[:a],
        "cut head": lambda: data[b:],
        "hole": lambda: data[:a] + data[b:],
        "zero": lambda: data[:a] + bytes(b - a) + data[b:],
        "zero 8": lambda: data[:a] + bytes(8) + data[a + 8 :],
        "overwrite": lambda: data[:a] + rng.randbytes(b - a) + data[b:],
        "overwrite 8": lambda: data[:a] + rng.randbytes(8) + data[a + 8 :],
        "copy": lambda: data[:a] + data[: b - a] + data[b:],
        "insert": lambda: data[:a] + rng.randbytes(long) + data[a:],
    }[what]()
    return f"{what} {a}+{b - a} of {size}", done, held


@unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
class Damage(unittest.TestCase):
    def test_lost_sound_is_refused_or_named(self):
        outcomes = {}
        for way in WAYS:
            rng, of_way = random.Random(f"{SEED} {way}"), outcomes.setdefault(way, {"whole": 0, "named": 0, "refused": 0})
            for case in range(CASES):
                what, data, held = damaged(rng, way)
                with self.subTest(way=way, case=case, what=what):
                    try:
                        audio, told = read(data)
                    except Refused:
                        of_way["refused"] += 1
                        continue
                    found = seconds_in(audio, max(held) + 1)
                    lost = [s for s in held if s not in found]
                    outcome = "named" if lost else "whole"
                    of_way[outcome] += 1
                    self.assertEqual(unsaid(lost, held, told), [], f"lost {lost}, told {told}")
        print("\n" + "\n".join(f"{way}: {found}" for way, found in outcomes.items()))

    def test_what_was_once_sold_as_complete(self):
        live = written("dash.mp4", 0, 10)
        fragment = [m.start() for m in re.finditer(b"moof", live)][3] - 4
        for data in (live + written("dash.mp4", 10, 5), live[:fragment] + bytes(8) + live[fragment + 8 :],
                     written("opus.ogg", 0, 6) + written("opus.ogg", 6, 4), written("s16.wav", 0, 6) + written("s16.wav", 6, 4)):
            with self.assertRaises(Refused):
                read(data)
        for way in ("s16.wav", "phone.wav", "cbr.mp3", "cover.m4a", "picture.mkv"):
            with self.subTest(way=way):
                data = written(way, 0, 10)
                sound = len(data) - (data.index(b"mdat") if way == "cover.m4a" else 0)
                audio, told = read(data[: -(sound * 4 // 10 // 2 * 2)])
                self.assertEqual(told["notes"], ["sound_missing"])
                self.assertAlmostEqual(told["missing_seconds"], 4, delta=0.7)


@unittest.skipUnless(shutil.which("ffmpeg"), "needs ffmpeg")
class Ordinary(unittest.TestCase):
    def whole(self, data, n, notes=(), start=0, first=0, parts=1):
        audio, told = read(data, start)
        found = seconds_in(audio, n)
        self.assertEqual([s for s in range(int(start), n) if s not in found], [])
        for s, at in found.items():
            if s > start:
                self.assertAlmostEqual(at, first + s - start, delta=0.15 + 0.1 * parts)
        self.assertEqual(told["notes"], list(notes))
        self.assertAlmostEqual(told["total"], first + n, delta=0.2 + 0.1 * parts)

    def test_every_way_of_writing_is_read_whole_from_any_place(self):
        for way in WAYS:
            for start in (0, 3.5, 11):
                with self.subTest(way=way, start=start):
                    self.whole(written(way, 0, 14), 14, ["no_end_mark"] if way in ("bare.mp3", "live.webm") else [], start)

    def test_every_kind_is_read_under_the_limits_of_the_service(self):
        """The child that reads may write no file, which a test in this process would not notice."""
        code = ("import sys; sys.path.insert(0, sys.argv[1]); import transcribe as t; w, i, h, k = t.proven(sys.argv[2]);"
                "print(k, round(len(t.read_sound(sys.argv[2], 2, 900, k, w, h, i)[0]) / t.RATE))")
        for way in ("cbr.mp3", "aac.m4a", "s16.wav", "opus.ogg", "opus.webm", "s16.flac"):
            with self.subTest(way=way):
                path = WORK / way
                path.write_bytes(written(way, 0, 8))
                done = subprocess.run([sys.executable, "-I", "-c", code, os.path.dirname(transcribe.__file__), path],
                                      capture_output=True, text=True, preexec_fn=server.child_limits)
                self.assertEqual(done.stdout.split()[1:], ["6"], done.stderr[-300:])

    def made(self, name, *args):
        path = WORK / f"made-{name}"
        ffmpeg(*args, path)
        return path.read_bytes()

    def test_joined_mp3_files_are_one_recording(self):
        """What a podcast with adverts put in is: other covers, other bit rates, mono next to stereo."""
        big = written("cover.mp3", 0, 4)
        for middle in ("cover.mp3", "cbr.mp3", "bare.mp3"):
            with self.subTest(middle=middle):
                self.whole(big + written(middle, 4, 4) + written("cover.mp3", 8, 4), 12, ["no_end_mark"] if middle == "bare.mp3" else [], parts=3)
        mono = self.made("mono.mp3", "-i", tones(0, 4), "-ar", 44100, "-ac", 1, "-b:a", "48k")
        self.whole(mono + written("vbr.mp3", 4, 4), 8, parts=2)
        for start in (2, 5):
            self.whole(mono + written("vbr.mp3", 4, 4), 8, start=start, parts=2)

    def test_what_programs_put_around_mp3(self):
        data = written("cbr.mp3", 0, 8)
        words = b"LYRICSBEGIN" + b"LYR03400" + b"a" * 3400
        title = b"TAG" + bytes(125)
        ape = b"APETAGEX" + (2000).to_bytes(4, "little") + (1032).to_bytes(4, "little") + (1).to_bytes(4, "little")
        ape = ape + (0xA0000000).to_bytes(4, "little") + bytes(8) + b"b" * 1000 + ape + (0x80000000).to_bytes(4, "little") + bytes(8)
        for name, more in {
            "zeros": bytes(20_000), "title": title, "zeros and title": title + bytes(300),
            "lyrics": words + b"%06d" % len(words) + b"LYRICS200" + title, "old lyrics": b"LYRICSBEGIN" + b"a" * 3500 + b"LYRICSEND" + title,
            "ape": ape + title,
        }.items():
            with self.subTest(name=name):
                self.whole(data + more, 8)
        tag = len(data) - len(data[data.index(b"\xff\xfb" if b"\xff\xfb" in data[:200] else b"\xff\xf3") :])
        self.whole(data[:tag] + bytes(2000) + data[tag:], 8)
        # A title tag in which a zero is put after every 255, and one with a longer head.
        bare = written("bare.mp3", 0, 8)
        cover = b"\xff\0\xe0" * 1000
        for flags, inside in (0x80, b"APIC" + len(cover).to_bytes(4) + bytes(2) + cover.replace(b"\xff", b"\xff\0")), (0x40, (6).to_bytes(4) + bytes(6)):
            long = len(inside)
            head = b"ID3\3\0" + bytes([flags, 0, long >> 14, long >> 7 & 127, long & 127])
            self.whole(head + inside + bare, 8, ["no_end_mark"])
        # Without a count of its frames the zeros could be sound that was lost.
        self.whole(written("bare.mp3", 0, 8) + bytes(20_000), 8, ["no_end_mark"])

    def test_a_picture_that_starts_after_the_sound(self):
        for name, codec in {"late.webm": ["-c:v", "libvpx", "-c:a", "libopus"], "late.mkv": ["-c:v", "mpeg4", "-c:a", "aac"],
                            "late.mp4": ["-c:v", "mpeg4", "-c:a", "aac"], "late.mov": ["-c:v", "mpeg4", "-c:a", "aac"]}.items():
            for late in (0.7, 3):
                with self.subTest(name=name, late=late):
                    data = self.made(name, "-i", tones(0, 9), "-itsoffset", late, "-f", "lavfi", "-i", "testsrc=s=160x120:r=10:d=5",
                                     "-map", 0, "-map", 1, *codec)
                    for start in (0, 0.3, 6):
                        self.whole(data, 9, start=start)

    def test_sound_that_starts_after_the_picture_or_pauses(self):
        for name, codec in {"s.webm": ["-c:v", "libvpx", "-c:a", "libopus"], "s.mkv": ["-c:v", "mpeg4", "-c:a", "aac"],
                            "s.mp4": ["-c:v", "mpeg4", "-c:a", "aac"]}.items():
            with self.subTest(name=name):
                data = self.made(name, "-itsoffset", 4, "-i", tones(0, 6), "-f", "lavfi", "-i", "testsrc=s=160x120:r=10:d=12",
                                 "-map", 0, "-map", 1, *codec)
                self.whole(data, 6, ["silent_parts"], first=4)
        for name in ("p.webm", "p.m4a", "p.mka"):
            with self.subTest(name=name):
                data = self.made(name, "-i", tones(0, 6), "-af", "aresample=48000,asetnsamples=480,asetpts='if(gte(T,3),PTS+5/TB,PTS)'",
                                 "-c:a", "aac" if name == "p.m4a" else "libopus")
                audio, told = read(data)
                self.assertEqual(sorted(seconds_in(audio, 6)), list(range(6)))
                self.assertEqual(told["notes"], ["silent_parts"])
                np.testing.assert_allclose(told["silent"], [[3, 8]], atol=0.2)

    def test_chapters_titles_and_more_tracks(self):
        about = WORK / "about.txt"
        about.write_text(";FFMETADATA1\ntitle=x\n" + "".join(
            f"[CHAPTER]\nTIMEBASE=1/1\nSTART={i}\nEND={i + 2}\ntitle=part {i}\n" for i in range(0, 8, 2)))
        for name in ("c.m4a", "c.mp4", "c.mka", "c.mp3", "c.ogg"):
            with self.subTest(name=name):
                self.whole(self.made(name, "-i", tones(0, 8), "-i", about, "-map", 0, "-map_metadata", 1, "-map_chapters", 1), 8)
        for name in ("t.mp4", "t.mkv"):
            with self.subTest(name=name):
                self.whole(self.made(name, "-i", tones(0, 8), "-i", tones(8, 8), "-map", 0, "-map", 1, "-c:a", "aac"), 8, ["more_tracks"])

    def test_a_recording_trimmed_by_its_edit_list_says_so(self):
        source = WORK / "long.m4a"
        source.write_bytes(written("aac.m4a", 0, 14))
        audio, told = read(self.made("trim.m4a", "-ss", 4, "-i", source, "-c", "copy"))
        self.assertEqual(seconds_in(audio, 14).keys() - set(range(3, 14)), set())

    def test_quiet_and_many_channels(self):
        for name, args in {"six.m4a": ["-ac", 6], "six.wav": ["-ac", 6], "six.flac": ["-ac", 6], "six.ogg": ["-ac", 6, "-c:a", "libvorbis"],
                           "low.m4a": ["-ar", 8000], "low.mp3": ["-ar", 8000], "low.ogg": ["-c:a", "libopus", "-b:a", "8k"],
                           "old.mp3": ["-ar", 22050, "-b:a", "24k"], "crc.webm": ["-c:a", "libopus", "-frame_duration", 60]}.items():
            with self.subTest(name=name):
                self.whole(self.made(name, "-i", tones(0, 8), "-af", "volume=0.5", *args), 8)

    def test_other_kinds_are_not_read(self):
        for name in ("a.aac", "a.ac3", "a.aiff", "a.avi", "a.flv", "a.wma", "a.ts", "a.mpg", "a.au", "a.caf", "a.w64", "a.mp2"):
            args = ["-ar", 44100] if name in ("a.flv", "a.mpg") else []
            with self.subTest(name=name), self.assertRaises(Refused) as e:
                read(self.made(name, "-i", tones(0, 3), *args))
            self.assertEqual(str(e.exception), "format")
        for name, args in {"a.wav": ["-c:a", "adpcm_ms"], "a.mkv": ["-c:a", "flac"], "a.ogg": ["-c:a", "flac"], "a.mov": ["-c:a", "pcm_s16le"]}.items():
            with self.subTest(name=name, args=args), self.assertRaises(Refused) as e:
                read(self.made(name, "-i", tones(0, 3), *args))
            self.assertEqual(str(e.exception), "format")


def tearDownModule():
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
