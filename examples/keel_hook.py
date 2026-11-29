"""
keel_hook.py: let your own Python tools talk to Keel (standard library only).

Example: in your game timer, right after a game process is detected, call

    from keel_hook import keel_pull
    keel_pull("Opened Probably Stolen", intensity=4)

Keel logs the short-term pull and, if Keel is open in a browser, shows its
"Feeling a pull?" screen right away. If Keel isn't running, nothing happens and
your tool carries on.
"""

import json
import time
import urllib.request

KEEL = "http://127.0.0.1:5335"


def _call(method, path, body=None, timeout=2):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        f"{KEEL}{path}",
        data=data,
        method=method,
        headers={"Content-Type": "application/json", "X-Keel-Client": "python-hook"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except Exception:
        return None  # Keel isn't running; never get in the way


def keel_pull(what, intensity=3, prompt=True, source="game timer"):
    """Log a short-term pull. With prompt=True, Keel opens its grounding screen."""
    return _call("POST", "/api/pulls", {"text": what, "intensity": intensity, "prompt": prompt, "source": source})


def keel_wait_for_choice(pull, timeout_s=120):
    """After keel_pull(), wait for what you chose in Keel: 'rode', 'break' or 'allowed' (or None)."""
    if not pull:
        return None
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        p = _call("GET", f"/api/pulls/{pull['id']}")
        if p and p.get("outcome"):
            return p["outcome"]
        time.sleep(2)
    return None


def keel_add(*tasks, date=None):
    """Add tasks to Keel, written naturally: keel_add("stretch 10m #health", "call mom tomorrow")."""
    return _call("POST", "/api/capture", {"tasks": list(tasks), **({"date": date} if date else {})})


def keel_today():
    """Today's plan: {'date', 'northStar', 'tasks': [...], ...}."""
    return _call("GET", "/api/today")


if __name__ == "__main__":
    print(keel_today() or "Keel isn't running. Start it with 'Start Keel.cmd'.")
