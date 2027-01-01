Intent: build `speech-to-text`, approved in principle on 21 December: an audio or video file the caller supplies, turned into text with times by Strale's own service. Hidden and not on sale.

# Speech to text (1 January 2027)

- `apps/speech` is a service of its own (Python, no public address, shared secret). **It is not deployed.** Without `SPEECH_SERVICE_URL` and `SPEECH_SERVICE_SECRET` the tool answers that its service is not running and charges nothing.
- Measurements, licences and cost: `docs/research/2027-01-01-speech-to-text-own-service.md`.
- It runs as a job (202 and a poll), as `document-ocr` does, because a full file takes longer than the 30-second limit. Jobs are not sold over x402.
- One fixed price per call of up to 15 minutes. A longer file is refused free, with the number of calls it takes; the caller then reads it in parts with `start_seconds`.
- A job's stored error keeps no separate `fix`, so the way out of a refusal has to be in the message itself.
- An inline file is never stored: the record holds its SHA-256, so a reused `Idempotency-Key` with another file is still a conflict.

- A link is stored without its query part, which in a signed link is the key to the file. The text is stored for 90 days like any output.
- One file at a time per account (counted in the API process), so slow links from one caller cannot fill the service. "Busy" never counts against the tool.
- The language is checked also when the caller names one; `transcribe.py` and the research note hold the measured thresholds.
- Only kinds of file whose sound can be proven whole are read: MP3, M4A/MP4/MOV, WAV, FLAC, Ogg and WebM/MKV. `apps/speech/whole.py` gives every byte a place; a byte without one, or another kind of file, is refused free. Joined MP3 files of one sampling rate are read as one, other joined files are refused. One rule for every kind then adds up the seconds without sound at the start, in the middle and at the end, and a note names them above 0.7 seconds (`unheard` in `transcribe.py`); do not go back to checks per kind. `test_whole.py` makes the damage by chance from a seed; use it, not invented cases, when a kind is added.
- A broken connection is "busy" only while the file is still being sent. After that it counts against the tool, so a service that runs out of memory on every file is found out.
- **The promotion job cannot list it by itself.** It has no vendor-terms record and is not in `APPROVED_CALLER_PAGE_TOOLS` (`apps/api/src/lib/vendor-terms.ts`), so `evaluatePromotion` holds it, tests green or not. The founder's yes is what adds it there; do not add it before.

## Left, in this order

1. The founder: the running service and its cost, launching a tool that fetches a caller's file, the personal-data label, the price.
2. Create the Railway service from `apps/speech` (same region as the API, at least 6 GB memory, no public address), set the secret on both services.
3. Onboard it hidden (after the yes, add it to `APPROVED_CALLER_PAGE_TOOLS` with its date), and time a full 15-minute file in English and Swedish on Railway before it goes on sale.
