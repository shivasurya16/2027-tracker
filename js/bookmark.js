const INDIA = "Asia/Kolkata";
const IST_OFFSET = 5.5 * 60 * 60 * 1000;
const DAY = 86400000;
const START = Date.UTC(2027, 0, 1);

const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: INDIA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function getIndiaDate(now = new Date()) {
  const values = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]));
  return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
}

export function getDiaryDayIndex(now = new Date()) {
  const { year, month, day } = getIndiaDate(now);
  if (year < 2027) return 0;
  if (year > 2027) return 365;
  const current = Date.UTC(year, month - 1, day);
  return Math.max(1, Math.min(365, Math.floor((current - START) / DAY) + 1));
}

export function bookmarkSpread(now = new Date()) {
  const day = getDiaryDayIndex(now);
  return day === 0 ? 0 : day - 1;
}

export function nextIndiaMidnight(now = new Date()) {
  const { year, month, day } = getIndiaDate(now);
  return Date.UTC(year, month - 1, day + 1) - IST_OFFSET;
}

export function startBookmarkSync(onChange) {
  let current = bookmarkSpread();
  let timer = 0;

  const sync = () => {
    clearTimeout(timer);
    const next = bookmarkSpread();
    if (next !== current) {
      current = next;
      onChange(next);
    }
    timer = setTimeout(sync, Math.max(1, nextIndiaMidnight() - Date.now()));
  };

  const wake = () => {
    if (document.visibilityState !== "hidden") sync();
  };

  addEventListener("visibilitychange", wake);
  addEventListener("focus", wake);
  sync();

  return () => {
    clearTimeout(timer);
    removeEventListener("visibilitychange", wake);
    removeEventListener("focus", wake);
  };
}
