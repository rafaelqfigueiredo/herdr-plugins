import { test } from "node:test";
import assert from "node:assert/strict";
import { parseConfig, DEFAULT_CONFIG, actionsFor, actionTab, displayFolder } from "../mods/notes/config.js";
import { NoteDocument } from "../mods/notes/document.js";
import { treeKey } from "../mods/notes/keys.js";
import { splitCallouts, calloutColor } from "../mods/notes/callouts.js";
import { splitCode } from "../mods/notes/code.js";
import { renderLinks, linkTarget, findNote } from "../mods/notes/links.js";
import { isNote, isPage, newName } from "../mods/notes/names.js";
import { homeFrom, listCommand, parseList, writeCommand, writeError, pageCopy } from "../mods/notes/remote.js";
import { parentOf, nameOf, joined, within, isDrag, rowAt, dropFolder, movedPaths, moveError, ROW, PAD } from "../mods/notes/moves.js";

const HOME = "/home/ada";
const configOf = (value) => parseConfig(JSON.stringify(value), HOME);

test("a missing or empty config file means defaults without an error", () => {
  assert.deepEqual(parseConfig(null, HOME), { config: DEFAULT_CONFIG, error: null });
  assert.equal(parseConfig("  ", HOME).error, null);
  assert.equal(DEFAULT_CONFIG.folder, null);
});

test("the example config is valid", async () => {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(new URL("../mods/notes/notes.example.json", import.meta.url), "utf8");
  const { config, error } = parseConfig(text, HOME);
  assert.equal(error, null);
  assert.equal(config.folder, "/home/ada/Notes");
  assert.equal(config.actions[0].label, "Tidy");
});

test("invalid JSON falls back to defaults and reports the problem", () => {
  const { config, error } = parseConfig("{nope", HOME);
  assert.equal(config, DEFAULT_CONFIG);
  assert.match(error, /^notes\.json: /);
});

test("the folder accepts ~, absolute and home-relative paths", () => {
  assert.equal(configOf({ folder: "~" }).config.folder, HOME);
  assert.equal(configOf({ folder: "~/Notes/" }).config.folder, "/home/ada/Notes");
  assert.equal(configOf({ folder: "/srv/notes" }).config.folder, "/srv/notes");
  assert.equal(configOf({ folder: "Documents/notes" }).config.folder, "/home/ada/Documents/notes");
  assert.match(configOf({ folder: "" }).error, /folder must be a non-empty string/);
  assert.match(configOf({ folder: 3 }).error, /folder/);
});

test("actions are checked field by field", () => {
  assert.match(configOf({ actions: {} }).error, /actions must be a list/);
  assert.match(configOf({ actions: [{ command: ["x"] }] }).error, /actions\[0\]\.label/);
  assert.match(configOf({ actions: [{ label: "A" }] }).error, /actions\[0\]\.command must not be empty/);
  assert.match(configOf({ actions: [{ label: "A", command: "x" }] }).error, /command must be a list of strings/);
  assert.match(configOf({ actions: [{ label: "A", command: ["x"], task: 1 }] }).error, /task must be a string/);
  assert.match(configOf({ actions: [{ label: "A", command: ["x"], exclude: ["("] }] }).error, /exclude\[0\] is not a valid regex/);
});

test("an action is offered unless one of its exclude patterns matches", () => {
  const { config } = configOf({ actions: [
    { label: "Tidy", command: ["claude"], exclude: ["^templates/", "(^|/)CLAUDE\\.md$"] },
    { label: "Spell", command: ["aspell"] },
  ] });
  assert.deepEqual(actionsFor(config.actions, "Ideas/plan.md").map((a) => a.label), ["Tidy", "Spell"]);
  assert.deepEqual(actionsFor(config.actions, "Templates/note.md").map((a) => a.label), ["Spell"]);
  assert.deepEqual(actionsFor(config.actions, "Work/CLAUDE.md").map((a) => a.label), ["Spell"]);
});

test("{path} is filled in the command and the task", () => {
  const { config } = configOf({ actions: [
    { label: "Tidy", command: ["claude"], task: "/tidy-note {path}" },
    { label: "Spell", command: ["aspell", "check", "{path}"] },
  ] });
  assert.deepEqual(actionTab(config.actions[0], "a b/c.md"), { argv: ["claude"], task: "/tidy-note a b/c.md" });
  assert.deepEqual(actionTab(config.actions[1], "c.md"), { argv: ["aspell", "check", "c.md"] });
});

test("folders under home are shown with ~", () => {
  assert.equal(displayFolder("/home/ada/Notes", HOME), "~/Notes");
  assert.equal(displayFolder(HOME, HOME), "~");
  assert.equal(displayFolder("/home/adam/Notes", HOME), "/home/adam/Notes");
});

test("new names get the right extension and refuse bad characters", () => {
  assert.deepEqual(newName("plan", "note"), { name: "plan.md" });
  assert.deepEqual(newName("plan.markdown", "note"), { name: "plan.markdown" });
  assert.deepEqual(newName("deck", "page"), { name: "deck.html" });
  assert.deepEqual(newName(" Ideas ", "folder"), { name: "Ideas" });
  assert.ok(newName("", "note").error);
  assert.ok(newName("a/b", "note").error);
  assert.ok(newName(".hidden", "folder").error);
  assert.ok(newName("x".repeat(300), "note").error);
  assert.ok(isNote("a.MD") && !isNote("a.txt"));
  assert.ok(isPage("deck.htm") && !isPage("deck.md"));
});

test("wikilinks become links the preview can click", () => {
  const out = renderLinks("See [[trip-planning]] and [[Recipes/soup|soup]].");
  assert.equal(out, "See [trip-planning](https://wikilink.invalid/trip-planning) and [soup](https://wikilink.invalid/Recipes%2Fsoup).");
  assert.equal(linkTarget("https://wikilink.invalid/Recipes%2Fsoup"), "Recipes/soup");
  assert.equal(linkTarget("https://example.com/"), null);
});

test("wikilinks in code, embeds and escapes stay as they are", () => {
  for (const text of ["`[[x]]`", "![[image.png]]", "\\[[x]]", "```\n[[x]]\n```"]) assert.equal(renderLinks(text), text);
});

test("a wikilink finds its note like Obsidian does", () => {
  const paths = ["Recipes/soup.md", "Work/soup.md", "soup.md", "Trips/2026/lisbon.md"];
  assert.equal(findNote(paths, "lisbon", "soup.md"), "Trips/2026/lisbon.md");
  assert.equal(findNote(paths, "soup", "Work/todo.md"), "soup.md");
  assert.equal(findNote(paths, "Work/soup", "soup.md"), "Work/soup.md");
  assert.equal(findNote(paths, "missing", "soup.md"), null);
});

test("callouts are split out, with a title and a color", () => {
  const parts = splitCallouts("Intro\n\n> [!warning] Careful\n> Hot pan\n\nAfter");
  assert.deepEqual(parts.map((p) => p.callout?.type ?? "text"), ["text", "warning", "text"]);
  assert.equal(parts[1].callout.title, "Careful");
  assert.equal(parts[1].text, "Hot pan");
  assert.equal(splitCallouts("> [!tip]\n> x")[0].callout.title, "Tip");
  assert.equal(calloutColor("warning"), "working");
  assert.equal(calloutColor("bug"), "blocked");
  assert.equal(calloutColor("done"), "done");
  assert.equal(calloutColor("note"), "accent");
});

test("a callout inside a code block is not split out", () => {
  const text = "```\n> [!note] x\n```";
  assert.deepEqual(splitCallouts(text), [{ text }]);
});

test("fenced code is split out, and an unclosed fence runs to the end", () => {
  assert.deepEqual(splitCode("a\n```js\nx()\n```\nb"), [{ text: "a" }, { code: "x()" }, { text: "b" }]);
  assert.deepEqual(splitCode("a\n~~~\nx"), [{ text: "a" }, { code: "x" }]);
  assert.deepEqual(splitCode("plain"), [{ text: "plain" }]);
});

test("arrow keys walk the tree and open or close folders", () => {
  const rows = [{ path: "Recipes", dir: true }, { path: "Recipes/soup.md", dir: false }, { path: "todo.md", dir: false }];
  const open = new Set(["Recipes"]);
  assert.deepEqual(treeKey(rows, open, "Recipes", "down"), { cursor: "Recipes/soup.md" });
  assert.deepEqual(treeKey(rows, open, "Recipes/soup.md", "left"), { cursor: "Recipes" });
  assert.deepEqual(treeKey(rows, open, "Recipes", "left"), { cursor: "Recipes", toggle: "Recipes" });
  assert.deepEqual(treeKey(rows, open, "todo.md", "enter"), { cursor: "todo.md", show: "todo.md" });
  assert.deepEqual(treeKey(rows, open, null, "up"), { cursor: "todo.md" });
  assert.equal(treeKey(rows, open, "todo.md", "x"), null);
  assert.equal(treeKey([], open, null, "down"), null);
});

test("paths split and join", () => {
  assert.equal(parentOf("a/b/c.md"), "a/b");
  assert.equal(parentOf("c.md"), "");
  assert.equal(nameOf("a/b/c.md"), "c.md");
  assert.equal(joined("", "c.md"), "c.md");
  assert.equal(joined("a", "c.md"), "a/c.md");
  assert.ok(within("a/b", "a") && within("a", "a") && !within("ab", "a"));
  assert.deepEqual(movedPaths(new Set(["a", "a/b", "ab"]), "a", "z"), ["z", "z/b", "ab"]);
});

test("a press becomes a drag only after the pointer moves", () => {
  assert.equal(isDrag({ x: 0, y: 0 }, { x: 3, y: 3 }), false);
  assert.equal(isDrag({ x: 0, y: 0 }, { x: 6, y: 0 }), true);
});

test("the row under the pointer accounts for padding and scroll", () => {
  const box = { x: 10, width: 200, height: 300, scroll: 0, count: 3 };
  assert.equal(rowAt({ ...box, y: PAD + 1 }), 0);
  assert.equal(rowAt({ ...box, y: PAD + ROW + 1 }), 1);
  assert.equal(rowAt({ ...box, y: 290 }), 3);
  assert.equal(rowAt({ ...box, y: PAD + 1, scroll: ROW }), 1);
  assert.equal(rowAt({ ...box, y: -1 }), null);
});

test("a drop goes to the folder under it, never into itself", () => {
  const rows = [{ path: "A", dir: true }, { path: "A/x.md", dir: false }, { path: "y.md", dir: false }];
  assert.equal(dropFolder(rows, 0, { path: "y.md", dir: false }), "A");
  assert.equal(dropFolder(rows, 1, { path: "y.md", dir: false }), "A");
  assert.equal(dropFolder(rows, 2, { path: "y.md", dir: false }), null);
  assert.equal(dropFolder(rows, 3, { path: "A/x.md", dir: false }), "");
  assert.equal(dropFolder(rows, 1, { path: "A", dir: true }), null);
  assert.equal(dropFolder(rows, null, { path: "y.md", dir: false }), null);
});

test("move results are explained", () => {
  assert.equal(moveError({ code: 0, stdout: "moved\n" }, "a/b.md"), null);
  assert.equal(moveError({ code: 0, stdout: "failed 516 exists" }, "a/b.md"), '"b.md" already exists there.');
  assert.equal(moveError({ code: 0, stdout: "failed 4 No such file" }, "b.md"), "No such file");
  assert.equal(moveError({ code: 1, stdout: "", stderr: "boom" }, "b.md"), "boom");
});

function fakeEditor(value) {
  let range = { start: 0, end: 0 };
  return {
    value: () => value,
    set_value: (v) => { value = v; },
    selected_range: () => range,
    set_selected_range: (r) => { range = r; },
  };
}

function fakeDisk(files) {
  return {
    files,
    read: async (path) => files[path] ?? null,
    write: async (path, text, expected) => {
      if ((files[path] ?? null) !== expected) throw new Error("stale");
      files[path] = text;
    },
  };
}

test("a note saves edits and is clean afterwards", async () => {
  const io = fakeDisk({ "a.md": "one" });
  const state = fakeEditor("one");
  const doc = new NoteDocument("a.md", "one", state, io);
  assert.equal(doc.dirty, false);
  state.set_value("two");
  assert.equal(doc.dirty, true);
  await doc.save();
  assert.equal(io.files["a.md"], "two");
  assert.equal(doc.dirty, false);
});

test("a file that uses CRLF is written back with CRLF", async () => {
  const io = fakeDisk({ "a.md": "one\r\ntwo" });
  const state = fakeEditor("one\ntwo");
  const doc = new NoteDocument("a.md", "one\r\ntwo", state, io);
  state.set_value("one\nthree");
  await doc.save();
  assert.equal(io.files["a.md"], "one\r\nthree");
});

test("a change on disk is taken when nothing was edited", async () => {
  const io = fakeDisk({ "a.md": "one" });
  const state = fakeEditor("one");
  const doc = new NoteDocument("a.md", "one", state, io);
  io.files["a.md"] = "from elsewhere";
  assert.equal(await doc.refresh(), true);
  assert.equal(state.value(), "from elsewhere");
  assert.equal(doc.conflict, null);
});

test("a change on disk during an edit is a conflict, and either side can win", async () => {
  const io = fakeDisk({ "a.md": "one" });
  const state = fakeEditor("one");
  const doc = new NoteDocument("a.md", "one", state, io);
  state.set_value("mine");
  io.files["a.md"] = "theirs";
  await doc.save();
  assert.deepEqual(doc.conflict, { disk: "theirs" });
  assert.equal(io.files["a.md"], "theirs");
  await doc.keepMine();
  assert.equal(io.files["a.md"], "mine");
  assert.equal(doc.conflict, null);

  io.files["a.md"] = "newer";
  state.set_value("mine again");
  await doc.refresh();
  assert.deepEqual(doc.conflict, { disk: "newer" });
  assert.equal(doc.useDisk(), true);
  assert.equal(state.value(), "newer");
  assert.equal(doc.dirty, false);
});

test("a deleted note asks before it is closed", async () => {
  const io = fakeDisk({ "a.md": "one" });
  const state = fakeEditor("one");
  const doc = new NoteDocument("a.md", "one", state, io);
  state.set_value("edited");
  delete io.files["a.md"];
  await doc.refresh();
  assert.deepEqual(doc.conflict, { disk: null });
  assert.equal(doc.useDisk(), false);
});

test("machine is optional, and an empty name means this computer", () => {
  assert.equal(configOf({}).config.machine, null);
  assert.equal(configOf({ machine: "" }).config.machine, null);
  assert.equal(configOf({ machine: " studio-mac " }).config.machine, "studio-mac");
  assert.match(configOf({ machine: 3 }).error, /machine must be a string/);
});

test("the other machine's home comes from the shell, and failures say why", () => {
  assert.equal(homeFrom({ code: 0, stdout: "/Users/ada", stderr: "" }), "/Users/ada");
  assert.throws(() => homeFrom({ code: 255, stdout: "", stderr: "unreachable" }), /unreachable/);
  assert.throws(() => homeFrom({ code: 0, stdout: "", stderr: "" }));
});

test("a listing from ls marks folders and keeps names with spaces", () => {
  assert.deepEqual(listCommand("/n"), ["/bin/ls", ["-1Ap", "/n"]]);
  assert.deepEqual(parseList({ code: 0, stdout: ".obsidian/\nDaily Notes/\nidea one.md\n" }), [
    { name: ".obsidian", dir: true }, { name: "Daily Notes", dir: true }, { name: "idea one.md", dir: false },
  ]);
  assert.deepEqual(parseList({ code: 0, stdout: "" }), []);
  assert.throws(() => parseList({ code: 1, stdout: "", stderr: "ls: /n: No such file or directory" }), /^Error: \/n: No such file/);
});

test("a write's result is null when written, else a reason", () => {
  assert.equal(writeError({ code: 0, stdout: "written\n" }), null);
  assert.match(writeError({ code: 0, stdout: "stale\n" }), /changed on the other machine/);
  assert.equal(writeError({ code: 0, stdout: "failed No such folder" }), "No such folder");
  assert.equal(writeError({ code: 255, stdout: "", stderr: "lost connection" }), "lost connection");
});

test("a page from another machine is copied under a folder named after it", () => {
  assert.equal(pageCopy("/c", "studio mac", "talks/intro.html"), "/c/studio_mac/talks/intro.html");
});

test("the write script only replaces the version it expects", { skip: process.platform !== "darwin" }, async () => {
  const { mkdtemp, readFile, rm } = await import("node:fs/promises");
  const { execFile } = await import("node:child_process");
  const { tmpdir } = await import("node:os");
  const run = ([cmd, args]) => new Promise((resolve) => execFile(cmd, args, (e, stdout, stderr) =>
    resolve({ code: e ? e.code ?? 1 : 0, stdout, stderr })));
  const dir = await mkdtemp(`${tmpdir()}/notes-`);
  const file = `${dir}/a note.md`;
  try {
    assert.equal(writeError(await run(writeCommand(file, "one ✓\n", null))), null);
    assert.match(writeError(await run(writeCommand(file, "again", null))), /changed/);
    assert.match(writeError(await run(writeCommand(file, "two", "not this"))), /changed/);
    assert.equal(writeError(await run(writeCommand(file, "two\r\n", "one ✓\n"))), null);
    assert.equal(await readFile(file, "utf8"), "two\r\n");
    assert.notEqual(writeError(await run(writeCommand(`${dir}/missing/x.md`, "x", null))), null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
