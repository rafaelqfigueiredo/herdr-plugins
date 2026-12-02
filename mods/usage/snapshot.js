export function parseSnapshot(text, now) {
  if (text === null || text.trim() === "") return null;
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const limits = raw?.input?.rate_limits ?? raw?.rate_limits;
  if (!limits || typeof limits !== "object") return null;
  const capturedAt = toMillis(raw.captured_at) ?? now;
  const fiveHour = readWindow(limits.five_hour, now);
  const weekly = readWindow(limits.seven_day, now);
  if (!fiveHour && !weekly) return null;
  return { capturedAt, fiveHour, weekly };
}

function readWindow(window, now) {
  if (!window || typeof window !== "object") return null;
  const percent = Number(window.used_percentage);
  if (!Number.isFinite(percent)) return null;
  const resetsAt = toMillis(window.resets_at);
  if (resetsAt !== null && resetsAt <= now) return { fraction: 0, resetsAt: null };
  return { fraction: percent / 100, resetsAt };
}

function toMillis(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && Number.isNaN(Number(value))) {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? null : parsed;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n < 1e12 ? n * 1000 : n;
}
