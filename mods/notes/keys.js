// What a key does in the list. No Herdr imports, so it can be tested on its own.
// Nothing here changes a file.
import { parentOf, within } from "./moves.js";

// { cursor, toggle?, show? }, or null when the key is not for the list.
export function treeKey(rows, open, cursor, key) {
  if (!rows.length) return null;
  const at = rows.findIndex((r) => r.path === cursor), row = rows[at], last = rows.length - 1;
  const to = (i) => ({ cursor: rows[Math.min(Math.max(i, 0), last)].path });
  if (key === "home") return to(0);
  if (key === "end") return to(last);
  if (key === "down") return to(at + 1);
  if (key === "up") return to(at < 0 ? last : at - 1);
  if (!row) return ["left", "right", "enter", "space"].includes(key) ? to(0) : null;
  if (key === "enter" || key === "space") return row.dir ? { cursor, toggle: cursor } : { cursor, show: cursor };
  if (key === "right") {
    if (!row.dir) return { cursor };
    if (!open.has(cursor)) return { cursor, toggle: cursor };
    return rows[at + 1] && within(rows[at + 1].path, cursor) ? to(at + 1) : { cursor };
  }
  if (key === "left") {
    if (row.dir && open.has(cursor)) return { cursor, toggle: cursor };
    return { cursor: parentOf(cursor) || cursor };
  }
  return null;
}
