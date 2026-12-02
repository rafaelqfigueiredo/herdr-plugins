// Where things are in the tree and where they may go. No Herdr imports, so it
// can be tested on its own. Paths are relative to the notes folder; "" is the top.
export const ROW = 28;
export const PAD = 6;
const DRAG_PX = 6;

export const parentOf = (path) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));
export const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
export const joined = (folder, name) => (folder ? `${folder}/${name}` : name);
export const within = (path, folder) => path === folder || path.startsWith(`${folder}/`);

// A press becomes a drag only once the pointer has clearly moved.
export function isDrag(from, to) {
  return Math.hypot(to.x - from.x, to.y - from.y) >= DRAG_PX;
}

// `row` is the height a row really has: the screen can round ROW a little, and
// over a long list that adds up.
// The row under a point in the list's box: an index, `count` for the space
// below the rows, or null outside the box.
export function rowAt({ x, y, width, height, scroll, count, row = ROW }) {
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || x >= width || y >= height) return null;
  return Math.min(Math.max(Math.floor((y + scroll - PAD) / row), 0), count);
}

// The folder a drop on that row goes to, or null when nothing would move.
export function dropFolder(rows, index, dragged) {
  if (index === null || !dragged) return null;
  const row = rows[index];
  const folder = !row ? "" : row.dir ? row.path : parentOf(row.path);
  if (folder === parentOf(dragged.path)) return null;
  if (dragged.dir && within(folder, dragged.path)) return null;
  return folder;
}

// Open folders, after `from` became `to`.
export function movedPaths(paths, from, to) {
  return [...paths].map((p) => (within(p, from) ? to + p.slice(from.length) : p));
}

// Foundation's move never replaces or merges with what is there, unlike mv and
// rename(2), and it can change only the case of a name.
const SCRIPT = `function run(a) {
  ObjC.import("Foundation");
  const e = $();
  if ($.NSFileManager.defaultManager.moveItemAtPathToPathError($(a[0]), $(a[1]), e)) return "moved";
  return "failed " + e.code + " " + ObjC.unwrap(e.localizedDescription);
}`;

export function moveCommand(from, to) {
  return ["/usr/bin/osascript", ["-l", "JavaScript", "-e", SCRIPT, from, to]];
}

// Null when it moved, else why it did not.
export function moveError(r, to) {
  const out = String(r?.stdout ?? "").trim();
  if (r?.code === 0 && out === "moved") return null;
  const m = /^failed (\d+) ([\s\S]*)$/.exec(out);
  if (m?.[1] === "516") return `"${nameOf(to)}" already exists there.`;
  return m?.[2] || String(r?.stderr ?? "").trim() || `exit ${r?.code}`;
}
