# Speech service

Turns one audio or video file into text with times. The API tool `speech-to-text`
sends it the caller's file over Railway's private network. It is a service of its
own so that a long file can never slow the API. It is not deployed: a running
service is a monthly cost, which the founder decides.

- `server.py`: takes the file, one at a time, and deletes it when the answer is sent. One more file may wait and six may be on their way in; the next is told "busy". As root it starts only when the user `speech` exists, and reads files as that user.
- `transcribe.py`: reads one file in a process of its own, which ends with the file and gives its memory back. Idle, the service holds about 20 MB.
  Times follow the file's own clock: where the file holds no sound there is silence. The language is always checked, also when the caller names one.
  It lists the file's packets to know how much sound the file holds and compares that with the sound it read. When they differ by more than about a second, it refuses the file (`not_whole`): ffmpeg passes over damaged places, and the later ones of several recordings in one file, without a word.
- `fetch_models.py`, `models.json`: the models, pinned by commit and sha256, fetched when the image is built. Nothing is fetched at run time.

It writes no sound and no text to its logs, only sizes, times and outcomes. The API keeps the text and the address, without its query part, for 90 days as it does for every call.

## Run and test

```sh
docker build -t speech apps/speech
docker run --rm --network none -e SPEECH_TESTS_REQUIRE_MODELS=1 speech python -m unittest -v test_speech
```

Without Docker: Python 3.12, `requirements.txt`, ffmpeg, `python fetch_models.py models`, then
`SPEECH_MODELS=models python -m unittest test_speech`. Tests that need the models are skipped without them.

## Settings

| Name | What |
|---|---|
| `SPEECH_SERVICE_SECRET` | At least 32 characters, the same on the API. |
| `PORT` | 8090 |
| `SPEECH_THREADS` | Pieces read side by side, 4. Set it to the number of cores. |

On the API: `SPEECH_SERVICE_URL` (for example `http://speech.railway.internal:8090`) and `SPEECH_SERVICE_SECRET`.
Give the service no public address, and at least 4 GB of memory: 15 minutes of speech without a pause used 3.1 GB.

## Models and clips, with thanks

| What | By | Licence |
|---|---|---|
| [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3), converted to int8 ONNX for [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) | NVIDIA | CC BY 4.0 |
| [KB-Whisper small](https://huggingface.co/KBLab/kb-whisper-small) | National Library of Sweden | Apache-2.0 |
| [Whisper base](https://huggingface.co/Systran/faster-whisper-base), for telling the language | OpenAI, converted by Systran | MIT |
| [Silero VAD](https://github.com/snakers4/silero-vad), for finding speech | Silero | MIT |
| `fixtures/english.ogg`, `swedish.ogg`, `norwegian.ogg`, from [FLEURS](https://huggingface.co/datasets/google/fleurs), cut and re-encoded | Google | CC BY 4.0 |
| `fixtures/tones.ogg`, `no-sound.mp4` | made here | none needed |
