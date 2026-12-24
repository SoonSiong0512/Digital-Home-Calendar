"""
Home Calendar - a small server for a wall-mounted family calendar.

- Serves the web page in ./static
- Reads your Google / Outlook / Apple calendars through their iCal (.ics) links
- Stores events and chores you add on the screen in ./data (plain JSON files)

Run:  python3 app.py     then open http://localhost:8080
"""
import json
import threading
import time
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import icalendar
import recurring_ical_events
import requests
from flask import Flask, abort, jsonify, request, send_from_directory

BASE = Path(__file__).parent
DATA = BASE / "data"
DATA.mkdir(exist_ok=True)
CONFIG_FILE = BASE / "config.json"
EVENTS_FILE = DATA / "events.json"
CHORES_FILE = DATA / "chores.json"

app = Flask(__name__, static_folder=None)
lock = threading.Lock()
feed_cache = {}  # url -> (fetched_at, calendar)


# ---------- helpers ----------

def load_config():
    with open(CONFIG_FILE, encoding="utf-8") as f:
        return json.load(f)


def tz():
    return ZoneInfo(load_config().get("timezone", "UTC"))


def read_json(path, default):
    if not path.exists():
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, data):
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    tmp.replace(path)  # atomic, so a power cut can't corrupt the file


def today_local():
    return datetime.now(tz()).date()


def fetch_feed(url, refresh_minutes):
    """Download an .ics feed, cached so we don't hit Google every page refresh."""
    cached = feed_cache.get(url)
    if cached and time.time() - cached[0] < refresh_minutes * 60:
        return cached[1]
    try:
        if url.startswith(("http://", "https://", "webcal://")):
            r = requests.get(url.replace("webcal://", "https://"), timeout=15)
            r.raise_for_status()
            raw = r.content
        else:  # local file path, handy for testing
            raw = (BASE / url).read_bytes()
        cal = icalendar.Calendar.from_ical(raw)
        feed_cache[url] = (time.time(), cal)
        return cal
    except Exception as e:  # keep showing the last good copy if the internet drops
        app.logger.warning("Calendar feed failed (%s): %s", url[:60], e)
        return cached[1] if cached else None


def to_iso(value, local_tz):
    """Return (iso_string, all_day)."""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=local_tz)
        return value.astimezone(local_tz).isoformat(), False
    return value.isoformat(), True


def feed_events(start, end):
    cfg = load_config()
    local_tz = tz()
    refresh = cfg.get("refresh_minutes", 10)
    out = []
    for feed in cfg.get("calendars", []):
        url = feed.get("url", "").strip()
        if not url:
            continue
        cal = fetch_feed(url, refresh)
        if cal is None:
            continue
        for ev in recurring_ical_events.of(cal).between(start, end):
            s, all_day = to_iso(ev.decoded("DTSTART"), local_tz)
            if ev.get("DTEND"):
                e, _ = to_iso(ev.decoded("DTEND"), local_tz)
            elif ev.get("DURATION"):
                e, _ = to_iso(ev.decoded("DTSTART") + ev.decoded("DURATION"), local_tz)
            else:
                e = s
            out.append({
                "id": f"feed-{hash((url, str(ev.get('UID')), s))}",
                "title": str(ev.get("SUMMARY", "(No title)")),
                "location": str(ev.get("LOCATION", "") or ""),
                "start": s,
                "end": e,
                "all_day": all_day,
                "member": feed.get("member", ""),
                "source": feed.get("name", "Calendar"),
                "editable": False,
            })
    return out


# ---------- pages ----------

@app.get("/")
def index():
    return send_from_directory(BASE / "static", "index.html")


@app.get("/static/<path:name>")
def static_files(name):
    return send_from_directory(BASE / "static", name)


# ---------- API ----------

@app.get("/api/version")
def api_version():
    """Changes whenever you save a file in static/ or config.json,
    so the screen can reload itself after an edit in VS Code."""
    files = [CONFIG_FILE, *(BASE / "static").rglob("*")]
    newest = max(f.stat().st_mtime for f in files if f.is_file())
    return jsonify({"version": str(newest)})


@app.get("/api/config")
def api_config():
    cfg = load_config()
    cfg.pop("calendars", None)  # keep private iCal links off the page
    return jsonify(cfg)


@app.get("/api/events")
def api_events():
    try:
        start = date.fromisoformat(request.args["start"])
        end = date.fromisoformat(request.args["end"])
    except (KeyError, ValueError):
        abort(400, "start and end must be YYYY-MM-DD")
    events = feed_events(start, end)
    with lock:
        local = read_json(EVENTS_FILE, [])
    for ev in local:
        ev_start = ev["start"][:10]
        ev_end = ev["end"][:10]
        if ev_end >= start.isoformat() and ev_start <= end.isoformat():
            events.append({**ev, "source": "This screen", "editable": True})
    events.sort(key=lambda e: (e["start"][:10], not e["all_day"], e["start"]))
    return jsonify(events)


@app.post("/api/events")
def add_event():
    body = request.get_json(force=True)
    title = (body.get("title") or "").strip()
    if not title or not body.get("start"):
        abort(400, "title and start are required")
    def norm(v):  # store timed events in local time so date filtering is simple
        if "T" in v:
            return datetime.fromisoformat(v.replace("Z", "+00:00")).astimezone(tz()).isoformat()
        return v[:10]
    body["start"] = norm(body["start"])
    body["end"] = norm(body.get("end") or body["start"])
    ev = {
        "id": uuid.uuid4().hex,
        "title": title[:120],
        "location": (body.get("location") or "")[:120],
        "start": body["start"],
        "end": body["end"],
        "all_day": bool(body.get("all_day")),
        "member": body.get("member", ""),
    }
    with lock:
        events = read_json(EVENTS_FILE, [])
        events.append(ev)
        write_json(EVENTS_FILE, events)
    return jsonify(ev), 201


@app.delete("/api/events/<ev_id>")
def delete_event(ev_id):
    with lock:
        events = read_json(EVENTS_FILE, [])
        kept = [e for e in events if e["id"] != ev_id]
        if len(kept) == len(events):
            abort(404)
        write_json(EVENTS_FILE, kept)
    return "", 204


def chores_with_status():
    """Daily chores reset themselves each morning."""
    today = today_local().isoformat()
    chores = read_json(CHORES_FILE, [])
    for c in chores:
        c["done"] = c.get("done_on") == today if c.get("daily") else bool(c.get("done_on"))
    return chores


@app.get("/api/chores")
def get_chores():
    with lock:
        return jsonify(chores_with_status())


@app.post("/api/chores")
def add_chore():
    body = request.get_json(force=True)
    title = (body.get("title") or "").strip()
    if not title:
        abort(400, "title is required")
    chore = {"id": uuid.uuid4().hex, "title": title[:80],
             "member": body.get("member", ""), "daily": bool(body.get("daily")),
             "done_on": None}
    with lock:
        chores = read_json(CHORES_FILE, [])
        chores.append(chore)
        write_json(CHORES_FILE, chores)
    return jsonify(chore), 201


@app.patch("/api/chores/<chore_id>")
def toggle_chore(chore_id):
    done = bool(request.get_json(force=True).get("done"))
    with lock:
        chores = read_json(CHORES_FILE, [])
        for c in chores:
            if c["id"] == chore_id:
                c["done_on"] = today_local().isoformat() if done else None
                break
        else:
            abort(404)
        write_json(CHORES_FILE, chores)
        return jsonify(chores_with_status())


@app.delete("/api/chores/<chore_id>")
def delete_chore(chore_id):
    with lock:
        chores = read_json(CHORES_FILE, [])
        write_json(CHORES_FILE, [c for c in chores if c["id"] != chore_id])
    return "", 204


if __name__ == "__main__":
    cfg = load_config()
    app.run(host=cfg.get("host", "0.0.0.0"), port=cfg.get("port", 8080))
