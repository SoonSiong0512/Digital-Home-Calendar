/* Home Calendar – front end. Plain JavaScript, no build step. */

const state = {
  config: null,
  view: "week",          // "week" or "month"
  anchor: startOfDay(new Date()),
  events: [],
  chores: [],
  calendars: [],         // connected calendars, without their links
  messages: [],
  areas: [],             // weather areas
  forecasts: [],         // one per area, same order
  areaId: null,          // area shown in full, null = first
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
  const person = state.calendars.find((c) => c.editable && c.name === name);
  if (person) return person.color;
  const m = state.config.members.find((x) => x.name === name);
  return m ? m.color : state.config.members[0]?.color || "#2F6F5E";
}
const rgbOf = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex) {
  const [r, g, b] = rgbOf(hex).map((n) => {
    const v = n / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/* Black or white text, whichever reads better on the colour */
function textOn(hex) { return luminance(hex) > 0.36 ? "#1C2B26" : "#fff"; }
function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/* amount 0 gives a, 1 gives b */
function mix(a, b, amount) {
  const to = rgbOf(b);
  return "#" + rgbOf(a).map((v, i) => Math.round(v + (to[i] - v) * amount).toString(16).padStart(2, "0")).join("");
}
/* Move a colour towards black or white until it can be read on the background */
function readable(color, background, towards) {
  let out = color;
  for (let t = 0.05; contrast(out, background) < 5 && t <= 1; t += 0.05) out = mix(color, towards, t);
  return out;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/* ---------- Chinese calendar (lunar dates come from vendor/lunar.js, works offline) ---------- */
const isChinese = () => document.documentElement.dataset.design === "chinese" && typeof Solar !== "undefined";
const lunarCache = {};
function daysToTerm(term, d) {
  const s = term.getSolar();
  const days = Math.round((new Date(s.getYear(), s.getMonth() - 1, s.getDay()) - startOfDay(d)) / DAY_MS);
  return `${days}天后${term.getName()}`;
}
function lunarOf(d) {
  const key = dayKey(d);
  if (!lunarCache[key]) {
    const l = Solar.fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate()).getLunar();
    const special = [...l.getFestivals(), l.getJieQi()].filter(Boolean); // festivals, then solar term
    const month = `${l.getMonthInChinese()}月`;
    lunarCache[key] = {
      special, month, day: l.getDayInChinese(),
      label: special[0] || (l.getDay() === 1 ? month : l.getDayInChinese()),
      year: `${l.getYearInGanZhi()}${l.getYearShengXiao()}年`,
      pillars: `${l.getYearInGanZhi()}${l.getYearShengXiao()}年 ${l.getMonthInGanZhi()}月 ${l.getDayInGanZhi()}日`,
      clash: `冲${l.getDayChongShengXiao()} 煞${l.getDaySha()}`,
      nextTerm: daysToTerm(l.getNextJieQi(true), d),
      yi: l.getDayYi(), ji: l.getDayJi(),
    };
  }
  return lunarCache[key];
}
function lunarHTML(d) {
  if (!isChinese()) return "";
  const l = lunarOf(d);
  return `<span class="lunar${l.special.length ? " special" : ""}" lang="zh-Hans">${esc(l.label)}</span>`;
}
function weekdayZh(d, prefix) {
  return isChinese() ? `<b lang="zh-Hans">${prefix}${"日一二三四五六"[d.getDay()]}</b>` : "";
}
const weekendClass = (d) => (d.getDay() % 6 === 0 ? " weekend" : "");
function renderAlmanac() {
  if (!isChinese()) { $("#almanac").innerHTML = ""; return; }
  const l = lunarOf(new Date());
  const list = (items) => esc(items.slice(0, 5).join(" ") || "无");
  $("#almanac").innerHTML = `
    <div class="lunar-day"><b>${l.month}${l.day}</b><div>${l.pillars}</div>
      ${l.special.length ? `<div class="fest">${esc(l.special.join(" · "))}</div>` : ""}</div>
    <div class="almanac"><p><b>宜</b>${list(l.yi)}</p><p><b>忌</b>${list(l.ji)}</p></div>
    <div class="almanac-foot"><span>${esc(l.clash)}<br>${esc(l.nextTerm)}</span>
      <button class="ghost" id="almanacBtn">全部 See all</button></div>`;
}
$("#almanac").addEventListener("click", () => openAlmanac(startOfDay(new Date())));

/* ---------- full almanac (黄历) ---------- */
let almanacDay = null;
function openAlmanac(d) {
  almanacDay = d;
  const solar = Solar.fromYmd(d.getFullYear(), d.getMonth() + 1, d.getDate());
  const l = solar.getLunar(), info = lunarOf(d);
  const words = (items) => esc(items.join("　") || "无");
  const card = (zh, en, html, cls = "") => `<section class="al-card ${cls}"><h3>${zh} <small lang="en">${en}</small></h3><div>${html}</div></section>`;
  const lines = (rows) => `<dl>${rows.filter(([, v]) => v).map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
  const term = (t) => `${t.getName()} ${t.getSolar().toYmdHms().slice(0, 16)}`;
  const season = [l.getShuJiu(), l.getFu()].filter(Boolean).map((x) => x.toFullString()).join(" ");
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const isToday = dayKey(d) === dayKey(now);
  const hours = l.getTimes().map((t) => {
    const good = t.getTianShenLuck() === "吉";
    const current = isToday && hm >= t.getMinHm() && hm <= t.getMaxHm();
    return `<li class="${current ? "current" : ""}"><b class="luck${good ? " good" : ""}">${t.getTianShenLuck()}</b>
      <div><strong>${t.getGanZhi()}时</strong> ${t.getMinHm()}–${t.getMaxHm()} · ${t.getTianShen()} · 冲${esc(t.getChongDesc())} 煞${t.getSha()}
      <p><em>宜</em> ${words(t.getYi())}</p><p><em>忌</em> ${words(t.getJi())}</p></div></li>`;
  }).join("");

  $("#almanacTitle").textContent = fmt({ weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d);
  $("#almanacBody").innerHTML = `
    <div class="al-top"><b>${info.month}${info.day}</b>
      <div>农历${info.year}　星期${solar.getWeekInChinese()}</div><div>${info.pillars}</div>
      ${info.special.length ? `<div class="fest">${esc(info.special.join(" · "))}</div>` : ""}</div>
    <div class="al-grid">
      ${card("宜", "Good for", words(l.getDayYi()), "yi")}
      ${card("忌", "Avoid", words(l.getDayJi()), "ji")}
      ${card("吉神宜趋", "Lucky spirits", words(l.getDayJiShen()))}
      ${card("凶煞宜忌", "Unlucky spirits", words(l.getDayXiongSha()))}
      ${card("四柱五行", "Stems, branches & elements", lines([
        ["年柱", `${l.getYearInGanZhi()}（${l.getYearNaYin()}）属${l.getYearShengXiao()}`],
        ["月柱", `${l.getMonthInGanZhi()}（${l.getMonthNaYin()}）`],
        ["日柱", `${l.getDayInGanZhi()}（${l.getDayNaYin()}）`],
        ["空亡", l.getDayXunKong()], ["日禄", l.getDayLu()]]))}
      ${card("冲煞值神", "Clash & day officer", lines([
        ["冲煞", `冲${l.getDayChongDesc()} 煞${l.getDaySha()}`],
        ["值神", `${l.getDayTianShen()}（${l.getDayTianShenType()}·${l.getDayTianShenLuck()}）`],
        ["建除", `${l.getZhiXing()}日`],
        ["星宿", `${l.getGong()}方${l.getXiu()}${l.getZheng()}${l.getAnimal()}（${l.getXiuLuck()}）`],
        ["九星", l.getDayNineStar().toString()], ["六曜", l.getLiuYao()]]))}
      ${card("吉神方位", "Lucky directions", lines([
        ["喜神", l.getDayPositionXiDesc()], ["福神", l.getDayPositionFuDesc()], ["财神", l.getDayPositionCaiDesc()],
        ["阳贵", l.getDayPositionYangGuiDesc()], ["阴贵", l.getDayPositionYinGuiDesc()], ["胎神", l.getDayPositionTai()]]))}
      ${card("节气物候", "Solar terms & season", lines([
        ["本节气", term(l.getPrevJieQi(true))], ["下节气", term(l.getNextJieQi(true))],
        ["物候", `${l.getHou()} ${l.getWuHou()}`], ["时令", season], ["月相", `${l.getYueXiang()}月`], ["星座", `${solar.getXingZuo()}座`],
        ["节日", [...l.getFestivals(), ...l.getOtherFestivals()].join(" ")]]))}
      ${card("彭祖百忌", "Pengzu's taboos", `${esc(l.getPengZuGan())}<br>${esc(l.getPengZuZhi())}`, "full")}
      ${card("时辰吉凶", "Lucky & unlucky hours", `<ul class="al-hours">${hours}</ul>`, "full")}
    </div>`;
  if (!$("#almanacSheet").open) $("#almanacSheet").showModal();
  $("#almanacSheet").scrollTop = 0;
}
/* Title such as "December 2026 丙午马年 冬月" for the day the view is centred on */
function setTitle(text, d) {
  const l = isChinese() && lunarOf(d);
  $("#rangeTitle").innerHTML = esc(text) + (l ? `<small lang="zh-Hans">${l.year} ${l.month}</small>` : "");
}

/* ---------- API ---------- */
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error || `Something went wrong (error ${res.status}).`);
  }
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
  $("#today").innerHTML = `${weekdayZh(now, "星期")} ${esc(fmt({ weekday: "long" }).format(now))}
    <small>${esc(fmt({ day: "numeric", month: "long", year: "numeric" }).format(now))}</small>`;

  applyTheme(now);

  // New day: move the view along, reset daily chores
  const key = dayKey(now);
  if (key !== state.lastDay) {
    state.lastDay = key;
    state.anchor = startOfDay(now);
    renderAlmanac();
    loadEvents();
    loadChores();
    renderMessages(); // yesterday's messages now show their date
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
  if (document.documentElement.dataset.theme !== theme) {
    document.documentElement.dataset.theme = theme;
    applyColor();
  }
}

/* ---------- dashboard colour ----------
   One chosen colour becomes a full set for day and night. No colour = the design's own. */
function palette(color, night) {
  const gold = night ? "#E0B768" : "#F3D28B";
  const [paper, card] = night ? ["#0F0D0D", "#1B1818"] : ["#FAF5EA", "#FFFCF5"];
  const bg = mix(paper, color, night ? 0.08 : 0.12), surface = mix(card, color, night ? 0.1 : 0.03);
  const today = mix(card, color, night ? 0.25 : 0.16);
  return {
    "--bg": bg, "--surface": surface, "--today": today, "--gold": gold,
    "--line": mix(card, color, night ? 0.35 : 0.28),
    "--ink": night ? "#EDE4D6" : mix("#1E1A18", color, 0.1),
    "--muted": readable(mix(night ? "#B5A99B" : "#6A5D52", color, 0.15), today, night ? "#FFFFFF" : "#000000"),
    "--accent": readable(color, today, night ? "#FFFFFF" : "#000000"),
    "--red-panel": readable(night ? mix(color, "#000000", 0.5) : color, gold, "#000000"),
  };
}
function applyColor(color = state.config.color) {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(palette(color || "#000000", root.dataset.theme === "night"))) {
    if (color) root.style.setProperty(name, value); else root.style.removeProperty(name);
  }
}
const THEME_COLORS = [["Jade", "#1F6F54"], ["Blue", "#1E4E8C"], ["Teal", "#17707E"], ["Purple", "#5B3A8C"],
  ["Pink", "#B03A6B"], ["Orange", "#B8551B"], ["Brown", "#6B4226"], ["Grey", "#44464D"]];
function renderThemeChoices() {
  const now = state.config.color;
  const original = isChinese() ? "#A81C1A" : "#2F6F5E";
  const preset = !now || THEME_COLORS.some(([, c]) => c === now);
  $("#themeChoices").innerHTML = [["Original", ""], ...THEME_COLORS].map(([name, c]) => `
    <input type="radio" name="theme" value="${c}" style="--c:${c || original}" aria-label="${name}" title="${name}"${c === (now || "") ? " checked" : ""}>`).join("") +
    `<label class="custom"><input type="radio" name="theme" value="custom"${preset ? "" : " checked"}> Other
      <input type="color" id="themeCustom" value="${preset ? "#888888" : now}" aria-label="Other colour"></label>`;
}
$("#colorBtn").onclick = () => { formMessage($("#colorForm"), ""); renderThemeChoices(); $("#colorSheet").showModal(); };
$("#themeChoices").addEventListener("input", (e) => { // show it straight away, also while choosing
  if (e.target.id !== "themeCustom") return;
  $("#themeChoices [value=custom]").checked = true;
  applyColor(e.target.value);
});
$("#themeChoices").addEventListener("change", async (e) => {
  const custom = e.target.id === "themeCustom" || e.target.value === "custom";
  const color = custom ? $("#themeCustom").value : e.target.value || null;
  applyColor(color);
  try {
    await api("/api/color", { method: "PUT", body: { color } });
    state.config.color = color;
    formMessage($("#colorForm"), "Saved.");
  } catch (err) {
    applyColor(); // back to the saved colour
    renderThemeChoices();
    formMessage($("#colorForm"), err.message, true);
  }
});

/* ---------- weather (Open-Meteo, free, no key) ---------- */
const WX = { // weather code: [words, picture in pixel-icons.js]
  0: ["Clear", "clear"], 1: ["Mostly clear", "mostlyClear"], 2: ["Partly cloudy", "partlyCloudy"], 3: ["Cloudy", "cloudy"],
  45: ["Fog", "fog"], 48: ["Fog", "fog"], 51: ["Light drizzle", "drizzle"], 53: ["Drizzle", "drizzle"], 55: ["Drizzle", "drizzle"],
  56: ["Freezing drizzle", "drizzle"], 57: ["Freezing drizzle", "drizzle"],
  61: ["Light rain", "drizzle"], 63: ["Rain", "rain"], 65: ["Heavy rain", "heavyRain"], 66: ["Freezing rain", "rain"], 67: ["Freezing rain", "heavyRain"],
  71: ["Light snow", "snow"], 73: ["Snow", "snow"], 75: ["Heavy snow", "snow"], 77: ["Snow", "snow"],
  80: ["Showers", "drizzle"], 81: ["Showers", "rain"], 82: ["Heavy showers", "heavyRain"], 85: ["Snow showers", "snow"], 86: ["Snow showers", "snow"],
  95: ["Thunderstorm", "storm"], 96: ["Thunderstorm", "storm"], 99: ["Thunderstorm", "storm"],
};
const wx = (c) => { const [words, picture] = WX[c] || ["—", "cloudy"]; return [words, pixelIcon(picture)]; };
let weatherLoad = 0;
async function loadWeather() {
  const load = ++weatherLoad; // a slow older answer must not replace a newer one
  try {
    const areas = await api("/api/weather-areas");
    let forecasts = [];
    if (areas.length) {
      const list = (k) => areas.map((a) => a[k]).join(",");
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${list("latitude")}&longitude=${list("longitude")}` +
        `&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=5`);
      if (!res.ok) throw new Error("forecast failed");
      forecasts = [].concat(await res.json()); // one area comes back as an object, several as a list
    }
    if (load !== weatherLoad) return;
    state.areas = areas;
    state.forecasts = forecasts;
    renderWeather();
  } catch {
    if (load !== weatherLoad) return;
    $("#weather").innerHTML = `<p class="muted">Weather is unavailable. Check the internet connection.</p>`;
  }
}
/* One area in full, the others as one line each. Tap a line to swap it in. */
function renderWeather() {
  if (!state.areas.length) { $("#weather").innerHTML = `<p class="empty">No areas yet. Add one with Edit areas.</p>`; return; }
  const main = Math.max(0, state.areas.findIndex((a) => a.id === state.areaId));
  const d = state.forecasts[main];
  const [desc, icon] = wx(d.current.weather_code);
  const days = d.daily.time.map((t, i) => {
    const label = i === 0 ? "Today" : fmt({ weekday: "short" }).format(parseDay(t));
    return `<div class="w-day"><b>${label}</b><div class="ico">${wx(d.daily.weather_code[i])[1]}</div>
      <span class="hi">${Math.round(d.daily.temperature_2m_max[i])}°</span>
      <span class="lo">${Math.round(d.daily.temperature_2m_min[i])}°</span>
      <div class="rain">${d.daily.precipitation_probability_max[i] ?? 0}% rain</div></div>`;
  }).join("");
  const others = state.areas.map((a, i) => {
    if (i === main) return "";
    const f = state.forecasts[i];
    const [text, ico] = wx(f.current.weather_code);
    return `<button class="w-area" data-area="${esc(a.id)}"><span class="w-place">${esc(a.place || "")}</span>
      <span title="${text}">${ico}</span><b>${Math.round(f.current.temperature_2m)}°</b>
      <span class="muted">${f.daily.precipitation_probability_max[0] ?? 0}% rain</span></button>`;
  }).join("");
  $("#weather").innerHTML = `
    <div class="w-now"><span class="w-temp">${Math.round(d.current.temperature_2m)}°</span>
      <span class="w-desc">${icon} ${desc}</span></div>
    <div class="w-meta">${esc(state.areas[main].place || "")} · feels like ${Math.round(d.current.apparent_temperature)}° · humidity ${d.current.relative_humidity_2m}%</div>
    <div class="w-days">${days}</div>
    ${others && `<div class="w-areas">${others}</div>`}`;
}
$("#weather").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-area]");
  if (!btn) return;
  state.areaId = btn.dataset.area;
  renderWeather();
});

/* ---------- calendar rendering ---------- */
function eventHTML(ev, compact = false) {
  const c = ev.color || memberColor(ev.member);
  const colors = `--c:${c};--on-c:${textOn(c)}`;
  const past = !ev.all_day && new Date(ev.end) < new Date() ? " past" : "";
  if (compact) return `<div class="mev${ev.all_day ? " allday" : ""}${past}" style="${colors}">${ev.all_day ? "" : timeText(new Date(ev.start)) + " "}${esc(ev.title)}</div>`;
  const when = ev.all_day ? "" : `<time>${timeText(new Date(ev.start))} – ${timeText(new Date(ev.end))}</time>`;
  const where = ev.location ? `<div class="muted">${esc(ev.location)}</div>` : "";
  return `<div class="ev${ev.all_day ? " allday" : ""}${past}" style="${colors}">${when}${esc(ev.title)}${ev.all_day ? "" : where}</div>`;
}

function renderCalendar() {
  if (!state.config) return;
  const [s] = viewRange();
  const todayKey = dayKey(new Date());
  const cal = $("#calendar");

  if (state.view === "week") {
    const e = addDays(s, 6);
    setTitle(s.getMonth() === e.getMonth()
      ? fmt({ month: "long", year: "numeric" }).format(s)
      : `${fmt({ month: "short" }).format(s)} – ${fmt({ month: "short", year: "numeric" }).format(e)}`, state.anchor);
    let html = `<div class="week">`;
    for (let i = 0; i < 7; i++) {
      const d = addDays(s, i), k = dayKey(d);
      const evs = eventsOn(k);
      html += `<div class="wcol${weekendClass(d)}${k === todayKey ? " is-today" : ""}" data-day="${k}">
        <div class="whead"><div class="dn">${weekdayZh(d, "周")}${fmt({ weekday: "long" }).format(d)}</div><div class="dd">${d.getDate()}${lunarHTML(d)}</div></div>
        <div class="wbody">${evs.map((ev) => eventHTML(ev)).join("")}</div></div>`;
    }
    cal.innerHTML = html + `</div>`;
  } else {
    setTitle(fmt({ month: "long", year: "numeric" }).format(state.anchor), state.anchor);
    const month = state.anchor.getMonth();
    let html = `<div class="month"><div class="mrow mhead">`;
    for (let i = 0; i < 7; i++) html += `<div>${weekdayZh(addDays(s, i), "周")} ${fmt({ weekday: "short" }).format(addDays(s, i))}</div>`;
    html += `</div>`;
    for (let r = 0; r < 6; r++) {
      html += `<div class="mrow">`;
      for (let c = 0; c < 7; c++) {
        const d = addDays(s, r * 7 + c), k = dayKey(d);
        const evs = eventsOn(k);
        const shown = evs.slice(0, 3).map((ev) => eventHTML(ev, true)).join("");
        const more = evs.length > 3 ? `<div class="more">+${evs.length - 3} more</div>` : "";
        const cls = ["mcell", d.getMonth() !== month && "other", k === todayKey && "is-today"].filter(Boolean).join(" ");
        html += `<div class="${cls}${weekendClass(d)}" data-day="${k}"><div class="mtop"><span class="num">${d.getDate()}</span>${lunarHTML(d)}</div>${shown}${more}</div>`;
      }
      html += `</div>`;
    }
    cal.innerHTML = html + `</div>`;
  }
}

/* Calendars added on the screen, each in its chosen colour. Empty until someone adds one. */
function renderLegend() {
  $("#legend").innerHTML = state.calendars.filter((c) => c.editable)
    .map((c) => `<span style="--c:${c.color}">${esc(c.name)}</span>`).join("");
}
/* "Who" lists the people who added a calendar. Hidden while there is nobody to choose. */
function fillMemberChoices() {
  const names = [...new Set(state.calendars.filter((c) => c.editable).map((c) => c.name))];
  $("#people").innerHTML = names.map((n) => `<option value="${esc(n)}">`).join("");
  for (const sel of [$("#eventMember"), $("#choreMember")]) {
    sel.innerHTML = names.map((n) => `<option>${esc(n)}</option>`).join("");
    sel.closest("label").hidden = !names.length;
  }
}

/* ---------- chores ---------- */
function renderChores() {
  const list = $("#choreList");
  if (!state.chores.length) { list.innerHTML = `<li class="empty">No chores yet. Add one for the family.</li>`; return; }
  list.innerHTML = state.chores.map((c) => `
    <li class="chore${c.done ? " done" : ""}" style="--c:${memberColor(c.member)}" data-id="${c.id}">
      <button class="tick" data-act="toggle" aria-label="Mark ${esc(c.title)} ${c.done ? "not done" : "done"}">${c.done ? "✓" : ""}</button>
      <span class="ct" data-act="toggle">${esc(c.title)} <span class="who">${esc([c.member, c.daily && "daily"].filter(Boolean).join(", "))}</span></span>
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
/* Two-tap delete: first tap turns the button into a red "Delete", second tap deletes. Avoids accidental touches. */
function confirmTap(btn) {
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1"; const old = btn.textContent;
  btn.textContent = "Delete"; btn.classList.add("armed");
  setTimeout(() => { delete btn.dataset.armed; btn.textContent = old; btn.classList.remove("armed"); }, 3000);
  return false;
}
$("#addChoreBtn").onclick = () => { $("#choreForm").reset(); $("#choreSheet").showModal(); };
$("#choreForm").addEventListener("submit", async (e) => {
  const f = new FormData(e.target);
  await api("/api/chores", { method: "POST", body: { title: f.get("title"), member: f.get("member") || "", daily: f.has("daily") } });
  loadChores();
});

/* ---------- message board ---------- */
async function loadMessages() {
  try {
    const messages = await api("/api/messages");
    if (JSON.stringify(messages) === JSON.stringify(state.messages)) return; // don't disturb a half-done delete
    state.messages = messages;
    renderMessages();
  } catch { /* keep last copy */ }
}
function renderMessages() {
  const today = dayKey(new Date());
  $("#messageList").innerHTML = state.messages.map((m) => {
    const person = state.calendars.find((c) => c.editable && c.name === m.from);
    const at = new Date(m.created);
    const when = (dayKey(at) === today ? "" : fmt({ day: "numeric", month: "short" }).format(at) + ", ") + timeText(at);
    return `<li class="note" style="--c:${person ? person.color : "var(--accent)"}">
      <div class="note-text">${esc(m.text)}</div>
      <div class="note-foot"><span>${m.from ? `<b>${esc(m.from)}</b> · ` : ""}${esc(when)}</span>
        <button class="icon del" data-id="${esc(m.id)}" aria-label="Delete message">×</button></div></li>`;
  }).join("") || `<li class="empty">No messages yet. Leave one for the family.</li>`;
}
$("#addMessageBtn").onclick = () => { formMessage($("#messageForm"), ""); $("#messageSheet").showModal(); };
$("#messageForm").addEventListener("submit", async (e) => {
  e.preventDefault(); // keep what was typed if saving fails
  const form = e.target, btn = form.querySelector(".primary");
  btn.disabled = true;
  try {
    await api("/api/messages", { method: "POST", body: Object.fromEntries(new FormData(form)) });
    form.reset();
    $("#messageSheet").close();
    await loadMessages();
    $("#messageList").scrollLeft = 0;
  } catch (err) { formMessage(form, err.message, true); }
  btn.disabled = false;
});
$("#messageList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-id]");
  if (!btn || !confirmTap(btn)) return;
  try { await api(`/api/messages/${btn.dataset.id}`, { method: "DELETE" }); } catch { setStatus("Couldn't delete the message. Try again."); }
  loadMessages();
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
    title: f.get("title"), member: f.get("member") || "", location: f.get("location"), all_day: allDay, start, end } });
  loadEvents();
});
/* ---------- calendars sheet ---------- */
function formMessage(form, text, isError = false) {
  const p = form.querySelector(".form-msg");
  p.textContent = text;
  p.classList.toggle("error", isError);
}
const COLORS = ["#2C5DA8", "#B4446C", "#C98A12", "#2F6F5E", "#7A4FA3", "#C2512D", "#1F8A9E", "#6B7A2A"];
function renderColorChoices() {
  const used = state.calendars.map((c) => c.color.toUpperCase());
  const pick = COLORS.find((c) => !used.includes(c)) || COLORS[0]; // suggest one nobody has yet
  $("#colorChoices").innerHTML = COLORS.map((c, i) => `
    <input type="radio" name="color" value="${c}" style="--c:${c}" aria-label="Colour ${i + 1}"${c === pick ? " checked" : ""}>`).join("") +
    `<label class="custom"><input type="radio" name="color" value="custom"> Other
      <input type="color" id="customColor" value="#888888" aria-label="Other colour"></label>`;
}
$("#colorChoices").addEventListener("input", (e) => {
  if (e.target.id === "customColor") $("#colorChoices [value=custom]").checked = true;
});
async function loadCalendarList() {
  const list = $("#calendarList");
  try {
    state.calendars = await api("/api/calendars");
    renderLegend();
    fillMemberChoices();
    renderCalendar(); // events and chores use the same colours
    renderChores();
    renderMessages();
    list.innerHTML = state.calendars.map((c) => `
      <li style="--c:${c.color}">
        ${c.editable ? `<input type="color" value="${c.color}" data-id="${esc(c.id)}" aria-label="Colour for ${esc(c.name)}">` : `<span class="dot"></span>`}
        <span class="grow">${esc(c.name)}</span>
        ${c.editable ? `<button class="icon del" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">×</button>`
                     : `<span class="muted">from config.json</span>`}</li>`).join("")
      || `<li class="empty">No calendars connected yet.</li>`;
  } catch (err) {
    list.innerHTML = `<li class="empty">Can't load the calendar list.</li>`;
  }
}
$("#calendarsBtn").onclick = async () => {
  formMessage($("#calendarForm"), "");
  await loadCalendarList();
  if (!$("#calendarForm [name=name]").value) renderColorChoices(); // keep a half-filled form as it is
  $("#calendarsSheet").showModal();
};
$("#calendarForm").addEventListener("submit", async (e) => {
  e.preventDefault(); // keep the sheet open to show the result
  const form = e.target, btn = form.querySelector(".primary");
  const body = Object.fromEntries(new FormData(form));
  if (body.color === "custom") body.color = $("#customColor").value;
  btn.disabled = true;
  formMessage(form, "Checking the link…");
  try {
    const cal = await api("/api/calendars", { method: "POST", body });
    form.reset();
    formMessage(form, `${cal.name} added.`);
    await loadCalendarList();
    renderColorChoices();
    loadEvents();
  } catch (err) {
    formMessage(form, err.message, true);
  }
  btn.disabled = false;
});
$("#calendarList").addEventListener("change", async (e) => {
  try {
    await api(`/api/calendars/${e.target.dataset.id}`, { method: "PATCH", body: { color: e.target.value } });
    formMessage($("#calendarForm"), "");
  } catch (err) { formMessage($("#calendarForm"), err.message, true); }
  loadCalendarList();
  loadEvents();
});
$("#calendarList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-id]");
  if (!btn || !confirmTap(btn)) return;
  try {
    await api(`/api/calendars/${btn.dataset.id}`, { method: "DELETE" });
    formMessage($("#calendarForm"), "");
  } catch (err) { formMessage($("#calendarForm"), err.message, true); }
  loadCalendarList();
  loadEvents();
});

/* ---------- weather areas sheet ---------- */
let areaResults = [];
function renderAreaList(areas) {
  $("#areaList").innerHTML = areas.map((a) => `
    <li><span class="grow">${esc(a.place || "")}</span>
      <button class="icon del" data-id="${esc(a.id)}" aria-label="Remove ${esc(a.place || "area")}">×</button></li>`).join("")
    || `<li class="empty">No areas yet. Search for one below.</li>`;
}
function showAreaResults(results) {
  areaResults = results;
  $("#areaResults").innerHTML = results.map((r, i) => `
    <li><button type="button" data-i="${i}"><b>${esc(r.name)}</b>
      <span class="muted">${esc([r.admin1, r.country].filter(Boolean).join(", "))}</span></button></li>`).join("");
}
$("#editWeatherBtn").onclick = async () => {
  const form = $("#areaForm");
  form.reset(); formMessage(form, ""); showAreaResults([]);
  $("#areaList").innerHTML = "";
  $("#weatherSheet").showModal();
  try { renderAreaList(await api("/api/weather-areas")); }
  catch { formMessage(form, "Can't load the list of areas.", true); }
};
$("#areaForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  showAreaResults([]);
  formMessage(form, "Searching…");
  try {
    const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&name=${encodeURIComponent(form.q.value.trim())}`);
    if (!res.ok) throw new Error();
    const { results = [] } = await res.json();
    showAreaResults(results);
    formMessage(form, results.length ? "Tap a place to add it." : "No place found. Try a nearby town.");
  } catch {
    formMessage(form, "Search is unavailable. Check the internet connection.", true);
  }
});
$("#areaResults").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-i]");
  if (!btn) return;
  const r = areaResults[btn.dataset.i], form = $("#areaForm");
  try {
    renderAreaList(await api("/api/weather-areas", { method: "POST",
      body: { place: r.name, latitude: r.latitude, longitude: r.longitude } }));
    form.reset(); showAreaResults([]);
    formMessage(form, `${r.name} added.`);
    loadWeather();
  } catch (err) { formMessage(form, err.message, true); }
});
$("#areaList").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-id]");
  if (!btn || !confirmTap(btn)) return;
  try {
    renderAreaList(await api(`/api/weather-areas/${btn.dataset.id}`, { method: "DELETE" }));
    formMessage($("#areaForm"), "");
    loadWeather();
  } catch (err) { formMessage($("#areaForm"), err.message, true); }
});

$("#almanacPrev").onclick = () => openAlmanac(addDays(almanacDay, -1));
$("#almanacNext").onclick = () => openAlmanac(addDays(almanacDay, 1));
$("#almanacToday").onclick = () => openAlmanac(startOfDay(new Date()));
$("#dayAlmanacBtn").onclick = () => { $("#daySheet").close(); openAlmanac(parseDay(sheetDay)); };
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
function resetIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    document.querySelectorAll("dialog[open]").forEach((d) => d.close());
    if (state.areaId) { state.areaId = null; loadWeather(); }
    if (dayKey(state.anchor) !== dayKey(startOfDay(new Date())) || state.view !== "week") {
      state.view = "week"; state.anchor = startOfDay(new Date());
      document.querySelectorAll(".seg button").forEach((x) => x.classList.toggle("on", x.dataset.view === "week"));
      loadEvents();
    }
  }, 120000);
}
["pointerdown", "keydown", "input"].forEach((t) => document.addEventListener(t, resetIdle)); // typing counts as a touch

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
  document.documentElement.dataset.design = state.config.design || "chinese";
  document.title = state.config.title || "Home Calendar";
  fillMemberChoices(); // nobody yet, until the calendars load
  renderColorChoices();
  loadCalendarList(); // also fills the row of names under the title
  renderAlmanac();
  tick();
  setInterval(tick, 1000);
  loadEvents(); loadChores(); loadMessages(); loadWeather();
  setInterval(loadMessages, 15000); // messages sent from a phone show up quickly
  setInterval(loadEvents, (state.config.refresh_minutes || 10) * 60000);
  setInterval(loadWeather, 30 * 60000);
  setInterval(loadChores, 5 * 60000); // picks up changes made from a phone
  watchForEdits();
})();
