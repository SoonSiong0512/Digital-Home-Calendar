/* Home Calendar – front end. Plain JavaScript, no build step. */

const state = {
  config: null,
  view: "week",          // "week" or "month"
  anchor: startOfDay(new Date()),
  events: [],
  chores: [],
  manualTheme: null,     // null = follow night_mode times
  lastDay: dayKey(new Date()),
};

const $ = (sel) => document.querySelector(sel);
const DAY_MS = 86400000;

/* ---------- date helpers ---------- */
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function parseDay(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
const fmt = (opts) => new Intl.DateTimeFormat(undefined, opts);
function timeText(d) {
  return fmt({ hour: "numeric", minute: "2-digit", hour12: !state.config?.time_format_24h }).format(d);
}

/* Which days an event touches. iCal all-day end dates are exclusive. */
function eventCovers(ev, key) {
  if (ev.all_day) {
    const s = ev.start.slice(0, 10);
    let e = ev.end.slice(0, 10);
    if (e <= s) e = dayKey(addDays(parseDay(s), 1));
    return key >= s && key < e;
  }
  const s = dayKey(new Date(ev.start));
  const e = dayKey(new Date(new Date(ev.end).getTime() - 1));
  return key >= s && key <= (e < s ? s : e);
}
function eventsOn(key) { return state.events.filter((ev) => eventCovers(ev, key)); }

function memberColor(name) {
  const m = state.config.members.find((x) => x.name === name);
  return m ? m.color : state.config.members[0]?.color || "#2F6F5E";
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ---------- API ---------- */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.status === 204 ? null : res.json();
}

/* ---------- range of the current view ---------- */
function weekStart(d) {
  const first = state.config.week_starts_on === "sunday" ? 0 : 1;
  const diff = (d.getDay() - first + 7) % 7;
  return addDays(startOfDay(d), -diff);
}
function viewRange() {
  if (state.view === "week") {
    const s = weekStart(state.anchor);
    return [s, addDays(s, 7)];
  }
  const first = new Date(state.anchor.getFullYear(), state.anchor.getMonth(), 1);
  const s = weekStart(first);
  return [s, addDays(s, 42)];
}

async function loadEvents() {
  const [s, e] = viewRange();
  try {
    state.events = await api(`/api/events?start=${dayKey(s)}&end=${dayKey(e)}`);
    setStatus(`Updated ${timeText(new Date())}`);
  } catch (err) {
    setStatus("Can't reach the calendar server. Showing the last copy.");
  }
  renderCalendar();
}
async function loadChores() {
  try { state.chores = await api("/api/chores"); } catch { /* keep last copy */ }
  renderChores();
}
function setStatus(t) { $("#status").textContent = t; }

/* ---------- clock, date, theme ---------- */
function tick() {
  const now = new Date();
  const parts = fmt({ hour: "numeric", minute: "2-digit", hour12: !state.config.time_format_24h }).formatToParts(now);
  const main = parts.filter((p) => p.type !== "dayPeriod").map((p) => p.value).join("").trim();
  const ap = parts.find((p) => p.type === "dayPeriod");
  $("#clock").innerHTML = esc(main) + (ap ? `<span class="ampm">${esc(ap.value)}</span>` : "");
  $("#today").innerHTML = `${esc(fmt({ weekday: "long" }).format(now))}
    <small>${esc(fmt({ day: "numeric", month: "long", year: "numeric" }).format(now))}</small>`;

  applyTheme(now);

  // New day: move the view along, reset daily chores
  const key = dayKey(now);
  if (key !== state.lastDay) {
    state.lastDay = key;
    state.anchor = startOfDay(now);
    loadEvents();
    loadChores();
  } else if (now.getSeconds() === 0) {
    renderCalendar(); // fades past events each minute
  }
}
function inNight(now) {
  const nm = state.config.night_mode;
  if (!nm) return false;
  const mins = now.getHours() * 60 + now.getMinutes();
  const toMin = (s) => { const [h, m] = s.split(":").map(Number); return h * 60 + m; };
  const from = toMin(nm.from), until = toMin(nm.until);
  return from > until ? mins >= from || mins < until : mins >= from && mins < until;
}
function applyTheme(now) {
  const theme = state.manualTheme || (inNight(now) ? "night" : "day");
  if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
}

/* ---------- weather (Open-Meteo, free, no key) ---------- */
const WX = {
  0: ["Clear", "☀️"], 1: ["Mostly clear", "🌤️"], 2: ["Partly cloudy", "⛅"], 3: ["Cloudy", "☁️"],
  45: ["Fog", "🌫️"], 48: ["Fog", "🌫️"], 51: ["Light drizzle", "🌦️"], 53: ["Drizzle", "🌦️"], 55: ["Drizzle", "🌦️"],
  61: ["Light rain", "🌦️"], 63: ["Rain", "🌧️"], 65: ["Heavy rain", "🌧️"], 80: ["Showers", "🌦️"],
  81: ["Showers", "🌧️"], 82: ["Heavy showers", "🌧️"], 95: ["Thunderstorm", "⛈️"], 96: ["Thunderstorm", "⛈️"], 99: ["Thunderstorm", "⛈️"],
};
const wx = (c) => WX[c] || ["—", "🌡️"];
async function loadWeather() {
  const w = state.config.weather;
  if (!w) { $("#weather").hidden = true; return; }
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${w.latitude}&longitude=${w.longitude}` +
    `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=5`;
  try {
    const d = await (await fetch(url)).json();
    const [desc, icon] = wx(d.current.weather_code);
    const days = d.daily.time.map((t, i) => {
      const label = i === 0 ? "Today" : fmt({ weekday: "short" }).format(parseDay(t));
      return `<div class="w-day"><b>${label}</b><div class="ico">${wx(d.daily.weather_code[i])[1]}</div>
        <span class="hi">${Math.round(d.daily.temperature_2m_max[i])}°</span>
        <span class="lo">${Math.round(d.daily.temperature_2m_min[i])}°</span>
        <div class="rain">${d.daily.precipitation_probability_max[i] ?? 0}% rain</div></div>`;
    }).join("");
    $("#weather").innerHTML = `
      <div class="w-now"><span class="w-temp">${Math.round(d.current.temperature_2m)}°</span>
        <span class="w-desc">${icon} ${desc}</span></div>
      <div class="w-meta">${esc(w.place || "")} · feels like ${Math.round(d.current.apparent_temperature)}° · humidity ${d.current.relative_humidity_2m}%</div>
      <div class="w-days">${days}</div>`;
  } catch {
    $("#weather").innerHTML = `<p class="muted">Weather is unavailable. Check the internet connection.</p>`;
  }
}

/* ---------- calendar rendering ---------- */
function eventHTML(ev, compact = false) {
  const c = memberColor(ev.member);
  const past = !ev.all_day && new Date(ev.end) < new Date() ? " past" : "";
  if (compact) return `<div class="mev${ev.all_day ? " allday" : ""}${past}" style="--c:${c}">${ev.all_day ? "" : timeText(new Date(ev.start)) + " "}${esc(ev.title)}</div>`;
  const when = ev.all_day ? "" : `<time>${timeText(new Date(ev.start))} – ${timeText(new Date(ev.end))}</time>`;
  const where = ev.location ? `<div class="muted">${esc(ev.location)}</div>` : "";
  return `<div class="ev${ev.all_day ? " allday" : ""}${past}" style="--c:${c}">${when}${esc(ev.title)}${ev.all_day ? "" : where}</div>`;
}

function renderCalendar() {
  if (!state.config) return;
  const [s] = viewRange();
  const todayKey = dayKey(new Date());
  const cal = $("#calendar");

  if (state.view === "week") {
    const e = addDays(s, 6);
    $("#rangeTitle").textContent = s.getMonth() === e.getMonth()
      ? fmt({ month: "long", year: "numeric" }).format(s)
      : `${fmt({ month: "short" }).format(s)} – ${fmt({ month: "short", year: "numeric" }).format(e)}`;
    let html = `<div class="week">`;
    for (let i = 0; i < 7; i++) {
      const d = addDays(s, i), k = dayKey(d);
      const evs = eventsOn(k);
      html += `<div class="wcol${k === todayKey ? " is-today" : ""}" data-day="${k}">
        <div class="whead"><div class="dn">${fmt({ weekday: "long" }).format(d)}</div><div class="dd">${d.getDate()}</div></div>
        <div class="wbody">${evs.map((ev) => eventHTML(ev)).join("")}</div></div>`;
    }
    cal.innerHTML = html + `</div>`;
  } else {
    $("#rangeTitle").textContent = fmt({ month: "long", year: "numeric" }).format(state.anchor);
    const month = state.anchor.getMonth();
    let html = `<div class="month"><div class="mrow mhead">`;
    for (let i = 0; i < 7; i++) html += `<div>${fmt({ weekday: "short" }).format(addDays(s, i))}</div>`;
    html += `</div>`;
    for (let r = 0; r < 6; r++) {
      html += `<div class="mrow">`;
      for (let c = 0; c < 7; c++) {
        const d = addDays(s, r * 7 + c), k = dayKey(d);
        const evs = eventsOn(k);
        const shown = evs.slice(0, 3).map((ev) => eventHTML(ev, true)).join("");
        const more = evs.length > 3 ? `<div class="more">+${evs.length - 3} more</div>` : "";
        const cls = ["mcell", d.getMonth() !== month && "other", k === todayKey && "is-today"].filter(Boolean).join(" ");
        html += `<div class="${cls}" data-day="${k}"><span class="num">${d.getDate()}</span>${shown}${more}</div>`;
      }
      html += `</div>`;
    }
    cal.innerHTML = html + `</div>`;
  }
}

function renderLegend() {
  $("#legend").innerHTML = state.config.members.map((m) => `<span style="--c:${m.color}">${esc(m.name)}</span>`).join("");
  const opts = state.config.members.map((m) => `<option>${esc(m.name)}</option>`).join("");
  $("#eventMember").innerHTML = opts;
  $("#choreMember").innerHTML = opts;
}

/* ---------- chores ---------- */
function renderChores() {
  const list = $("#choreList");
  if (!state.chores.length) { list.innerHTML = `<li class="empty">No chores yet. Add one for the family.</li>`; return; }
  list.innerHTML = state.chores.map((c) => `
    <li class="chore${c.done ? " done" : ""}" style="--c:${memberColor(c.member)}" data-id="${c.id}">
      <button class="tick" data-act="toggle" aria-label="Mark ${esc(c.title)} ${c.done ? "not done" : "done"}">${c.done ? "✓" : ""}</button>
      <span class="ct" data-act="toggle">${esc(c.title)} <span class="who">${esc(c.member)}${c.daily ? ", daily" : ""}</span></span>
      <button class="icon del" data-act="delete" aria-label="Delete ${esc(c.title)}">×</button>
    </li>`).join("");
}
$("#choreList").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  const li = e.target.closest(".chore");
  if (!act || !li) return;
  const chore = state.chores.find((c) => c.id === li.dataset.id);
  if (act === "toggle") {
    state.chores = await api(`/api/chores/${chore.id}`, { method: "PATCH", body: { done: !chore.done } });
    renderChores();
  } else if (act === "delete" && confirmTap(e.target)) {
    await api(`/api/chores/${chore.id}`, { method: "DELETE" });
    loadChores();
  }
});
/* Two-tap delete: first tap turns the button into "Delete?", second tap deletes. Avoids accidental touches. */
function confirmTap(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1"; const old = btn.textContent;
  btn.textContent = "Delete?"; btn.style.width = "auto"; btn.style.padding = "0 .6em";
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; btn.style = ""; }, 3000);
  return false;
}
$("#addChoreBtn").onclick = () => { $("#choreForm").reset(); $("#choreSheet").showModal(); };
$("#choreForm").addEventListener("submit", async (e) => {
  const f = new FormData(e.target);
  await api("/api/chores", { method: "POST", body: { title: f.get("title"), member: f.get("member"), daily: f.has("daily") } });
  loadChores();
});

/* ---------- day sheet: view + add events ---------- */
let sheetDay = null;
function openDay(key) {
  sheetDay = key;
  $("#dayTitle").textContent = fmt({ weekday: "long", day: "numeric", month: "long" }).format(parseDay(key));
  const evs = eventsOn(key);
  $("#dayEvents").innerHTML = evs.length ? evs.map((ev) => `
    <li>${eventHTML(ev)}
      ${ev.editable ? `<button class="icon del" data-id="${ev.id}" aria-label="Delete ${esc(ev.title)}">×</button>`
                    : `<span class="src">${esc(ev.source)}</span>`}</li>`).join("")
    : `<li class="empty">Nothing planned.</li>`;
  $("#eventForm").reset();
  toggleTimes();
  $("#daySheet").showModal();
}
$("#calendar").addEventListener("click", (e) => {
  const cell = e.target.closest("[data-day]");
  if (cell) openDay(cell.dataset.day);
});
$("#dayEvents").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-id]");
  if (!btn || !confirmTap(btn)) return;
  await api(`/api/events/${btn.dataset.id}`, { method: "DELETE" });
  await loadEvents();
  openDay(sheetDay);
});
function toggleTimes() {
  $(".times").hidden = $("#eventForm").all_day.checked;
}
$("#eventForm").all_day.addEventListener("change", toggleTimes);
$("#eventForm").addEventListener("submit", async (e) => {
  const f = new FormData(e.target);
  const allDay = f.has("all_day");
  let start, end;
  if (allDay) {
    start = sheetDay; end = dayKey(addDays(parseDay(sheetDay), 1));
  } else {
    const s = new Date(`${sheetDay}T${f.get("start_time") || "09:00"}`);
    let en = new Date(`${sheetDay}T${f.get("end_time") || f.get("start_time")}`);
    if (en <= s) en = new Date(s.getTime() + 3600000);
    start = s.toISOString(); end = en.toISOString();
  }
  await api("/api/events", { method: "POST", body: {
    title: f.get("title"), member: f.get("member"), location: f.get("location"), all_day: allDay, start, end } });
  loadEvents();
});
document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => b.closest("dialog").close()));
document.querySelectorAll("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));

/* ---------- toolbar ---------- */
function shift(n) {
  state.anchor = state.view === "week" ? addDays(state.anchor, 7 * n)
    : new Date(state.anchor.getFullYear(), state.anchor.getMonth() + n, 1);
  loadEvents();
}
$("#prevBtn").onclick = () => shift(-1);
$("#nextBtn").onclick = () => shift(1);
$("#todayBtn").onclick = () => { state.anchor = startOfDay(new Date()); loadEvents(); };
document.querySelectorAll(".seg button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x === b));
  state.view = b.dataset.view;
  loadEvents();
}));
$("#themeBtn").onclick = () => {
  const cur = document.documentElement.dataset.theme;
  state.manualTheme = cur === "night" ? "day" : "night";
  applyTheme(new Date());
  // Go back to automatic after 1 hour
  clearTimeout(state.themeTimer);
  state.themeTimer = setTimeout(() => { state.manualTheme = null; applyTheme(new Date()); }, 3600000);
};

/* If nobody touches the screen for 2 minutes, jump back to this week */
let idleTimer;
document.addEventListener("pointerdown", () => {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    if (dayKey(state.anchor) !== dayKey(startOfDay(new Date())) || state.view !== "week") {
      state.view = "week"; state.anchor = startOfDay(new Date());
      document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x.dataset.view === "week"));
      loadEvents();
    }
  }, 120000);
});

/* ---------- live reload ----------
   When you save a file in static/ or config.json (e.g. from VS Code),
   the screen reloads itself within a few seconds. */
async function watchForEdits() {
  let known = null;
  setInterval(async () => {
    try {
      const { version } = await api("/api/version");
      if (known && version !== known && !document.querySelector("dialog[open]")) location.reload();
      known = version;
    } catch { /* server restarting, try again next time */ }
  }, 3000);
}

/* ---------- start ---------- */
(async function init() {
  state.config = await api("/api/config");
  document.title = state.config.title || "Home Calendar";
  renderLegend();
  tick();
  setInterval(tick, 1000);
  loadEvents(); loadChores(); loadWeather();
  setInterval(loadEvents, (state.config.refresh_minutes || 10) * 60000);
  setInterval(loadWeather, 30 * 60000);
  setInterval(loadChores, 5 * 60000); // picks up changes made from a phone
  watchForEdits();
})();
