"""Simulate live captions: audio arrives in real time, the buffer is re-decoded
every STEP seconds, and words are committed when two consecutive decodes agree
(LocalAgreement-2, as in whisper_streaming). GPU time is real; if decoding is
slower than real time, the backlog shows up as extra lag.

first_partial_s : time from start of speech until any text is on screen
stable_lag_s    : mean (commit time - estimated time the word was spoken)
                  word spoken time is estimated by uniform speaking rate over the clip
usage: python stream_sim.py <model_key> [--n 12] [--step 1.0]
"""
import argparse, csv, json, statistics, time
from pathlib import Path

import soundfile as sf

ROOT = Path(__file__).parent


def common_prefix(a, b):
    n = 0
    for x, y in zip(a, b):
        if x.lower().strip(".,?!") != y.lower().strip(".,?!"):
            break
        n += 1
    return n


def simulate(transcribe, audio, sr=16000, step=1.0):
    dur = len(audio) / sr
    clock, prev, committed, commit_times, first = 0.0, [], 0, [], None
    k = 1
    while True:
        a_end = min(k * step, dur)
        start = max(clock, a_end)           # cannot start before audio exists, or before GPU is free
        # if we fell behind, jump to all the audio that has arrived by now
        a_end = min(max(a_end, start), dur)
        t = time.time()
        hyp = transcribe(audio[: int(a_end * sr)]).split()
        clock = start + (time.time() - t)
        if hyp and first is None:
            first = clock
        if a_end >= dur:                    # end of utterance: everything is final
            commit_times += [clock] * max(0, len(hyp) - committed)
            final = hyp
            break
        n = common_prefix(prev, hyp)
        if n > committed:
            commit_times += [clock] * (n - committed)
            committed = n
        prev = hyp
        k = int(a_end / step) + 1
    N = max(len(final), 1)
    lags = [ct - (i + 1) / N * dur for i, ct in enumerate(commit_times[:N])]
    return first, statistics.mean(lags) if lags else None, clock - dur


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("key")
    ap.add_argument("--n", type=int, default=12)
    ap.add_argument("--step", type=float, default=1.0)
    a = ap.parse_args()
    if a.key.startswith("qwen"):
        from run_qwen import Runner
    else:
        from run_whisper import Runner
    run = Runner(a.key)
    rows = [r for r in csv.DictReader(open(ROOT / "manifest.csv", encoding="utf-8")) if r["category"] == "mixed"]
    rows = sorted(rows, key=lambda r: -float(r["duration"]))[: a.n]  # longest mixed clips
    tr = lambda x: run.transcribe(x)[0]
    tr(sf.read(ROOT / rows[0]["path"], dtype="float32")[0][:16000])  # warm-up
    firsts, lags, tails = [], [], []
    for r in rows:
        audio, _ = sf.read(ROOT / r["path"], dtype="float32")
        f, l, tail = simulate(tr, audio, step=a.step)
        firsts.append(f); tails.append(tail)
        if l is not None:
            lags.append(l)
        print(f"[{a.key}] {r['id']} {float(r['duration']):.1f}s  first={f:.2f}s  lag={l:.2f}s  final_after_end={tail:.2f}s")
    out = {"model": a.key, "step": a.step, "clips": len(rows),
           "first_partial_s": round(statistics.median(firsts), 2),
           "stable_lag_s": round(statistics.median(lags), 2),
           "final_after_speech_end_s": round(statistics.median(tails), 2)}
    (ROOT / "results").mkdir(exist_ok=True)
    json.dump(out, open(ROOT / "results" / f"latency_{a.key}.json", "w"), indent=2)
    print(out)


if __name__ == "__main__":
    main()
