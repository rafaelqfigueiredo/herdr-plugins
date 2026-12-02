export const SCAN_DAYS = 8;

const AWK_PROGRAM = String.raw`
function field(line, pattern, skip,   s) {
  if (!match(line, pattern)) return "";
  s = substr(line, RSTART + skip, RLENGTH - skip);
  return s;
}
/"type":"assistant"/ && /"usage":\{/ {
  id = field($0, "\"id\":\"msg_[A-Za-z0-9]+\"", 6);
  gsub(/"/, "", id);
  ts = field($0, "\"timestamp\":\"[0-9TZ:.-]+\"", 13);
  gsub(/"/, "", ts);
  model = field($0, "\"model\":\"[^\"]+\"", 8);
  gsub(/"/, "", model);
  usage = substr($0, index($0, "\"usage\":{"));
  inp = field(usage, "\"input_tokens\":[0-9]+", 15) + 0;
  out = field(usage, "\"output_tokens\":[0-9]+", 16) + 0;
  cc = field(usage, "\"cache_creation_input_tokens\":[0-9]+", 29) + 0;
  cr = field(usage, "\"cache_read_input_tokens\":[0-9]+", 26) + 0;
  if (id == "" || ts == "" || model == "" || model ~ /^</) next;
  seen[id] = ts "\t" model "\t" (inp + out + cc) "\t" cr;
}
END { for (id in seen) print id "\t" seen[id]; }
`;

export function scanCommand(file, offset) {
  return { command: "sh", args: ["-c", 'tail -c "+$2" "$1" | awk "$3"', "sh", file, String(offset + 1), AWK_PROGRAM] };
}

export function listCommand(projectsDir, days = SCAN_DAYS) {
  return {
    command: "sh",
    args: ["-c", 'find "$1" -name "*.jsonl" -mtime "-$2" -print0 2>/dev/null | xargs -0 wc -c 2>/dev/null', "sh", projectsDir, String(days)],
  };
}

export function parseListing(text) {
  const files = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\/.+)$/);
    if (m && m[2] !== "total") files.push({ path: m[2], size: Number(m[1]) });
  }
  return files;
}

export function filesToScan(files, offsets) {
  const out = [];
  for (const { path, size } of files) {
    const known = offsets.get(path) ?? 0;
    const from = known > size ? 0 : known;
    if (size > from) out.push({ path, size, from });
  }
  return out;
}

export function parseScan(text) {
  const records = [];
  for (const line of text.split("\n")) {
    const [id, ts, model, weighted, cacheRead] = line.split("\t");
    const t = Date.parse(ts);
    if (!id || Number.isNaN(t)) continue;
    records.push({ id, t, model, weighted: Number(weighted), cacheRead: Number(cacheRead) });
  }
  return records;
}
