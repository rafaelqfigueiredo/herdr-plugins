// Commands that reach a notes folder on another machine through exec(..., { on }).
// No Herdr imports, so it can be tested on its own. The other machine is a Mac too.

export const HOME_COMMAND = ["/bin/sh", ["-c", 'printf %s "$HOME"']];

// The other machine's home folder, from HOME_COMMAND's result.
export function homeFrom(r) {
  const home = String(r?.stdout ?? "").trim();
  if (r?.code !== 0 || !home.startsWith("/")) throw new Error(String(r?.stderr ?? "").trim() || `exit ${r?.code}`);
  return home;
}

// -p marks folders with a trailing slash. -A leaves out . and ..
export function listCommand(dir) {
  return ["/bin/ls", ["-1Ap", dir]];
}

export function parseList(r) {
  if (r?.code !== 0) throw new Error(String(r?.stderr ?? "").trim().replace(/^ls: /, "") || `exit ${r?.code}`);
  return String(r.stdout ?? "").split("\n").filter(Boolean)
    .map((line) => (line.endsWith("/") ? { name: line.slice(0, -1), dir: true } : { name: line, dir: false }));
}

// Writes only if the file still holds `expected`, like writeTextFile: null
// expects no file. Foundation replaces the file atomically.
const WRITE_SCRIPT = `function run(a) {
  ObjC.import("Foundation");
  const [path, mode, expected, text] = a;
  const fm = $.NSFileManager.defaultManager;
  if (mode === "new") {
    if (fm.fileExistsAtPath(path)) return "stale";
  } else {
    const now = $.NSString.stringWithContentsOfFileEncodingError(path, $.NSUTF8StringEncoding, null);
    if (now.isNil() || ObjC.unwrap(now) !== expected) return "stale";
  }
  const e = $();
  if ($(text).writeToFileAtomicallyEncodingError(path, true, $.NSUTF8StringEncoding, e)) return "written";
  return "failed " + ObjC.unwrap(e.localizedDescription);
}`;

export function writeCommand(path, text, expected) {
  const mode = expected === null ? "new" : "replace";
  return ["/usr/bin/osascript", ["-l", "JavaScript", "-e", WRITE_SCRIPT, path, mode, expected ?? "", text]];
}

// Null when it was written, else why not.
export function writeError(r) {
  const out = String(r?.stdout ?? "").trim();
  if (r?.code === 0 && out === "written") return null;
  if (out === "stale") return "the file changed on the other machine";
  return out.replace(/^failed /, "") || String(r?.stderr ?? "").trim() || `exit ${r?.code}`;
}

// Where an HTML page from the other machine is copied so this Mac can open it.
export function pageCopy(cacheDir, machine, path) {
  return `${cacheDir}/${machine.replace(/[^\w.-]/g, "_")}/${path}`;
}
