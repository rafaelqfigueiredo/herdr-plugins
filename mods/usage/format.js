const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function formatTokens(n) {
  if (n >= 1e6) return `${trim(n / 1e6, n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return String(Math.round(n));
}

function trim(value, digits) {
  return value.toFixed(digits).replace(/\.0$/, "");
}

export function formatPercent(fraction) {
  return `${Math.round(Math.min(Math.max(fraction, 0), 9.99) * 100)}%`;
}

export function formatDuration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60000));
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

export function formatClock(ms, now) {
  const d = new Date(ms);
  const time = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const sameDay = d.toDateString() === new Date(now).toDateString();
  return sameDay ? time : `${WEEKDAYS[d.getDay()]} ${time}`;
}

export function formatAgo(ms) {
  if (ms < 90000) return "just now";
  return `${formatDuration(ms)} ago`;
}
