"""Script-agnostic scoring for Hindi / English / Hinglish ASR.

Every reference and hypothesis is reduced to a loose Roman "skeleton" so that
Devanagari (काम), Roman Hinglish (kaam) and IAST (kāma) compare equal:
  1. NFC, lowercase, strip punctuation (keeping Devanagari marks)
  2. Devanagari: Hindi schwa deletion (सबसे -> sabse), nukta folding (बड़ी -> badi),
     IAST transliteration, strip diacritics
  3. Phonetic folding on both sides: long vowels, aspirates, doubled letters,
     nasal endings (mein/में), w/v, z/j, ph/f, q/k, yah/ye, vah/vo, small numbers
Main metrics: skeleton WER and CER. Native WER (no transliteration) is also
reported because it is what a Devanagari-reference benchmark would show.
"""
import difflib
import re
import unicodedata

import jiwer
from indic_transliteration import sanscript

DEVA = re.compile(r"[ऀ-ॿ]")
PUNCT = re.compile(r"[^\w\sऀ-ॣ०-ॿ]")  # keeps matras; drops danda ।॥
VIRAMA, NUKTA = "्", "़"
NUKTA_MAP = {"ड़": "ड", "ढ़": "ढ", "क़": "क", "ख़": "ख",
             "ग़": "ग", "ज़": "ज", "फ़": "फ", "य़": "य"}
NUMS = ("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
        "fifteen sixteen seventeen eighteen nineteen twenty").split()
SAME = {"yah": "ye", "yeh": "ye", "vah": "vo", "voh": "vo", "veh": "vo"}


def basic(text: str) -> str:
    t = unicodedata.normalize("NFC", text).lower()
    t = t.replace("।", " ").replace("॥", " ")
    t = PUNCT.sub(" ", t)
    t = t.replace("_", " ")
    return " ".join(t.split())


def _is_cons(c):
    return "क" <= c <= "ह"


def _is_sign(c):  # matras, virama, anusvara, chandrabindu, visarga
    return "ा" <= c <= "्" or c in "ँंः"


def schwa_delete(word: str) -> str:
    """Drop the inherent 'a' word-finally and in V C _ C V context (right to left)."""
    w = "".join(NUKTA_MAP.get(c, c) for c in unicodedata.normalize("NFC", word)).replace(NUKTA, "")
    units = []  # [base char, attached signs]
    for c in w:
        if _is_sign(c) and units:
            units[-1][1] += c
        else:
            units.append([c, ""])
    schwa = [_is_cons(b) and s == "" for b, s in units]
    vowel = [not (_is_cons(b) and s.endswith(VIRAMA)) for b, s in units]
    n = len(units)
    if n > 1 and schwa[-1]:
        units[-1][1] = VIRAMA
        schwa[-1] = vowel[-1] = False
    for i in range(n - 2, 0, -1):
        if schwa[i] and vowel[i - 1] and vowel[i + 1] and _is_cons(units[i + 1][0]):
            units[i][1] = VIRAMA
            schwa[i] = vowel[i] = False
    return "".join(b + s for b, s in units)


def deva_to_roman(word: str) -> str:
    w = schwa_delete(word).replace("ं", "n").replace("ँ", "n")  # anusvara -> n
    r = sanscript.transliterate(w, sanscript.DEVANAGARI, sanscript.IAST)
    r = "".join(c for c in unicodedata.normalize("NFD", r) if unicodedata.category(c) != "Mn")
    return r.lower()


def fold(word: str) -> str:
    w = word
    if w.isdigit() and int(w) <= 20:
        w = NUMS[int(w)]
    if DEVA.search(w):
        w = deva_to_roman(w)
    w = re.sub(r"[^a-z0-9]", "", w)
    w = SAME.get(w, w)
    w = w.replace("ph", "f").replace("w", "v").replace("z", "j").replace("q", "k")
    w = re.sub(r"(?<=[bcdfghjklmnprstvy])h", "", w)  # aspirates: kh->k, chh->c, sh->s
    w = w.replace("ee", "i").replace("oo", "u").replace("ei", "e").replace("ai", "e")
    w = re.sub(r"(.)\1+", r"\1", w)  # aa->a, cc->c
    if len(w) > 2:
        w = re.sub(r"(?<=[aeiou])n$", "", w)  # nasal endings: mein/men, hain/hai
    if len(w) > 4:
        w = re.sub(r"(?<=[^aeiou])a(?=[^aeiou][aeiou])", "", w)  # roman schwa: sabase -> sabse
    return w


def skeleton(text: str) -> str:
    return " ".join(f for f in (fold(w) for w in basic(text).split()) if f)


def hindi_words(ref: str):
    return [fold(w) for w in basic(ref).split() if DEVA.search(w)]


def hindi_survival(ref: str, hyp: str):
    """(found, total): Devanagari words in ref whose skeleton appears in hyp (fuzzy >= 0.75)."""
    want = [w for w in hindi_words(ref) if w]
    pool = skeleton(hyp).split()
    found = 0
    for w in want:
        best_i, best = -1, 0.0
        for i, h in enumerate(pool):
            s = 1.0 if h == w else difflib.SequenceMatcher(None, w, h).ratio()
            if s > best:
                best_i, best = i, s
        if best >= 0.75:
            found += 1
            pool.pop(best_i)
    return found, len(want)


def corpus_scores(refs, hyps):
    sk_r = [skeleton(r) or "<empty>" for r in refs]
    sk_h = [skeleton(h) for h in hyps]
    nat_r = [basic(r) or "<empty>" for r in refs]
    nat_h = [basic(h) for h in hyps]
    return {
        "wer": jiwer.wer(sk_r, sk_h),
        "cer": jiwer.cer(sk_r, sk_h),
        "native_wer": jiwer.wer(nat_r, nat_h),
    }


if __name__ == "__main__":
    pairs = [
        ("मैंने कुछ इधर उधर का काम किया", "maine kuchh idhar udhar ka kaam kiya"),
        ("मेरा favourite festival Diwali है", "mera favourite festival diwali hai"),
        ("बड़ी से बड़ी बीमारी भी कुछ नहीं कर सकती", "badi se badi bimaari bhi kuchh nahin kar sakti"),
        ("सबसे पहले आपको अपना काम करना था में", "sabse pahle aapko apna kaam karna tha mein"),
        ("क्या यह अच्छा है", "kya ye achchha hai"),
        ("My day was great, had biryani", "my day was great had biryani"),
    ]
    for r, h in pairs:
        s = corpus_scores([r], [h])
        print(f"wer={s['wer']:.2f}  {skeleton(r)}  |  {skeleton(h)}")
