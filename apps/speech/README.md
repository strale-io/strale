# Speech service

Turns one audio or video file into text with times. The API tool `speech-to-text`
sends it the caller's file over Railway's private network. It is a service of its
own so that a long file can never slow the API. It is not deployed: a running
service is a monthly cost, which the founder decides.

- `server.py`: takes the file, one at a time, and deletes it when the answer is sent. One more file may wait and six may be on their way in; the next is told "busy". As root it starts only when the user `speech` exists, and reads files as that user.
- `transcribe.py`: reads one file in a process of its own, which ends with the file and gives its memory back. Idle, the service holds about 20 MB.
  Times follow the file's own clock: where the file holds no sound there is silence. The language is always checked, also when the caller names one.
- `whole.py`: shows from the file's bytes whether its sound is all there, because ffmpeg passes over damaged places, and over the later ones of several recordings in one file, without a word. Every byte must be sound or picture, or a part the format knows. See below.
- `fetch_models.py`, `models.json`: the models, pinned by commit and sha256, fetched when the image is built. Nothing is fetched at run time.

It writes no sound and no text to its logs, only sizes, times and outcomes. The API keeps the text and the address, without its query part, for 90 days as it does for every call.

## Which files are read, and how each is proven whole

Only these. A file of another kind is refused (`format`), a byte without a place too (`not_whole`). Both are free.

| Kind | Proof |
|---|---|
| MP3 | Each frame says how long it is, so the next begins exactly there; only tags and zeros may stand between or after them. The number of frames is compared with the count in the file, for each recording when several are joined (of one sampling rate). |
| MP4, M4A, MOV (AAC, ALAC) | The boxes fill the file, its tables give a place to every packet, and the packets fill the data. ffmpeg must list as many packets. In a file made of pieces, every piece that the list at its end names must be there, and pieces without a time of their own must be numbered without a gap. |
| WAV (PCM, float, A-law, µ-law) | The parts fill the file, and the sound is as long as its head says. Sound has no checksum here, so data that does not look like sound is searched for. |
| Ogg (Opus, Vorbis) | Checksum and number of every page, and one recording from first page to last. |
| WebM, MKV (Opus, Vorbis, AAC, MP3) | Every element ends where the one around it ends, one recording, as many packets as ffmpeg lists, and a length that fits. |
| FLAC | The MD5 sum in its head, over all the decoded sound. |

What is then decoded must be as long as the packets say. After that one rule holds for every kind (`unheard` in `transcribe.py`): each second from 0 to the
end the file gives must have sound. What is missing before the first sound, in every gap however short, in every silence of 0.7 seconds or more without any
noise at all, and after the last sound is added up. Above 0.7 seconds the caller is told how many seconds and where. (Gaps under 0.1 seconds count in the sum, but can be placed up to about a second late: ffmpeg fills them when they add up.) The reason is not known, so the note does not give one.
A file that stops in the middle of a part, does not say how long it should be, or has a clock that does not begin at 0 (a saved live stream) gets a note of its own.

What no check here can see:

- Less than about a second lost, or a piece cut out before the file was saved.
- In WAV, sound overwritten by other sound, or shifted by a byte for a while: WAV has no checksum.
- In MP3 and WAV without a length, a piece cut out at the edge of a frame. The note says so.

One file is read at a time, so a file made of millions of tiny parts could hold up the others. Finding the parts takes time in proportion to the size of the file, and is given up after
20 processor seconds (`WALK_S`), as a refusal.

To accept another kind, write a walk for it in `whole.py` and add it to `WAYS` in `test_whole.py`. That test joins, cuts, zeroes and
overwrites files in which every second has a tone of its own, and takes whole parts out neatly (start, middle, end, every second one), at places a seeded generator picks. CI runs a small fixed set; run more with
`CASES=40 SEED=7 python -m unittest test_whole.Damage`.

## Run and test

```sh
docker build -t speech apps/speech
docker run --rm --network none -e SPEECH_TESTS_REQUIRE_MODELS=1 speech python -m unittest -v test_speech test_whole
```

Without Docker: Python 3.12, `requirements.txt`, ffmpeg, `python fetch_models.py models`, then
`SPEECH_MODELS=models python -m unittest test_speech test_whole`. Tests that need the models are skipped without them.

## Settings

| Name | What |
|---|---|
| `SPEECH_SERVICE_SECRET` | At least 32 characters, the same on the API. |
| `PORT` | 8090 |
| `SPEECH_THREADS` | Pieces read side by side, 4. Set it to the number of cores. |

On the API: `SPEECH_SERVICE_URL` (for example `http://speech.railway.internal:8090`) and `SPEECH_SERVICE_SECRET`.
Give the service no public address, and at least 6 GB of memory: 15 minutes of speech without a pause used 3.1 to 4.0 GB.

## Models and clips, with thanks

| What | By | Licence |
|---|---|---|
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), converted to int8 ONNX for [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | NVIDIA | CC BY 4.0 |
| [KB-Whisper small](https://huggingface.co/KBLab/kb-whisper-small) | National Library of Sweden | Apache-2.0 |
| [Whisper base](https://huggingface.co/Systran/faster-whisper-base), for telling the language | OpenAI, converted by Systran | MIT |
| [Silero VAD](https://github.com/snakers4/silero-vad), for finding speech | Silero | MIT |
| `fixtures/english.ogg`, `swedish.ogg`, `norwegian.ogg`, from [FLEURS](https://huggingface.co/datasets/google/fleurs), cut and re-encoded | Google | CC BY 4.0 |
| `fixtures/tones.ogg`, `no-sound.mp4` | made here | none needed |
