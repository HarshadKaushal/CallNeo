"""Run Whisper-family candidates through CTranslate2 int8 (the faster-whisper engine).

usage: python run_whisper.py <model_key> [--limit N]
Writes results/hyp_<key>.jsonl and results/meta_<key>.json
"""
import argparse, csv, json, subprocess, threading, time
from pathlib import Path

import ctranslate2
import numpy as np
import soundfile as sf
from transformers import WhisperFeatureExtractor, WhisperTokenizer

ROOT = Path(__file__).parent
MODELS = ROOT / "models"
RES = ROOT / "results"

# key -> (hf repo for weights, hf repo for tokenizer/features, language mode, extra tokens)
#   lang mode: "detect" = model's own language detection over all languages
#              "detect_hi_en" = detect, restricted to <|hi|>/<|en|>
#              "<|en|>" etc = fixed, as the model card instructs
CANDIDATES = {
    "turbo":   ("openai/whisper-large-v3-turbo", "openai/whisper-large-v3-turbo", "detect", []),
    "apex":    ("Oriserve/Whisper-Hindi2Hinglish-Apex", "Oriserve/Whisper-Hindi2Hinglish-Apex", "<|en|>", []),
    # Trelis/whisper-hinglish-preview dropped by user (6.2 GB F32 download too slow on this network)
    # small_lora files fetched with curl into models/src/ (HF Python downloader hangs on this network)
    "small_lora": (None, str(MODELS / "src" / "small-lora"), "<|en|>", []),
}


def convert(key):
    out = MODELS / key
    if (out / "model.bin").exists():
        return out
    repo, tok_repo, _, _ = CANDIDATES[key]
    src = repo
    if key == "small_lora":  # merge LoRA into whisper-small, then convert
        import torch
        from peft import PeftModel
        from transformers import WhisperForConditionalGeneration
        merged = MODELS / "small_lora_merged"
        base = WhisperForConditionalGeneration.from_pretrained(str(MODELS / "src" / "whisper-small"),
                                                               torch_dtype=torch.float32)
        m = PeftModel.from_pretrained(base, tok_repo).merge_and_unload()
        m.save_pretrained(merged)
        import shutil  # converter needs tokenizer + preprocessor next to the weights
        for f in Path(tok_repo).glob("*.json"):
            if not f.name.startswith("adapter"):
                shutil.copy(f, merged / f.name)
        shutil.copy(Path(tok_repo) / "merges.txt", merged / "merges.txt")
        src = str(merged)
    print(f"[{key}] converting {src} -> {out} (int8_float16)")
    t = time.time()
    ctranslate2.converters.TransformersConverter(src, load_as_float16=True).convert(
        str(out), quantization="int8_float16", force=True)
    print(f"[{key}] converted in {time.time()-t:.0f}s")
    return out


class VramPeak:
    """Poll nvidia-smi; CTranslate2 allocations are invisible to torch.cuda stats."""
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
        self.key = key
        _, tok_repo, self.lang_mode, self.extra = CANDIDATES[key]
        path = convert(key)
        t = time.time()
        self.model = ctranslate2.models.Whisper(str(path), device="cuda", compute_type="int8_float16")
        self.load_sec = time.time() - t
        self.fe = WhisperFeatureExtractor.from_pretrained(tok_repo)
        self.tok = WhisperTokenizer.from_pretrained(tok_repo)

    def ids(self, toks):
        out = self.tok.convert_tokens_to_ids(toks)
        assert self.tok.unk_token_id not in out, f"unknown special token in {toks}"
        return out

    def transcribe(self, audio):
        feats = self.fe(audio, sampling_rate=16000, return_tensors="np").input_features
        sv = ctranslate2.StorageView.from_array(np.ascontiguousarray(feats, dtype=np.float32))
        if self.lang_mode.startswith("detect"):
            probs = dict(self.model.detect_language(sv)[0])
            if self.lang_mode == "detect_hi_en":
                lang = max(["<|hi|>", "<|en|>"], key=lambda l: probs.get(l, 0.0))
            else:
                lang = max(probs, key=probs.get)
        else:
            lang = self.lang_mode
        prompt = ["<|startoftranscript|>", lang, *self.extra, "<|transcribe|>", "<|notimestamps|>"]
        r = self.model.generate(sv, [self.ids(prompt)], beam_size=1, max_length=448,
                                suppress_blank=True, repetition_penalty=1.05)
        return self.tok.decode(r[0].sequences_ids[0], skip_special_tokens=True).strip(), lang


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
        run.transcribe(np.zeros(16000, dtype=np.float32))  # warm-up (CUDA kernels)
        out, tot_audio, tot_dec = [], 0.0, 0.0
        for i, r in enumerate(rows):
            audio, _ = sf.read(ROOT / r["path"], dtype="float32")
            t = time.time()
            hyp, lang = run.transcribe(audio)
            dt = time.time() - t
            tot_audio += float(r["duration"]); tot_dec += dt
            out.append({"id": r["id"], "hyp": hyp, "lang": lang, "decode_sec": round(dt, 3)})
            if i % 20 == 0:
                print(f"[{a.key}] {i+1}/{len(rows)} {dt:.2f}s  {hyp[:70]}")
    with open(RES / f"hyp_{a.key}.jsonl", "w", encoding="utf-8") as f:
        for o in out:
            f.write(json.dumps(o, ensure_ascii=False) + "\n")
    meta = {"model": a.key, "runtime": "ctranslate2 int8_float16, greedy", "load_sec": round(run.load_sec, 1),
            "rtf": round(tot_dec / tot_audio, 3), "vram_peak_mb": vram.peak, "vram_base_mb": vram.base,
            "vram_model_mb": vram.peak - vram.base, "clips": len(out)}
    json.dump(meta, open(RES / f"meta_{a.key}.json", "w"), indent=2)
    print(meta)


if __name__ == "__main__":
    main()
