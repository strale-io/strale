---
doc_type: research
type: vendor
topic: speech-to-text-own-service
question: Which openly licensed speech model on an ordinary processor is good enough for a paid transcription tool, what does an hour of audio cost to read, and what should a call cost?
date: "2027-01-01"
status: current
sources:
  - docs/research/2026-10-29-transcription-and-bulk-ocr-vendors.md
  - docs/strategy/2026-12-21-founder-approvals.md
  - https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3
  - https://huggingface.co/KBLab/kb-whisper-small
  - https://huggingface.co/Systran/faster-whisper-base
  - https://huggingface.co/openai/whisper-large-v3-turbo
  - https://huggingface.co/datasets/google/fleurs
  - https://docs.railway.com/reference/pricing/plans
  - https://www.runpod.io/pricing
  - https://developers.openai.com/api/docs/pricing
  - https://www.assemblyai.com/blog/speech-to-text-api-pricing
  - https://deepgram.com/learn/speech-to-text-api-pricing-breakdown-2025
---

# Speech to text on our own service

## Answer

Parakeet TDT 0.6B v3 (NVIDIA, CC BY 4.0) for 24 languages and KB-Whisper small (National Library
of Sweden, Apache-2.0) for Swedish, on an ordinary processor. An hour of audio costs under one US
cent to read. A graphics server is not needed. Suggested price: €0.05 per call of up to 15 minutes.

## Measured

Clips from the FLEURS test files (Google, CC BY 4.0), 40 per language and row, 6 to 10 minutes of
sound; Whisper turbo on 25. One thread on a Xeon at 2.3 GHz. The machine was shared and busy, so speed is given in
processor seconds per second of sound. "Phone" is the same clip at telephone quality with noise.

| Model | Sound | English, words wrong | Swedish | German | Processor s per s | Memory |
|---|---|---|---|---|---|---|
| Parakeet, int8 | clean | 5.0% | 19.9% | 5.3% | 0.15 to 0.17 | 1.0 to 1.7 GB |
| Parakeet, int8 | phone | 6.5% | 21.6% | not measured | 0.15 to 0.16 | 1.0 GB |
| KB-Whisper small, int8 | clean | | 9.4% | | 0.37 | 0.7 GB |
| KB-Whisper small, int8 | phone | | 12.6% | | 0.35 | 0.7 GB |
| Whisper large-v3-turbo, int8 | clean | 5.9% | not finished (9.8% in October) | not measured | 1.48 | 1.0 GB |

The clips are read-aloud sentences. Meetings and calls with several people will have more mistakes;
that was not measured. The other languages were not measured either: NVIDIA's own figures on the same test
run from 3% (Italian) to 24% (Slovenian).

The whole service, on files of exactly 15 minutes: English 105 processor seconds and 48 s on the
clock, German 95 and 55 s, Swedish 213 and 144 s, on four shared cores. Memory: about 1.5 GB
while reading and 21 MB idle, because each file is read in a process that ends.

## What we learned

- One piece spread over four cores used 3.3 times the processor time of four pieces side by side on
  one core each, for the same text.
- Parakeet writes Norwegian down as something like Swedish, with high certainty. The language is
  therefore checked first with Whisper base (MIT), which told Norwegian from Swedish in 10 of 10 clips.
  Whisper tiny took 7 of 10 for Swedish.
- Silence, noise, tones and three pieces of instrumental music gave no text: a voice detector
  (Silero, MIT) decides what is speech before any model hears it.

## Cost

Railway charges $20 a month per processor and $10 per GB of memory, by use. An hour of audio is 380 to 850
processor seconds: $0.003 to $0.007, and about $0.001 for memory. Idle, the service costs about $0.21
a month. A full call costs us at most $0.002.

A graphics server at RunPod is $0.27 an hour at the lowest (RTX A5000), about $197 a month if always on,
or $0.58 an hour and up when started per file. An ordinary processor is cheaper at any load seen here.

## What others charge

OpenAI $0.003 to $0.006 a minute, AssemblyAI about $0.0025, Deepgram about $0.0043. Tools sold per call to agents
take $0.05 for 10 minutes, $0.10 per call, or $0.003 to $0.005 a minute with a minimum. €0.05 for up to 15 minutes is
€0.0033 a minute on a full call.
