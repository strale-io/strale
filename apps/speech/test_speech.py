"""Tests for the speech service: python -m unittest test_speech (from this folder).

The tests that read sound need the models and ffmpeg: set SPEECH_MODELS. They
are skipped without them and run in the image, where nothing may be skipped
(SPEECH_TESTS_REQUIRE_MODELS=1).
"""
import http.client
import json
import os
import pathlib
import shutil
import tempfile
import threading
import time
import unittest

WORK = tempfile.mkdtemp()
os.environ["SPEECH_WORK"] = WORK + "/work"
os.environ["SPEECH_SERVICE_SECRET"] = SECRET = "t" * 40

import server
import transcribe

FIXTURES = pathlib.Path(__file__).resolve().parent / "fixtures"
MODELS = pathlib.Path(transcribe.MODELS, "main", "encoder.int8.onnx").exists() and shutil.which("ffmpeg")
if os.environ.get("SPEECH_TESTS_REQUIRE_MODELS") and not MODELS:
    raise SystemExit("the models or ffmpeg are missing")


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
