"""Aggregate results/hyp_*.jsonl + meta_*.json into results.md / results.csv."""
import csv, json
from pathlib import Path

from score import corpus_scores, hindi_survival

ROOT = Path(__file__).parent
RES = ROOT / "results"
manifest = {r["id"]: r for r in csv.DictReader(open(ROOT / "manifest.csv", encoding="utf-8"))}

rows = []
for hp in sorted(RES.glob("hyp_*.jsonl")):
    key = hp.stem[4:]
    hyps = {j["id"]: j for j in map(json.loads, open(hp, encoding="utf-8"))}
    meta_p = RES / f"meta_{key}.json"
    meta = json.load(open(meta_p)) if meta_p.exists() else {}
    lat_p = RES / f"latency_{key}.json"
    lat = json.load(open(lat_p)) if lat_p.exists() else {}
    row = {"model": key}
    for cat in ["mixed", "hi", "en", "all"]:
        ids = [i for i in hyps if cat == "all" or manifest[i]["category"] == cat]
        if not ids:
            continue
        s = corpus_scores([manifest[i]["ref"] for i in ids], [hyps[i]["hyp"] for i in ids])
        row[f"{cat}_wer"] = round(100 * s["wer"], 1)
        row[f"{cat}_cer"] = round(100 * s["cer"], 1)
        row[f"{cat}_native_wer"] = round(100 * s["native_wer"], 1)
    f = t = 0
    for i in hyps:
        if manifest[i]["category"] == "mixed":
            a, b = hindi_survival(manifest[i]["ref"], hyps[i]["hyp"])
            f += a; t += b
    row["hindi_survival"] = round(100 * f / t, 1) if t else None
    row["rtf"] = meta.get("rtf")
    row["vram_model_mb"] = meta.get("vram_model_mb")
    row["vram_peak_mb"] = meta.get("vram_peak_mb")
    row["first_partial_s"] = lat.get("first_partial_s")
    row["stable_lag_s"] = lat.get("stable_lag_s")
    rows.append(row)

cols = ["model", "mixed_wer", "mixed_cer", "hindi_survival", "hi_wer", "hi_cer", "en_wer", "en_cer",
        "all_wer", "rtf", "vram_peak_mb", "first_partial_s", "stable_lag_s"]
with open(ROOT / "results.csv", "w", newline="", encoding="utf-8") as fh:
    w = csv.DictWriter(fh, fieldnames=sorted({k for r in rows for k in r}, key=lambda k: (k != "model", k)))
    w.writeheader(); w.writerows(rows)
md = ["| " + " | ".join(cols) + " |", "|" + "---|" * len(cols)]
for r in sorted(rows, key=lambda r: r.get("mixed_wer") or 999):
    md.append("| " + " | ".join("" if r.get(c) is None else str(r.get(c)) for c in cols) + " |")
(ROOT / "results.md").write_text("\n".join(md) + "\n", encoding="utf-8")
print("\n".join(md))
