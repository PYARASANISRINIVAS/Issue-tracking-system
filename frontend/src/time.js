/* "YYYY-MM-DD HH:MM:SS" in UTC, as the server stores times, shown in the viewer's local time. */
export function utcToLocal(value) {
  if (!value) return "";
  const d = new Date(value.replace(" ", "T") + "Z");
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/* The same UTC string as a value for <input type="datetime-local"> (local time). */
export function utcToInput(value) {
  if (!value) return "";
  const d = new Date(value.replace(" ", "T") + "Z");
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* A datetime-local value (local time) as an ISO time with its zone, for the server. */
export function inputToIso(value) {
  return value ? new Date(value).toISOString() : null;
}

/* The current local time as a value for <input type="datetime-local">. */
export function nowInput() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
