export const DEFAULT_CONFIG = {
  show: ["fiveHour", "weekly"],
  showText: true,
  fiveHourCap: 3000000,
  weeklyCap: 30000000,
  warnAt: 0.7,
  criticalAt: 0.92,
  refreshSeconds: 60,
  projectsDir: null,
  snapshotFile: null,
};

const WINDOWS = ["fiveHour", "weekly"];

export function parseConfig(text) {
  if (text === null || text.trim() === "") return { config: DEFAULT_CONFIG, error: null };
  try {
    return { config: buildConfig(JSON.parse(text)), error: null };
  } catch (e) {
    return { config: DEFAULT_CONFIG, error: `usage.json: ${e.message}` };
  }
}

function buildConfig(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("must be a JSON object");
  const config = {
    show: buildShow(raw.show),
    showText: optionalBoolean(raw.showText, "showText") ?? DEFAULT_CONFIG.showText,
    fiveHourCap: optionalCap(raw.caps?.fiveHour, "caps.fiveHour") ?? DEFAULT_CONFIG.fiveHourCap,
    weeklyCap: optionalCap(raw.caps?.weekly, "caps.weekly") ?? DEFAULT_CONFIG.weeklyCap,
    warnAt: optionalFraction(raw.thresholds?.warn, "thresholds.warn") ?? DEFAULT_CONFIG.warnAt,
    criticalAt: optionalFraction(raw.thresholds?.critical, "thresholds.critical") ?? DEFAULT_CONFIG.criticalAt,
    refreshSeconds: buildRefresh(raw.refreshSeconds),
    projectsDir: optionalPath(raw.projectsDir, "projectsDir"),
    snapshotFile: optionalPath(raw.snapshotFile, "snapshotFile"),
  };
  if (config.warnAt >= config.criticalAt) throw new Error("thresholds.warn must be below thresholds.critical");
  return config;
}

function buildShow(value) {
  if (value === undefined) return DEFAULT_CONFIG.show;
  if (!Array.isArray(value) || !value.length || value.some((w) => !WINDOWS.includes(w))) {
    throw new Error(`show must be a non-empty list of ${WINDOWS.join(", ")}`);
  }
  return [...new Set(value)];
}

function optionalBoolean(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new Error(`${name} must be true or false`);
  return value;
}

function optionalCap(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1000) throw new Error(`${name} must be a token count of at least 1000`);
  return value;
}

function optionalFraction(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !(value > 0 && value <= 1)) throw new Error(`${name} must be a number above 0 and up to 1`);
  return value;
}

function optionalPath(value, name) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !value) throw new Error(`${name} must be a non-empty string`);
  return value;
}

function buildRefresh(value) {
  if (value === undefined) return DEFAULT_CONFIG.refreshSeconds;
  if (typeof value !== "number" || value < 15) throw new Error("refreshSeconds must be a number, 15 or more");
  return value;
}
