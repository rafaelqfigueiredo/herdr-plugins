export const RESERVED_KEYS = ["escape", "enter", "up", "down", "tab", "shift-tab", "ctrl-j", "ctrl-k", "ctrl-n", "ctrl-p", "ctrl-r", "ctrl-s", "ctrl-l", "ctrl-e"];

const BUILTIN_ACTION_IDS = ["shell", "logs", "describe"];

export const DEFAULT_CONFIG = {
  namespace: "default",
  production: /prod/i,
  hiddenContexts: [],
  rules: [],
  actions: {},
  refreshSeconds: 5,
};

export function parseConfig(text) {
  if (text === null || text.trim() === "") return { config: DEFAULT_CONFIG, error: null };
  try {
    return { config: buildConfig(JSON.parse(text)), error: null };
  } catch (e) {
    return { config: DEFAULT_CONFIG, error: `k8s.json: ${e.message}` };
  }
}

function buildConfig(raw) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("must be a JSON object");
  const actions = buildActions(raw.actions ?? {});
  return {
    namespace: optionalString(raw.namespace, "namespace") ?? DEFAULT_CONFIG.namespace,
    production: "production" in raw ? optionalRegex(raw.production, "production") : DEFAULT_CONFIG.production,
    hiddenContexts: stringList(raw.contexts?.hide ?? [], "contexts.hide"),
    rules: buildRules(raw.rules ?? [], actions),
    actions,
    refreshSeconds: buildRefresh(raw.refreshSeconds),
  };
}

function optionalString(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value) throw new Error(`${name} must be a non-empty string`);
  return value;
}

function optionalRegex(value, name) {
  if (value === null) return null;
  if (typeof value !== "string") throw new Error(`${name} must be a regex string or null`);
  return compileRegex(value, name);
}

function compileRegex(source, name) {
  try {
    return new RegExp(source, "i");
  } catch {
    throw new Error(`${name} is not a valid regex: ${source}`);
  }
}

function stringList(value, name) {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new Error(`${name} must be a list of strings`);
  return value;
}

function buildActions(raw) {
  const out = {};
  const usedKeys = new Set(RESERVED_KEYS);
  for (const [id, spec] of Object.entries(raw)) {
    if (BUILTIN_ACTION_IDS.includes(id)) throw new Error(`actions.${id} is built in, pick another id`);
    if (typeof spec?.label !== "string") throw new Error(`actions.${id}.label must be a string`);
    out[id] = { label: spec.label, exec: stringList(spec.exec ?? [], `actions.${id}.exec`) };
    if (!out[id].exec.length) throw new Error(`actions.${id}.exec must not be empty`);
    if (spec.key !== undefined) {
      if (usedKeys.has(spec.key)) throw new Error(`actions.${id}.key "${spec.key}" is already used`);
      usedKeys.add(spec.key);
      out[id].key = spec.key;
    }
  }
  return out;
}

function buildRules(raw, actions) {
  if (!Array.isArray(raw)) throw new Error("rules must be a list");
  return raw.map((rule, i) => {
    const name = `rules[${i}]`;
    if (typeof rule?.pod !== "string") throw new Error(`${name}.pod must be a regex string`);
    const known = [...BUILTIN_ACTION_IDS, ...Object.keys(actions)];
    if (!known.includes(rule.default)) throw new Error(`${name}.default "${rule.default}" is not an action (known: ${known.join(", ")})`);
    return { pod: compileRegex(rule.pod, `${name}.pod`), action: rule.default };
  });
}

function buildRefresh(value) {
  if (value === undefined) return DEFAULT_CONFIG.refreshSeconds;
  if (typeof value !== "number" || value < 2) throw new Error("refreshSeconds must be a number of at least 2");
  return value;
}
