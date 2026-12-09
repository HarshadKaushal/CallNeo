"""Run Qwen3-ASR candidates via the qwen-asr package (separate venv: venv_qwen).

usage: venv_qwen/Scripts/python run_qwen.py <key> [--limit N]
"""
import argparse, csv, json, subprocess, threading, time
from pathlib import Path

import numpy as np
import soundfile as sf
import torch
from qwen_asr import Qwen3ASRModel

ROOT = Path(__file__).parent
RES = ROOT / "results"
CANDIDATES = {
    "qwen_hinglish": "moorlee/qwen3-asr-0.6b-hinglish",
    "qwen_base": str(ROOT / "models" / "src" / "qwen-base"),  # Qwen/Qwen3-ASR-0.6B, fetched with curl
}


class VramPeak:
    def __init__(self):
        self.base = self._used(); self.peak = self.base; self._stop = False
        self.t = threading.Thread(target=self._run, daemon=True)

    @staticmethod
    def _used():
        o = subprocess.run(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
                           capture_output=True, text=True).stdout
        return int(o.strip().splitlines()[0])

    def _run(self):
        while not self._stop:
            self.peak = max(self.peak, self._used()); time.sleep(0.2)

    def __enter__(self): self.t.start(); return self
    def __exit__(self, *a): self._stop = True; self.t.join()


class Runner:
    def __init__(self, key):
        t = time.time()
        # GTX 1650 (Turing) has no native bf16 and no FlashAttention 2 -> fp16 + default attention
        self.model = Qwen3ASRModel.from_pretrained(CANDIDATES[key], dtype=torch.float16,
                                                   device_map="cuda:0", max_inference_batch_size=1)
        self.load_sec = time.time() - t

    def transcribe(self, audio):
        r = self.model.transcribe(audio=(np.asarray(audio, dtype=np.float32), 16000), language=None)
        return r[0].text.strip(), getattr(r[0], "language", "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("key", choices=list(CANDIDATES))
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    rows = list(csv.DictReader(open(ROOT / "manifest.csv", encoding="utf-8")))
    if a.limit:
        rows = rows[: a.limit]
    RES.mkdir(exist_ok=True)
    with VramPeak() as vram:
        run = Runner(a.key)
        run.transcribe(np.zeros(16000, dtype=np.float32))
        out, tot_audio, tot_dec = [], 0.0, 0.0
        for i, r in enumerate(rows):
            audio, _ = sf.read(ROOT / r["path"], dtype="float32")
            torch.cuda.synchronize(); t = time.time()
            hyp, lang = run.transcribe(audio)
            torch.cuda.synchronize(); dt = time.time() - t
            tot_audio += float(r["duration"]); tot_dec += dt
            out.append({"id": r["id"], "hyp": hyp, "lang": lang, "decode_sec": round(dt, 3)})
            if i % 20 == 0:
                print(f"[{a.key}] {i+1}/{len(rows)} {dt:.2f}s  {hyp[:70]}")
    with open(RES / f"hyp_{a.key}.jsonl", "w", encoding="utf-8") as f:
        for o in out:
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
    meta = {"model": a.key, "runtime": "qwen-asr fp16, default decoding", "load_sec": round(run.load_sec, 1),
            "rtf": round(tot_dec / tot_audio, 3), "vram_peak_mb": vram.peak, "vram_base_mb": vram.base,
            "vram_model_mb": vram.peak - vram.base, "clips": len(out)}
    json.dump(meta, open(RES / f"meta_{a.key}.json", "w"), indent=2)
    print(meta)


if __name__ == "__main__":
    main()
