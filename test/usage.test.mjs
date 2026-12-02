import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseConfig, DEFAULT_CONFIG } from "../mods/usage/config.js";
import { parseSnapshot } from "../mods/usage/snapshot.js";
import { scanCommand, parseListing, parseScan, filesToScan } from "../mods/usage/scan.js";
import { computeUsage, activeBlock, tone, modelFamily } from "../mods/usage/usage.js";
import { UsageTracker } from "../mods/usage/tracker.js";
import { formatTokens, formatDuration, formatPercent } from "../mods/usage/format.js";

const HOUR = 3600000;
const NOW = Date.parse("2026-12-02T12:30:00Z");

const record = (id, hoursAgo, weighted, model = "claude-sonnet-5-5") => ({ id, t: NOW - hoursAgo * HOUR, model, weighted, cacheRead: 0 });

test("the example config parses without error", () => {
  const text = readFileSync(new URL("../mods/usage/usage.example.json", import.meta.url), "utf8");
  const { config, error } = parseConfig(text);
  assert.equal(error, null);
  assert.equal(config.fiveHourCap, 3000000);
  assert.deepEqual(config.show, ["fiveHour", "weekly"]);
});

test("a missing config gives the defaults", () => {
  assert.deepEqual(parseConfig(null), { config: DEFAULT_CONFIG, error: null });
});

test("a broken config falls back to the defaults with one warning", () => {
  for (const text of ["{nope", '{"caps":{"fiveHour":5}}', '{"show":["monthly"]}', '{"thresholds":{"warn":0.9,"critical":0.5}}']) {
    const { config, error } = parseConfig(text);
    assert.equal(config, DEFAULT_CONFIG);
    assert.match(error, /^usage\.json: /);
  }
});

test("a partial config keeps the other defaults", () => {
  const { config } = parseConfig('{"caps":{"weekly":50000000}}');
  assert.equal(config.weeklyCap, 50000000);
  assert.equal(config.fiveHourCap, DEFAULT_CONFIG.fiveHourCap);
});

test("scan output is parsed and bad lines are skipped", () => {
  const records = parseScan("msg_1\t2026-12-02T10:00:00.000Z\tclaude-opus-5-5\t120\t900\nbroken\n");
  assert.equal(records.length, 1);
  assert.deepEqual(records[0], { id: "msg_1", t: Date.parse("2026-12-02T10:00:00.000Z"), model: "claude-opus-5-5", weighted: 120, cacheRead: 900 });
});

test("the awk scanner counts each message once and skips synthetic models", () => {
  const line = (id, out, model = "claude-sonnet-5-5") =>
    JSON.stringify({ type: "assistant", message: { model, id, usage: { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 500, output_tokens: out } }, timestamp: "2026-12-02T10:00:00.000Z" });
  const input = [line("msg_a", 5), line("msg_a", 40), line("msg_b", 7, "<synthetic>"), '{"type":"user"}'].join("\n");
  const { command, args } = scanCommand("/dev/stdin", 0);
  const out = execFileSync(command, args, { input }).toString();
  const records = parseScan(out);
  assert.equal(records.length, 1);
  assert.equal(records[0].id, "msg_a");
  assert.equal(records[0].weighted, 42);
  assert.equal(records[0].cacheRead, 500);
});

test("only files that grew are scanned, from where they stopped", () => {
  const files = parseListing("  100 /p/a.jsonl\n  50 /p/b.jsonl\n  30 /p/c.jsonl\n 180 total\n");
  assert.equal(files.length, 3);
  const offsets = new Map([["/p/a.jsonl", 100], ["/p/b.jsonl", 20], ["/p/c.jsonl", 90]]);
  assert.deepEqual(filesToScan(files, offsets), [{ path: "/p/b.jsonl", size: 50, from: 20 }, { path: "/p/c.jsonl", size: 30, from: 0 }]);
});

test("the active block starts at the hour of the first message and lasts five hours", () => {
  const sorted = [record("a", 3.4, 1), record("b", 2, 1), record("c", 0.5, 1)];
  const block = activeBlock(sorted, NOW);
  assert.equal(block.start, Date.parse("2026-12-02T09:00:00Z"));
  assert.equal(block.end - block.start, 5 * HOUR);
});

test("no block is active once the last one has ended", () => {
  assert.equal(activeBlock([record("a", 9, 1)], NOW), null);
});

test("estimates divide the window tokens by the cap", () => {
  const config = { ...DEFAULT_CONFIG, fiveHourCap: 1000000, weeklyCap: 10000000 };
  const records = [record("a", 2, 300000), record("b", 1, 200000, "claude-opus-5-5"), record("c", 48, 1000000)];
  const state = computeUsage(records, NOW, config);
  assert.equal(state.fiveHour.source, "estimate");
  assert.equal(state.fiveHour.fraction, 0.5);
  assert.equal(state.weekly.fraction, 0.15);
  assert.equal(state.tokens.week, 1500000);
  assert.deepEqual(state.models.map((m) => m.family), ["sonnet", "opus"]);
});

test("a statusline snapshot replaces the estimate with real percentages", () => {
  const snapshot = parseSnapshot(JSON.stringify({ captured_at: NOW / 1000 - 60, input: { rate_limits: { five_hour: { used_percentage: 42, resets_at: (NOW + HOUR) / 1000 }, seven_day: { used_percentage: 18.5, resets_at: (NOW + 3 * 24 * HOUR) / 1000 } } } }), NOW);
  const state = computeUsage([record("a", 1, 5000000)], NOW, DEFAULT_CONFIG, snapshot);
  assert.equal(state.fiveHour.source, "real");
  assert.equal(state.fiveHour.fraction, 0.42);
  assert.equal(state.weekly.fraction, 0.185);
  assert.equal(state.snapshotAge, 60000);
});

test("a snapshot window that has already reset reads as empty", () => {
  const snapshot = parseSnapshot(JSON.stringify({ captured_at: NOW / 1000 - 9000, input: { rate_limits: { five_hour: { used_percentage: 90, resets_at: (NOW - HOUR) / 1000 } } } }), NOW);
  assert.deepEqual(snapshot.fiveHour, { fraction: 0, resetsAt: null });
});

test("unusable snapshots are ignored", () => {
  for (const text of [null, "", "{", "{}", '{"input":{"rate_limits":{}}}']) assert.equal(parseSnapshot(text, NOW), null);
});

test("tone stays calm until usage or pace says otherwise", () => {
  const cfg = DEFAULT_CONFIG;
  assert.equal(tone(0.2, 0.9, cfg), "calm");
  assert.equal(tone(0.5, 0.3, cfg), "warm");
  assert.equal(tone(0.5, 0.6, cfg), "calm");
  assert.equal(tone(0.75, null, cfg), "warm");
  assert.equal(tone(0.95, null, cfg), "hot");
});

test("model names map to families", () => {
  assert.equal(modelFamily("claude-opus-5-5"), "opus");
  assert.equal(modelFamily("claude-haiku-4-5-20251001"), "haiku");
  assert.equal(modelFamily("something-else"), "other");
});

test("formatting is short and stable", () => {
  assert.equal(formatTokens(1900000), "1.9M");
  assert.equal(formatTokens(386000), "386k");
  assert.equal(formatDuration(7 * 60000), "7m");
  assert.equal(formatDuration(130 * 60000), "2h 10m");
  assert.equal(formatDuration(52 * HOUR), "2d 4h");
  assert.equal(formatPercent(0.426), "43%");
});

test("the tracker reads each file once and only the new bytes afterwards", async () => {
  const calls = [];
  const run = async ({ args }) => {
    calls.push(args);
    if (args[3] === "/p") return { code: 0, stdout: "  100 /p/a.jsonl\n", stderr: "" };
    return { code: 0, stdout: `msg_${calls.length}\t${new Date(NOW - HOUR).toISOString()}\tclaude-sonnet-5-5\t1000\t0\n`, stderr: "" };
  };
  const tracker = new UsageTracker({ run, readText: async () => null, home: "/h", appHome: "/a", clock: () => NOW });
  const config = { ...DEFAULT_CONFIG, projectsDir: "/p" };
  let state;
  await tracker.refresh(config, (s) => (state = s));
  assert.equal(state.tokens.week, 1000);
  const scans = calls.filter((a) => a[3] === "/p/a.jsonl").length;
  assert.equal(scans, 1);
  await tracker.refresh(config, (s) => (state = s));
  assert.equal(calls.filter((a) => a[3] === "/p/a.jsonl").length, 1);
});
