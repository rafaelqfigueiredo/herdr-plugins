// Names for new notes and folders. No Herdr imports, so it can be tested on its own.
export const isNote = (name) => /\.(md|markdown)$/i.test(name);

// HTML pages: listed, but opened in the browser, never in the editor.
export const isPage = (name) => /\.html?$/i.test(name);

// Herdr's JavaScript has no TextEncoder.
const utf8Length = (text) => [...text].reduce((n, ch) => {
  const code = ch.codePointAt(0);
  return n + (code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4);
}, 0);

// { name } to create or rename to, or { error } to show. kind: "note", "page" or "folder".
export function newName(input, kind) {
  const typed = String(input ?? "").trim();
  if (!typed) return { error: "Type a name first." };
  if (/[\/\\:\u0000-\u001f\u007f]/.test(typed)) return { error: "A name cannot contain / \\ or :" };
  if (typed.startsWith(".")) return { error: "A name cannot start with a dot: it would be hidden." };
  const name = kind === "note" && !isNote(typed) ? `${typed}.md`
    : kind === "page" && !isPage(typed) ? `${typed}.html` : typed;
  if (utf8Length(name) > 240) return { error: "That name is too long." };
  return { name };
}
