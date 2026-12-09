# Caption service

Local live captions for CallNeo calls. It takes each speaker's audio as Opus RTP from the mediasoup SFU and returns Roman-script Hinglish captions over a WebSocket. It has two kinds of output:

- **Live text** (grey): Nemotron 3.5 streaming on the CPU (sherpa-onnx), converted from Devanagari to Roman script by `roman.py`. The first words show about 0.5–1 s after speech starts.
- **Final text** (white): Oriserve Apex on the GPU (CTranslate2) rewrites each utterance after a 0.8 s pause. It arrives about 3 s after speech ends.

The model choice, benchmarks and design are in [docs/asr-research.md](../docs/asr-research.md); see its Integration section.

## Run

From the repo root:

```powershell
captions\.venv\Scripts\python.exe -m captions.server
```

The service loads Nemotron (~4 s) and Apex (~30 s), then logs `caption service ready on ws://127.0.0.1:5100`. The backend connects by itself and retries until the service is up. Calls work without the service; they just have no captions.

Options: `--port 5100`, `--threads 4` (Nemotron CPU threads), `--pause 0.8` (silence in seconds that ends an utterance), `--max-utt 15` (forces a final after this many seconds of speech), `--no-apex` (live text only: starts in seconds, no GPU needed).

Environment variables: `CAPTIONS_MODELS_DIR` sets where the models are (default `research/asr-bench/models`, gitignored). `HF_HUB_OFFLINE=1` is set automatically, because the Apex tokenizer is read from the Hugging Face cache.

## Test without a call

With the service running:

```powershell
captions\.venv\Scripts\python.exe -m captions.tools.send_wav research\asr-bench\data\mixed\coshe_110.wav
```

This streams the file as Opus RTP in real time (the same path mediasoup uses) and prints live text in grey and finals in bold, with timings.

## Setup

Requirements: Windows, an NVIDIA GPU for Apex (tested on a GTX 1650 with 4 GB), and ffmpeg on `PATH`.

The Python environment is `captions\.venv` (gitignored). It is the research venv moved here, plus `websockets`. Always run it as `captions\.venv\Scripts\python.exe -m …`: pip's `.exe` shims hold absolute paths and break after a move. To rebuild it:

```powershell
py -3.13 -m venv captions\.venv
captions\.venv\Scripts\python.exe -m pip install -r research\asr-bench\requirements.txt websockets
```

torch (cu126) is about 2.5 GB. If pip is slow, download the wheel with `curl` first and install it from the file.

Models go in `research/asr-bench/models/`:

- `sherpa/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11/` from the sherpa-onnx `asr-models` release
- `apex/`: run `research/asr-bench/run_whisper.py apex` once to convert it to CTranslate2. That run also caches the tokenizer.

## Protocol

WebSocket on `127.0.0.1:5100`, one JSON object per frame:

| Direction | Message |
|---|---|
| backend → service | `{"type":"open","streamId","payloadType"}`: start ffmpeg on a free UDP port pair (5200–5299) |
| service → backend | `{"type":"opened","streamId","port"}`: send RTP to that port, RTCP to port + 1 |
| service → backend | `{"type":"error","streamId","error"}`: the open failed |
| backend → service | `{"type":"close","streamId"}`: stop ffmpeg and flush a final |
| service → backend | `{"type":"caption","streamId","segmentId","text","isFinal"}` |

A final replaces the live text with the same `segmentId`. A final with empty text means "remove this line": Apex heard no speech and the live text was only one or two words. If the backend's connection drops, the service closes that connection's streams.

## Files

| File | What it does |
|---|---|
| `server.py` | WebSocket server; one `Connection` per backend |
| `engine.py` | `Agc` (gain and noise gate), `Segmenter` (one per stream), `ApexWorker` (single GPU queue), `Engine` (shared recognizer, 100 ms batched decode loop) |
| `rtp_input.py` | Port allocation, SDP file, ffmpeg process and reader thread per stream |
| `models.py` | Loads Nemotron and Apex |
| `roman.py` | Converts Devanagari to Hinglish Roman script (copied from `research/asr-bench/roman.py`) |
| `tools/send_wav.py` | Test client |
