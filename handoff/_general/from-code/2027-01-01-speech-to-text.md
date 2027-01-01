Intent: build `speech-to-text`, approved in principle on 21 December: an audio or video file the caller supplies, turned into text with times by Strale's own service. Hidden and not on sale.

# Speech to text (1 January 2027)

- `apps/speech` is a service of its own (Python, no public address, shared secret). **It is not deployed.** Without `SPEECH_SERVICE_URL` and `SPEECH_SERVICE_SECRET` the tool answers that its service is not running and charges nothing.
- Measurements, licences and cost: `docs/research/2027-01-01-speech-to-text-own-service.md`.
- It runs as a job (202 and a poll), as `document-ocr` does, because a full file takes longer than the 30-second limit. Jobs are not sold over x402.
- One fixed price per call of up to 15 minutes. A longer file is refused free, with the number of calls it takes; the caller then reads it in parts with `start_seconds`.
- A job's stored error keeps no separate `fix`, so the way out of a refusal has to be in the message itself.
- An inline file is never stored: the record holds its SHA-256, so a reused `Idempotency-Key` with another file is still a conflict.

## Left, in this order

1. The founder: the running service and its cost, launching a tool that fetches a caller's file, the personal-data label, the price.
2. Create the Railway service from `apps/speech` (same region as the API, at least 2.5 GB memory, no public address), set the secret on both services.
3. Onboard it hidden, and time a full 15-minute file in English and Swedish on Railway before it goes on sale.
