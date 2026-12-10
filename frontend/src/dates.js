// The database stores times in UTC without a zone, e.g. "2026-12-09 15:35:00".
// `new Date("2026-12-09 15:35:00")` reads that as local time, which puts every
// time 5½ hours early in India. Always parse database times with parseDbDate.

export function parseDbDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;
  const text = String(value).trim();
  // Date-only values ("2026-12-09") are calendar days, not moments: keep them local.
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split("-").map(Number);
    return new Date(y, m - 1, d);
  }
  const hasZone = /([zZ]|[+-]\d\d:?\d\d)$/.test(text);
  const date = new Date(text.replace(" ", "T") + (hasZone ? "" : "Z"));
  return Number.isNaN(date.getTime()) ? null : date;
}

// "09 Dec 2026, 09:05 pm"
export function formatDateTime(value, fallback = "Not available") {
  const date = parseDbDate(value);
  if (!date) return value ? String(value) : fallback;
  return date.toLocaleString("en-IN", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

// "09 Dec 2026"
export function formatDateOnly(value, fallback = "Not available") {
  const date = parseDbDate(value);
  if (!date) return value ? String(value) : fallback;
  return date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

// "3 h ago" from a Date
export function ago(d) {
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

// "1 d 3 h" from milliseconds
export function duration(ms) {
  const mins = Math.max(1, Math.round(ms / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ${mins % 60} min`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

// "09 Dec, 09:05 pm"
export function formatShort(value) {
  const date = parseDbDate(value);
  if (!date) return value ? String(value) : "";
  return date.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}
