// Botanical desk calendar. It lives on <body>, so the notebook can never clip it.
import { ui } from "./util.js";
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const key = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const long = (s) => new Date(s + "T12:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
let open = false;

export function openCalendar(anchor, current, info, pick) {
  if (open) return;
  open = true; ui.modal++;
  let view = new Date(current + "T12:00"), chosen = current;
  view.setDate(1);
  const today = key(new Date());
  const back = el("div", "cal-back"), box = el("div", "cal"), head = el("div", "cal-head"), title = el("div", "cal-title"), grid = el("div", "cal-grid"), foot = el("div", "cal-info"), acts = el("div", "cal-acts");
  box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "Choose a date");
  const button = (cls, text, label, fn) => { const b = el("button", cls, text); b.type = "button"; if (label) b.setAttribute("aria-label", label); b.onclick = fn; return b; };
  const move = (n) => { view.setMonth(view.getMonth() + n); draw(Math.sign(n)); };
  head.append(button("", "«", "previous year", () => move(-12)), button("", "‹", "previous month", () => move(-1)), title, button("", "›", "next month", () => move(1)), button("", "»", "next year", () => move(12)));

  function footer() {
    foot.replaceChildren(el("b", null, chosen ? long(chosen) : "no date picked"), el("small", null, chosen ? info(chosen) || "nothing logged yet" : "your saved progress is untouched"));
  }
  function mark(s) {
    chosen = s;
    for (const b of grid.querySelectorAll("button")) b.classList.toggle("sel", b.dataset.d === s);
    footer();
  }
  function choose(s) { mark(s); setTimeout(() => { if (!open) return; close(); pick(s); }, 220); }
  function draw(dir = 0) {
    title.replaceChildren(el("span", null, view.toLocaleDateString("en-GB", { month: "long" })), el("small", null, view.getFullYear()));
    const day = new Date(view);
    day.setDate(1 - ((view.getDay() + 6) % 7));               // weeks start on Monday
    grid.replaceChildren(...["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((w) => el("span", null, w)));
    for (let i = 0; i < 42; i++, day.setDate(day.getDate() + 1)) {
      const s = key(day), saved = !!info(s);
      const b = button("", day.getDate(), long(s) + (saved ? ", progress saved" : ""), () => choose(s));
      b.dataset.d = s;
      b.disabled = !s.startsWith("2027");
      b.className = [day.getMonth() !== view.getMonth() && "adj", s === today && "today", s === chosen && "sel", saved && "saved"].filter(Boolean).join(" ");
      grid.append(b);
    }
    if (dir && !matchMedia("(prefers-reduced-motion: reduce)").matches)
      grid.animate([{ opacity: 0, transform: `translateX(${dir * 18}px)` }, { opacity: 1, transform: "none" }], { duration: 220, easing: "ease-out" });
  }
  function close() {
    if (!open) return;
    open = false; ui.modal--;
    removeEventListener("keydown", onKey, true); removeEventListener("resize", close);
    back.classList.remove("on");
    setTimeout(() => back.remove(), 180);
  }
  const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); } };

  // Today outside 2027 has no spread: show 1 January, where the diary itself opens before then.
  acts.append(button("", "Clear", null, () => mark(null)), button("go", "Today", null, () => choose(today < "2027-01-01" ? "2027-01-01" : today > "2027-12-31" ? "2027-12-31" : today)));
  box.append(head, grid, el("hr"), foot, acts);
  back.append(box);
  back.addEventListener("click", (e) => { if (e.target === back) close(); });
  addEventListener("keydown", onKey, true); addEventListener("resize", close);
  draw(); footer();
  document.body.append(back);
  const r = anchor.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
  const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)), top = Math.max(8, Math.min(r.bottom + 8, innerHeight - h - 8));
  Object.assign(box.style, { left: left + "px", top: top + "px", transformOrigin: `${r.left + r.width / 2 - left}px ${r.top - top}px` });
  box.offsetWidth;                                             // start the expansion from the closed state
  back.classList.add("on");
  (grid.querySelector(".sel") || box.querySelector("button")).focus({ preventScroll: true });
}
