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
while reading, 3.1 to 4.0 GB when someone speaks for 15 minutes without a pause (five runs), and 21 MB idle, because
each file is read in a process that ends.

## What we learned

- One piece spread over four cores used 3.3 times the processor time of four pieces side by side on
  one core each, for the same text.
- Parakeet writes Norwegian down as something like Swedish, with high certainty. The language is
  therefore checked first with Whisper base (MIT), which told Norwegian from Swedish in 10 of 10 clips.
  Whisper tiny took 7 of 10 for Swedish.
- The language check is not sure on short clips. On 18 clips per language (FLEURS, about ten seconds each) it named
  another language for 35 of 432 clips in 24 languages, and for 5 of 144 when three clips were taken together. It never
  recognises Maltese, which it takes for Arabic. So a language the caller names is overruled only when the check is at least 50%
  sure of one that is not read: 1 of 450 clips and none of 150 files of three would be refused wrongly, and 16 of 18 Norwegian
  clips are refused. Below that the caller gets a note if the check put another language first; 3 of 18 Norwegian clips named as Swedish were read without one. Of the relatives tried, Welsh and Catalan are refused about half the time
  or more; Icelandic, Afrikaans, Galician, Bosnian, Serbian, Macedonian and Belarusian mostly are not.
- A file can hold no sound for a while (a paused recording, a video whose sound starts late). ffmpeg then hands over less sound
  than the time that passed, so silence is put in its place. In MPEG TS and PS files ffmpeg's own jump to a time was 1.4 to
  3.4 seconds off; those kinds are no longer read.
- ffmpeg passes over damaged places, and over some of several recordings put in one file, without a word: of two joined Ogg
  files the service once read only the first and called the file finished. Checks made for one format after the other kept missing
  the next one, so only six kinds of file are read now (MP3, MP4/M4A/MOV, WAV, Ogg, WebM/MKV, FLAC), and in each every byte must
  have a place. `apps/speech/README.md` says how each is proven, and what no check can see.
- The int8 copy of the language check gave different certainty on different processors: 52 to 64% for one Norwegian clip,
  on either side of the limit. It now runs in float32, which gave the same figures on three kinds of processor.
- Silence, noise, tones and three pieces of instrumental music gave no text: a voice detector
  (Silero, MIT) decides what is speech before any model hears it.

## Cost

Railway charges $20 a month per processor and $10 per GB of memory, by use. An hour of audio is 380 to 850
processor seconds: $0.003 to $0.007, and $0.001 to $0.003 for memory. Idle, the service costs about $0.21
a month. A full call costs us at most $0.003.

A graphics server at RunPod is $0.27 an hour at the lowest (RTX A5000), about $197 a month if always on,
or $0.58 an hour and up when started per file. An ordinary processor is cheaper at any load seen here.

## What others charge

OpenAI $0.003 to $0.006 a minute, AssemblyAI about $0.0025, Deepgram about $0.0043. Tools sold per call to agents
take $0.05 for 10 minutes, $0.10 per call, or $0.003 to $0.005 a minute with a minimum. €0.05 for up to 15 minutes is
€0.0033 a minute on a full call.
