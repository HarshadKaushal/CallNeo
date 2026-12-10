"""Streaming models through sherpa-onnx on CPU (see MODELS for the keys).

Each clip is fed in CHUNK-second pieces as if live. A simulated clock tracks
audio arrival plus real CPU decode time, so latency includes compute.

Per clip we record:
  first_partial_s : clock time when any text is first on screen (same definition as stream_sim.py)
  stable_lag_s    : mean over final words of (time the word first appeared at its final
                    position and never changed again) - (estimated time it was spoken,
                    uniform speaking rate, as in stream_sim.py)
  flicker         : number of times a word already on screen was changed or removed
  final_after_end : clock time after the audio ends until the final text is out

usage: python run_sherpa.py [--key fc_stream] [--lang auto] [--limit N] [--threads 4]
Writes results/hyp_<key>.jsonl, meta_<key>.json, latency_<key>.json, perclip_<key>.json
"""
import argparse, csv, json, statistics, time
from pathlib import Path

import numpy as np
import sherpa_onnx
import soundfile as sf

ROOT = Path(__file__).parent
SHERPA = ROOT / "models" / "sherpa"
# key -> (model folder, file prefix for encoder/decoder/joiner: "" or ".int8")
MODELS = {
    "fc_stream": ("sherpa-onnx-nemo-streaming-fast-conformer-transducer-en-480ms", ""),
    "nemotron_en": ("sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25", ".int8"),
    "nemotron35": ("sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11", ".int8"),
    "nemotron35_160": ("sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-160ms-int8-2026-06-11", ".int8"),
}
KEY = "fc_stream"
MD = SHERPA / MODELS[KEY][0]
SR = 16000
CHUNK = 0.1


def make(threads, key=None, **kw):
    folder, q = MODELS[key or KEY]
    md = SHERPA / folder
    return sherpa_onnx.OnlineRecognizer.from_transducer(
        tokens=str(md / "tokens.txt"), encoder=str(md / f"encoder{q}.onnx"),
        decoder=str(md / f"decoder{q}.onnx"), joiner=str(md / f"joiner{q}.onnx"),
        num_threads=threads, sample_rate=SR, feature_dim=80,
        decoding_method="greedy_search", provider="cpu", **kw)


LANG = None  # per-stream language option for multilingual models ("auto", "hi", "en")


def run_clip(rec, audio):
    dur = len(audio) / SR
    s = rec.create_stream()
    if LANG:
        s.set_option("language", LANG)
    clock, cpu = 0.0, 0.0
    first, flicker = None, 0
    prev = []
    seen_at = []  # seen_at[i] = clock when position i last took its current word
    step = int(CHUNK * SR)

    def pump(arrive):
        nonlocal clock, cpu, first, flicker, prev
        t = time.perf_counter()
        while rec.is_ready(s):
            rec.decode_stream(s)
        txt = rec.get_result(s)
        dt = time.perf_counter() - t
        cpu += dt
        clock = max(clock, arrive) + dt
        words = txt.split()
        if words and first is None:
            first = clock
        for i, w in enumerate(words):
            if i >= len(seen_at):
                seen_at.append(clock)
            elif i >= len(prev) or prev[i] != w:
                if i < len(prev):
                    flicker += 1
                seen_at[i] = clock
        if len(words) < len(prev):
            flicker += len(prev) - len(words)
            del seen_at[len(words):]
        prev = words

    for k in range(0, len(audio), step):
        s.accept_waveform(SR, audio[k:k + step])
        pump(min((k + step) / SR, dur))
    s.accept_waveform(SR, np.zeros(int(0.66 * SR), dtype=np.float32))  # flush right context
    s.input_finished()
    pump(dur)
    final = rec.get_result(s).strip()
    # word start times from the model's own alignment: a word starts at a token beginning with a space
    r = rec.get_result_all(s)
    starts = [ts for k, (tok, ts) in enumerate(zip(r.tokens, r.timestamps)) if k == 0 or tok.startswith(" ")]
    m = min(len(starts), len(prev))
    lags = [seen_at[i] - starts[i] for i in range(m)]
    first_word = (first - starts[0]) if (first is not None and starts) else None
    return final, first, first_word, (statistics.mean(lags) if lags else None), flicker, clock - dur, cpu


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--threads", type=int, default=4)
    ap.add_argument("--no-norm", dest="norm", action="store_false")
    ap.add_argument("--key", default="fc_stream", choices=list(MODELS))
    ap.add_argument("--lang", default=None)
    a = ap.parse_args()
    global KEY, LANG
    KEY, LANG = a.key, a.lang
    rows = list(csv.DictReader(open(ROOT / "manifest.csv", encoding="utf-8")))
    if a.limit:
        rows = rows[: a.limit]
    t = time.time()
    rec = make(a.threads, KEY)
    load = time.time() - t
    run_clip(rec, np.zeros(SR, dtype=np.float32))  # warm-up
    out, per = [], []
    tot_audio = tot_cpu = 0.0
    for i, r in enumerate(rows):
        audio, sr = sf.read(ROOT / r["path"], dtype="float32")
        assert sr == SR
        # Some FLEURS clips peak at 0.005. This model, unlike Whisper, fails on very quiet input.
        # Live calls get WebRTC auto gain control, so emulate it with a per-clip peak normalise.
        if a.norm:
            audio = audio / max(float(np.abs(audio).max()), 1e-6) * 0.5
        final, first, first_word, lag, flick, tail, cpu = run_clip(rec, audio)
        tot_audio += float(r["duration"]); tot_cpu += cpu
        out.append({"id": r["id"], "hyp": final, "decode_sec": round(cpu, 3)})
        per.append({"id": r["id"], "category": r["category"], "first": first, "first_word": first_word, "lag": lag,
                    "flicker": flick, "tail": tail, "words": len(final.split())})
        if i % 20 == 0:
            print(f"[{KEY}] {i+1}/{len(rows)} first={first} lag={lag} {final[:70]}", flush=True)
    RES = ROOT / "results"
    with open(RES / f"hyp_{KEY}.jsonl", "w", encoding="utf-8") as f:
        for o in out:
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
    json.dump(per, open(RES / f"perclip_{KEY}.json", "w"), indent=1)
    json.dump({"model": KEY, "runtime": f"sherpa-onnx cpu {a.threads} threads, greedy, {MODELS[KEY][1].strip('.') or 'fp32'}",
               "load_sec": round(load, 1), "rtf": round(tot_cpu / tot_audio, 3),
               "vram_peak_mb": 0, "clips": len(out)}, open(RES / f"meta_{KEY}.json", "w"), indent=2)

    def med(xs):
        xs = [x for x in xs if x is not None]
        return round(statistics.median(xs), 2) if xs else None
    mixed = [p for p in per if p["category"] == "mixed"]
    longest = sorted(mixed, key=lambda p: -float(next(r["duration"] for r in rows if r["id"] == p["id"])))[:12]
    lat = {"model": KEY, "chunk_s": CHUNK,
           # same 12 longest mixed clips stream_sim.py used for Apex, for a like-for-like number
           "first_partial_s": med([p["first"] for p in longest]),
           "final_after_speech_end_s": med([p["tail"] for p in longest]),
           # measured against the model's own word timings (not comparable to Apex's uniform estimate)
           "word_on_screen_after_spoken_s": med([p["lag"] for p in per]),
           "first_word_after_spoken_s": med([p["first_word"] for p in per]),
           "all_clips_first_partial_s": med([p["first"] for p in per]),
           "flicker_per_100_words": round(100 * sum(p["flicker"] for p in per) / max(1, sum(p["words"] for p in per)), 1)}
    json.dump(lat, open(RES / f"latency_{KEY}.json", "w"), indent=2)
    print(lat)


if __name__ == "__main__":
    main()
