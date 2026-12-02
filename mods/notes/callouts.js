// Splits a note for the preview, so Obsidian callouts can be drawn as boxes.
// It never changes the note. No Herdr imports, so it can be tested on its own.
//
// Only callouts that start at the beginning of a line are drawn as boxes. Ones
// inside lists, other quotes or code stay as they are. Foldable ones stay open.
const START = /^>[ \t]?\[!([^\]\s]+)\][+-]?(?:[ \t]+(.*))?$/;
export const FENCE = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/;
export const LINK = /^ {0,3}\[(?!\^)[^\]]+\]:[ \t]*\S/;

const titleOf = (type) => {
  const words = type.replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// [{ text }] or [{ callout: { type, title }, text }], top to bottom.
export function splitCallouts(markdown) {
  const lines = markdown.split(/\r?\n/);
  const parts = [], links = [];
  let plain = [], fence = null, quoted = false;
  const flush = () => {
    if (plain.some((line) => line.trim())) parts.push({ text: plain.join("\n") });
    plain = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const mark = line.match(FENCE);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      plain.push(line);
      continue;
    }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      fence = mark[1];
      quoted = false;
      plain.push(line);
      continue;
    }
    const start = quoted ? null : line.match(START);
    if (start) {
      flush();
      const body = [];
      while (i + 1 < lines.length && lines[i + 1].startsWith(">")) body.push(lines[++i].replace(/^> ?/, ""));
      const type = start[1].toLowerCase();
      parts.push({ callout: { type, title: start[2]?.trim() || titleOf(type) }, text: body.join("\n") });
      continue;
    }
    quoted = /^ {0,3}>/.test(line);
    if (LINK.test(line)) links.push(line);
    plain.push(line);
  }

  if (!parts.length) return [{ text: markdown }];
  flush();
  // Each part is drawn on its own, so each needs the note's link definitions.
  if (links.length) for (const part of parts) part.text += `\n\n${links.join("\n")}`;
  return parts;
}

// The theme color for a kind of callout.
export function calloutColor(type) {
  if (["warning", "caution", "attention", "question", "help", "faq"].includes(type)) return "working";
  if (["danger", "error", "bug", "failure", "fail", "missing"].includes(type)) return "blocked";
  if (["success", "check", "done"].includes(type)) return "done";
  return "accent";
}
