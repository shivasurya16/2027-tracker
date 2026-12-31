// 2027 data and page content. Autosaves to localStorage.
import { ui } from "./util.js";
import { openCalendar } from "./calendar.js";
const KEY = "diary2027", DAY = 864e5, START = "2027-01-01";
export const iso = (i) => new Date(Date.UTC(2027, 0, 1) + i * DAY).toISOString().slice(0, 10);
export const index = (d) => Math.round((Date.parse(d) - Date.parse(START)) / DAY);
export const today = () => { const n = new Date(); return Math.max(0, Math.min(364, index(new Date(n - n.getTimezoneOffset() * 6e4).toISOString().slice(0, 10)))); };
const H = (id, name, description, category, target, unit, icon, max) => ({ id, name, description, category, target, unit, icon, max, from: START });
const defaults = () => ({ habits: [H("skill","Skill up","learn something new","Learning",2,"Hours","✎"), H("study","Study","focused study","Learning",2,"Hours","📖"),
  H("workout","Workout","move your body","Fitness",2,"Hours","🏋"), H("water","Water","stay hydrated","Health",4,"Litres","💧"),
  H("screen","Scrolling","keep it under","Productivity",30,"Minutes","📱",true), H("project","Project","active project work","Productivity",1,"Hours","🛠"),
  H("read","Read a book","quiet reading","Learning",1,"Hours","📚"), H("well","Well-being","something kind for you","Personal",1,"Checkbox","♡")], entries: {} });
let db = defaults(), broken = false;
try { db = JSON.parse(localStorage.getItem(KEY)) || db; } catch { broken = true; }
const NAMES = {'skill': ['Skill up 2+ hours', 'Learn something new'], 'study': ['Study 2+ hours', 'Complete your studies'], 'workout': ['Workout 2 hours', 'Stay fit, stay strong'], 'water': ['Drink 4 litres of water', 'Hydrate well'], 'screen': ['Scroll less than 30 mins', 'Be present'], 'project': ['Work on BoviRakshak project', 'Build something meaningful'], 'read': ['Read a book', 'Feed your mind'], 'well': ['Be happy today', 'A positive mind wins']};
const OLD = ["Skill up", "Study", "Workout", "Water", "Scrolling", "Project", "Read a book", "Well-being"];
for (const h of db.habits) if (NAMES[h.id] && OLD.includes(h.name)) [h.name, h.description] = NAMES[h.id];
for (const e of Object.values(db.entries)) for (const t of e.tasks) if (NAMES[t.habitId] && OLD.includes(t.habitName)) [t.habitName, t.description] = NAMES[t.habitId];
let syncEnabled = false;
async function pushToServer() {
  if (!syncEnabled) return;
  try {
    const res = await fetch("/api/diary", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Requested-With": "diary-client" },
      body: JSON.stringify({ habits: db.habits, entries: db.entries }),
    });
    if (res.status === 401) {
      syncEnabled = false;
      dispatchEvent(new CustomEvent("diary-session-expired"));
    }
  } catch { /* offline: local copy stays intact */ }
}
export async function syncDiaryFromServer() {
  syncEnabled = true;
  try {
    const res = await fetch("/api/diary", { method: "GET", credentials: "same-origin", cache: "no-store" });
    if (res.status === 401) {
      syncEnabled = false;
      dispatchEvent(new CustomEvent("diary-session-expired"));
      return false;
    }
    if (!res.ok) return false;
    const { data } = await res.json();
    if (data && Array.isArray(data.habits) && data.entries && typeof data.entries === "object") {
      // Preserve whichever copy has entries if server is empty and browser already had data
      const hasServer = Object.keys(data.entries).length > 0;
      const hasLocal = Object.keys(db.entries).length > 0;
      if (hasServer || !hasLocal) {
        db = { habits: data.habits, entries: data.entries };
        try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* ignore */ }
      } else {
        await pushToServer();
      }
    } else if (Object.keys(db.entries).length > 0 || db.habits.length > 0) {
      await pushToServer();
    }
    return true;
  } catch {
    return false;
  }
}
export function stopDiarySync() { syncEnabled = false; }
const persist = () => {
  if (broken) return false;
  try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { return false; }
  void pushToServer();
  return true;
};

const active = (d) => db.habits.filter((h) => h.from <= d && (!h.until || d < h.until));
const snap = (h, old) => ({ habitId: h.id, habitName: h.name, description: h.description, icon: h.icon, category: h.category, target: h.target, unit: h.unit, max: !!h.max, actual: old?.actual ?? null, completed: false });
const judge = (t) => (t.completed = t.actual != null && (t.max ? t.actual <= t.target : t.actual >= t.target));
const tasks = (d) => db.entries[d]?.tasks || active(d).map((h) => snap(h));
const entry = (d) => (db.entries[d] ||= { date: d, tasks: tasks(d), notes: "", reflection: "", updatedAt: "" });
const pct = (d) => { const t = tasks(d); return t.length ? Math.round(100 * t.filter((x) => x.completed).length / t.length) : 0; };

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const add = (p, ...c) => (p.append(...c), p);
const keep = (e) => { for (const n of ["pointerdown", "pointerup", "keydown"]) e.addEventListener(n, (x) => x.stopPropagation()); return e; };
const btn = (cls, text, fn) => { const b = keep(el("button", cls, text)); b.type = "button"; b.onclick = fn; return b; };
const go = (i) => dispatchEvent(new CustomEvent("diary-goto", { detail: i }));
export function refresh() { for (const p of document.querySelectorAll(".page[data-spread]")) fill(p, +p.dataset.spread, p.classList.contains("right") ? 1 : 0); }
const fmt = (d, o) => new Date(d + "T12:00").toLocaleDateString("en-GB", o).toLowerCase();

const ICONS = {'trophy': 'M7 4h10v5a5 5 0 01-10 0zM7 6H4c0 3 1 4 3 4M17 6h3c0 3-1 4-3 4M12 14v4M8 20h8', 'flame': 'M12 2c1 5 6 6 6 12a6 6 0 01-12 0c0-3 2-4 2-7 2 1 2 3 2 4 2-2 3-5 2-9z', 'book': 'M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zv14', 'gym': 'M3 9v6M6 7v10M18 7v10M21 9v6M6 12h12', 'star': 'M12 3l3 6 6 1-4 4 1 7-6-3-6 3 1-7-4-4 6-1z', 'bolt': 'M13 2L5 14h6l-1 8 9-13h-6z', 'cap': 'M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5M22 9v7', 'drop': 'M12 3c4 6 6 8 6 12a6 6 0 01-12 0c0-4 2-6 6-12z', 'ban': 'M12 3a9 9 0 100 18 9 9 0 000-18zM6 6l12 12M10 14l4-4', 'laptop': 'M5 5h14v11H5zM2 19h20', 'smile': 'M12 3a9 9 0 100 18 9 9 0 000-18zM8 14q4 4 8 0M9 9v1M15 9v1', 'cal': 'M4 5h16v15H4zM4 10h16M8 3v4M16 3v4'};
const FILL = { flame: "#d9532f", star: "#f2b93b", bolt: "#f2b93b", drop: "#9cc7d6", trophy: "#e3b04b" };
const icon = (n) => { const e = el("span", "ic"); e.innerHTML = `<svg viewBox="0 0 24 24" style="fill:${FILL[n] || "none"}"><path d="${ICONS[n] || ICONS.star}"/></svg>`; return e; };
const HABIT_ICON = { skill: "bolt", study: "cap", workout: "gym", water: "drop", screen: "ban", project: "laptop", read: "book", well: "smile" };
// Boxes are placed in the reference picture's own pixels: each page knows its left edge and width there.
let X0 = 0;
const at = (e, x, y, w, h) => { e.classList.add("at"); e.style.cssText += `--x:${x - X0};--y:${y};--w:${w};--h:${h};`; return e; };
const txt = (x, y, cls, text, w = 0, h = 0) => at(el("div", cls, text), x, y, w, h);
const art = (n, x, y, w, h) => { const i = at(el("img", "art"), x, y, w, h); i.src = `art/ref/${n}.png`; i.alt = ""; return i; };
const card = (x, y, w, h) => txt(x, y, "card", null, w, h);
const ring = (x, y, s, p, mid) => { const r = txt(x, y, "ring", null, s, s); r.style.setProperty("--p", p); r.append(mid); return r; };
const svgBox = (x, y, w, h, inner) => { const e = txt(x, y, "svg", null, w, h); e.innerHTML = `<svg viewBox="0 0 ${w} ${h}">${inner}</svg>`; return e; };

function dashboard(p, i) {
  X0 = 8;
  const d = iso(i), logged = Object.keys(db.entries).sort(), first = logged.length ? Math.min(i, index(logged[0])) : i;
  const all = Array.from({ length: i + 1 }, (_, k) => pct(iso(k)));
  const avg = (a) => (a.length ? Math.round(a.reduce((s, v) => s + v, 0) / a.length) : null);
  const overall = avg(all.slice(first)) ?? 0, now = avg(all.slice(Math.max(first, i - 29))), prev = avg(all.slice(Math.max(first, i - 59), Math.max(0, i - 29)));
  const month = Object.values(db.entries).filter((e) => e.date.slice(0, 7) === d.slice(0, 7) && e.date <= d);
  const vals = (id) => month.map((e) => e.tasks.find((t) => t.habitId === id)).filter(Boolean);
  const hours = +[...vals("skill"), ...vals("study")].reduce((a, t) => a + (t.actual || 0), 0).toFixed(1);
  let k = all[i] >= 75 ? i : i - 1, cur = 0; while (k >= 0 && all[k] >= 75) { cur++; k--; }

  // running average over the logged days, sampled at nine points
  const run = all.slice(first).map((_, n) => avg(all.slice(first, first + n + 1)));
  const pts = Array.from({ length: 9 }, (_, n) => run[Math.round((n * (run.length - 1)) / 8)]);
  const xy = pts.map((v, n) => [6 + n * 29, 78 - v * 0.62]);
  const line = xy.map((q) => q.join(",")).join(" ");
  const graph = svgBox(218, 138, 248, 96, `<polygon class="area" points="6,90 ${line} 238,90"/><polyline points="${line}"/>` + xy.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.5"/>`).join(""));

  p.append(txt(42, 30, "h1", "Your Progress"), svgBox(36, 66, 220, 30, `<path class="rule" d="M2 24Q90 6 212 10"/>`),
    txt(330, 26, "date", new Date(d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), 150), txt(330, 55, "sub ctr", `${new Date(d + "T12:00").toLocaleDateString("en-US", { weekday: "short" })} • Day ${i + 1}`, 150),
    card(36, 106, 444, 150), at(icon("trophy"), 52, 123, 27, 27), txt(91, 128, "h2", "Overall Progress"), txt(58, 160, "huge", overall + "%"),
    txt(56, 224, "sub", prev == null ? "no last month to compare yet" : `${now >= prev ? "↑ +" : "↓ "}${now - prev}% from last month`), graph, txt(431, 121, "badge", overall + "%", 43, 23));
  const workouts = vals("workout").filter((t) => t.completed).length, projects = vals("project").filter((t) => t.completed).length;
  [["book", "Learning", hours + " hrs", hours / 60], ["gym", "Workouts", `${workouts} / 5`, workouts / 5], ["star", "Projects", `${projects} / 5`, projects / 5]].forEach(([ic, name, value, part], n) => {
    const x = 36 + n * 155, bar = txt(x + 20, 385, "bar", null, 105, 6); bar.style.setProperty("--p", Math.min(100, part * 100));
    p.append(card(x, 273, 142, 130), at(icon(ic), x + 20, 285, 24, 24), txt(x + 20, 315, "h3", name), txt(x + 20, 334, "big", value), txt(x + 20, 366, "sub", "This Month"), bar);
  });
  p.append(card(36, 419, 222, 142), at(icon("flame"), 52, 431, 23, 25), txt(82, 435, "h2", "Habit Streaks"), txt(52, 470, "big", cur + (cur === 1 ? " day" : " days")), txt(52, 505, "sub", "Current Streak"), ring(169, 467, 76, Math.min(100, (cur / 30) * 100), el("b", null, "★")),
    card(272, 419, 209, 142), txt(286, 434, "h2", "Weekly Activity"));
  const monday = i - ((new Date(d + "T12:00").getDay() + 6) % 7);
  ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach((day, n) => {
    const j = monday + n, v = j >= 0 && j < 365 ? pct(iso(j)) : 0, h = 3 + v * 0.75, x = 289 + n * 27;
    const bar = txt(x, 535 - h, "col", null, 15, h); bar.title = v + "%"; bar.style.opacity = 0.65 + n * 0.058;
    p.append(bar, txt(x - 6, 540, "tiny ctr", day, 27));
  });
  const quote = "The mountain and I have something in common: we both peak";
  p.append(art("hill", 312, 590, 183, 123), card(36, 579, 272, 134), txt(48, 588, "mark", "“"), txt(44, 614, "quote ctr quote-wrap", quote, 256, 58),
    txt(150, 682, "sub", "— 2027 Progress Diary ♡"), art("leaf-bl", 48, 718, 56, 46));
}

function checklist(p, i) {
  X0 = 508;
  const d = iso(i), list = tasks(d);
  const set = (id, v) => { const e = entry(d), t = e.tasks.find((x) => x.habitId === id); t.actual = v; judge(t); e.updatedAt = new Date().toISOString(); persist(); refresh(); };
  const info = (day) => { const e = db.entries[day]; if (!e || !(e.notes || e.tasks.some((t) => t.actual != null))) return ""; return `${e.tasks.filter((t) => t.completed).length} of ${e.tasks.length} tasks done · ${pct(day)}%`; };
  const picker = btn("pick", "", () => openCalendar(picker.parentElement, d, info, (day) => go(index(day))));
  picker.setAttribute("aria-label", "choose a date");
  const pill = txt(852, 32, "pill", null, 172, 40); add(pill, icon("cal"), el("span", null, new Date(d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })), el("span", null, "▾"), picker);
  const rows = keep(txt(546, 141, "list", null, 488, 476)); rows.addEventListener("wheel", (e) => e.stopPropagation());
  for (const t of list) {
    const c = keep(el("input", "box")); c.type = "checkbox"; c.checked = t.completed; c.setAttribute("aria-label", t.habitName); c.onchange = () => set(t.habitId, c.checked ? (t.unit === "Checkbox" ? 1 : t.target) : null);
    const u = { Hours: "h", Minutes: "m", Litres: "L", Sessions: "×" }[t.unit] || "";
    let badge = el("span");
    if (t.completed) badge = el("span", "chip done", t.unit === "Checkbox" ? "Done ✓" : `Done ✓  ${t.target}${u}${t.max || t.unit !== "Hours" || t.habitId === "workout" ? "" : "+"}`);
    else if (t.unit !== "Checkbox") { const n = keep(el("input")); n.type = "number"; n.min = 0; n.step = "any"; n.value = t.actual ?? ""; n.placeholder = "0"; n.setAttribute("aria-label", t.habitName + " actual"); n.onchange = () => set(t.habitId, n.value === "" ? null : Math.max(0, +n.value)); badge = add(el("label", "chip"), n, ` / ${t.target}${u}`); }
    add(rows, add(el("div", "row"), c, icon(HABIT_ICON[t.habitId] || CATS[t.category]), add(el("div"), el("b", null, t.habitName), el("small", null, t.description || t.category)), badge));
  }
  const done = list.filter((t) => t.completed).length, score = pct(d);
  const save = btn("save at", "✓  Save Progress", () => { entry(d).updatedAt = new Date().toISOString(); save.textContent = persist() ? "✓  Saved" : "Could not save"; });
  at(save, 872, 665, 161, 45);
  p.append(txt(548, 28, "h1", "Daily Progress"), svgBox(542, 62, 230, 30, `<path class="rule" d="M2 24Q90 6 218 10"/>`), pill, txt(546, 92, "script", "Small steps. Big changes."), rows,
    card(559, 631, 263, 122), txt(575, 640, "h2", "Today’s Completion"), ring(579, 667, 80, score, el("b", null, score + "%")), txt(681, 678, "h3", `${done} / ${list.length} tasks done`),
    txt(690, 700, "script", score === 100 ? "All done!" : score >= 50 ? "Great progress!" : "Keep going!"), svgBox(1000, 635, 36, 26, `<path class="rule" d="M6 22L4 8M16 20L24 4M24 24L34 18"/>`), save,
    at(btn("plus", "+", () => manage(i)), 833, 674, 28, 28), art("leaf-tr", 1006, 4, 54, 72), art("leaf-br", 905, 718, 56, 46));
}
export function fill(p, i, side) { const ref = el("div", "ref " + (side ? "r" : "l")); p.replaceChildren(ref); (side ? checklist : dashboard)(ref, i); }

// Habit versions: a change applies from the open date, or from today if that is later, so past days keep what they had.
const since = (d) => (d > iso(today()) ? d : iso(today()));
function change(id, d, next) {
  if (next) db.habits = db.habits.filter((h) => !(h.id === id && h.from >= d));
  for (const h of db.habits) if (h.id === id && (!h.until || h.until > d)) h.until = h.from > d ? h.from : d;
  if (next) db.habits.push({ ...next, id, from: d, until: undefined, deleted: undefined });
  for (const e of Object.values(db.entries)) if (e.date >= d) {
    const fresh = active(e.date).map((h) => snap(h, e.tasks.find((t) => t.habitId === h.id)));
    fresh.forEach(judge);
    e.tasks = [...fresh, ...e.tasks.filter((t) => t.actual != null && !fresh.some((f) => f.habitId === t.habitId))];   // logged values are never dropped
  }
  const ok = persist(); refresh(); return ok;
}
const CATS = { Learning: "book", Fitness: "gym", Productivity: "laptop", Health: "drop", Personal: "smile" };
const UNITS = ["Hours", "Minutes", "Litres", "Sessions", "Checkbox"], LIMIT = { Hours: 24, Minutes: 1440 };
function manage(i) {
  const d = since(iso(i)), dlg = el("dialog", "hm"); let editing = null, menu = null;
  const button = (cls, text, fn) => { const b = el("button", cls, text); b.type = "button"; b.onclick = fn; return b; };
  const status = el("div", "hm-status"); status.setAttribute("role", "status");
  const say = (text, bad) => { status.textContent = text; status.className = "hm-status " + (bad ? "bad" : "good"); };
  const result = (ok, text) => say(ok ? text : "This browser could not save the change. Download a backup.", !ok);
  const input = (type, ph) => { const x = el("input"); x.type = type; if (ph) x.placeholder = ph; return x; };
  const pick = (a) => add(el("select"), ...a.map((x) => el("option", null, x)));
  const field = (label, x, cls = "") => add(el("label", cls), el("span", null, label), x);
  const name = input("text", "e.g. Morning meditation"), desc = input("text", "a few words"), cat = pick(Object.keys(CATS)), target = input("number"), unit = pick(UNITS), max = input("checkbox");
  name.maxLength = 40; desc.maxLength = 80; target.step = "any"; target.value = 1; max.setAttribute("role", "switch");
  const sync = () => { const box = unit.value === "Checkbox"; target.disabled = max.disabled = box; if (box) { target.value = 1; max.checked = false; } };
  unit.onchange = sync;
  const title = el("h2", null, "New Habit"), submit = el("button", "hm-main", "Create Habit"), cancel = button("hm-link", "Cancel edit", () => reset());
  const form = add(el("form"), field("Habit name", name, "wide"), field("Description (optional)", desc, "wide"), field("Category", cat), field("Daily target", target), field("Target unit", unit), field("Maximum limit", max, "toggle"), submit, cancel);
  form.noValidate = true;
  function reset() { editing = null; form.reset(); target.value = 1; title.textContent = "New Habit"; submit.textContent = "Create Habit"; cancel.hidden = true; sync(); }
  const latest = () => [...new Map(db.habits.map((h) => [h.id, h])).values()].filter((h) => !h.deleted);
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const n = name.value.trim(), v = unit.value === "Checkbox" ? 1 : Number(target.value), top = LIMIT[unit.value] || 100;
    const bad = !n ? [name, "Give your habit a name."] : latest().some((h) => h.id !== editing?.id && h.name.toLowerCase() === n.toLowerCase()) ? [name, "You already have a habit with that name."]
      : !(v > 0 && v <= top) ? [target, `The target must be above 0 and at most ${top}.`] : null;
    for (const x of [name, target]) x.removeAttribute("aria-invalid");
    if (bad) { bad[0].setAttribute("aria-invalid", "true"); bad[0].focus(); return say(bad[1], true); }
    const was = editing, off = was?.until && was.until <= d;
    const id = was?.id || "h" + Date.now(), next = { ...was, name: n, description: desc.value.trim(), category: cat.value, unit: unit.value, target: v, max: max.checked };
    let ok = change(id, d, next);
    if (off) ok = change(id, d, null);                        // editing a disabled habit leaves it disabled
    reset(); draw(); result(ok, was ? `“${n}” updated.` : `“${n}” added to your checklist.`);
  };
  const list = el("div", "hm-list"), confirmBox = el("div", "hm-confirm"); confirmBox.hidden = true;
  function ask(text, yes, fn) {
    const no = button("hm-link", "Keep as is", () => { confirmBox.hidden = true; });
    confirmBox.replaceChildren(add(el("div"), el("p", null, text), no, button("hm-main danger", yes, () => { confirmBox.hidden = true; fn(); })));
    confirmBox.hidden = false; no.focus();
  }
  function draw() {
    menu = null; list.replaceChildren();
    for (const h of latest()) {
      const off = h.until && h.until <= d, row = el("div", "hm-row" + (off ? " off" : "")), items = el("div", "hm-menu"); items.hidden = true;
      const dots = button("hm-dots", "⋮", () => { const show = items.hidden; if (menu) menu.hidden = true; items.hidden = !show; menu = show ? items : null; dots.setAttribute("aria-expanded", show); if (show) items.scrollIntoView({ block: "nearest" }); });
      dots.setAttribute("aria-label", "actions for " + h.name); dots.setAttribute("aria-expanded", "false");
      add(items,
        button("", "Edit", () => { items.hidden = true; editing = h; name.value = h.name; desc.value = h.description || ""; cat.value = h.category; target.value = h.target; unit.value = h.unit; max.checked = !!h.max; sync(); title.textContent = "Edit Habit"; submit.textContent = "Save Changes"; cancel.hidden = false; name.focus({ preventScroll: true }); dlg.scrollTop = 0; }),
        button("", off ? "Enable" : "Disable", () => { const ok = change(h.id, d, off ? h : null); draw(); result(ok, `“${h.name}” ${off ? "enabled" : "disabled"}.`); }),
        button("danger", "Delete", () => ask(`Delete “${h.name}”? It leaves your checklist from ${d}. Logged records stay.`, "Delete", () => { change(h.id, d, null); db.habits.forEach((x) => x.id === h.id && (x.deleted = true)); const ok = persist(); reset(); draw(); result(ok, `“${h.name}” deleted.`); })));
      const unitText = h.unit === "Checkbox" ? "daily check" : `${h.max ? "at most " : ""}${h.target} ${h.target === 1 ? h.unit.slice(0, -1).toLowerCase() : h.unit.toLowerCase()}`;
      add(list, add(row, icon(CATS[h.category]), add(el("div"), el("b", null, h.name), el("small", null, `${h.category} · ${unitText}${off ? " · disabled" : ""}`)), dots, items));
    }
    if (!list.children.length) list.append(el("p", null, "No habits yet. Create your first one."));
  }
  const file = input("file"); file.accept = ".json"; file.hidden = true;
  file.onchange = async () => {
    try {
      const x = JSON.parse(await file.files[0].text());
      const good = Array.isArray(x.habits) && x.habits.every((h) => h.id && h.name && h.from) && x.entries && Object.values(x.entries).every((e) => e.date && Array.isArray(e.tasks));
      if (!good) throw 0;
      ask("Restoring replaces every habit and record now in this diary.", "Restore", () => { db = x; const ok = persist(); refresh(); reset(); draw(); result(ok, "Backup restored."); });
    } catch { say("That file is not a diary backup.", true); }
    file.value = "";
  };
  const backup = button("hm-ghost", "↓  Download Backup", () => { const a = el("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(db)], { type: "application/json" })); a.download = "diary-2027.json"; a.click(); say("Backup download started."); });
  const close = button("hm-close", "×", () => dlg.close()); close.setAttribute("aria-label", "close");
  add(dlg, close, add(el("div", "hm-cols"),
    add(el("section"), title, el("p", "hm-sub", "A little progress, every single day."), form),
    add(el("div"), add(el("section"), el("h2", null, "Your Habits"), el("p", "hm-sub", `Changes apply from ${d} onwards.`), list),
      add(el("section", "hm-data"), el("h3", null, "Data & Backup"), backup, button("hm-ghost", "↑  Restore Backup", () => file.click()), file))), status, confirmBox);
  reset(); draw();
  dlg.addEventListener("cancel", (ev) => { if (!confirmBox.hidden) { ev.preventDefault(); confirmBox.hidden = true; } else if (menu) { ev.preventDefault(); menu.hidden = true; menu = null; } });
  dlg.addEventListener("close", () => { ui.modal--; dlg.remove(); });
  document.body.append(dlg); ui.modal++; dlg.showModal();
}
