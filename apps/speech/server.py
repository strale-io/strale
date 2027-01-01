"""The speech service: POST a file, get its text back. Reached over the private network only.

One file is read at a time and one more may wait; a third is told to come back.
The file is written to a folder of its own, read by a child process
(transcribe.py) and deleted before the answer is sent. Logs hold sizes, times
and outcomes, never an address, a file name or a word of what was said.
"""
import errno
import hmac
import http.server
import json
import pathlib
import pwd
import resource
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from os import geteuid, getenv, killpg

MAX_BYTES = 100 * 1024 * 1024
MAX_SECONDS = 900
MAX_WAITING = 1
READ_TIMEOUT_S = 60
# A refused sender is read for this long first. Answering while the file still
# comes in resets the connection, and the sender sees a break, not the reason.
DRAIN_S = 5
# A file that took longer than this to arrive is what left its reading short of time.
SLOW_LINK_S = 30
WORK = pathlib.Path(getenv("SPEECH_WORK", "/tmp/speech"))
CHILD_USER = "speech"
HERE = pathlib.Path(__file__).resolve().parent

reading = threading.Lock()
admitted = threading.BoundedSemaphore(1 + MAX_WAITING)
# Files being received. Counted apart, so a slow sender never holds up the reading.
receiving = threading.BoundedSemaphore(6)


def read_secret():
    s = getenv("SPEECH_SERVICE_SECRET", "").strip()
    if len(s) < 32:
        sys.exit("SPEECH_SERVICE_SECRET must be at least 32 characters")
    return s.encode()


def child_user():
    """The unprivileged user the file is read as, when the service itself is root.

    The child reads a stranger's file with ffmpeg. As another user it cannot
    read the service's own memory or settings, where the secret is. Without
    that user the service does not start.
    """
    if geteuid() != 0:
        return {}
    try:
        u = pwd.getpwnam(CHILD_USER)
    except KeyError:
        sys.exit(f"the user '{CHILD_USER}' is missing; files may not be read as root")
    return {"user": u.pw_uid, "group": u.pw_gid, "extra_groups": []}


def child_limits():
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))


def child_settings():
    """Only what the child needs: never the secret."""
    return {
        "PATH": getenv("PATH", "/usr/bin:/bin"),
        "SPEECH_MODELS": getenv("SPEECH_MODELS", "/models"),
        "SPEECH_THREADS": getenv("SPEECH_THREADS", "4"),
        "HF_HUB_OFFLINE": "1",
    }


def run_child(path, options, seconds):
    child = subprocess.Popen(
        [sys.executable, "-I", str(HERE / "transcribe.py"), str(path), json.dumps(options)],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=child_settings(),
        start_new_session=True, preexec_fn=child_limits, **child_user())
    try:
        out, err = child.communicate(timeout=seconds)
    except subprocess.TimeoutExpired:
        killpg(child.pid, signal.SIGKILL)
        child.communicate()
        return 504, {"error": {"code": "out_of_time"}}
    if child.returncode != 0:
        # An error's text could quote the file, so only its type is logged.
        last = (err.decode(errors="replace").strip().splitlines() or [""])[-1]
        log("child_failed", exit=child.returncode, type=last.split(":")[0][:80])
        return 500, {"error": {"code": "failed"}}
    body = json.loads(out)
    return (422 if "error" in body else 200), body


def log(event, **facts):
    print(json.dumps({"event": event, **facts}), flush=True)


class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    timeout = READ_TIMEOUT_S

    def log_message(self, *args):
        pass

    def answer(self, status, body):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True

    def refuse(self, status, code):
        self.answer(status, {"error": {"code": code}})

    def allowed(self):
        given = self.headers.get("Authorization", "").encode()
        return hmac.compare_digest(given, b"Bearer " + self.server.secret)

    def blocks_of(self, size):
        while size > 0:
            block = self.rfile.read(min(size, 1 << 16))
            if not block:
                raise ConnectionError("the body ended early")
            size -= len(block)
            yield block

    def body_blocks(self):
        """The request body, sent in chunks or with a length."""
        if "chunked" not in self.headers.get("Transfer-Encoding", "").lower():
            yield from self.blocks_of(int(self.headers.get("Content-Length", "0")))
            return
        while size := int(self.rfile.readline(64).split(b";")[0], 16):
            yield from self.blocks_of(size)
            self.rfile.readline(8)
        while self.rfile.readline(1024).strip():
            pass

    def drain(self):
        """Reads on for a moment, keeping nothing, so the sender gets the answer that follows."""
        until = time.monotonic() + DRAIN_S
        self.connection.settimeout(DRAIN_S)
        try:
            for _ in self.body_blocks():
                if time.monotonic() > until:
                    return
        except (OSError, ValueError):
            pass

    def read_in_turn(self, path, options, deadline, arrival_s):
        busy = 429, {"error": {"code": "busy"}}
        if not admitted.acquire(blocking=False):
            return busy
        try:
            queued = time.monotonic()
            if not reading.acquire(timeout=max(0.0, deadline - queued)):
                return busy
            try:
                waited_s = time.monotonic() - queued
                status, body = run_child(path, options, max(1.0, deadline - time.monotonic()))
                if status == 504 and waited_s > 1:
                    return busy  # the time went to the file before this one
                if status == 504 and arrival_s > SLOW_LINK_S:
                    return 504, {"error": {"code": "slow_link"}}
                return status, body
            finally:
                reading.release()
        finally:
            admitted.release()

    def do_GET(self):
        if self.path == "/health":
            return self.answer(200, {"ok": True})
        if not self.allowed():
            return self.refuse(401, "unauthorised")
        if self.path == "/ready":
            return self.answer(200, {"free": admitted._value > 0 and receiving._value > 0})
        return self.refuse(404, "not_found")

    def do_POST(self):
        began = time.monotonic()
        url = urllib.parse.urlsplit(self.path)
        if not self.allowed():
            return self.refuse(401, "unauthorised")
        if url.path != "/transcribe":
            return self.refuse(404, "not_found")
        try:
            query = dict(urllib.parse.parse_qsl(url.query))
            deadline = began + min(280.0, float(query.get("budget_seconds", "240")))
            options = {"max_seconds": MAX_SECONDS}
            if "start" in query:
                options["start"] = max(0.0, float(query["start"]))
            if query.get("language"):
                options["language"] = query["language"][:5]
        except ValueError:
            return self.refuse(400, "bad_request")
        if not receiving.acquire(blocking=False):
            self.drain()
            return self.refuse(429, "busy")
        size, folder = 0, None
        status, body = 500, {"error": {"code": "failed"}}
        try:
            folder = pathlib.Path(tempfile.mkdtemp(dir=WORK))
            folder.chmod(0o711)
            path = folder / "file"
            with open(path, "wb") as f:
                for block in self.body_blocks():
                    size += len(block)
                    if size > MAX_BYTES:
                        break
                    f.write(block)
            path.chmod(0o444)
            if size > MAX_BYTES:
                status, body = 413, {"error": {"code": "too_large"}}
            else:
                status, body = self.read_in_turn(path, options, deadline, time.monotonic() - began)
        except (OSError, ValueError) as e:
            log("request_failed", type=type(e).__name__)
        finally:
            if folder:
                shutil.rmtree(folder, ignore_errors=True)
            receiving.release()
        log("file", status=status, code=body.get("error", {}).get("code"), bytes=size,
            sound_seconds=body.get("covered_seconds"), took_seconds=round(time.monotonic() - began, 1))
        try:
            self.answer(status, body)
        except OSError:
            log("answer_not_sent")


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True


class Server6(Server):
    """Railway's private network is IPv6; this takes IPv4 too."""

    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


def listen(port):
    try:
        return Server6(("::", port), Handler)
    except OSError as e:
        if e.errno != errno.EAFNOSUPPORT:
            raise
        return Server(("0.0.0.0", port), Handler)  # a machine without IPv6


def make_server(port):
    secret = read_secret()
    child_user()
    # A file left by a crash is deleted before anything new is taken in.
    shutil.rmtree(WORK, ignore_errors=True)
    WORK.mkdir(parents=True)
    WORK.chmod(0o711)
    server = listen(port)
    server.secret = secret
    return server


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    running = make_server(int(getenv("PORT", "8090")))
    log("started", port=running.server_address[1])
    running.serve_forever()
