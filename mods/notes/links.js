// Obsidian wikilinks, for the preview: [[note]], [[note|text]] and [[note#heading]].
// It never changes the note. No Herdr imports, so it can be tested on its own.
//
// The preview only knows normal Markdown links, so each wikilink becomes one to
// an address that can't exist. A click on it opens the note instead.
// Embeds (![[...]]), links to a heading in the same note, and code stay as they are.
import { FENCE } from "./callouts.js";

const BASE = "https://wikilink.invalid/";
const QUOTE = /^(?: {0,3}>[ \t]?)+/;
const LIST = /^ {0,3}(?:[-*+]|\d+[.)])[ \t]/;
// Escapes and code come first, so a wikilink inside them is not matched.
// [[1]](url) is a normal link whose text is [1].
const TOKEN = /\\[\\`\[!]|(`+)(?!`)[\s\S]*?[^`]\1(?!`)|`+|!?\[\[([^\[\]\n]+)\]\](?!\()/g;

const encode = (text) => encodeURIComponent(text)
  .replace(/[!'()*_~]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);

function convert(match, _ticks, inner) {
  if (!inner || match.startsWith("!")) return match;
  // Inside a table, Obsidian writes the | as \|.
  const [, target, alias] = inner.match(/^([^|]*?)(?:\\?\|(.*))?$/) ?? [];
  const note = target?.split("#")[0].trim();
  if (!note) return match;
  const label = alias?.trim() || target.trim().replace(/#+/g, " > ");
  try {
    return `[${label.replace(/\\\|/g, "|").replace(/[\\`*_\[\]<>~&|$]/g, "\\$&")}](${BASE}${encode(note)})`;
  } catch {
    return match; // text that can't be put in an address
  }
}

// The Markdown to draw, with its wikilinks as normal links.
export function renderLinks(markdown) {
  if (!markdown.includes("[[")) return markdown;
  const out = [];
  let block = [], fence = null, list = false, indented = false, blank = true;
  // A code span can cross lines, but not a blank one.
  const flush = () => {
    if (block.length) out.push(block.join("\n").replace(TOKEN, convert));
    block = [];
  };
  for (const line of markdown.split("\n")) {
    const quote = line.match(QUOTE)?.[0] ?? "";
    const text = line.slice(quote.length).replace(/\r$/, "");
    if (fence?.quoted && !quote) fence = null; // the quote ended, and its code with it
    const mark = text.match(FENCE);
    if (fence) {
      if (mark && mark[1][0] === fence.mark[0] && mark[1].length >= fence.mark.length && !mark[2].trim()) fence = null;
      out.push(line);
      blank = true;
      continue;
    }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      flush();
      fence = { mark: mark[1], quoted: Boolean(quote) };
      out.push(line);
      continue;
    }
    if (!text.trim()) {
      flush();
      out.push(line);
      blank = true;
      continue;
    }
    // Indented text is code, unless it belongs to a list or continues a paragraph.
    const deep = /^(?: {4}| {0,3}\t)/.test(text);
    if (LIST.test(text)) list = true;
    else if (blank && !/^[ \t]/.test(text)) list = false;
    indented = deep && !list && (blank || indented);
    blank = false;
    if (indented) {
      flush();
      out.push(line);
    } else block.push(line);
  }
  flush();
  return out.join("\n");
}

// The note a clicked address is for, or null when it is a normal link.
export function linkTarget(url) {
  if (!url.startsWith(BASE)) return null;
  try { return decodeURIComponent(url.slice(BASE.length)); } catch { return null; }
}

// macOS can store accents in a different form from the one typed.
const same = (text) => (text.normalize?.("NFC") ?? text).toLowerCase();
const folderOf = (path) => path.slice(0, Math.max(path.lastIndexOf("/"), 0));

// The path a wikilink opens, or null. Like Obsidian, a name is enough, in any
// folder. If several match: the full path, then the same folder, then the shortest.
export function findNote(paths, target, from) {
  const bare = (path) => same(path).replace(/\.(md|markdown)$/, "");
  const want = bare(target.replace(/^\/+/, ""));
  const found = paths.filter((p) => bare(p) === want || bare(p).endsWith(`/${want}`));
  const rank = (p) => (bare(p) === want ? 0 : folderOf(p) === folderOf(from) ? 1 : 2);
  return found.sort((a, b) => rank(a) - rank(b) || a.length - b.length || (a < b ? -1 : 1))[0] ?? null;
}
