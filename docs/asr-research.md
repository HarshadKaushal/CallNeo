# CallNeo live captions: speech recognition model research

*As of 2026-12-08. All tests ran locally on the development machine.*

## Summary

The recommended design runs two local models per speaker:

1. **NVIDIA Nemotron 3.5 ASR Streaming 0.6B** (560 ms build) shows rough live text about **0.8 s** after each word is spoken. It runs on the CPU, and its Devanagari output is converted to Roman script.
2. **Oriserve Apex** re-transcribes each utterance when the speaker pauses. Its output replaces the live text with the final Roman-script Hinglish, about 2–4 s after the speaker stops.

A working demo of this design is in `research/asr-bench/live_demo.py` (see Live demo).

| Model | Strength | Weakness |
|---|---|---|
| Apex | Most accurate Hinglish in Roman script (15.9% WER on mixed clips) | Alone, captions lag ~4.8 s behind speech |
| Nemotron 3.5 | Best live model tested: Hindi WER 10.2%, English 10.4%, ~0.8 s lag | Writes everything in Devanagari, English words included, so partials need converting to Roman script |
| English-only streaming models | Fast and good on pure English (best: 8.4% WER) | Get almost no Hindi right (97–98% Hindi WER) |

**Open decision:** whether to use Nemotron 3.5 for the live text instead of an English-only streaming model. Nemotron 3.5 is recommended.

## Goal and constraints

CallNeo needs live captions that feel like Google Meet's, with words appearing as people speak, and that handle Hindi-English code-switching.

- **Local and free.** No cloud speech recognition; Deepgram, Sarvam and Groq were ruled out.
- **Hinglish must work** mid-sentence, e.g. "had biryani did some idhar udhar ka kaam and closed 3 PRs".
- **Output in Roman script** ("kaam"), not Devanagari ("काम").
- **One speaker per audio stream.** Each participant's stream is transcribed separately, so there's no need to work out who is speaking.
- **Hardware:** a GTX 1650 GPU with 4 GB of memory, 15 GB of RAM, Windows.

## Test data

160 public clips, about 32 minutes of audio in total:

| Category | Source | Clips | Audio |
|---|---|---|---|
| Mixed Hindi-English | CoSHE-Eval (YouTube-style speech) | 40 | 613 s |
| Mixed Hindi-English | cs-FLEURS | 40 | 442 s |
| Hindi | FLEURS hi_in | 40 | 488 s |
| English | FLEURS en_us | 40 | 401 s |

References in the mixed and Hindi clips are in Devanagari, with English words in Latin script.

## How the tests were scored

**Accuracy.** Word error rate (WER) and character error rate (CER), computed after reducing the reference and the model output to the same loose Roman-script form. This lets "काम", "kaam" and "kāma" all match, so a model is not penalised just for its choice of script. The conversion also:

- deletes the silent Hindi "a" (सबसे → sabse),
- folds long vowels, aspirated consonants and doubled letters (kh → k, aa → a),
- treats spelling variants as equal (mein / में, w / v, z / j).

**Hindi words kept.** On the mixed clips: the share of Hindi words in the reference that appear, roughly matched, in the output. A model that translates Hinglish into English scores low here.

**Latency, Apex (whole-utterance model).** A live-streaming simulation re-transcribed the audio received so far once a second. A word was treated as settled once two consecutive passes agreed on it (the LocalAgreement-2 method). Real GPU time was included. Lag was estimated by assuming an even speaking rate across each clip. Run on the 12 longest mixed clips.

**Latency, streaming models.** Each clip was fed in 100 ms pieces as if live, with real CPU time included. Lag = the time a word first appeared in its final form, minus the time the model's own word timings say it was spoken. Run on all 160 clips. Because the method differs from Apex's, compare the two roughly, not exactly.

**Volume.** Clips were peak-normalised for the streaming models to stand in for WebRTC's automatic gain control (see Issues found).

## Whole-utterance models

All were run through CTranslate2 (the faster-whisper engine) on the GPU, int8 / float16, greedy decoding.

| Model | Mixed WER | Hindi words kept | Hindi WER | English WER | Speed (RTF) | GPU memory |
|---|---|---|---|---|---|---|
| **Oriserve/Whisper-Hindi2Hinglish-Apex** | **15.9%** | 89.9% | 19.7% | 11.4% | 0.16 | 1.7 GB |
| openai/whisper-large-v3-turbo | 43.4% | 66.9% | 34.6% | **3.9%** | 0.31 | 1.7 GB |

RTF (real-time factor) = processing time ÷ audio length; lower is faster.

- **Apex** was run with the `<|en|>` language token, as its model card says. It is the only model tested that keeps mid-sentence Hindi intact, in Roman script, within 4 GB of GPU memory. It is weak on English proper nouns.
- **Whisper turbo** often translates Hinglish into English, which explains the low "Hindi words kept" score. It is the best of all on pure English.
- **Tried and dropped, with no full results kept:**
    - Trelis whisper-hinglish-preview: the 6.2 GB download was too slow.
    - Qwen3-ASR: base model and a Hinglish fine-tune.
    - A whisper-small LoRA fine-tune.

## Streaming models

All were run with sherpa-onnx 2.0.3 on the CPU (4 threads), greedy decoding.

| Model | Size | Look-ahead | Build | Notes |
|---|---|---|---|---|
| NeMo streaming FastConformer transducer (English) | ~114M | 480 ms | fp32 | Small, the first candidate |
| nemotron-speech-streaming-en-0.6b (English), March 2026 | 600M | 560 ms | int8 | Strongest English streaming model in a 2026 independent paper |
| nemotron-3.5-asr-streaming-0.6b (multilingual), June 2026 | 600M | 560 ms | int8 | 40 languages/locales including `hi-IN`; set to auto-detect language |
| Same model, 160 ms build | 600M | 160 ms | int8 | Lower-latency variant of the row above |

## Combined results

| Model | Mixed WER | Hindi words kept | Hindi WER | English WER | English WER (clips without numbers) | Word on screen after spoken | RTF | Runs on |
|---|---|---|---|---|---|---|---|---|
| Apex | **15.9%** | 89.9% | 19.7% | 11.4% | 9.6% | ~4.8 s | 0.16 | GPU |
| **Nemotron 3.5 multilingual** | 30.7%\* | 92.4% | **10.2%** | 10.4% | 7.5% | ~0.82 s | 0.27 | CPU |
| Nemotron 3.5, 160 ms build | 31.6%\* | **92.6%** | 10.9% | 13.0% | 10.1% | ~0.56 s | 0.73 | CPU |
| Whisper turbo | 43.4% | 66.9% | 34.6% | **3.9%** | **3.9%** | not measured | 0.31 | GPU |
| Nemotron English | 64.1% | 8.8% | 97.3% | 8.4% | 5.8% | ~0.80 s | 0.25 | CPU |
| FastConformer English (small) | 65.7% | 15.8% | 98.3% | 14.2% | 11.1% | ~0.71 s | 0.11 | CPU |

\* Inflated: Nemotron 3.5 writes English words in Devanagari (वेबसाइट for "website"), which the scoring partly counts as errors.

**How much Apex's final text changes the live text** (word difference between the streaming output and Apex's output):

| Streaming model | Mixed speech | Hindi speech | English speech |
|---|---|---|---|
| Nemotron 3.5 multilingual | **33%** | **14%** | 10% |
| Nemotron English | 61% | 96% | 9% |
| FastConformer English | 63% | 95% | 14% |

The smaller this number, the less the caption visibly jumps when the final text lands. These figures use the loose scoring form, so they ignore script and spelling.

**What a viewer actually sees change**, after Nemotron 3.5's live text is converted to Roman script (`roman.py`) and compared with Apex's output word for word, spelling included:

| Nemotron 3.5 build | Mixed speech | Hindi speech | English speech |
|---|---|---|---|
| 560 ms | 38% | 20% | 11% |
| 160 ms | 39% | 21% | 13% |

Conversion to Roman barely costs accuracy: the romanised 560 ms output scores 11.1% Hindi WER, against 10.2% before conversion. On mixed speech, most of the visible change is English words that the live text spelled phonetically ("vebsaait" → "website").

**Examples (mixed clip):**

| Source | Text |
|---|---|
| Reference | और अगर आप अपनी website बनाना चाहते हो तो नीचे description में आपको hostinger का link मिल जाएगा… |
| Nemotron 3.5 | अगर आप अपनी वेबसाइट बनाना चाहते हो तो नीचे डिस्क्रिप्शन में आपको होस्टिंग कर लिंक मिल जाएगा… |
| Apex | Aur agar aap apni website banaana chaahte ho to niche description mein aapko hostinger ka link mil jaega… |
| FastConformer English | i got up new website but on a child to meet a description of hosting the link milgi madam sartus… |

## Latency findings

| Measure | Apex alone | FastConformer English | Nemotron English | Nemotron 3.5 |
|---|---|---|---|---|
| Word on screen after spoken | ~4.8 s | 0.71 s | 0.80 s | 0.82 s |
| First text from clip start (includes silence before speech and start-up) | 2.75 s | 1.36 s | 1.44 s | 1.44 s |
| Final text after speech ends | ~3.1 s | 0.06 s | 0.16 s | 0.14 s |
| Word changes on screen per 100 words | not measured | 23 | 16 | 19 |

**Why Apex alone is slow.** Apex is a Whisper fine-tune, and Whisper always pads its input to 30 s of audio. Each pass costs about 1.9 s on the GTX 1650, whatever the audio length. Re-transcribing every second therefore can't keep up, and waiting for two passes to agree adds about another pass.

**Where Nemotron 3.5's ~0.8 s comes from (rough breakdown):**

- about 0.3–0.5 s waiting for its 560 ms audio step to fill,
- about 0.15 s of CPU compute per step,
- the rest from the 100 ms audio feeding and the model's look-ahead.

The real figure may be slightly higher, because the model's own word timings can run late. CPU load from the browser and video during a call will also add some time.

**The 1.4 s start-up delay** applies once per stream, so keeping each speaker's stream open for the whole call avoids paying it again.

**The 160 ms build is faster on paper but not in practice.** sherpa-onnx also publishes Nemotron 3.5 with 80, 160, 320 and 1120 ms steps. The 160 ms build was tested:

| Measure | 560 ms build | 160 ms build |
|---|---|---|
| Word on screen after spoken (benchmark) | 0.82 s | 0.56 s |
| First word after spoken (benchmark) | 0.81 s | 0.42 s |
| Word changes on screen per 100 words | 19 | 68 |
| CPU cost (RTF, 4 threads) | 0.27 | 0.73 |
| English WER | 10.4% | 13.0% |
| First word in the live demo, with Apex running (same clip) | ~0.70 s | ~0.97 s |

On its own it shows words about 0.25 s sooner. But it needs about 2.7× the CPU and flickers 3–4× as much. With Apex running alongside in the live demo, the CPU couldn't keep up and it ended up slower. The 560 ms build stays the default. The benchmark's 0.73 RTF may be slightly inflated: a microphone test ran at the same time for part of it.

## Issues found during testing

- **Quiet audio breaks the streaming models.** Some FLEURS clips peak at a level of 0.005. On one, the small English model output only "young carlos and" for a whole sentence; after volume normalisation it got the sentence almost right. Its English WER dropped from 27.2% to 14.2%. Whisper models are not affected. In CallNeo, WebRTC automatic gain control (or normalisation) must sit in front of the streaming model.
- **Number formatting inflates English WER.** Streaming models write "twenty twenty" where references have "2020", and the scoring only treats numbers up to 20 as equal. The "clips without numbers" column (26 of 40 English clips) removes this effect.
- **Nemotron 3.5 writes in Devanagari.** Hindi words convert cleanly to Roman script ("बड़ी से बड़ी बीमारी" → "badi se badi bimaari"). English words come out phonetic ("वेबसाइट" → roughly "vebsait"). That's acceptable for live text that Apex replaces within a second or two. Apex is still needed for the final text.
- **Nemotron 3.5's language setting** (`set_option("language", …)`): "auto", "hi" and no setting gave identical output on a Hinglish clip, and "en" made it much worse. The benchmark used "auto".
- **Apex prints the word "nan" when it hears no speech.** It does this for silence and for plain noise (likely from empty transcripts in its training data). In the first microphone test it returned "nan" for 2 of 5 utterances that Nemotron had transcribed ("So basically", "oke, isko besikli test vark kiya"). Volume boost is not the cause: speech with added noise, at normal and one-tenth level, transcribed correctly with and without gain. The root cause is still open. The demo now keeps the live text when Apex returns "nan" and saves each utterance's audio so the next case can be checked.

## Recommended design

Per speaker:

```
mic audio ─┬─► gain control ─► Nemotron 3.5 (CPU, streaming) ─► Devanagari→Roman ─► live text   ~0.7–0.8 s
           │                         └─ pause detected ─┐
           └─► buffer utterance audio (unboosted) ──────┴─► Apex (GPU) ─► final text  ~2–4 s after speech ends
```

The final text's delay = the pause that ends an utterance (0.8 s) + Apex's compute time. Apex took about 1.8 s for short utterances and 2.1–2.8 s for 15 s ones, since it always processes 30 s of padded audio.

- Send captions as `{speakerId, segmentId, text, isFinal}`. The receiving side shows live text in grey and swaps in the final text for the same `segmentId`.
- Force an Apex pass after about 10–15 s of continuous speech, so live text never stays on screen too long.
- Queue Apex passes through one shared GPU worker. Nemotron 3.5 at an RTF of 0.27 can probably keep up with 2–3 people speaking at once on a 4-core CPU.

## Live demo

`research/asr-bench/live_demo.py` runs the recommended design end to end, outside CallNeo. It reads the microphone (or plays a test clip in real time), shows Nemotron 3.5's live text in grey, and replaces it with Apex's final in bold at each pause.

```powershell
cd c:\CallNeo\research\asr-bench
& '..\..\captions\.venv\Scripts\python.exe' live_demo.py                 # microphone, Ctrl+C to stop
& '..\..\captions\.venv\Scripts\python.exe' live_demo.py --file data\mixed\coshe_110.wav
```

Options: `--pause 0.8` (silence that ends an utterance), `--max-utt 15` (forces a final after this many seconds of speech), `--model nemotron35 | nemotron35_160`, `--no-apex`. Each run writes `logs/live_<time>.jsonl` and saves every utterance's audio to `logs/live_<time>/`.

Implementation notes:

- **One Nemotron stream runs for the whole session.** Resetting it after each pause, as sherpa-onnx's endpoint detection requires, made every new utterance pay the model's ~1.2 s start-up again. The demo instead finds pauses itself (0.8 s without speech, or 15 s of speech) and shows only the words since the last final.
- **Gain control has a noise gate.** The noise floor is the 20th percentile of the last 10 s of audio, and a chunk counts as speech above 2.5× that floor. Gain is set from speech only and capped at 10×. The first version boosted silence up to 50×, which made background hiss look like speech and fed it to both models.
- **Apex gets the unboosted audio.** After this change, Apex stopped returning "nan" on the microphone.
- **A single background thread runs Apex,** so finals arrive in order while live text continues. When Apex hears no speech and the live text is one or two words, nothing is shown.

Results so far:

| Run | First word | Final after speech ends | Apex compute | Words changed at the swap |
|---|---|---|---|---|
| Hinglish clip coshe_110 (37 s), 560 ms build | 0.54–0.85 s | 2.3–3.7 s | 2.1 s | 29–36% |
| Same clip, 160 ms build | 0.94–1.01 s | 3.0–3.9 s | 2.5–2.8 s | 29–36% |
| First microphone test, 5 utterances (560 ms build, CPU shared with a benchmark run) | 1.2–2.9 s | ~1.9 s | ~1.8 s | Apex returned "nan" for 2 of 5 |
| Second microphone test, 8 utterances, replayed through the final demo version | median **0.91 s** (0.36–1.8 s) | median **2.9 s** | 1.9 s | median 33%, no "nan" |
| Hinglish clip coshe_110, final demo version | median 0.53 s | median 3.0 s | 2.0 s | median 44% |

The clip has almost no pauses, so its utterances were cut at the 15 s limit, which sometimes splits a sentence. The first microphone run's figures are unreliable: a benchmark was using the CPU, and boosted hiss made the speech detector mark everything as speech. The second run's audio was replayed through the final version, so its figures use the corrected speech detection.

## Next steps

- [ ] Decide: Nemotron 3.5 or an English-only model for the live text. Nemotron 3.5 is recommended.
- [x] Test the Nemotron 3.5 160 ms build: slower in practice next to Apex; 560 ms stays the default.
- [x] Add Devanagari→Roman conversion and measure the live-to-final caption change (38% of words on mixed speech).
- [x] Build a standalone live-microphone demo.
- [x] Re-run the microphone demo with the CPU otherwise idle: works, no "nan"; fixed the speech detector and the per-pause stream reset it exposed.
- [ ] Cut Apex's ~2 s per pass (e.g. whisper.cpp with a shorter audio window) to bring finals closer to 1–1.5 s after speech ends.
- [x] Integrate into CallNeo as a local Python caption service (see Integration below).
- [ ] Test captions in a real two-tab browser call.

## Integration into CallNeo

The design above now runs inside CallNeo. Every participant's microphone producer is sent from the mediasoup SFU to a local Python caption service, and captions go back to everyone in the room.

```
browser mic ─► mediasoup audio Producer ─► PlainTransport consumer (RTP, Opus 48 kHz)
     ─► UDP 127.0.0.1:<port> ─► ffmpeg (SDP in, 16 kHz mono s16le out) ─► caption service (Python)
            per stream: gain control + pause detection + Nemotron stream ─► live text
            shared GPU queue: Apex per utterance ─► final text
     ◄─ WebSocket ws://127.0.0.1:5100 ─► Nest CaptionsService ─► socket.io 'caption' to the room
```

| Piece | Where |
|---|---|
| Caption service | `captions/` (`server.py`, `engine.py`, `rtp_input.py`, `models.py`, `roman.py`). See `captions/README.md`. |
| Backend client | `backend/src/captions/captions.service.ts`; `MediasoupService.createCaptionConsumer()`; wired in `CallGateway` |
| Frontend | `useCall` (`captions` state), `components/CaptionsOverlay.tsx`, CC button in `CallControls` |

### Ports

| Port | Used by |
|---|---|
| 5000 (TCP) | Backend HTTP and socket.io |
| 3000 (TCP) | Vite dev server (frontend) |
| 5100 (TCP, 127.0.0.1) | Caption service WebSocket |
| 5200–5299 (UDP, 127.0.0.1) | One pair per audio stream: RTP on the even port, RTCP on the odd one |

### Running it

Start Postgres, then three processes, in any order:

```powershell
# 1. caption service (repo root). Loads Nemotron (~4 s) and Apex (~30 s), then prints "ready"
captions\.venv\Scripts\python.exe -m captions.server

# 2. backend
cd backend; npm run start:dev

# 3. frontend
cd frontend; npm run dev
```

The backend reads `CAPTIONS_ENABLED` (default `true`) and `CAPTIONS_URL` (default `ws://127.0.0.1:5100`). The service reads `CAPTIONS_MODELS_DIR` (default `research/asr-bench/models`). The CC button only hides the captions on your own screen.

### How a stream is set up

1. The browser produces its audio track. The gateway answers `produce` straight away and starts captions without waiting for them.
2. `CaptionsService` sends `{"type":"open","streamId":<producer id>,"payloadType":<router's Opus payload type>}`.
3. The service starts ffmpeg on a free port pair, then replies `{"type":"opened","port"}`. ffmpeg is already listening before any RTP is sent, so the start of speech is not lost.
4. The backend creates a PlainTransport (`rtcpMux: false`, `comedia: false`), connects it to that port and port + 1, and consumes the producer unpaused.
5. Captions come back as `{"type":"caption","streamId","segmentId","text","isFinal"}`. The backend adds the speaker (`socketId`, `userId`, `userName`) and emits `caption` to the room. Live text is sent only when it changes, at most every 200 ms. A final replaces the live line with the same `segmentId`. A final with empty text removes the line.
6. On leave or disconnect the backend closes the transport and sends `close`. The service stops ffmpeg and flushes one last final. The backend still delivers that final for 15 s after the stream closes.

### Measured

Measured with `captions.tools.send_wav`, which sends Opus RTP straight to the service. A second test ran a real `MediasoupService` and `CaptionsService` with a WAV fed into a mediasoup producer, which exercises the PlainTransport path a browser's audio takes.

| | coshe_110 (direct) | coshe_14 (direct) | coshe_14 (through mediasoup) |
|---|---|---|---|
| First live text after audio starts | 0.5 s | 0.5 s | 0.5 s |
| Final after speech ends | 2.8–3.3 s | 1.9–3.0 s | 2.8–3.2 s |
| Apex compute per utterance | 1.8–2.0 s | 1.8–2.0 s | 1.8–1.9 s |
| Nemotron CPU per stream (RTF, 4 threads) | 0.24–0.25 | 0.24 | 0.24–0.25 |

The finals match the demo's text and timing. Resilience test: the caption service was killed in the middle of a stream. The backend logged the disconnect, the call path kept working, and the backend retried at 1, 2, 4, 8 s and so on, up to 10 s apart. When the service came back, the stream that was already running reopened and its captions resumed. After a hard kill no ffmpeg process is left running: each ffmpeg is in a Windows job object that is killed when the service exits.

**Not yet tested:** a real two-tab browser call. Muting, leaving and the overlay have been checked in code, but not on screen.

### Known limits

- **CPU.** Each speaking stream costs about 0.25 of a 4-thread CPU for Nemotron. All streams are decoded together in one batched step every 100 ms. Three or more people speaking at once may make live text lag. The service logs decode load and each stream's RTF every 10 s, and warns when the decode loop falls behind real time.
- **Apex runs one pass at a time,** at about 1.9 s each. When several people pause together their finals queue up: utterances 0.4–0.6 s apart were seen to wait that long. Speeding up Apex (whisper.cpp, a shorter audio window) can go behind the same `ApexWorker` interface.
- **Short utterances can vanish.** When Apex hears no speech ("nan") and the live text has one or two words, the line is dropped. In testing this once dropped a real two-word phrase ("aur financially").
- **Speech during an outage is lost.** While the caption service is down, no captions are produced. Streams reopen when it reconnects; there is no backfill.
- **Mic off means no captions.** Turning the mic off sets `track.enabled = false`, which sends silence. This is intended. If RTP stops in the middle of an utterance, the service feeds itself silence, so the final still arrives.
- **Local only.** The caption service, ffmpeg and mediasoup must be on the same machine, since everything uses 127.0.0.1. Apex needs the GPU; if it fails to load, the service logs this and sends the live text as the final.

## Background research (first session)

This section records how the whole-utterance shortlist above was reached.

### Approaches ruled out early

- **In-browser Whisper** (Whisper-tiny via `@huggingface/transformers`) was the first idea. It was dropped because small Whisper models pick one language per 30 s window and fail on mid-sentence Hindi. Models large enough to handle Hinglish are too slow in the browser on this hardware, so ASR runs as a local Python service instead.
- **Cloud services** were researched and rejected, because the requirement is local-only:
  - **Deepgram Nova-3 Multilingual** (`language=multi`): documents Hindi-English code-switching over a streaming WebSocket. It has free credits, and free accounts can open only 5 new streams a minute.
  - **Sarvam Saaras v3**: realtime WebSocket built for Indian languages, with code-mixing listed as a feature. The free credit is only about ₹100, and pricing sources disagree.
  - **Groq Whisper-large-v3-turbo**: genuinely free (20 requests a minute, 28,800 audio-seconds a day) but has no streaming. It is stock Whisper, so it has the same code-switching weakness.
  - **Self-hosting on Colab or Kaggle**: free GPU, but sessions are time-limited and unreliable for live calls.
- **Speaker diarization** isn't needed. The mediasoup SFU delivers each participant's audio as a separate stream, so the speaker is known from the stream. Diarization would only matter if several people shared one mic. Open-source options for that case (pyannote 3.1, NVIDIA Sortformer) are weak on Hindi without fine-tuning and would compete for the 4 GB GPU.

### Why stock Whisper fails on Hinglish

Whisper decodes one language per 30 s window:

- With `en` selected, Hindi words come out as wrong English-sounding words.
- With `hi` selected, English words come out in Devanagari.
- With auto-detect, it picks one of those two failures per window. On the CoSHE clip "उसकी will power के आगे बड़ी से बड़ी बीमारी भी…", stock turbo *translated* it to "In his willpower, he can't do anything from big and big problems". Apex wrote "Uski will power ke aage badi se badi bimaari bhi kuchh nahin kar sakti".

### Published numbers from model cards (self-reported)

None of these come from a shared benchmark. Each card uses its own datasets, normalisation and reference script, so the rows can't be ranked against each other. That's why we ran our own tests.

| Model | Code-switched WER | Hindi WER | English WER |
|---|---|---|---|
| Trelis/whisper-hinglish-preview | CoSHE-500 13.67, cs-fleurs 10.19, hiacc-adult 12.73, hiacc-child 10.69 | CV 12.86, FLEURS 12.57 | FLEURS 6.93 |
| Stock whisper-large-v3 (from the Trelis card) | 29.74 / 33.92 / 28.53 / 27.91 | 30.82 / 27.50 | 4.81 |
| Oriserve Apex | CV 35.96, FLEURS 29.79, Indic-Voices 47.64\* | not published | not published |
| Oriserve Prime (older, 2B) | CV 32.43, FLEURS 28.68, Indic-Voices 60.82\* | not published | not published |
| moorlee/qwen3-asr-0.6b-hinglish | HiACC 15.85 (base 24.73), OpenSLR-104 35.06 | not published | not published |
| vennyvirtuoso/whisper-small-indic-english-hinglish | 47.75 on 169 unnamed clips | not published | not published |

\* Oriserve's numbers score Hindi speech against references that were auto-transliterated to Roman. They measure Hindi-to-Roman transcription, not English with Hindi words mixed in.

### Candidates and how each was run

| Model | Size | How it was run | Hindi output |
|---|---|---|---|
| openai/whisper-large-v3-turbo (control) | 809M | CTranslate2 int8, auto language detection | Devanagari |
| Oriserve/Whisper-Hindi2Hinglish-Apex | ~0.8B | CTranslate2 int8, `<\|en\|>` token as its card says | Roman |
| Trelis/whisper-hinglish-preview | ~1.55B (6.2 GB F32 download) | Planned: `<\|hi\|>`/`<\|en\|>` then `<\|mixedcode\|>` (token id 51866) | Mixed script |
| whisper-small + vennyvirtuoso LoRA | 244M | Planned: merge the adapter with peft, then CTranslate2, `<\|en\|>` | Roman |
| moorlee/qwen3-asr-0.6b-hinglish | ~0.8B | `qwen-asr==0.0.6`, fp16 (the 1650 has no native bf16 or FlashAttention 2) | Devanagari + Latin |
| Qwen/Qwen3-ASR-0.6B (control) | ~0.8B | As above | Devanagari + Latin |

Trelis, Qwen and the LoRA were dropped before full results. The only partial measurement is a Qwen Hinglish smoke test on 4 clips: about 2.1 GB of VRAM and RTF 0.75, measured while the CPU was busy, so the speed is unreliable. The output looked accurate in mixed script.

### Test data sources

| Set | Hugging Face ID | Licence | Notes |
|---|---|---|---|
| CoSHE-Eval | `soketlabs/CoSHE-Eval` (split `eval`) | CC BY-NC 4.0 | 1,985 conversational clips, mixed script |
| cs-FLEURS Hindi-English | `Trelis/cs-fleurs-hineng-read-test` (split `test`) | CC BY-NC 4.0 | 233 read clips, filtered from `byan/cs-fleurs` |
| FLEURS | `google/fleurs`, files `data/{hi_in,en_us}/test.tsv` + `audio/test.tar.gz` | CC BY 4.0 | Downloaded directly; the TSV's 3rd column is the raw transcript |
| HiACC (not used) | `shrutisingh/HiACC` is gated; Zenodo record 15551669 is open | CC BY 4.0 | 531 MB zip, 5.24 h |

Clips over 29.5 s or under 1 s were skipped. About 11 of the 80 "mixed" clips are actually pure English, which slightly dilutes the mixed score.

### Scoring normaliser fix

The first version of the loose-Roman scoring left Hindi spellings unmatched. में vs "mein" alone accounted for 72 mismatches, and sabase vs "sabse" was another. That penalised models that write Roman script. Adding Hindi schwa deletion, nukta folding (ड़ → d), nasal-ending folding and "chh"/"h" handling brought Apex's mixed WER from **25.6% to 15.9%**. Stock turbo, which already writes Devanagari, barely moved (44.8% → 43.4%). The final normaliser scores "मैंने कुछ इधर उधर का काम किया" and "maine kuchh idhar udhar ka kaam kiya" as identical.

### Apex latency detail

Per-clip results from the simulation (12 longest mixed clips, 21–28 s each):

- First text: 2.74–2.77 s on every clip.
- Settled-text lag: 2.7–6.4 s, median 4.77 s. One clip gave a meaningless negative value, because the even-speaking-rate assumption broke.
- Final text after speech ended: 2.3–4.5 s, median 3.1 s.

The accuracy run showed the root cause. Apex took a near-constant ~1.9 s per clip whatever its length (stock turbo ~3.6 s, because language detection adds a second encoder pass).

### Why Google Meet captions appear word by word

Meet uses streaming transducer (RNN-T style) models. They process audio in 40–80 ms slices with a running state, so each new slice costs little and words appear about 200–500 ms after being spoken. Accuracy is recovered with a two-pass design: a larger model rescores each sentence at pauses, which is why Meet captions sometimes change a word a moment later. That idea led to the two-model design recommended above.

### Practical issues on this machine

- `python` on PATH is the Microsoft Store stub. Use `py` or `C:\Users\harsh\AppData\Local\Programs\Python\Python313\python.exe` (3.13).
- **The Hugging Face Python downloader hangs** on this network (0 bytes, no error), even with `HF_HUB_DISABLE_XET=1`. `curl -L -C - --retry 10` works at about 0.6 MB/s *per connection*, so parallel downloads help.
- `qwen-asr` pins `transformers==4.57.6`, so it needs its own virtualenv.
- Package versions used: torch 2.14.1+cu126, CTranslate2 4.9.2, transformers 5.27.0, datasets 5.2.0.

## Reproducing the tests

Everything is in `research/asr-bench/`. The clips (`data/`), models (`models/`, about 4.6 GB) and demo logs (`logs/`) are gitignored. Run the scripts with the Python virtualenv recorded in `requirements.txt`. The working copy now lives at `captions\.venv` (gitignored), shared with the caption service; run it as `captions\.venv\Scripts\python.exe` because the pip `.exe` shims hold absolute paths.

- `prep_data.py`: builds the clip set and `manifest.csv`
- `score.py`: script-agnostic scoring
- `run_whisper.py`: whole-utterance models (CTranslate2)
- `stream_sim.py`: Apex latency simulation
- `run_sherpa.py`: streaming models (`--key fc_stream | nemotron_en | nemotron35 | nemotron35_160`, `--lang auto`)
- `roman.py`: Devanagari → casual Roman Hinglish
- `live_demo.py`: the live two-model demo
- `report.py`: builds `results.md` and `results.csv`

Model downloads: sherpa-onnx release `asr-models` on GitHub (`k2-fsa/sherpa-onnx`), e.g. `sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11.tar.bz2`.

## Sources

- [Oriserve/Whisper-Hindi2Hinglish-Apex](https://huggingface.co/Oriserve/Whisper-Hindi2Hinglish-Apex)
- [nvidia/nemotron-3.5-asr-streaming-0.6b](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b)
- [nvidia/nemotron-speech-streaming-en-0.6b](https://huggingface.co/nvidia/nemotron-speech-streaming-en-0.6b)
- [arXiv 2604.14493: on-device streaming ASR evaluation](https://arxiv.org/html/2604.14493v2)
- [sherpa-onnx NeMo models](https://k2-fsa.github.io/sherpa/onnx/nemo/index.html)
- [Oriserve/Whisper-Hindi2Hinglish-Prime](https://huggingface.co/Oriserve/Whisper-Hindi2Hinglish-Prime)
- [Trelis/whisper-hinglish-preview](https://huggingface.co/Trelis/whisper-hinglish-preview)
- [moorlee/qwen3-asr-0.6b-hinglish](https://huggingface.co/moorlee/qwen3-asr-0.6b-hinglish)
- [vennyvirtuoso/whisper-small-indic-english-hinglish](https://huggingface.co/vennyvirtuoso/whisper-small-indic-english-hinglish)
- [soketlabs/CoSHE-Eval](https://huggingface.co/datasets/soketlabs/CoSHE-Eval)
- [Trelis/cs-fleurs-hineng-read-test](https://huggingface.co/datasets/Trelis/cs-fleurs-hineng-read-test)
- [google/fleurs](https://huggingface.co/datasets/google/fleurs)
- [HiACC on Zenodo](https://zenodo.org/records/15551669)
- [Deepgram multilingual code-switching](https://developers.deepgram.com/docs/multilingual-code-switching)
- [Sarvam API pricing](https://docs.sarvam.ai/api/getting-started/pricing)
- [Groq rate limits](https://console.groq.com/docs/rate-limits)
