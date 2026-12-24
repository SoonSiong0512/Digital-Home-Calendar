"""
Home Calendar - a small server for a wall-mounted family calendar.

- Serves the web page in ./static
- Reads your Google / Outlook / Apple calendars through their iCal (.ics) links
- Stores events, chores, messages, calendars and weather areas you add on the screen
  in ./data (plain JSON files)

Run:  python3 app.py     then open http://localhost:8080
"""
import json
import math
import re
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
MESSAGES_FILE = DATA / "messages.json"
MAX_MESSAGES = 50
CALENDARS_FILE = DATA / "calendars.json"  # holds private iCal links, never sent to the page
WEATHER_FILE = DATA / "weather.json"
SETTINGS_FILE = DATA / "settings.json"  # choices made on the screen, such as the colour
MAX_WEATHER_AREAS = 6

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


def download_feed(url):
    """Download and parse an .ics feed. Raises if it isn't a readable calendar."""
    if url.startswith(("http://", "https://", "webcal://")):
        r = requests.get(url.replace("webcal://", "https://", 1), timeout=15)
        r.raise_for_status()
        raw = r.content
    else:  # local file path from config.json, handy for testing
        raw = (BASE / url).read_bytes()
    cal = icalendar.Calendar.from_ical(raw)
    if cal.name != "VCALENDAR":
        raise ValueError("not an iCal calendar")
    return cal


def error_summary(e):
    """Describe an error without the link in it: iCal links are private."""
    response = getattr(e, "response", None)
    return f"HTTP {response.status_code}" if response is not None else type(e).__name__


def feed_color(feed, cfg):
    """The colour picked on the screen, or the member's colour for calendars in config.json."""
    if feed.get("color"):
        return feed["color"]
    members = cfg.get("members", [])
    match = next((m for m in members if m["name"] == feed.get("member")), members[0] if members else {})
    return match.get("color", "#2F6F5E")


def valid_color(value):
    return isinstance(value, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", value) is not None


def all_feeds():
    """Calendars from config.json plus the ones added on the screen."""
    feeds = [{**f, "id": None} for f in load_config().get("calendars", []) if f.get("url", "").strip()]
    return feeds + read_json(CALENDARS_FILE, [])


def fetch_feed(url, refresh_minutes, name="Calendar"):
    """Download an .ics feed, cached so we don't hit Google every page refresh."""
    cached = feed_cache.get(url)
    if cached and time.time() - cached[0] < refresh_minutes * 60:
        return cached[1]
    try:
        cal = download_feed(url)
        feed_cache[url] = (time.time(), cal)
        return cal
    except Exception as e:  # keep showing the last good copy if the internet drops
        app.logger.warning("Calendar feed failed (%s): %s", name, error_summary(e))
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
    with lock:
        feeds = all_feeds()
    for feed in feeds:
        url = feed["url"].strip()
        name = feed.get("name", "Calendar")
        cal = fetch_feed(url, refresh, name)
        if cal is None:
            continue
        try:
            found = recurring_ical_events.of(cal).between(start, end)
        except Exception as e:  # one odd calendar shouldn't hide the others
            app.logger.warning("Calendar could not be read (%s): %s", name, error_summary(e))
            continue
        for ev in found:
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
                "color": feed_color(feed, cfg),
                "source": name,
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
    so the screen can reload itself after an edit in VS Code. Also changes when
    calendars or weather areas are edited, so the wall screen follows a phone."""
    files = [CONFIG_FILE, CALENDARS_FILE, WEATHER_FILE, SETTINGS_FILE, *(BASE / "static").rglob("*")]
    newest = max(f.stat().st_mtime for f in files if f.is_file())
    return jsonify({"version": str(newest)})


@app.get("/api/config")
def api_config():
    cfg = load_config()
    cfg.pop("calendars", None)  # keep private iCal links off the page
    with lock:
        cfg["color"] = read_json(SETTINGS_FILE, {}).get("color")  # None = the design's own colours
    return jsonify(cfg)


def bad_request(message, status=400):
    return jsonify({"error": message}), status


@app.put("/api/color")
def set_color():
    color = request.get_json().get("color")
    if color is not None and not valid_color(color):
        return bad_request("Choose a colour.")
    with lock:
        write_json(SETTINGS_FILE, {**read_json(SETTINGS_FILE, {}), "color": color})
    return "", 204


@app.get("/api/calendars")
def get_calendars():
    cfg = load_config()
    with lock:
        feeds = all_feeds()
    return jsonify([{"id": f["id"], "name": f.get("name", "Calendar"), "color": feed_color(f, cfg),
                     "editable": f["id"] is not None} for f in feeds])  # the link stays on the server


@app.post("/api/calendars")
def add_calendar():
    body = request.get_json()
    name = str(body.get("name") or "").strip()[:80]
    url = str(body.get("url") or "").strip()
    color = body.get("color")
    if not name or not url:
        return bad_request("Enter a name and a link.")
    if not url.lower().startswith(("http://", "https://", "webcal://")):
        return bad_request("The link must start with https:// or webcal://")
    if not valid_color(color):
        return bad_request("Choose a colour.")
    try:
        cal = download_feed(url)
        recurring_ical_events.of(cal).between(today_local(), today_local() + timedelta(days=42))
    except requests.HTTPError as e:
        return bad_request(f"The calendar service refused this link (error {e.response.status_code}). "
                           "In Google Calendar, copy the Secret address in iCal format.")
    except requests.RequestException:
        return bad_request("Couldn't reach that link. Check it and the internet connection.")
    except Exception:
        return bad_request("That link isn't an iCal calendar. "
                           "In Google Calendar, copy the Secret address in iCal format.")
    feed = {"id": uuid.uuid4().hex, "name": name, "color": color, "url": url}
    with lock:
        if any(f["url"].strip() == url for f in all_feeds()):
            return bad_request("This calendar has already been added.", 409)
        write_json(CALENDARS_FILE, read_json(CALENDARS_FILE, []) + [feed])
    feed_cache[url] = (time.time(), cal)
    return jsonify({"id": feed["id"], "name": name, "color": color, "editable": True}), 201


@app.patch("/api/calendars/<cal_id>")
def recolor_calendar(cal_id):
    color = request.get_json().get("color")
    if not valid_color(color):
        return bad_request("Choose a colour.")
    with lock:
        feeds = read_json(CALENDARS_FILE, [])
        feed = next((f for f in feeds if f["id"] == cal_id), None)
        if feed is None:
            abort(404)
        feed["color"] = color
        write_json(CALENDARS_FILE, feeds)
    return "", 204


@app.delete("/api/calendars/<cal_id>")
def delete_calendar(cal_id):
    with lock:
        feeds = read_json(CALENDARS_FILE, [])
        gone = next((f for f in feeds if f["id"] == cal_id), None)
        if gone is None:
            abort(404)
        write_json(CALENDARS_FILE, [f for f in feeds if f["id"] != cal_id])
    feed_cache.pop(gone["url"], None)
    return "", 204


def weather_areas():
    """Areas chosen on the screen, or the one in config.json until someone edits the list."""
    default = load_config().get("weather")
    return read_json(WEATHER_FILE, [{"id": "default", **default}] if default else [])


@app.get("/api/weather-areas")
def get_weather_areas():
    with lock:
        return jsonify(weather_areas())


@app.post("/api/weather-areas")
def add_weather_area():
    body = request.get_json()
    place = str(body.get("place") or "").strip()[:80]
    try:
        lat, lon = float(body["latitude"]), float(body["longitude"])
    except (KeyError, TypeError, ValueError):
        return bad_request("Choose a place from the search results.")
    if not place or not (math.isfinite(lat) and math.isfinite(lon) and abs(lat) <= 90 and abs(lon) <= 180):
        return bad_request("Choose a place from the search results.")
    with lock:
        areas = weather_areas()
        if len(areas) >= MAX_WEATHER_AREAS:
            return bad_request(f"You can show up to {MAX_WEATHER_AREAS} areas. Remove one first.")
        if any(abs(a["latitude"] - lat) < 0.01 and abs(a["longitude"] - lon) < 0.01 for a in areas):
            return bad_request("This area is already on the list.", 409)
        areas.append({"id": uuid.uuid4().hex, "place": place, "latitude": lat, "longitude": lon})
        write_json(WEATHER_FILE, areas)
    return jsonify(areas), 201


@app.delete("/api/weather-areas/<area_id>")
def delete_weather_area(area_id):
    with lock:
        areas = weather_areas()
        kept = [a for a in areas if a["id"] != area_id]
        if len(kept) == len(areas):
            abort(404)
        write_json(WEATHER_FILE, kept)
    return jsonify(kept)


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


@app.get("/api/messages")
def get_messages():
    with lock:
        return jsonify(read_json(MESSAGES_FILE, []))


@app.post("/api/messages")
def add_message():
    body = request.get_json()
    text = str(body.get("text") or "").strip()[:300]
    if not text:
        return bad_request("Write a message first.")
    message = {"id": uuid.uuid4().hex, "text": text, "from": str(body.get("from") or "").strip()[:80],
               "created": datetime.now(tz()).isoformat(timespec="seconds")}
    with lock:
        messages = read_json(MESSAGES_FILE, [])
        if len(messages) >= MAX_MESSAGES:
            return bad_request("The board is full. Delete an old message first.")
        write_json(MESSAGES_FILE, [message] + messages)  # newest first
    return jsonify(message), 201


@app.delete("/api/messages/<message_id>")
def delete_message(message_id):
    with lock:
        messages = read_json(MESSAGES_FILE, [])
        write_json(MESSAGES_FILE, [m for m in messages if m["id"] != message_id])
    return "", 204


if __name__ == "__main__":
    cfg = load_config()
    app.run(host=cfg.get("host", "0.0.0.0"), port=cfg.get("port", 8080))
