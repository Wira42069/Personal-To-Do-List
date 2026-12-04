"""Keel <-> BinusMaya: reads your class schedule and assignment deadlines from your own account.

  python binusmaya.py login --profile DIR      opens Edge so you can sign in yourself (Microsoft + MFA)
  python binusmaya.py fetch --profile DIR --raw FILE
                                               reads schedule/assignment data headlessly with that sign-in

Keel never sees your password: the sign-in lives in a browser profile folder inside Keel's data
folder, like any browser remembering you. BinusMaya has no public API, so `fetch` opens the site,
reads the data the dashboard itself loads (the to-do widget, the next class, notifications and the
BinusMaya calendar widget), and turns it into classes and deadlines. Output is one JSON object per
line on stdout.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import re
import sys
import time

BASE = "https://binusmaya.binus.ac.id/"

# The dashboard data Keel reads. Everything else the site loads (mail, profile, chat) is ignored
# and never saved.
SOURCES = {
    "todo": re.compile(r"func-bm7-course-prod/Widget/ToDo"),
    "upcoming": re.compile(r"func-bm7-course-prod/ClassSession/OngoingUpcoming"),
    "calendar": re.compile(r"/api/Calender/GetCalenderInformation"),
    "notifications": re.compile(r"func-bm7-notification-prod/Notification/Get"),
}
TODO_URL = "https://apim-bm7-prod-web.azure-api.net/func-bm7-course-prod/Widget/ToDo"
CALENDAR_URL = "https://func-bm5-widget-prod.azurewebsites.net/api/Calender/GetCalenderInformation"
MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
# "Assignment 2 for class LB02, Operating System will end soon, complete the assessment before Thursday, 03 Dec 2026 23:59 UTC+7."
ASSESSMENT_RE = re.compile(
    r"^(?P<what>.+?) for class (?P<cls>[A-Z0-9]+), (?P<course>.+?) will end soon, complete the assessment before \w+, "
    r"(?P<d>\d{1,2}) (?P<m>[A-Za-z]{3})\w* (?P<y>\d{4})(?: (?P<t>\d{1,2}:\d{2}))?",
    re.I,
)


def out(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def launch(p, profile, headless):
    opts = dict(user_data_dir=profile, headless=headless, viewport={"width": 1280, "height": 860})
    for channel in ("msedge", "chrome", None):
        try:
            return p.chromium.launch_persistent_context(channel=channel, **opts) if channel else p.chromium.launch_persistent_context(**opts)
        except Exception as e:  # try the next browser
            last = e
    raise last


def signed_in(url: str) -> bool:
    return url.startswith(BASE) and not re.search(r"login|logout|signin|auth", url, re.I)


def login(profile):
    from playwright.sync_api import sync_playwright

    good_api = {"n": 0}
    closed = {"v": False}
    with sync_playwright() as p:
        ctx = launch(p, profile, headless=False)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()

        def on_resp(r):
            if "azure-api.net" in r.url and r.status == 200 and "Refresh" not in r.url:
                good_api["n"] += 1

        def on_close(*_):
            closed["v"] = True

        ctx.on("response", on_resp)
        ctx.on("close", on_close)
        page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
        out({"type": "status", "message": "Sign in to BinusMaya in the Edge window. Keel will close it once you're in."})
        deadline = time.time() + 600

        def gone():
            out({"type": "login", "ok": False, "message": "The sign-in window was closed before you finished. Press Sign in to try again."})
            return 2

        while time.time() < deadline:
            # The page's address is cached after the window closes, so check for a live page explicitly.
            live = [pg for pg in ctx.pages if not pg.is_closed()] if not closed["v"] else []
            if not live:
                return gone()
            page = next((pg for pg in live if signed_in(pg.url)), live[0])
            if signed_in(page.url) and good_api["n"] >= 2:
                try:
                    page.wait_for_timeout(5000)  # let the site store its tokens
                    ctx.close()
                except Exception:
                    pass
                out({"type": "login", "ok": True, "message": "Signed in. Keel can now read your schedule."})
                return 0
            try:
                # Waiting through Playwright (not time.sleep) lets it notice responses and a closed window.
                page.wait_for_timeout(1500)
            except Exception:
                if closed["v"] or not [pg for pg in ctx.pages if not pg.is_closed()]:
                    return gone()
        try:
            ctx.close()
        except Exception:
            pass
        out({"type": "login", "ok": False, "message": "Timed out waiting for sign-in (10 minutes). Press Sign in to try again."})
        return 2


# ------------------------------------------------------------------ extraction

def as_dt(v):
    """Returns (naive local datetime, has_time) for the date formats APIs commonly use, else (None, False)."""
    if isinstance(v, (int, float)) and 1e12 < v < 4e12:  # epoch milliseconds
        return dt.datetime.fromtimestamp(v / 1000), True
    if not isinstance(v, str):
        return None, False
    s = v.strip()
    m = re.match(r"/Date\((\d+)", s)
    if m:
        return dt.datetime.fromtimestamp(int(m.group(1)) / 1000), True
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$", s)
    if not m:
        return None, False
    y, mo, d, hh, mm, ss, tz = m.groups()
    try:
        base = dt.datetime(int(y), int(mo), int(d), int(hh or 0), int(mm or 0), int(ss or 0))
    except ValueError:
        return None, False
    if tz:
        sign = -1 if tz.startswith("-") else 1
        offset = dt.timezone.utc if tz == "Z" else dt.timezone(sign * dt.timedelta(hours=int(tz[1:3]), minutes=int(tz[-2:])))
        base = base.replace(tzinfo=offset).astimezone().replace(tzinfo=None)
    return base, bool(hh)


def source_of(url):
    return next((name for name, rx in SOURCES.items() if rx.search(url)), None)


def key_of(*parts):
    return hashlib.sha1("|".join(str(x) for x in parts).encode()).hexdigest()[:16]


def extract(captures):
    """Classes, deadlines and campus dates from the dashboard's own data, one source at a time."""
    now = dt.datetime.now()
    lo, hi = now - dt.timedelta(days=21), now + dt.timedelta(days=200)
    by = {}
    for cap in captures:
        name = source_of(cap["url"])
        if name:
            by.setdefault(name, []).append(cap["body"])
    events = {}

    def add(ev):
        events[ev["key"]] = ev

    # Rooms and delivery mode, when the dashboard knows them (it does for the next class).
    rooms = {}
    for body in by.get("upcoming", []):
        for c in (body or {}).get("data") or []:
            where = " · ".join(x for x in [c.get("room"), c.get("classDeliveryMode"), c.get("location")] if x)
            rooms[c.get("sessionId") or c.get("id")] = where

    # Class sessions for the coming week. Each to-do item belongs to a session; the Wifi Attendance
    # (or virtual class) item carries the class time, the others the dates their materials open.
    sessions = {}
    for body in by.get("todo", []):
        for item in (body or {}).get("data") or []:
            r = item.get("resource") or {}
            sid = r.get("classSessionId")
            start, _ = as_dt(item.get("startDate"))
            end, _ = as_dt(item.get("endDate"))
            if not sid or not start:
                continue
            s = sessions.setdefault(sid, {"course": r.get("courseTitleEn") or r.get("courseTitleId") or "Class", "number": r.get("classSessionNumber"), "slot": None, "first": (start, end), "topics": [], "todo": [], "virtual": False})
            kind = (r.get("resourceType") or item.get("type") or "").lower()
            if kind in ("wifi attendance", "virtual class") and (s["slot"] is None or kind == "wifi attendance"):
                s["slot"] = (start, end)
            if item.get("type") == "virtual class":
                s["virtual"] = True
            for rd in item.get("resourcesDate") or []:
                topic = (rd.get("contentSubject") or "").strip()
                if topic and topic.lower() != "wifi attendance" and topic not in s["topics"]:
                    s["topics"].append(topic)
            text = (item.get("text") or "").strip()
            if text and text not in s["todo"]:
                s["todo"].append(text)
    for sid, s in sessions.items():
        start, end = s["slot"] or s["first"]
        if not (lo <= start <= hi):
            continue
        notes = []
        if s["number"]:
            notes.append(f"Session {s['number']}")
        if s["topics"]:
            notes.append("Topics: " + "; ".join(s["topics"]))
        if s["todo"]:
            notes.append("To complete: " + "; ".join(s["todo"]))
        add({
            "key": key_of("session", sid),
            "title": s["course"],
            "kind": "class",
            "date": start.strftime("%Y-%m-%d"),
            "start": start.strftime("%H:%M"),
            "end": end.strftime("%H:%M") if end and end.date() == start.date() else None,
            "course": s["course"][:160],
            "location": rooms.get(sid) or ("Virtual class" if s["virtual"] else ""),
            "notes": " · ".join(notes)[:900],
        })

    # Assignments that are about to close (BinusMaya announces them in notifications).
    for body in by.get("notifications", []):
        for n in (body or {}).get("notifications") or []:
            text = re.sub(r"\s+", " ", n.get("message") or n.get("title") or "").strip()
            m = ASSESSMENT_RE.search(text)
            if not m or m.group("m").lower()[:3] not in MONTHS:
                continue
            hh, mm = (m.group("t") or "23:59").split(":")
            due = dt.datetime(int(m.group("y")), MONTHS[m.group("m").lower()[:3]], int(m.group("d")), int(hh), int(mm))
            if not (lo <= due <= hi):
                continue
            course = m.group("course").strip()
            what = m.group("what").strip()
            add({
                "key": key_of("assessment", course, what, due.isoformat()),
                "title": f"{course}: {what}",
                "kind": "deadline",
                "date": due.strftime("%Y-%m-%d"),
                "start": due.strftime("%H:%M"),
                "end": None,
                "course": course[:160],
                "location": "",
                "notes": f"Class {m.group('cls')}. Submit on BinusMaya before {due.strftime('%d %b %Y %H:%M')}.",
            })

    # BinusMaya's own calendar widget: registration, payment and other campus dates.
    for body in by.get("calendar", []):
        for day in body or []:
            for it in (day or {}).get("items") or []:
                if it.get("completed") or it.get("isDisable"):
                    continue
                due, _ = as_dt(it.get("endDate"))
                if not due or not (lo <= due <= hi):
                    continue
                title = (it.get("title") or "").strip()
                if not title:
                    continue
                desc = (it.get("description") or "").strip()
                add({
                    "key": key_of("calendar", it.get("type"), title, it.get("endDate")),
                    "title": f"{title} ({desc})" if desc else title,
                    "kind": "deadline",
                    "date": due.strftime("%Y-%m-%d"),
                    "start": due.strftime("%H:%M") if (due.hour, due.minute) != (0, 0) else None,
                    "end": None,
                    "course": "",
                    "location": "",
                    "notes": " · ".join(x for x in [it.get("typeDescription"), it.get("info2Value") or it.get("date")] if x),
                })
    return sorted(events.values(), key=lambda e: (e["date"], e["start"] or ""))


def fetch(profile, raw_file):
    from playwright.sync_api import sync_playwright

    captures = []
    with sync_playwright() as p:
        ctx = launch(p, profile, headless=True)
        page = ctx.pages[0] if ctx.pages else ctx.new_page()

        def on_resp(r):
            try:
                if r.status != 200 or not source_of(r.url):
                    return
                captures.append({"url": r.url.split("?")[0], "body": r.json()})
            except Exception:
                pass

        auth = {}

        def on_req(r):
            # The dashboard's own signed-in headers for the course API, reused below for the same API.
            if not auth and "func-bm7-course-prod" in r.url:
                auth.update({k: v for k, v in r.headers.items() if not k.startswith(":") and k.lower() not in ("content-length", "host")})

        ctx.on("response", on_resp)
        ctx.on("request", on_req)
        page.goto(BASE, wait_until="domcontentloaded", timeout=60_000)
        for _ in range(40):
            page.wait_for_timeout(500)
            if auth and {source_of(c["url"]) for c in captures} >= {"upcoming", "notifications"}:
                break
        if not signed_in(page.url):
            ctx.close()
            out({"type": "result", "needsLogin": True, "message": "BinusMaya asked to sign in again."})
            return 3
        # The dashboard caches its widgets, so ask for them directly, the way the widgets do.
        if auth:
            have = {source_of(c["url"]) for c in captures}
            if "todo" not in have:
                items = []
                for n in range(1, 6):
                    try:
                        r = ctx.request.get(f"{TODO_URL}?type=upcoming&pageSize=50&pageNumber={n}&contentTypes=", headers=auth, timeout=30_000)
                        data = (r.json() or {}).get("data") if r.ok else None
                    except Exception:
                        data = None
                    if not data:
                        break
                    items += data
                    if len(data) < 50:
                        break
                captures.append({"url": TODO_URL, "body": {"data": items}})
            if "calendar" not in have:
                today = dt.date.today()
                try:
                    r = ctx.request.post(CALENDAR_URL, headers=auth, timeout=30_000, data=json.dumps({
                        "startDate": (today - dt.timedelta(days=7)).isoformat(),
                        "endDate": (today + dt.timedelta(days=150)).isoformat(),
                        "isCompleted": False,
                    }))
                    if r.ok:
                        captures.append({"url": CALENDAR_URL, "body": r.json()})
                except Exception:
                    pass
        ctx.close()
    if raw_file:
        try:
            with open(raw_file, "w", encoding="utf8") as f:
                json.dump({"at": dt.datetime.now().isoformat(), "captures": captures}, f, ensure_ascii=False)
        except Exception:
            pass
    events = extract(captures)
    out({"type": "result", "events": events, "captured": len(captures), "sources": sorted({source_of(c["url"]) for c in captures})})
    return 0


def main():
    # Keel runs this with -I, which ignores PYTHONIOENCODING; Keel reads stdout as UTF-8.
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["login", "fetch", "extract"])
    ap.add_argument("--profile", required=False)
    ap.add_argument("--raw", default="")
    a = ap.parse_args()
    try:
        if a.mode == "login":
            return login(a.profile)
        if a.mode == "extract":  # re-run extraction on a saved capture (for tuning)
            data = json.load(open(a.raw, encoding="utf8"))
            out({"type": "result", "events": extract(data["captures"]), "captured": len(data["captures"])})
            return 0
        return fetch(a.profile, a.raw)
    except ModuleNotFoundError as e:
        out({"type": "error", "message": f"Python is missing {e.name}. Point Keel at a Python with Playwright (your Bimay-sync .venv has it)."})
        return 4
    except Exception as e:
        out({"type": "error", "message": str(e)[:400]})
        return 1


if __name__ == "__main__":
    sys.exit(main())
