import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig, DEFAULT_CONFIG } from "../mods/k8s/config.js";
import {
  buildActionTable,
  defaultAction,
  isProduction,
  shortContextNames,
  quote,
  shellScript,
  parsePods,
  sortPods,
  filterPods,
  formatAge,
  statusTone,
  keyLabel,
  orderNamespaces,
  filterNamespaces,
  pushRecent,
} from "../mods/k8s/kube.js";

const configOf = (value) => parseConfig(JSON.stringify(value));

test("a missing or empty config file means defaults without an error", () => {
  assert.deepEqual(parseConfig(null), { config: DEFAULT_CONFIG, error: null });
  assert.equal(parseConfig("  ").error, null);
});

test("the example config is valid", async () => {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(new URL("../mods/k8s/k8s.example.json", import.meta.url), "utf8");
  const { config, error } = parseConfig(text);
  assert.equal(error, null);
  assert.equal(config.namespace, "app");
  assert.equal(config.actions.console.key, "ctrl-o");
});

test("invalid JSON falls back to defaults and reports the problem", () => {
  const { config, error } = parseConfig("{nope");
  assert.equal(config, DEFAULT_CONFIG);
  assert.match(error, /^k8s\.json: /);
});

test("production can be disabled with null", () => {
  assert.equal(configOf({ production: null }).config.production, null);
  assert.equal(isProduction(null, "anything-prod"), false);
});

test("production matches the context name case-insensitively", () => {
  assert.equal(isProduction(DEFAULT_CONFIG.production, "acme-PRODUCTION"), true);
  assert.equal(isProduction(DEFAULT_CONFIG.production, "acme-staging"), false);
});

test("invalid regexes are reported with their location", () => {
  assert.match(configOf({ production: "(" }).error, /production is not a valid regex/);
  assert.match(configOf({ rules: [{ pod: "[", default: "shell" }] }).error, /rules\[0\]\.pod/);
});

test("a rule must point at a known action", () => {
  assert.match(configOf({ rules: [{ pod: ".*", default: "nope" }] }).error, /not an action/);
  assert.equal(configOf({ rules: [{ pod: ".*", default: "logs" }] }).error, null);
});

test("custom actions cannot shadow built-ins or reuse reserved keys", () => {
  assert.match(configOf({ actions: { shell: { label: "x", exec: ["sh"] } } }).error, /built in/);
  assert.match(configOf({ actions: { a: { label: "x", exec: ["sh"], key: "ctrl-n" } } }).error, /already used/);
  assert.match(configOf({ actions: { a: { label: "x", exec: ["sh"], key: "ctrl-o" }, b: { label: "y", exec: ["sh"], key: "ctrl-o" } } }).error, /already used/);
  assert.match(configOf({ actions: { a: { label: "x", exec: [] } } }).error, /must not be empty/);
});

test("refreshSeconds has a floor", () => {
  assert.match(configOf({ refreshSeconds: 0 }).error, /at least 2/);
});

test("the first matching rule decides the default action, else shell", () => {
  const { config } = configOf({
    actions: { console: { label: "c", exec: ["rails", "c"] } },
    rules: [{ pod: "^backend-", default: "console" }, { pod: "^sidekiq-", default: "logs" }],
  });
  assert.equal(defaultAction(config.rules, "backend-1"), "console");
  assert.equal(defaultAction(config.rules, "sidekiq-1"), "logs");
  assert.equal(defaultAction(config.rules, "web-1"), "shell");
});

test("contexts lose their shared dash prefix", () => {
  assert.deepEqual(shortContextNames(["acme-production", "acme-staging"]), { "acme-production": "production", "acme-staging": "staging" });
  assert.deepEqual(shortContextNames(["solo"]), { solo: "solo" });
});

test("quote leaves safe words alone and escapes the rest", () => {
  assert.equal(quote("backend-1"), "backend-1");
  assert.equal(quote("it's"), "'it'\\''s'");
});

test("custom actions exec inside the pod through kubectl with an explicit context", () => {
  const { config } = configOf({ actions: { console: { label: "c", exec: ["bundle", "exec", "rails", "c"] } } });
  const script = shellScript(buildActionTable(config.actions), "ctx", "app", "console", "backend-1");
  assert.match(script, /^kubectl --context ctx -n app exec -it backend-1 -- bundle exec rails c\n/);
  assert.match(script, /exit \$rc$/);
});

test("describe pipes through a pager", () => {
  assert.match(shellScript(buildActionTable({}), "ctx", "app", "describe", "p"), /describe pod p \| less -R/);
});

test("pods are parsed with kubectl-style status, readiness and restarts", () => {
  const created = new Date(Date.now() - 7200e3).toISOString();
  const json = JSON.stringify({
    items: [
      {
        metadata: { name: "b", creationTimestamp: created },
        spec: { containers: [{}, {}] },
        status: { phase: "Running", containerStatuses: [{ ready: true, restartCount: 2, state: {} }, { ready: false, restartCount: 1, state: { waiting: { reason: "CrashLoopBackOff" } } }] },
      },
    ],
  });
  const [pod] = parsePods(json);
  assert.deepEqual([pod.status, pod.ready, pod.restarts, formatAge(pod.ageSeconds)], ["CrashLoopBackOff", "1/2", 3, "2h"]);
});

test("running pods sort first and completed ones last", () => {
  const pods = [{ name: "c", status: "Completed" }, { name: "b", status: "CrashLoopBackOff" }, { name: "a", status: "Running" }];
  assert.deepEqual(sortPods(pods).map((p) => p.name), ["a", "b", "c"]);
});

test("filter matches every token against name or status", () => {
  const pods = [{ name: "backend-1", status: "Running" }, { name: "backend-2", status: "Error" }];
  assert.deepEqual(filterPods(pods, "back err").map((p) => p.name), ["backend-2"]);
});

test("status tones and key labels", () => {
  assert.equal(statusTone("Running"), "good");
  assert.equal(statusTone("ContainerCreating"), "warn");
  assert.equal(statusTone("Error"), "bad");
  assert.equal(keyLabel("ctrl-o"), "⌃O");
});

test("namespaces list recent first, then the preferred one, then the rest alphabetically", () => {
  const all = ["zeta", "app", "kube-system", "alpha", "monitoring"];
  assert.deepEqual(orderNamespaces(all, { preferred: "app", recent: ["monitoring", "zeta"] }), ["monitoring", "zeta", "app", "alpha", "kube-system"]);
  assert.deepEqual(orderNamespaces(all, { preferred: "missing", recent: [] }), ["alpha", "app", "kube-system", "monitoring", "zeta"]);
});

test("namespace filter matches every token", () => {
  assert.deepEqual(filterNamespaces(["kube-system", "kube-public", "app"], "kube sys"), ["kube-system"]);
  assert.deepEqual(filterNamespaces(["a", "b"], ""), ["a", "b"]);
});

test("recent namespaces are deduplicated, newest first and capped", () => {
  assert.deepEqual(pushRecent(["a", "b", "c"], "b"), ["b", "a", "c"]);
  assert.equal(pushRecent(["1", "2", "3", "4", "5"], "6").length, 5);
});
