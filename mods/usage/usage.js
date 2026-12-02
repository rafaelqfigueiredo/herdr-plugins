const HOUR = 3600000;
const FIVE_HOURS = 5 * HOUR;
const WEEK = 7 * 24 * HOUR;
const PACE_MIN_FRACTION = 0.4;
const PACE_RATIO = 1.25;

export function modelFamily(model) {
  const m = /opus|sonnet|haiku/i.exec(model);
  return m ? m[0].toLowerCase() : "other";
}

export function tone(fraction, elapsed, config) {
  if (fraction >= config.criticalAt) return "hot";
  if (fraction >= config.warnAt) return "warm";
  if (elapsed !== null && elapsed > 0 && fraction >= PACE_MIN_FRACTION && fraction / elapsed >= PACE_RATIO) return "warm";
  return "calm";
}

export function activeBlock(sorted, now) {
  let start = null;
  for (const r of sorted) {
    if (r.t > now) break;
    if (start === null || r.t >= start + FIVE_HOURS) start = Math.floor(r.t / HOUR) * HOUR;
  }
  return start !== null && now < start + FIVE_HOURS ? { start, end: start + FIVE_HOURS } : null;
}

function startOfLocalDay(now) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function sumWeighted(records) {
  return records.reduce((sum, r) => sum + r.weighted, 0);
}

function byFamily(records) {
  const totals = new Map();
  for (const r of records) {
    const family = modelFamily(r.model);
    totals.set(family, (totals.get(family) ?? 0) + r.weighted);
  }
  return [...totals].map(([family, tokens]) => ({ family, tokens })).sort((a, b) => b.tokens - a.tokens);
}

function windowState(kind, fraction, resetsAt, elapsed, source, config) {
  return { kind, fraction, resetsAt, source, tone: tone(fraction, elapsed, config), elapsed };
}

export function computeUsage(records, now, config, snapshot = null) {
  const sorted = [...records].sort((a, b) => a.t - b.t);
  const block = activeBlock(sorted, now);
  const inBlock = block ? sorted.filter((r) => r.t >= block.start && r.t <= now) : [];
  const inWeek = sorted.filter((r) => r.t > now - WEEK && r.t <= now);
  const today = sorted.filter((r) => r.t >= startOfLocalDay(now) && r.t <= now);

  const blockElapsed = block ? (now - block.start) / FIVE_HOURS : null;
  const estimatedFive = windowState("fiveHour", sumWeighted(inBlock) / config.fiveHourCap, block?.end ?? null, blockElapsed, "estimate", config);
  const estimatedWeek = windowState("weekly", sumWeighted(inWeek) / config.weeklyCap, null, null, "estimate", config);

  const realFive = snapshot?.fiveHour ? windowState("fiveHour", snapshot.fiveHour.fraction, snapshot.fiveHour.resetsAt, elapsedOf(snapshot.fiveHour.resetsAt, FIVE_HOURS, now), "real", config) : null;
  const realWeek = snapshot?.weekly ? windowState("weekly", snapshot.weekly.fraction, snapshot.weekly.resetsAt, elapsedOf(snapshot.weekly.resetsAt, WEEK, now), "real", config) : null;

  return {
    now,
    fiveHour: realFive ?? estimatedFive,
    weekly: realWeek ?? estimatedWeek,
    snapshotAge: snapshot ? now - snapshot.capturedAt : null,
    tokens: {
      block: sumWeighted(inBlock),
      today: sumWeighted(today),
      week: sumWeighted(inWeek),
      weekCacheRead: inWeek.reduce((sum, r) => sum + r.cacheRead, 0),
    },
    models: byFamily(inWeek),
    blockModels: byFamily(inBlock),
    caps: { fiveHour: config.fiveHourCap, weekly: config.weeklyCap },
  };
}

function elapsedOf(resetsAt, length, now) {
  if (resetsAt === null) return null;
  return Math.min(1, Math.max(0, 1 - (resetsAt - now) / length));
}

export function pruneRecords(records, now) {
  for (const [id, r] of records) if (r.t < now - 8 * 24 * HOUR) records.delete(id);
}
