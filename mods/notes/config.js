// The user's notes.json. No Herdr imports, so it can be tested on its own.
export const DEFAULT_CONFIG = {
  folder: null,
  machine: null,
  actions: [],
};

// home: the home folder of the machine the notes are on, for "~" and relative folders.
export function parseConfig(text, home) {
  if (text === null || text.trim() === "") return { config: DEFAULT_CONFIG, error: null };
  try {
    return { config: buildConfig(JSON.parse(text), home), error: null };
  } catch (e) {
    return { config: DEFAULT_CONFIG, error: `notes.json: ${e.message}` };
  }
}

function buildConfig(raw, home) {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error("must be a JSON object");
  return {
    folder: raw.folder === undefined ? DEFAULT_CONFIG.folder : buildFolder(raw.folder, home),
    machine: buildMachine(raw.machine),
    actions: buildActions(raw.actions ?? []),
  };
}

function buildFolder(value, home) {
  if (typeof value !== "string" || !value.trim()) throw new Error("folder must be a non-empty string");
  const typed = value.trim().replace(/\/+$/, "") || "/";
  if (typed === "~") return home;
  if (typed.startsWith("~/")) return `${home}/${typed.slice(2)}`;
  if (typed.startsWith("/")) return typed;
  return `${home}/${typed}`;
}

// null or "" is this computer, else a machine name from `hc machine ls`.
function buildMachine(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new Error("machine must be a string");
  return value.trim() || null;
}

function optionalString(value, name) {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`${name} must be a string`);
  return value;
}

function stringList(value, name) {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) throw new Error(`${name} must be a list of strings`);
  return value;
}

function compileRegex(source, name) {
  try {
    return new RegExp(source, "i");
  } catch {
    throw new Error(`${name} is not a valid regex: ${source}`);
  }
}

function buildActions(raw) {
  if (!Array.isArray(raw)) throw new Error("actions must be a list");
  return raw.map((spec, i) => {
    const name = `actions[${i}]`;
    if (spec === null || typeof spec !== "object" || Array.isArray(spec)) throw new Error(`${name} must be an object`);
    if (typeof spec.label !== "string" || !spec.label.trim()) throw new Error(`${name}.label must be a non-empty string`);
    const command = stringList(spec.command ?? [], `${name}.command`);
    if (!command.length) throw new Error(`${name}.command must not be empty`);
    return {
      label: spec.label.trim(),
      command,
      task: optionalString(spec.task, `${name}.task`),
      tooltip: optionalString(spec.tooltip, `${name}.tooltip`),
      exclude: stringList(spec.exclude ?? [], `${name}.exclude`).map((source, j) => compileRegex(source, `${name}.exclude[${j}]`)),
    };
  });
}

// The actions offered for a note: path is relative to the notes folder.
export function actionsFor(actions, path) {
  return actions.filter((action) => !action.exclude.some((re) => re.test(path)));
}

// What tab.new needs to run an action on a note: {path} becomes the note's path.
export function actionTab(action, path) {
  const fill = (text) => text.replaceAll("{path}", path);
  const tab = { argv: action.command.map(fill) };
  if (action.task !== undefined) tab.task = fill(action.task);
  return tab;
}

// The folder as people know it: ~/Notes rather than /Users/someone/Notes.
export function displayFolder(folder, home) {
  if (folder === home) return "~";
  return folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
}
