"""Keel library indexer: pulls readable passages out of your own books (PDF and EPUB).

Reads a JSON job file (written by Keel) listing the books, extracts text locally, splits it into
passages, scores each for how well it stands on its own and which themes it speaks to, and writes
data/library/passages.json. Nothing leaves this computer. Each book is cached by path, size and
modification time, so re-indexing only reads new or changed books.

Progress goes to stdout as one JSON object per line.
"""

from __future__ import annotations

import hashlib
import html
import json
import os
import re
import sys
import time
import zipfile
from html.parser import HTMLParser
from posixpath import dirname as zdirname, join as zjoin, normpath as znormpath

VERSION = 4

THEMES = {
    "courage": r"courag|\bfear|afraid|\bbrave|\bdare|daring|anxi|terror|\bdread|cowar|\bbold|venture",
    "responsibility": r"responsib|\bduty|\bburden|\bcarry|\bguilt|obligat|answerab",
    "work": r"\bwork|\blabou?r|\btask|\beffort|\btoil|\bdiligen|industr|\bdeed|\bvocation",
    "discipline": r"disciplin|\bhabit|\bpractice|\bpractise|\bpatien|\bwill\b|willpower|self-control|\brestrain|\bresolv|persever|\bstrength",
    "suffering": r"suffer|\bpain|\bmisery|\bdespair|\bgrief|\bsorrow|tragic|\bwound",
    "meaning": r"meaning|purpose|\bsoul|\bspirit|\bgod\b|\bfaith|\beternal|\bsacred|\bwhy\b",
    "love": r"\blove|\bkind|\bcompassion|\bforgiv|\bmerc|\bheart|\bcharit|\btender",
    "others": r"\bfriend|\bneighbo|\bother people|\bcompan|\bsociety|\bconversation|\blaugh|\bstranger|\bshame|\bpride",
    "self": r"\bshadow|unconscious|individuat|\bpersona\b|\bthe self\b|\bego\b|\bpsyche|\barchetyp|\bdream",
    "learning": r"\blearn|\bknowledge|\bunderstand|\bintellig|\bdevelop|\bthink|\bmemor|\bstudy|\bcurios|\bplay\b",
    "truth": r"\btruth|\btrue\b|\blie\b|\blies\b|\blying|\bhonest|\bdecei|\bsincer",
    "time": r"\btime\b|\bdeath|\bdie\b|\bdying|\bmortal|\bdays\b|\btomorrow|\bfuture|\bhour",
    "craft": r"\bskill|\bmaster|\bcraft|\bdeliberate|\bfocus|\battention|\bdistract|\bconcentrat|\bdeep work",
}
THEME_RE = {k: re.compile(v, re.I) for k, v in THEMES.items()}

CHARACTERS = {
    "Alyosha": r"\bAly[oe]sha\b|\bAlexey\b|\bAlexei\b|\bAliosha\b",
    "Ivan Karamazov": r"\bIvan\b",
    "Dmitri Karamazov": r"\bDmitri\b|\bMitya\b",
    "Father Zosima": r"\bZossima\b|\bZosima\b",
    "Prince Myshkin": r"\bMyshkin\b|\bMuishkin\b|\bMyshkine?\b|\bthe [Pp]rince\b",
    "Raskolnikov": r"\bRaskolnikov\b|\bRodya\b|\bRodion\b",
    "Sonya": r"\bSon[iy]a\b",
    "Stavrogin": r"\bStavrogin\b",
    "Kirillov": r"\bKirillov\b",
    "Shatov": r"\bShatov\b",
    "Grushenka": r"\bGrushenka\b",
    "Aglaya": r"\bAglaya\b",
    "Nastasya Filippovna": r"\bNastas[yi]a\b",
    "Zarathustra": r"\bZarathustra\b",
}
CHAR_RE = {k: re.compile(v) for k, v in CHARACTERS.items()}

JUNK_RE = re.compile(r"\bibid\b|\bop\. cit|\bcf\.|\bpp?\.\s*\d|\bFig\.|\bTable \d|ISBN|Copyright|All rights reserved|\bCHAPTER\b|Contents|www\.|https?://|\bet al\.", re.I)
UNIVERSAL_RE = re.compile(r"\byou\b|\bone must\b|\bwe must\b|\bman\b|\bmen\b|\bhuman\b|\blife\b|\bmust\b|\bnever\b|\balways\b", re.I)
SENT_RE = re.compile(r"[^.!?…]+(?:[.!?…]+[\"”’)]?|$)\s*")


# Some PDFs carry Windows-1252 punctuation as C1 control characters.
C1_FIX = str.maketrans({"\x91": "‘", "\x92": "’", "\x93": "“", "\x94": "”", "\x96": "–", "\x97": "—", "\x85": "…", "\x95": "•"})
# Running heads such as "The Brothers Karamazov 392 of 1631".
HEADER_RE = re.compile(r"^[A-Z][\w' ,:-]{2,80}\s\d{1,4} of \d{3,5}\b\s*")


def emit(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


# ------------------------------------------------------------------ extraction

def clean_page(text: str) -> list[str]:
    """Turns one page of PDF text into paragraphs: rejoins hyphenated words and wrapped lines."""
    text = text.replace("­\n", "").replace("­", "").replace("\r", "")
    text = text.translate(C1_FIX)
    text = re.sub(r"\A\s*[^\n]{0,90}\n\s*\d{1,4} of \d{3,5}\s*\n", "", text)
    text = re.sub(r"(?m)^\s*\d{1,4} of \d{3,5}\s*$", "", text)
    text = re.sub(r"(\w)-\n\s*(\w)", r"\1\2", text)
    lines = [HEADER_RE.sub("", l.rstrip()) for l in text.split("\n")]
    lengths = sorted(len(l.strip()) for l in lines if len(l.strip()) > 20)
    median = lengths[len(lengths) // 2] if lengths else 60
    paras, cur = [], []
    for l in lines:
        s = l.strip()
        if not s:
            if cur:
                paras.append(" ".join(cur))
                cur = []
            continue
        # Lone page numbers and running heads.
        if re.fullmatch(r"[\divxlcIVXLC]{1,6}", s) or (len(s) < 40 and s.isupper()):
            continue
        cur.append(s)
        if len(s) < 0.72 * median and re.search(r"[.!?:\"”’]$", s):
            paras.append(" ".join(cur))
            cur = []
    if cur:
        paras.append(" ".join(cur))
    return [re.sub(r"\s{2,}", " ", p).strip() for p in paras if p.strip()]


def pdf_units(path: str, max_pages: int):
    from pypdf import PdfReader  # imported here so EPUB-only runs work without it

    reader = PdfReader(path)
    n = len(reader.pages)
    chars = 0
    for i in range(min(n, max_pages)):
        try:
            t = reader.pages[i].extract_text() or ""
        except Exception:
            t = ""
        chars += len(t)
        if i == 24 and chars < 2500:
            raise RuntimeError("no text layer (scanned book)")
        for p in clean_page(t):
            yield i + 1, p


class _Text(HTMLParser):
    BLOCK = {"p", "div", "br", "h1", "h2", "h3", "h4", "li", "blockquote", "tr", "section"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts, self.buf, self.skip = [], [], 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head"):
            self.skip += 1
        if tag in self.BLOCK:
            self.flush()

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head"):
            self.skip = max(0, self.skip - 1)
        if tag in self.BLOCK:
            self.flush()

    def handle_data(self, data):
        if not self.skip:
            self.buf.append(data)

    def flush(self):
        s = re.sub(r"\s+", " ", "".join(self.buf)).strip()
        if s:
            self.parts.append(s)
        self.buf = []


def epub_units(path: str, max_pages: int):
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        container = z.read("META-INF/container.xml").decode("utf8", "replace")
        opf_path = re.search(r'full-path="([^"]+)"', container).group(1)
        opf = z.read(opf_path).decode("utf8", "replace")
        base = zdirname(opf_path)
        manifest = {m.group(1): html.unescape(m.group(2)) for m in re.finditer(r'<item\b[^>]*\bid="([^"]+)"[^>]*\bhref="([^"]+)"', opf)}
        manifest.update({m.group(2): html.unescape(m.group(1)) for m in re.finditer(r'<item\b[^>]*\bhref="([^"]+)"[^>]*\bid="([^"]+)"', opf)})
        spine = re.findall(r'<itemref\b[^>]*\bidref="([^"]+)"', opf)
        section = 0
        for idref in spine:
            href = manifest.get(idref)
            if not href:
                continue
            full = znormpath(zjoin(base, href.split("#")[0])) if base else href.split("#")[0]
            if full not in names:
                continue
            section += 1
            if section > max_pages:
                break
            parser = _Text()
            parser.feed(z.read(full).decode("utf8", "replace"))
            parser.flush()
            for p in parser.parts:
                yield section, p


# ------------------------------------------------------------------ passages

def windows(paragraphs):
    """Yields (page, text, context_before) candidates of a readable length."""
    pending, pending_page, prev = [], None, ""
    for page, p in paragraphs:
        if len(p) < 30 and not re.search(r"[\"“”]", p):
            prev = p
            continue
        if len(p) <= 950:
            if pending and sum(len(x) for x in pending) + len(p) <= 900:
                pending.append(p)
            else:
                if pending:
                    yield pending_page, " ".join(pending), prev
                    prev = pending[-1]
                pending, pending_page = [p], page
            if sum(len(x) for x in pending) >= 260:
                yield pending_page, " ".join(pending), prev
                prev = pending[-1]
                pending = []
            continue
        if pending:
            yield pending_page, " ".join(pending), prev
            pending = []
        sents = [m.group(0).strip() for m in SENT_RE.finditer(p) if m.group(0).strip()]
        chunk = []
        for s in sents:
            chunk.append(s)
            if sum(len(x) for x in chunk) >= 420:
                yield page, " ".join(chunk), prev
                prev = chunk[-1]
                chunk = []
        if chunk and sum(len(x) for x in chunk) >= 200:
            yield page, " ".join(chunk), prev
    if pending:
        yield pending_page, " ".join(pending), prev


def score(text: str, novel: bool):
    n = len(text)
    if n < 160 or n > 1100:
        return None, [], 0
    letters = sum(c.isalpha() for c in text)
    digits = sum(c.isdigit() for c in text)
    odd = sum(1 for c in text if c in "�□�" or (ord(c) > 0x2FFF and not 0x3000 <= ord(c) <= 0x9FFF))
    if letters / n < 0.72 or odd > 2:
        return None, [], 0
    s = 0.0
    hits = {}
    for k, rx in THEME_RE.items():
        c = len(rx.findall(text))
        if c:
            hits[k] = c
    s += min(sum(hits.values()), 8) * 0.8
    s += min(len(UNIVERSAL_RE.findall(text)), 5) * 0.5
    if digits / n > 0.015:
        s -= 3
    if JUNK_RE.search(text):
        s -= 4
    if re.search(r"\[\d+\]|\(\d{4}\)|\d+n\b", text):
        s -= 1.5
    if text[0].islower():
        s -= 1.5
    if not re.search(r"[.!?…][\"”’)]?$", text):
        s -= 2
    upper_words = len(re.findall(r"\b[A-Z]{4,}\b", text))
    if upper_words > 2:
        s -= 2
    if novel and re.search(r"[\"“”]", text):
        s += 1.0
    if 250 <= n <= 750:
        s += 1
    themes = [k for k, _ in sorted(hits.items(), key=lambda kv: -kv[1])][:4]
    return s, themes, sum(hits.values())


def character_of(text: str, before: str):
    best, best_n = "", 0
    for name, rx in CHAR_RE.items():
        n = len(rx.findall(text)) * 2 + len(rx.findall(before[-400:]))
        if n > best_n:
            best, best_n = name, n
    return best if best_n >= 2 else ""


def index_book(book: dict, max_pages: int):
    path = book["path"]
    novel = bool(book.get("novel"))
    units = epub_units(path, max_pages) if path.lower().endswith(".epub") else pdf_units(path, max_pages)
    cands = []
    last_page = 1
    for page, text, before in windows(units):
        last_page = max(last_page, page or 1)
        sc, themes, theme_hits = score(text, novel)
        if sc is None or sc < 2.5 or theme_hits == 0:
            continue
        char = character_of(text, before) if novel else ""
        if char:
            sc += 1.5
        cands.append({"page": page, "text": text, "themes": themes, "score": round(sc, 2), "character": char})
    if not cands:
        return [], last_page
    # Keep the strongest passages, spread through the whole book rather than bunched in one chapter.
    keep = max(30, min(260, last_page // 3 if not path.lower().endswith(".epub") else 160))
    segments = 10
    per = max(2, keep // segments)
    chosen = []
    for i in range(segments):
        lo, hi = last_page * i / segments, last_page * (i + 1) / segments
        seg = sorted((c for c in cands if lo <= (c["page"] or 0) < hi + (1 if i == segments - 1 else 0)), key=lambda c: -c["score"])
        chosen.extend(seg[:per])
    ids = {id(c) for c in chosen}
    rest = sorted((c for c in cands if id(c) not in ids), key=lambda c: -c["score"])
    chosen.extend(rest[: max(0, keep - len(chosen))])
    out = []
    for c in chosen:
        h = hashlib.sha1(f'{book["title"]}|{c["page"]}|{c["text"][:80]}'.encode("utf8")).hexdigest()[:12]
        out.append({"id": h, "figure": book["figure"], "book": book["title"], "page": c["page"], "unit": "section" if path.lower().endswith(".epub") else "page", **{k: c[k] for k in ("text", "themes", "score", "character")}})
    return out, last_page


def main():
    # Keel runs this with -I, which ignores PYTHONIOENCODING; Keel reads stdout as UTF-8.
    sys.stdout.reconfigure(encoding="utf-8")
    job = json.load(open(sys.argv[1], encoding="utf8"))
    out_dir = job["out"]
    cache_dir = os.path.join(out_dir, "cache")
    os.makedirs(cache_dir, exist_ok=True)
    max_pages = int(job.get("maxPages") or 900)
    books = job["books"]
    all_passages, report = [], []
    for i, book in enumerate(books):
        t0 = time.time()
        try:
            st = os.stat(book["path"])
            key = hashlib.sha1(f'{VERSION}|{book["path"]}|{st.st_size}|{int(st.st_mtime)}|{max_pages}|{book["figure"]}|{book.get("novel")}'.encode("utf8")).hexdigest()[:16]
            cache = os.path.join(cache_dir, key + ".json")
            if os.path.exists(cache):
                data = json.load(open(cache, encoding="utf8"))
                cached = True
            else:
                passages, pages = index_book(book, max_pages)
                data = {"passages": passages, "pages": pages}
                json.dump(data, open(cache, "w", encoding="utf8"), ensure_ascii=False)
                cached = False
            all_passages.extend(data["passages"])
            info = {"title": book["title"], "figure": book["figure"], "path": book["path"], "passages": len(data["passages"]), "pages": data.get("pages"), "ok": True}
            emit({"type": "progress", "done": i + 1, "total": len(books), "book": book["title"], "passages": len(data["passages"]), "cached": cached, "seconds": round(time.time() - t0, 1)})
        except Exception as e:  # one bad book shouldn't stop the rest
            info = {"title": book["title"], "figure": book["figure"], "path": book["path"], "passages": 0, "ok": False, "error": str(e)[:200]}
            emit({"type": "progress", "done": i + 1, "total": len(books), "book": book["title"], "passages": 0, "error": str(e)[:200]})
        report.append(info)
    tmp = os.path.join(out_dir, "passages.json.tmp")
    with open(tmp, "w", encoding="utf8") as f:
        json.dump({"version": VERSION, "builtAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "books": report, "passages": all_passages}, f, ensure_ascii=False)
    os.replace(tmp, os.path.join(out_dir, "passages.json"))
    emit({"type": "done", "passages": len(all_passages), "books": len(report)})


if __name__ == "__main__":
    main()
