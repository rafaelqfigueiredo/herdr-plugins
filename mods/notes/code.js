// Splits Markdown for the preview, so code blocks can be drawn in a smaller size.
// It never changes the note. No Herdr imports, so it can be tested on its own.
//
// Only fenced blocks that start at the beginning of a line are split out. Ones
// inside lists or quotes stay as they are, so the list or quote stays whole.
import { FENCE, LINK } from "./callouts.js";

// [{ text }] or [{ code }], top to bottom.
export function splitCode(markdown) {
  const parts = [], links = [];
  let plain = [], code = null, fence = null;
  const flush = () => {
    if (plain.some((line) => line.trim() && !LINK.test(line))) parts.push({ text: plain.join("\n") });
    plain = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    const mark = line.match(FENCE);
    if (fence) {
      const ends = mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim();
      if (ends) fence = null;
      if (!code) plain.push(line);
      else if (!ends) code.push(line);
      else {
        parts.push({ code: code.join("\n") });
        code = null;
      }
      continue;
    }
    if (mark && !(mark[1][0] === "`" && mark[2].includes("`"))) {
      fence = mark[1];
      if (/^[`~]/.test(line)) {
        flush();
        code = [];
      } else plain.push(line);
      continue;
    }
    if (LINK.test(line)) links.push(line);
    plain.push(line);
  }
  if (code) parts.push({ code: code.join("\n") }); // never closed: it goes to the end
  if (!parts.length) return [{ text: markdown }];
  flush();
  // Each part is drawn on its own, so each needs the link definitions.
  if (links.length) for (const part of parts) if ("text" in part) part.text += `\n\n${links.join("\n")}`;
  return parts;
}
