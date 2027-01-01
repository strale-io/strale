"""Tests for the speech service: python -m unittest test_speech (from this folder).
Whether a file is read whole, or refused, is tested in test_whole.py.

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
import sys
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
        self.assertEqual(self.refused("sv", "no", 0.5)["heard"], "no")

    def test_a_mismatch_that_may_be_the_checks_own_is_a_note(self):
        self.assertEqual(transcribe.check_language("sv", "no", 0.45), ("sv", True))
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
        self.assertEqual((h.total, h.sound, h.between(1.5, 5.5)), (6, 3, 1))
        self.assertEqual(h.marks(1.98, 4).tolist(), [True, True, False, False])

    def test_a_clock_that_starts_again_is_seen(self):
        self.assertEqual(self.held([0, 1, 2], [1] * 3).back, 0)
        self.assertEqual(self.held([0, 1, 2, 0, 1], [1] * 5).back, 3)

    def test_packets_without_times_or_lengths(self):
        none = float("nan")
        h = self.held([0, none, none, 10, none], [1, 1, none, 1, 1])
        self.assertEqual((h.at.tolist(), h.sound), ([0, 1, 2, 10, 11], 5))

    def test_lengths_rounded_to_milliseconds_leave_no_holes(self):
        h = self.held([0, 0.0213, 0.0427], [0.021] * 3)
        self.assertAlmostEqual(h.sound, h.total, places=6)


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

    def test_the_check_is_as_sure_on_every_processor(self):
        # One that differs refuses a file on one machine and sells it on the next.
        audio = transcribe._tool(["ffmpeg", "-nostdin", "-v", "error", "-i", str(FIXTURES / "norwegian.ogg"), "-ac", "1",
                                  "-ar", "16000", "-f", "f32le", "-"], stdout=subprocess.PIPE, check=True).stdout
        code = ("import sys, numpy as np, transcribe as t; a = np.frombuffer(sys.stdin.buffer.read(), np.float32);"
                "print(*t.spoken_language(a, [(0, len(a))]))")
        found = []
        for kind in ({"CT2_FORCE_CPU_ISA": "GENERIC"}, {}):  # {}: the best this machine has.
            heard, sure = subprocess.run([sys.executable, "-c", code], input=audio, stdout=subprocess.PIPE, check=True,
                                         cwd=pathlib.Path(__file__).parent, env={"SPEECH_MODELS": transcribe.MODELS, **kind}).stdout.split()
            self.assertEqual(heard, b"no")
            found.append(float(sure))
        self.assertAlmostEqual(*found, delta=0.001)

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
        self.assertEqual(self.refusal(__file__)["code"], "format")
        empty = pathlib.Path(WORK, "empty")
        empty.write_bytes(b"")
        self.assertEqual(self.refusal(empty)["code"], "format")
        empty.write_bytes(b"\0\0\0\x10ftypM4A " + bytes(100))
        self.assertEqual(self.refusal(empty)["code"], "unreadable")

    def test_a_playlist_cannot_reach_other_files(self):
        p = pathlib.Path(tempfile.mkdtemp(dir=WORK))
        english = FIXTURES / "english.ogg"
        (p / "a.m3u8").write_text(f"#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:4,\n{english}\n#EXT-X-ENDLIST\n")
        (p / "a.txt").write_text(f"ffconcat version 1.0\nfile '{english}'\n")
        for f in p.iterdir():
            self.assertEqual(self.refusal(f)["code"], "format")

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
            "-c:a", "libopus" if name in ("a.mka", "a.webm") else "aac", name=name)

    def late(self, name, seconds):
        """A video whose sound, the English clip, starts `seconds` after the picture."""
        return self.made(
            "-f", "lavfi", "-i", "color=c=black:s=64x64:r=25:d=14", "-itsoffset", seconds, "-i", FIXTURES / "english.ogg",
            "-map", 0, "-map", 1, "-c:v", "mpeg4", "-c:a", "aac", name=name)

    def sound(self, path, start, seconds):
        walk, info, holds, kind = transcribe.proven(str(path))
        return transcribe.read_sound(str(path), start, seconds, kind, walk, holds, info)

    def no_sound_at(self, path, start=0):
        """Seconds of the file, from `start`, for which it holds no sound."""
        audio, real, _ = self.sound(path, start, 120)
        self.assertEqual(len(real), len(audio))
        self.assertFalse(audio[~real].any())
        return [(start + a / transcribe.RATE, start + b / transcribe.RATE) for a, b in transcribe.runs(~real)]

    def found_at(self, path, start=0, after=0):
        """Where in the file the clip is heard, by its sound: after `after` seconds of the part from `start`."""
        audio, _, clean = self.sound(path, start, 120)
        self.assertTrue(clean)
        clip, _, _ = self.sound(FIXTURES / "english.ogg", 0, 10)
        part = audio[int(after * transcribe.RATE):]
        size = len(part) + len(clip)
        match = np.fft.irfft(np.fft.rfft(part, size) * np.conj(np.fft.rfft(clip, size)), size)[: len(part)]
        return start + after + match.argmax() / transcribe.RATE, start + len(audio) / transcribe.RATE

    def test_times_hold_after_a_gap(self):
        for name in ("a.mka", "a.webm", "a.mp4", "a.mkv", "a.mov"):
            for gap in (0.05, 0.5, 2, 30, 90):
                with self.subTest(name=name, gap=gap):
                    path = self.gapped(name, gap)
                    second = self.CLIP_S + gap
                    at, end = self.found_at(path, after=second - 0.5)
                    self.assertAlmostEqual(at, second, delta=0.15)
                    self.assertAlmostEqual(end, second + self.CLIP_S, delta=0.3)
                    for start in (0, 1, self.CLIP_S + gap / 2):
                        silent = self.no_sound_at(path, start)
                        if gap < 0.1:
                            # ffmpeg fills gaps under 0.1 s when they add up to that, so a little later: the length holds, not the place.
                            self.assertLess(sum(b - a for a, b in silent), gap + 0.1)
                        else:
                            np.testing.assert_allclose(silent, [(max(start, self.CLIP_S), second)], atol=0.1)
                    for start in (self.CLIP_S + gap / 2, 1):
                        self.assertAlmostEqual(self.found_at(path, start, max(0, second - 0.5 - start))[0], second, delta=0.15)

    def test_times_hold_when_the_sound_starts_late(self):
        for name in ("a.mp4", "a.mkv", "a.mov"):
            for seconds in (0.05, 2, 8):
                with self.subTest(name=name, seconds=seconds):
                    path = self.late(name, seconds)
                    self.assertAlmostEqual(self.found_at(path)[0], seconds, delta=0.15)
                    np.testing.assert_allclose(self.no_sound_at(path), [(0, seconds)], atol=0.1)
                    if seconds > 1:
                        self.assertAlmostEqual(self.found_at(path, seconds - 1)[0], seconds, delta=0.15)

    def test_a_gap_hides_nothing_after_it(self):
        for name in ("a.mka", "a.mp4"):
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

    def test_what_is_missing_is_said_with_the_text(self):
        long = self.made("-stream_loop", 9, "-i", FIXTURES / "english.ogg", name="long.wav")
        cut = long.with_name("cut.wav")
        cut.write_bytes(long.read_bytes()[: long.stat().st_size // 4 * 2])
        got = transcribe.transcribe(str(cut), language="en")
        self.assertEqual(got["notes"], ["unheard"])
        self.assertAlmostEqual(got["unheard"]["unplaced"], 21.6, delta=0.3)
        # Muted to the sample: ffmpeg's volume filter mutes whole blocks, of another length in each version.
        data = bytearray(long.read_bytes())
        sound, per_s = data.index(b"data") + 8, int.from_bytes(data[28:32], "little")
        data[sound + 10 * per_s : sound + 20 * per_s] = bytes(10 * per_s)
        muted = long.with_name("muted.wav")
        muted.write_bytes(data)
        got = transcribe.transcribe(str(muted), language="en")
        self.assertEqual((got["notes"], got["unheard"]["places"], got["unheard"]["unplaced"]), (["unheard"], [[10, 20]], 0))

    def test_a_lost_beginning_is_said_with_the_text(self):
        """What a customer gets when a recording is saved from the middle: half the sentences, and a note that says so."""
        data = self.made("-stream_loop", 3, "-i", FIXTURES / "english.ogg", "-c:a", "libopus", "-cluster_time_limit", 1000, name="long.webm").read_bytes()
        first = at = data.index(b"\x1f\x43\xb6\x75")
        for _ in range(9):
            at = data.index(b"\x1f\x43\xb6\x75", at + 1)
        path = pathlib.Path(tempfile.mkdtemp(dir=WORK), "cut.webm")
        path.write_bytes(data[:first] + data[at:])
        got = transcribe.transcribe(str(path), language="en")
        self.assertLessEqual(len(got["segments"]), 3)
        self.assertEqual(got["notes"][0], "unheard")
        self.assertAlmostEqual(got["unheard"]["start"], 9, delta=0.5)

    def test_a_joined_podcast_is_in_the_text_whole(self):
        one = self.made("-i", FIXTURES / "english.ogg", name="one.mp3").read_bytes()
        path = pathlib.Path(tempfile.mkdtemp(dir=WORK), "three.mp3")
        path.write_bytes(one * 3)
        got = transcribe.transcribe(str(path), language="en")
        text = " ".join(s["text"] for s in got["segments"]).lower()
        self.assertEqual((text.count("dinosaurs"), got["next_start_seconds"], got["notes"]), (3, None, []))
        path = path.with_name("two.ogg")
        path.write_bytes((FIXTURES / "english.ogg").read_bytes() * 2)
        self.assertEqual(self.refusal(path), {"code": "not_whole"})


def tearDownModule():
    shutil.rmtree(WORK, ignore_errors=True)


if __name__ == "__main__":
    unittest.main()
