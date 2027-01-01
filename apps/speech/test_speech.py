"""Tests for the speech service: python -m unittest test_speech (from this folder).

The tests that read sound need the models and ffmpeg: set SPEECH_MODELS. They
are skipped without them and run in the image, where nothing may be skipped
(SPEECH_TESTS_REQUIRE_MODELS=1).
"""
import http.client
import json
import os
import pathlib
import pwd
import shutil
import signal
import subprocess
import tempfile
import threading
import time
import unittest

WORK = tempfile.mkdtemp()
os.environ["SPEECH_WORK"] = WORK + "/work"
os.environ["SPEECH_SERVICE_SECRET"] = SECRET = "t" * 40

import numpy as np

import server
import transcribe

FIXTURES = pathlib.Path(__file__).resolve().parent / "fixtures"
MODELS = pathlib.Path(transcribe.MODELS, "main", "encoder.int8.onnx").exists() and shutil.which("ffmpeg")
if os.environ.get("SPEECH_TESTS_REQUIRE_MODELS") and not MODELS:
    raise SystemExit("the models or ffmpeg are missing")


def has_user():
    try:
        return bool(pwd.getpwnam(server.CHILD_USER))
    except KeyError:
        return False


# In the image the user exists and the files are read as it. On a developer's
# own machine, as root and without that user, the service would refuse to start.
CHILD_USER = server.child_user
if os.geteuid() == 0 and not has_user():
    if os.environ.get("SPEECH_TESTS_REQUIRE_MODELS"):
        raise SystemExit("the user the files are read as is missing")
    server.child_user = lambda: {}


class Pieces(unittest.TestCase):
    def test_joins_close_parts_and_never_passes_the_length(self):
        r = transcribe.RATE
        joined = transcribe.join_pieces([(0, 5 * r), (int(5.5 * r), 10 * r), (20 * r, 40 * r), (41 * r, 60 * r)])
        self.assertEqual(joined, [(0, 10 * r), (20 * r, 40 * r), (41 * r, 60 * r)])

    def test_never_reads_the_same_sound_twice(self):
        r = transcribe.RATE
        self.assertEqual(transcribe.join_pieces([(0, 28 * r), (27 * r, 50 * r)]), [(0, 28 * r), (28 * r, 50 * r)])

    def test_cuts_at_sentence_ends_and_pauses(self):
        got = transcribe.split_sentences(
            [" One", " two", ".", " Three", " four", " five"], [0.0, 0.5, 0.8, 1.0, 1.4, 4.0], 10.0, 14.1)
        self.assertEqual([s["text"] for s in got], ["One two.", "Three four", "five"])
        self.assertEqual([s["start"] for s in got], [10.0, 11.0, 14.0])
        self.assertEqual(got[-1]["end"], 14.1)


class Language(unittest.TestCase):
    """What is done with the language heard, next to the one the caller named."""

    def refused(self, *args):
        with self.assertRaises(transcribe.Refusal) as e:
            transcribe.check_language(*args)
        return e.exception.body["error"]

    def test_without_a_named_language_the_one_heard_is_used(self):
        self.assertEqual(transcribe.check_language(None, "de", 0.4), ("de", False))
        self.assertEqual(self.refused(None, "no", 0.4)["heard"], "no")

    def test_a_named_language_does_not_open_the_door_to_others(self):
        self.assertEqual(self.refused("en", "no", 0.9), {"code": "unsupported_language", "heard": "no", "asked": "en"})
        self.assertEqual(self.refused("sv", "no", 0.6)["heard"], "no")

    def test_a_mismatch_that_may_be_the_checks_own_is_a_note(self):
        self.assertEqual(transcribe.check_language("sv", "no", 0.55), ("sv", True))
        self.assertEqual(transcribe.check_language("en", "de", 0.99), ("en", True))
        self.assertEqual(transcribe.check_language("en", "en", 0.3), ("en", False))

    def test_languages_the_check_mixes_up_are_left_to_the_caller(self):
        for asked, heard in (("mt", "ar"), ("hr", "bs"), ("hr", "sr"), ("et", "la"), ("fi", "fi")):
            self.assertEqual(transcribe.check_language(asked, heard, 0.95), (asked, False))


class Tools(unittest.TestCase):
    def test_a_killed_tool_is_a_failure_not_a_short_file(self):
        with self.assertRaises(transcribe.Refusal) as e:
            transcribe._tool(["sh", "-c", "echo part; kill -KILL $$"], stdout=subprocess.PIPE)
        self.assertEqual(e.exception.body["error"]["code"], "failed")
        self.assertEqual(transcribe._tool(["sh", "-c", "exit 3"]).returncode, 3)


class Measure(unittest.TestCase):
    """How much sound a file holds, worked out from the times of its packets."""

    def held(self, at, lasts):
        return transcribe.Held(np.array(at, float), np.array(lasts, float))

    def test_a_gap_is_not_sound(self):
        h = self.held([0, 1, 5], [1, 1, 1])
        self.assertEqual((h.total, h.sound, h.between(1.5, 5.5), h.recordings), (6, 3, 1, 1))
        self.assertEqual(h.marks(1.98, 4).tolist(), [True, True, False, False])

    def test_a_clock_that_starts_again_is_another_recording(self):
        h = self.held([0, 1, 2, 0, 1], [1] * 5)
        self.assertEqual((h.total, h.sound, h.recordings), (5, 5, 2))
        h = self.held([10, 11, 2, 3, 0], [1] * 5)
        self.assertEqual((h.at.tolist(), h.total, h.recordings), ([10, 11, 12, 13, 14], 15, 3))

    def test_packets_without_times_or_lengths(self):
        none = float("nan")
        h = self.held([0, none, none, 10, none], [1, 1, none, 1, 1])
        self.assertEqual((h.at.tolist(), h.sound), ([0, 1, 2, 10, 11], 5))

    def test_lengths_rounded_to_milliseconds_leave_no_holes(self):
        h = self.held([0, 0.0213, 0.0427], [0.021] * 3)
        self.assertAlmostEqual(h.sound, h.total, places=6)

    def test_bytes_no_packet_has(self):
        with tempfile.NamedTemporaryFile(dir=WORK) as f:
            f.write(b"x" * 100_000)
            f.flush()
            whole = [(i, 1000) for i in range(0, 100_000, 1000)]
            lost = lambda places, kind="ogg": transcribe.passed_over(f.name, kind, places, 100)
            self.assertFalse(lost(whole))
            self.assertTrue(lost(whole[:40] + whole[45:]))
            self.assertTrue(lost(whole[:90]))
            self.assertFalse(lost(whole[:40] + whole[45:], "mov"))


class Start(unittest.TestCase):
    """What the service needs before it takes a file."""

    def test_spaces_around_the_secret_are_not_part_of_it(self):
        was = os.environ["SPEECH_SERVICE_SECRET"]
        try:
            os.environ["SPEECH_SERVICE_SECRET"] = f" {SECRET}\n"
            self.assertEqual(server.read_secret(), SECRET.encode())
            os.environ["SPEECH_SERVICE_SECRET"] = " " * 40
            self.assertRaises(SystemExit, server.read_secret)
        finally:
            os.environ["SPEECH_SERVICE_SECRET"] = was

    def test_root_without_the_other_user_does_not_start(self):
        was = server.CHILD_USER, server.geteuid
        try:
            server.CHILD_USER, server.geteuid = "no-such-user-here", lambda: 0
            self.assertRaises(SystemExit, CHILD_USER)
            server.geteuid = lambda: 1000
            self.assertEqual(CHILD_USER(), {})
        finally:
            server.CHILD_USER, server.geteuid = was


class Service(unittest.TestCase):
    """The HTTP side, with the reading replaced."""

    @classmethod
    def setUpClass(cls):
        cls.srv = server.make_server(0)
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def setUp(self):
        self.real = server.run_child

    def tearDown(self):
        server.run_child = self.real
        self.assertEqual(list(server.WORK.iterdir()), [], "a file was left behind")

    def post(self, body, path="/transcribe", secret=SECRET, chunked=False):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=300)
        if chunked:
            body = iter([body[i : i + 1000] for i in range(0, len(body), 1000)])
        c.request("POST", path, body, {"Authorization": f"Bearer {secret}"}, encode_chunked=chunked)
        r = c.getresponse()
        return r.status, json.loads(r.read())

    def test_refuses_without_the_secret(self):
        server.run_child = lambda *a: self.fail("read a file without the secret")
        self.assertEqual(self.post(b"x", secret="wrong")[0], 401)
        self.assertEqual(self.post(b"x", secret="")[0], 401)

    def test_passes_the_whole_file_and_the_options(self):
        seen = {}

        def fake(path, options, seconds):
            seen.update(data=path.read_bytes(), options=options, seconds=seconds)
            return 200, {"ok": 1}

        server.run_child = fake
        sent = bytes(range(256)) * 50
        for chunked in (False, True):
            status, _ = self.post(sent, "/transcribe?start=900&language=sv&budget_seconds=100", chunked=chunked)
            self.assertEqual(status, 200)
            self.assertEqual(seen["data"], sent)
            self.assertEqual(seen["options"], {"max_seconds": 900, "start": 900.0, "language": "sv"})
            self.assertLessEqual(seen["seconds"], 100)

    def test_the_file_is_gone_when_the_reading_fails(self):
        def fake(path, *a):
            self.assertTrue(path.exists())
            raise OSError("broken")

        server.run_child = fake
        self.assertEqual(self.post(b"x"), (500, {"error": {"code": "failed"}}))

    def test_one_reads_one_waits_the_third_is_told_to_come_back(self):
        go = threading.Event()

        def fake(*a):
            go.wait(20)
            return 200, {"ok": 1}

        server.run_child = fake
        answers = []
        threads = [threading.Thread(target=lambda: answers.append(self.post(b"x")[0])) for _ in range(2)]
        for t in threads:
            t.start()
        for _ in range(200):
            if server.admitted._value == 0:
                break
            time.sleep(0.02)
        self.assertEqual(self.post(b"x"), (429, {"error": {"code": "busy"}}))
        go.set()
        for t in threads:
            t.join()
        self.assertEqual(answers, [200, 200])

    def ready(self):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=30)
        c.request("GET", "/ready", headers={"Authorization": f"Bearer {SECRET}"})
        return json.loads(c.getresponse().read())["free"]

    def test_places_taken_by_slow_senders_count_as_busy(self):
        server.run_child = lambda *a: self.fail("read a file there was no room for")
        self.assertTrue(self.ready())
        for _ in range(6):
            self.assertTrue(server.receiving.acquire(blocking=False))
        try:
            self.assertFalse(self.ready())
            # Large enough to still be on its way: the sender must get the answer, not a broken line.
            self.assertEqual(self.post(b"x" * 30_000_000), (429, {"error": {"code": "busy"}}))
            self.assertEqual(self.post(b"x" * 3_000_000, chunked=True), (429, {"error": {"code": "busy"}}))
        finally:
            for _ in range(6):
                server.receiving.release()
        self.assertTrue(self.ready())

    def test_says_what_the_time_went_to(self):
        late = 504, {"error": {"code": "out_of_time"}}
        began = threading.Event()

        def fake(*a):
            began.set()
            time.sleep(1.5)
            return late

        server.run_child = fake
        answers = []
        first = threading.Thread(target=lambda: answers.append(self.post(b"x")))
        first.start()
        began.wait(10)
        self.assertEqual(self.post(b"x"), (429, {"error": {"code": "busy"}}))  # waited for the first
        first.join()
        self.assertEqual(answers, [late])
        was, server.SLOW_LINK_S = server.SLOW_LINK_S, -1
        try:
            self.assertEqual(self.post(b"x"), (504, {"error": {"code": "slow_link"}}))
        finally:
            server.SLOW_LINK_S = was

    def test_refuses_a_file_over_the_limit(self):
        server.run_child = lambda *a: self.fail("read a file over the limit")
        was, server.MAX_BYTES = server.MAX_BYTES, 1000
        try:
            self.assertEqual(self.post(b"x" * 1500)[0], 413)
        finally:
            server.MAX_BYTES = was

    def test_a_reading_past_its_time_is_stopped(self):
        if not MODELS:
            self.skipTest("needs the models")
        status, body = server.run_child(FIXTURES / "swedish.ogg", {}, 0.05)
        self.assertEqual((status, body["error"]["code"]), (504, "out_of_time"))

    def test_the_child_is_not_given_the_secret(self):
        self.assertNotIn(SECRET, json.dumps(server.child_settings()))


@unittest.skipUnless(MODELS, "needs the models and ffmpeg")
class Reading(unittest.TestCase):
    def refusal(self, path, **options):
        with self.assertRaises(transcribe.Refusal) as e:
            transcribe.transcribe(str(path), **options)
        return e.exception.body["error"]

    def made(self, *args, name="made.flac"):
        path = pathlib.Path(tempfile.mkdtemp(dir=WORK)) / name
        transcribe._tool(["ffmpeg", "-nostdin", "-v", "error", *map(str, args), str(path)], check=True)
        return path

    def test_english(self):
        got = transcribe.transcribe(str(FIXTURES / "english.ogg"))
        text = " ".join(s["text"] for s in got["segments"])
        self.assertEqual(got["language"], "en")
        self.assertIn("dinosaurs because they have feathers", text)
        self.assertGreater(got["confidence"], 0.9)
        self.assertLess(got["segments"][0]["start"], 1)
        self.assertLessEqual(got["segments"][-1]["end"], 4.4)

    def test_swedish_goes_to_the_swedish_model(self):
        got = transcribe.transcribe(str(FIXTURES / "swedish.ogg"))
        self.assertEqual(got["language"], "sv")
        self.assertIn("av de skadade poliser", " ".join(s["text"] for s in got["segments"]))

    def test_norwegian_is_refused_not_rewritten_as_swedish(self):
        self.assertEqual(self.refusal(FIXTURES / "norwegian.ogg"), {"code": "unsupported_language", "heard": "no"})

    def test_norwegian_is_refused_also_when_called_something_else(self):
        for asked in ("en", "sv"):
            self.assertEqual(self.refusal(FIXTURES / "norwegian.ogg", language=asked),
                             {"code": "unsupported_language", "heard": "no", "asked": asked})

    def test_a_wrongly_named_language_is_said(self):
        got = transcribe.transcribe(str(FIXTURES / "english.ogg"), language="de")
        self.assertEqual((got["language"], got["heard_language"], got["notes"]), ("de", "en", ["other_language"]))

    def test_silence_noise_and_tones_give_no_text(self):
        for source in ("anullsrc=r=16000:cl=mono", "anoisesrc=color=pink:amplitude=0.2:r=16000"):
            self.assertEqual(self.refusal(self.made("-f", "lavfi", "-i", source, "-t", 8))["code"], "no_speech")
        self.assertEqual(self.refusal(FIXTURES / "tones.ogg")["code"], "no_speech")

    def test_a_long_silence_after_speech_adds_no_text(self):
        quiet = self.made("-i", FIXTURES / "swedish.ogg", "-af", "apad=pad_dur=40")
        got = transcribe.transcribe(str(quiet))
        self.assertLess(got["segments"][-1]["end"], 9)
        self.assertGreater(got["covered_seconds"], 45)

    def test_video_without_sound_and_broken_files(self):
        self.assertEqual(self.refusal(FIXTURES / "no-sound.mp4")["code"], "no_audio_track")
        self.assertEqual(self.refusal(__file__)["code"], "unreadable")
        empty = pathlib.Path(WORK, "empty")
        empty.write_bytes(b"")
        self.assertEqual(self.refusal(empty)["code"], "unreadable")

    def test_a_playlist_cannot_reach_other_files(self):
        p = pathlib.Path(tempfile.mkdtemp(dir=WORK))
        english = FIXTURES / "english.ogg"
        (p / "a.m3u8").write_text(f"#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:4,\n{english}\n#EXT-X-ENDLIST\n")
        (p / "a.txt").write_text(f"ffconcat version 1.0\nfile '{english}'\n")
        for f in p.iterdir():
            self.assertEqual(self.refusal(f)["code"], "unreadable")

    def test_too_long_is_measured_and_refused(self):
        long = self.made("-stream_loop", 9, "-i", FIXTURES / "english.ogg")
        refused = self.refusal(long, max_seconds=20)
        self.assertEqual(refused["code"], "too_long")
        self.assertAlmostEqual(refused["total_seconds"], 43.2, delta=0.5)

    def test_a_long_file_is_read_in_parts_that_meet(self):
        long = self.made("-stream_loop", 9, "-i", FIXTURES / "english.ogg")
        start, said, calls = 0, 0, 0
        while start is not None:
            got = transcribe.transcribe(str(long), start=start, max_seconds=15, language="en")
            said += " ".join(s["text"] for s in got["segments"]).lower().count("dinosaurs")
            self.assertGreaterEqual(got["covered_seconds"], min(15, got["total_seconds"] - start) - 0.1)
            start, calls = got["next_start_seconds"], calls + 1
        self.assertEqual((said, calls), (10, 3))
        self.assertEqual(self.refusal(long, start=100)["code"], "start_past_end")

    CLIP_S = 4.32

    def gapped(self, name, gap):
        """The English clip, `gap` seconds the file holds no sound for, and the clip again."""
        return self.made(
            "-stream_loop", 1, "-i", FIXTURES / "english.ogg", "-af",
            f"aresample=48000,asetnsamples=480,asetpts='if(gt(T,{self.CLIP_S}),PTS+{gap}/TB,PTS)'",
            "-c:a", {"mka": "flac", "mpg": "mp2"}.get(name[2:], "aac"), name=name)

    def late(self, name, seconds):
        """A video whose sound, the English clip, starts `seconds` after the picture."""
        return self.made(
            "-f", "lavfi", "-i", "color=c=black:s=64x64:r=25:d=14", "-itsoffset", seconds, "-i", FIXTURES / "english.ogg",
            "-map", 0, "-map", 1, "-c:v", "mpeg2video" if name.endswith("mpg") else "mpeg4",
            "-c:a", "mp2" if name.endswith("mpg") else "aac", name=name)

    def sound(self, path, start, seconds):
        _, clock, kind, track = transcribe.probe(str(path))
        return transcribe.read_sound(str(path), start, seconds, kind, transcribe.held(str(path), clock, kind, track))

    def found_at(self, path, start=0, after=0):
        """Where in the file the clip is heard, by its sound: after `after` seconds of the part from `start`."""
        audio, damaged = self.sound(path, start, 120)
        self.assertFalse(damaged)
        clip, _ = self.sound(FIXTURES / "english.ogg", 0, 10)
        part = audio[int(after * transcribe.RATE):]
        size = len(part) + len(clip)
        match = np.fft.irfft(np.fft.rfft(part, size) * np.conj(np.fft.rfft(clip, size)), size)[: len(part)]
        return start + after + match.argmax() / transcribe.RATE, start + len(audio) / transcribe.RATE

    def test_times_hold_after_a_gap(self):
        for name in ("a.mka", "a.mp4", "a.mkv", "a.ts", "a.mpg"):
            for gap in (0.05, 0.5, 2, 30, 90):
                with self.subTest(name=name, gap=gap):
                    path = self.gapped(name, gap)
                    second = self.CLIP_S + gap
                    at, end = self.found_at(path, after=second - 0.5)
                    self.assertAlmostEqual(at, second, delta=0.15)
                    self.assertAlmostEqual(end, second + self.CLIP_S, delta=0.3)
                    for start in (self.CLIP_S + gap / 2, 1):
                        self.assertAlmostEqual(self.found_at(path, start, max(0, second - 0.5 - start))[0], second, delta=0.15)

    def test_times_hold_when_the_sound_starts_late(self):
        for name in ("a.mp4", "a.mkv", "a.ts", "a.mpg"):
            for seconds in (0.05, 2, 8):
                with self.subTest(name=name, seconds=seconds):
                    path = self.late(name, seconds)
                    self.assertAlmostEqual(self.found_at(path)[0], seconds, delta=0.15)
                    if seconds > 1:
                        self.assertAlmostEqual(self.found_at(path, seconds - 1)[0], seconds, delta=0.15)

    def test_a_gap_hides_nothing_after_it(self):
        for name in ("a.mka", "a.mp4", "a.ts"):
            with self.subTest(name=name):
                path = self.gapped(name, 60)
                refused = self.refusal(path, max_seconds=15)
                self.assertEqual(refused["code"], "too_long")
                # Each part ends at the limit here, and the quiet ones say where the next starts.
                start, times, quiet = 0, [], 0
                while start is not None:
                    try:
                        got = transcribe.transcribe(str(path), start=start, max_seconds=15, language="en")
                        times += [x["start"] for x in got["segments"] if "dinosaurs" in x["text"].lower()]
                        start = got["next_start_seconds"]
                    except transcribe.Refusal as e:
                        self.assertEqual(e.body["error"]["code"], "no_speech")
                        quiet, start = quiet + 1, e.body["error"]["next_start_seconds"]
                self.assertEqual(len(times), 2)
                self.assertAlmostEqual(times[1] - times[0], self.CLIP_S + 60, delta=0.5)
                self.assertGreaterEqual(quiet, 2)

    def test_past_the_sound_of_a_video_is_silence_not_the_end(self):
        self.assertEqual(self.refusal(self.late("a.mp4", 0), start=9), {"code": "no_speech", "checked_seconds": 0})

    def test_a_reader_that_stops_halfway_is_said_or_fails(self):
        real = transcribe._tool

        def ends_with(code, part=1):
            def tool(args, **kw):
                done = real(args, **kw)
                if args[0] == "ffmpeg":
                    done.returncode, done.stdout = code, done.stdout[: int(len(done.stdout) * part) // 4 * 4]
                return done
            return tool

        try:
            transcribe._tool = ends_with(69)
            got = transcribe.transcribe(str(FIXTURES / "english.ogg"), language="en")
            self.assertEqual(got["notes"], ["partly_unreadable"])
            # Without a word about it, which ffmpeg does too.
            transcribe._tool = ends_with(0, 0.5)
            self.assertEqual(self.refusal(FIXTURES / "english.ogg"), {"code": "not_whole"})
        finally:
            transcribe._tool = real
        was, transcribe._limits = transcribe._limits, lambda: signal.setitimer(signal.ITIMER_REAL, 0.001)
        try:
            self.assertEqual(self.refusal(FIXTURES / "english.ogg")["code"], "failed")
        finally:
            transcribe._limits = was

    # Ways of writing the same sound: what the file is called, and how ffmpeg is told to make it.
    KINDS = {
        "opus.ogg": ["-c:a", "libopus"], "vorbis.ogg": ["-c:a", "libvorbis", "-ar", 48000],
        "opus.webm": ["-c:a", "libopus"], "vorbis.webm": ["-c:a", "libvorbis", "-ar", 48000],
        "a.mka": ["-c:a", "flac"], "a.flac": [], "a.mp3": [], "bare.mp3": ["-write_xing", 0, "-id3v2_version", 0],
        "a.aac": [], "a.ac3": [], "a.ts": ["-c:a", "aac"], "a.mpg": ["-c:a", "mp2", "-ar", 48000],
        "live.mp4": ["-c:a", "aac", "-movflags", "frag_keyframe+empty_moov"],
        "a.m4a": [], "a.wav": [], "a.w64": [], "a.aiff": [], "a.caf": [], "a.wma": [],
    }
    # Of these ffmpeg reads the first recording and passes over the others, or loses a part of it.
    NOT_JOINED = {"a.flac", "live.mp4", "a.m4a", "a.wav", "a.w64", "a.aiff", "a.caf", "a.wma"}

    def clips(self, kind, n):
        """The English clip n times, as one healthy file."""
        size = int(self.CLIP_S * transcribe.RATE)
        again = f"aresample={transcribe.RATE},apad=whole_len={size},atrim=end_sample={size},aloop={n - 1}:{size}"
        return self.made("-i", FIXTURES / "english.ogg", "-af", again, *self.KINDS[kind], name=kind)

    def joined(self, *paths):
        path = paths[0].with_name("joined-" + paths[0].name)
        path.write_bytes(b"".join(p.read_bytes() for p in paths))
        return path

    def test_recordings_put_after_each_other_are_read_whole_or_refused(self):
        for kind in self.KINDS:
            with self.subTest(kind=kind):
                short, long = self.clips(kind, 2), self.clips(kind, 5)
                # A healthy file is never refused, and gives all its sound from any place.
                for start in (0, 7.5):
                    self.assertAlmostEqual(len(self.sound(long, start, 60)[0]) / transcribe.RATE, 21.6 - start, delta=0.5)
                for parts in ((short, long), (long, short)):
                    both = self.joined(*parts)
                    if kind in self.NOT_JOINED:
                        self.assertEqual(self.refusal(both), {"code": "not_whole"})
                        continue
                    refused = self.refusal(both, max_seconds=15)
                    self.assertEqual(refused["code"], "too_long")
                    self.assertAlmostEqual(refused["total_seconds"], 30.2, delta=0.4)
                    for start in (5, 20.5):
                        self.assertAlmostEqual(
                            len(self.sound(both, start, 60)[0]) / transcribe.RATE, 30.2 - start, delta=0.4)
                    self.assertAlmostEqual(self.found_at(both, 20.5, 4)[0], 6 * self.CLIP_S, delta=0.3)

    def test_every_recording_of_a_joined_file_is_in_the_text(self):
        for kind in ("opus.ogg", "vorbis.webm"):
            with self.subTest(kind=kind):
                got = transcribe.transcribe(str(self.joined(self.clips(kind, 1), self.clips(kind, 2))), language="en")
                text = " ".join(s["text"] for s in got["segments"]).lower()
                self.assertEqual((text.count("dinosaurs"), got["next_start_seconds"], got["notes"]), (3, None, []))
                self.assertAlmostEqual(got["total_seconds"], 13, delta=0.3)

    def test_recordings_that_cannot_be_read_together_are_refused(self):
        clip = {kind: self.clips(kind, 2) for kind in ("opus.ogg", "vorbis.ogg", "opus.webm", "vorbis.webm")}
        clip["rate.webm"] = self.made("-i", clip["vorbis.ogg"], "-c:a", "libvorbis", "-ar", 44100, name="rate.webm")
        for parts in (["opus.ogg"] * 2, ["vorbis.webm", "rate.webm"], ["opus.webm"] * 3, ["opus.ogg", "vorbis.ogg"], ["vorbis.ogg", "opus.ogg"], ["opus.webm", "vorbis.webm"]):
            with self.subTest(parts=parts):
                self.assertEqual(self.refusal(self.joined(*(clip[p] for p in parts))), {"code": "not_whole"})

    def test_a_jump_that_lands_elsewhere_is_made_good(self):
        # ffmpeg writes these with a false number of bytes per second, and then jumps by it.
        path = self.made("-i", FIXTURES / "english.ogg", "-af", "adelay=30000", "-ac", 2, "-ar", 8000, "-c:a", "adpcm_ms", name="a.wav")
        self.assertAlmostEqual(self.found_at(path, 20.5)[0], 30, delta=0.15)

    def test_joined_mp3_files_with_pictures_are_read_whole(self):
        art = self.made("-f", "lavfi", "-i", "testsrc=s=900x900", "-frames:v", 1, name="art.png")
        one = self.made("-i", FIXTURES / "english.ogg", "-i", art, "-map", 0, "-map", 1, "-c:v", "copy",
                        "-disposition:v", "attached_pic", "-write_id3v1", 1, "-metadata", "title=x", name="a.mp3")
        self.assertAlmostEqual(len(self.sound(self.joined(one, one, one), 0, 60)[0]) / transcribe.RATE, 13, delta=0.3)

    def test_a_damaged_middle_is_refused(self):
        for kind in ("opus.ogg", "opus.webm", "a.mka", "a.flac", "a.mp3", "a.aac", "a.m4a"):
            with self.subTest(kind=kind):
                path = self.clips(kind, 5)
                data = path.read_bytes()
                a, b = len(data) * 2 // 5, len(data) * 3 // 5
                path.write_bytes(data[:a] + bytes(b - a) + data[b:])
                self.assertEqual(self.refusal(path), {"code": "not_whole"})

    def test_the_length_given_is_never_under_what_was_read(self):
        # ffprobe guesses the length of raw AAC from its first seconds, here far too low.
        loud = self.made("-f", "lavfi", "-i", "anoisesrc=r=48000:d=10", "-b:a", "256k", name="loud.aac")
        quiet = self.made("-i", FIXTURES / "english.ogg", "-af", "apad=whole_dur=30", "-ar", 48000, name="quiet.aac")
        got = transcribe.transcribe(str(self.joined(loud, quiet)), start=8, max_seconds=15, language="en")
        self.assertAlmostEqual(got["total_seconds"], 40, delta=0.3)
        self.assertGreater(got["total_seconds"], got["next_start_seconds"])

    def test_a_cut_off_file_says_so(self):
        whole = self.made("-stream_loop", 9, "-i", FIXTURES / "english.ogg")
        cut = whole.with_name("cut.flac")
        cut.write_bytes(whole.read_bytes()[: whole.stat().st_size // 2])
        got = transcribe.transcribe(str(cut), language="en")
        self.assertEqual(got["notes"], ["file_ends_early"])


def tearDownModule():
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
