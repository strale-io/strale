"""Download the models named in models.json and check every file against its recorded sha256.

Run while the image is built: python fetch_models.py <folder>. The running
service downloads nothing.
"""
import hashlib
import json
import pathlib
import sys
import time
import urllib.request


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while block := f.read(1 << 20):
            h.update(block)
    return h.hexdigest()


def fetch(url, path, want):
    if path.exists() and sha256(path) == want:
        return
    for attempt in range(6):
        try:
            with urllib.request.urlopen(url, timeout=60) as r, open(path, "wb") as f:
                while block := r.read(1 << 20):
                    f.write(block)
            break
        except OSError as e:
            if attempt == 5:
                raise
            print(f"{path.name}: {e}; trying again", flush=True)
            time.sleep(10 * (attempt + 1))
    got = sha256(path)
    if got != want:
        path.unlink()
        sys.exit(f"{path.name}: sha256 is {got}, expected {want}")


if __name__ == "__main__":
    target = pathlib.Path(sys.argv[1])
    listed = json.loads(pathlib.Path(__file__).with_name("models.json").read_text())
    for folder, group in listed.items():
        (target / folder).mkdir(parents=True, exist_ok=True)
        for name, digest in group["files"].items():
            fetch(group["from"] + name, target / folder / name, digest)
            print(f"ok {folder}/{name}", flush=True)
