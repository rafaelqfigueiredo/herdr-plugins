// A Markdown notes panel: a file tree of one folder, and an editor that autosaves.
import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, Input, InputState, TextView, ScrollHandle } from "gpui-base";
import { home, appHome, exec, readTextFile, writeTextFile, watchFolder, theme, settings, layout, checking, nextCommand, run, spaces } from "herdr";
import { readdir } from "fs/promises";
import { NoteDocument } from "./document.js";
import { treeKey } from "./keys.js";
import { splitCallouts, calloutColor } from "./callouts.js";
import { splitCode } from "./code.js";
import { renderLinks, linkTarget, findNote } from "./links.js";
import { isNote, isPage, newName } from "./names.js";
import { parseConfig, actionsFor, actionTab, displayFolder } from "./config.js";
import { ROW, PAD, parentOf, nameOf, joined, within, isDrag, rowAt, dropFolder, movedPaths, moveCommand, moveError } from "./moves.js";
import { HOME_COMMAND, homeFrom, listCommand, parseList, writeCommand, writeError, pageCopy } from "./remote.js";

const AUTOSAVE_MS = 700;
const RETRY_MS = 5000;
const POLL_MS = 3000; // another machine's folder can't be watched, so it is read again this often
const MAX_DEPTH = 40;
const FOCUS_MS = 250;
const START_MS = 3000; // ignores more clicks on an action for this long
const CONFIG_FILE = "notes.json";
// Herdr's own font (Geist) has no bold or italic. The macOS system font has both.
const PREVIEW_FONT = ".SystemUIFont";
// Code blocks in the preview. Menlo keeps -> as two characters, so diagrams line up.
const CODE_FONT = "Menlo";
const CODE_SIZE = 12;
const CODE_LINE = 18;

const reason = (e) => String(e?.message ?? e ?? "failed").replace(/^Error: /, "");

function headerHeight(node) {
  const height = node?.content?.pane?.header?.height;
  if (Number.isFinite(height) && height > 0) return height;
  for (const child of node?.children ?? []) {
    const found = headerHeight(child);
    if (found) return found;
  }
  return null;
}

export default class Notes extends View {
  init(_props, cx) {
    this.root = null; // the notes folder, once notes.json is read
    this.on = null; // the machine the notes are on, or null for this computer
    this.rootHome = null; // that machine's home folder, for showing the folder
    this.configText = undefined;
    this.configLoaded = false;
    this.configError = null;
    this.machineError = null; // why the machine in notes.json could not be reached
    this.pendingConfig = null;
    this.actions = [];
    this.wake = null; // ends the wait on the old folder when the folder changes
    this.entries = new Map();
    this.open = new Set();
    this.loaded = false;
    this.error = null;
    this.doc = null;
    this.opening = null;
    this.openError = null;
    this.linkError = null; // why a clicked link did not open
    this.following = false;
    this.preview = false;
    this.starting = null; // the label of the action whose tab is opening
    this.form = null; // { kind: "note" | "folder" | "rename", parent, error, busy }, and { path, dir } to rename
    this.deleting = null; // { path, dir, error, busy }
    this.flat = []; // the rows shown, top to bottom: { path, dir }
    this.rowHeight = ROW; // as drawn: the screen can round it
    this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle(); // the list and the preview
    this.cursor = null; // the row the keyboard is on
    this.typing = false; // the editor or the name field has the keyboard
    this.watchingFocus = false;
    this.press = null; // { path, dir, at } while the button is down on a row
    this.drag = null; // { path, dir, folder } once it moved; folder: where a drop goes, or null
    this.dragged = false; // the click that ends a drag must not open the row
    this.moving = false;
    this.lastMove = null; // { from, to, error }
    this.input = InputState.new({ placeholder: "Name" });
    this.input.on("submit", (_e, cx) => this.submitForm(cx));
    this.trackTyping(this.input);
    this.io = {
      read: (path) => readTextFile(`${this.root}/${path}`, this.where),
      write: (path, text, expected) => this.write(`${this.root}/${path}`, text, expected),
    };
    if (checking()) return;
    cx.spawn(async (cx) => this.watchConfig(cx));
    cx.spawn(async (cx) => this.follow(cx));
    // pane.go sends "focus" when it moves here. keys.json sends "preview".
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "focus") {
          this.takeFocus();
          cx.notify();
        } else if (command === "preview") {
          this.setPreview(!this.preview, cx); // does nothing in the list
        }
      }
    });
  }

  trackTyping(state) {
    state.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    state.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
  }

  get hasKeys() {
    return this.typing || this.handle.is_focused();
  }

  // Gives the keyboard to whatever is open.
  takeFocus() {
    if (this.form) this.input.focus();
    else if (this.doc && !this.preview) this.doc.state.focus();
    else {
      if (!this.doc && !this.flat.some((r) => r.path === this.cursor)) this.cursor = this.flat[0]?.path ?? null;
      this.handle.focus();
    }
  }

  // For something that is only drawn after this.
  focusSoon(cx) {
    const doc = this.doc, preview = this.preview;
    cx.timer.after(50, (cx) => {
      if (this.doc !== doc || this.preview !== preview) return;
      this.takeFocus();
      cx.notify();
    });
  }

  // Nothing says when a handle loses the keyboard, so look while it has it.
  watchFocus(cx) {
    if (this.watchingFocus || !this.hasKeys) return;
    this.watchingFocus = true;
    cx.timer.after(FOCUS_MS, (cx) => {
      this.watchingFocus = false;
      if (this.hasKeys) this.watchFocus(cx);
      else cx.notify();
    });
  }

  key(e, cx) {
    const m = e.modifiers ?? {};
    if (m.alt || m.control || m.platform || m.shift) return;
    if (this.doc) {
      if (e.key === "escape") this.back(cx);
      else if (e.key === "enter" && this.preview) this.setPreview(false, cx);
      else return;
      return void cx.stop_propagation();
    }
    if (this.form || this.busy) return;
    if (this.deleting) {
      if (e.key !== "escape") return;
      this.deleting = null;
      cx.stop_propagation();
      return void cx.notify();
    }
    const next = treeKey(this.flat, this.open, this.cursor, e.key);
    if (!next) return;
    cx.stop_propagation();
    this.cursor = next.cursor;
    const index = this.flat.findIndex((r) => r.path === next.cursor);
    if (index >= 0) this.scroll.scroll_to_item(index);
    if (next.toggle) this.toggle(next.toggle, cx);
    if (next.show) this.show(next.show, cx);
    cx.notify();
  }

  get busy() {
    return Boolean(this.opening || this.form?.busy || this.deleting?.busy || this.moving);
  }

  // The options that send a call to the machine the notes are on.
  get where() {
    return this.on ? { on: this.on } : undefined;
  }

  // Runs a program on the machine the notes are on.
  run(command, args) {
    return exec(command, args, this.where);
  }

  async write(path, text, expected) {
    if (!this.on) return writeTextFile(path, text, expected);
    const failed = writeError(await this.run(...writeCommand(path, text, expected)));
    if (failed) throw new Error(failed);
  }

  // Reads notes.json now and every few seconds, so edits to it apply without a restart.
  // With a machine, "~" is that machine's home, so its home is asked for first.
  async watchConfig(cx) {
    for (;;) {
      const text = await readTextFile(`${appHome()}/${CONFIG_FILE}`).catch(() => null);
      if (text !== this.configText) {
        let parsed = parseConfig(text, home()), rootHome = home();
        const machine = parsed.config.machine;
        try {
          if (machine) {
            rootHome = homeFrom(await exec(...HOME_COMMAND, { on: machine }));
            parsed = parseConfig(text, rootHome);
          }
          this.configText = text;
          this.pendingConfig = { ...parsed, rootHome };
          this.machineError = null;
        } catch (e) {
          const error = `Cannot reach ${machine}: ${reason(e)}`;
          if (error !== this.machineError) cx.notify();
          this.machineError = error;
        }
      }
      if (this.pendingConfig && this.applyConfig(this.pendingConfig)) {
        this.pendingConfig = null;
        cx.notify();
      }
      await cx.sleep(RETRY_MS);
    }
  }

  // False when the folder has to wait: a note is open or something is in progress.
  applyConfig({ config, error, rootHome }) {
    this.actions = config.actions;
    this.configError = error;
    this.configLoaded = true;
    if (config.folder === this.root && config.machine === this.on) return true;
    if (this.doc || this.busy) return false;
    this.root = config.folder;
    this.on = config.machine;
    this.rootHome = rootHome;
    this.entries = new Map();
    this.open = new Set();
    this.loaded = false;
    this.error = null;
    this.cursor = null;
    this.form = null;
    this.deleting = null;
    this.lastMove = null;
    this.openError = null;
    this.wake?.();
    return true;
  }

  get folderLabel() {
    if (!this.root) return "";
    const folder = displayFolder(this.root, this.rootHome ?? home());
    return this.on ? `${this.on}:${folder}` : folder;
  }

  // Starts each watch before reading, so a change during the read is not missed.
  async follow(cx) {
    for (;;) {
      const woken = new Promise((resolve) => { this.wake = () => resolve(true); });
      if (!this.root) {
        await Promise.race([woken, cx.sleep(RETRY_MS)]);
        continue;
      }
      if (this.on) {
        if (await this.reload()) cx.notify();
        await Promise.race([woken, cx.sleep(POLL_MS)]);
        continue;
      }
      let watch = null;
      try { watch = watchFolder(this.root); } catch {}
      // Handled here too, so a watch that fails during the read is not unhandled.
      const changed = watch?.then(() => true, () => false);
      if (await this.reload()) cx.notify();
      const watched = await Promise.race(changed ? [changed, woken] : [woken, cx.sleep(RETRY_MS).then(() => false)]);
      await cx.sleep(watched ? 150 : RETRY_MS);
    }
  }

  async entriesIn(dir) {
    if (this.on) return parseList(await this.run(...listCommand(dir)));
    const found = await readdir(dir, { withFileTypes: true });
    return found.map((e) => ({ name: e.name, dir: e.isDirectory() }));
  }

  async list(path) {
    const found = await this.entriesIn(path ? `${this.root}/${path}` : this.root);
    return found
      .filter((e) => !e.name.startsWith(".") && (e.dir || isNote(e.name) || isPage(e.name)))
      .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }

  // True when something shown changed.
  async reload() {
    if (!this.root) return false;
    let changed = !this.loaded;
    try {
      for (const path of ["", ...this.open]) {
        let next;
        try {
          next = await this.list(path);
        } catch (e) {
          if (!path) throw e;
          this.open.delete(path);
          this.entries.delete(path);
          changed = true;
          continue;
        }
        if (path && !this.open.has(path)) continue;
        if (JSON.stringify(next) !== JSON.stringify(this.entries.get(path))) {
          this.entries.set(path, next);
          changed = true;
        }
      }
      if (this.error) changed = true;
      this.error = null;
    } catch (e) {
      const error = `Cannot read ${this.folderLabel}: ${reason(e)}`;
      if (error !== this.error) changed = true;
      this.error = error;
    }
    this.loaded = true;
    const doc = this.doc;
    if (doc) {
      try { if (await doc.refresh()) changed = true; } catch {}
    }
    return changed;
  }

  toggle(path, cx) {
    if (this.open.has(path)) {
      for (const p of [...this.open]) {
        if (p === path || p.startsWith(`${path}/`)) {
          this.open.delete(p);
          this.entries.delete(p);
        }
      }
    } else {
      this.open.add(path);
      cx.spawn(async (cx) => {
        if (await this.reload()) cx.notify();
      });
    }
    cx.notify();
  }

  show(path, cx, preview = false) {
    if (this.doc || this.busy) return;
    this.form = null;
    this.deleting = null;
    this.preview = preview;
    this.opening = path;
    this.lastMove = null;
    this.openError = null;
    cx.notify();
    if (isPage(path)) return void this.openPage(path, cx);
    cx.spawn(async (cx) => {
      try {
        const text = await this.io.read(path);
        if (text === null) throw new Error("it is no longer there");
        if (text.includes("\0")) throw new Error("it is not a text file");
        const t = theme();
        const state = EditorState.new({
          language: "markdown", value: text, soft_wrap: true, line_numbers: false, folding: false,
          syntax: { heading: t.ansi4, strong: t.ansi3, emphasis: t.ansi5, code: t.ansi2, quote: t.dim, list: t.ansi6, link: t.ansi4 },
        });
        const doc = new NoteDocument(path, text, state, this.io);
        state.on("change", (_e, cx) => this.changed(doc, cx));
        state.on("blur", (_e, cx) => this.save(doc, cx));
        this.trackTyping(state);
        this.doc = doc;
        this.cursor = path;
        this.focusSoon(cx);
      } catch (e) {
        this.openError = `Cannot open ${path}: ${reason(e)}`;
      } finally {
        this.opening = null;
        cx.notify();
      }
    });
  }

  // A page on another machine is copied here first, so it opens on this screen.
  async localPage(path) {
    if (!this.on) return `${this.root}/${path}`;
    const text = await readTextFile(`${this.root}/${path}`, this.where);
    if (text === null) throw new Error("it is no longer there");
    const copy = pageCopy(`${home()}/Library/Caches/herdr-notes`, this.on, path);
    const r = await exec("/bin/mkdir", ["-p", parentOf(copy)]);
    if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
    await writeTextFile(copy, text, await readTextFile(copy));
    return copy;
  }

  // Opens an HTML file in the default browser. show() calls it after its own checks.
  openPage(path, cx) {
    this.cursor = path;
    cx.spawn(async (cx) => {
      try {
        const r = await exec("/usr/bin/open", [await this.localPage(path)]);
        if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
      } catch (e) {
        this.openError = `Cannot open ${path}: ${reason(e)}`;
      } finally {
        this.opening = null;
        cx.notify();
      }
    });
  }

  startForm(kind, parent, cx) {
    if (this.busy) return;
    const form = { kind, parent, error: null, busy: false };
    this.input.set_value("");
    if (parent && !this.open.has(parent)) this.toggle(parent, cx);
    this.openForm(form, cx);
  }

  openForm(form, cx, select = () => {}) {
    this.form = form;
    this.deleting = null;
    this.openError = null;
    this.lastMove = null;
    this.input.focus();
    select();
    // The field is only drawn after this: ask again once it is there.
    cx.timer.after(50, () => {
      if (this.form !== form) return;
      this.input.focus();
      select();
    });
    cx.notify();
  }

  startRename(path, dir, cx) {
    if (this.busy) return;
    const name = nameOf(path);
    this.input.set_value(name);
    const end = dir ? name.length : name.replace(/\.(md|markdown|html?)$/i, "").length;
    this.openForm({ kind: "rename", path, dir, parent: parentOf(path), error: null, busy: false }, cx,
      () => { if (this.input.value() === name) this.input.set_selected_range({ start: 0, end }); });
  }

  submitForm(cx) {
    if (this.form?.kind === "rename") this.rename(cx);
    else this.create(cx);
  }

  rename(cx) {
    const form = this.form;
    if (!form || this.busy) return;
    // Nothing typed: names this panel would not create are left as they are.
    if (this.input.value() === nameOf(form.path)) return void this.cancelForm(cx);
    const { name, error } = newName(this.input.value(), form.dir ? "folder" : isPage(form.path) ? "page" : "note");
    form.error = error ?? null;
    cx.notify();
    if (error) return;
    const to = joined(form.parent, name);
    if (to === form.path) return void this.cancelForm(cx);
    form.busy = true;
    cx.spawn(async (cx) => {
      const failed = await this.move(form.path, to);
      form.busy = false;
      if (failed) form.error = `Not renamed: ${failed}`;
      else {
        this.form = null;
        this.input.blur();
        this.lastMove = { from: form.path, to, error: null };
      }
      cx.notify();
    });
  }

  // Null when it moved, else why it did not. It never replaces anything.
  async move(from, to) {
    if (this.moving || this.doc) return "something else is still in progress.";
    this.moving = true;
    let failed;
    try {
      const [command, args] = moveCommand(`${this.root}/${from}`, `${this.root}/${to}`);
      failed = moveError(await this.run(command, args), to);
      if (!failed) {
        this.open = new Set(movedPaths(this.open, from, to));
        if (this.cursor) [this.cursor] = movedPaths([this.cursor], from, to);
        for (const p of [...this.entries.keys()]) if (p && within(p, from)) this.entries.delete(p);
      }
    } catch (e) {
      failed = reason(e);
    }
    try { await this.reload(); } finally { this.moving = false; }
    return failed;
  }

  moveInto(item, folder, cx) {
    if (this.busy || this.doc || folder === null) return;
    const to = joined(folder, nameOf(item.path));
    this.form = null;
    this.deleting = null;
    this.openError = null;
    this.lastMove = null;
    cx.spawn(async (cx) => {
      const failed = await this.move(item.path, to);
      if (failed) this.openError = `"${nameOf(item.path)}" was not moved: ${failed}`;
      else {
        this.lastMove = { from: item.path, to, error: null };
        if (folder && !this.open.has(folder)) {
          this.open.add(folder);
          await this.reload();
        }
      }
      cx.notify();
    });
  }

  undoMove(cx) {
    const last = this.lastMove;
    if (!last || this.busy || this.doc) return;
    last.error = null;
    cx.spawn(async (cx) => {
      const failed = await this.move(last.to, last.from);
      if (failed) last.error = `Not undone: ${failed}`;
      else if (this.lastMove === last) this.lastMove = null;
      cx.notify();
    });
  }

  pressRow(e, item, cx) {
    this.cursor = item.path;
    this.dragged = false;
    if (this.busy || this.form || this.deleting) return;
    this.press = { ...item, at: e.position };
    this.drag = null;
    cx.notify(); // starts watching the pointer
  }

  dragTo(e, cx) {
    if (!this.press) return;
    if (e.pressed_button !== "left") return void this.endDrag(cx); // released outside the window
    if (!this.drag && !isDrag(this.press.at, e.position)) return;
    const { path, dir } = this.press, zoom = Number(settings()?.zoom) || 1;
    const index = rowAt({
      x: e.local_position.x / zoom, y: e.local_position.y / zoom,
      width: e.bounds.width / zoom, height: e.bounds.height / zoom,
      scroll: this.scroll.offset().y, count: this.flat.length, row: this.rowHeight,
    });
    const folder = dropFolder(this.flat, index, { path, dir });
    this.dragged = true;
    // Near an edge, bring the next row in.
    if (index !== null) {
      const y = e.local_position.y / zoom, height = e.bounds.height / zoom;
      if (y < ROW && index > 0) this.scroll.scroll_to_item(index - 1);
      else if (y > height - ROW && index + 1 < this.flat.length) this.scroll.scroll_to_item(index + 1);
    }
    if (!this.drag || this.drag.folder !== folder || (index !== null && index !== this.drag.index)) {
      this.drag = { path, dir, folder, index };
      cx.notify();
    }
  }

  endDrag(cx) {
    this.press = null;
    this.drag = null;
    cx.notify();
  }

  drop(e, cx) {
    if (!this.press) return;
    // Where the button came up decides, not where the pointer last moved.
    if (this.drag && e.local_position && e.bounds) this.dragTo({ ...e, position: e.position, local_position: e.local_position, bounds: e.bounds, pressed_button: "left" }, cx);
    const item = this.drag;
    this.endDrag(cx);
    if (item) this.moveInto(item, item.folder, cx);
  }

  cancelForm(cx) {
    if (this.form?.busy) return;
    this.form = null;
    this.input.blur();
    cx.notify();
  }

  create(cx) {
    const form = this.form;
    if (!form || this.busy) return;
    const { name, error } = newName(this.input.value(), form.kind);
    form.error = error ?? null;
    cx.notify();
    if (error) return;
    form.busy = true;
    const path = form.parent ? `${form.parent}/${name}` : name;
    cx.spawn(async (cx) => {
      let made = false;
      try {
        if (form.kind === "note") {
          // Expecting no file: this never replaces one that is there.
          await this.io.write(path, "", null);
        } else {
          // Without -p, mkdir fails when the name is taken.
          const r = await this.run("/bin/mkdir", [`${this.root}/${path}`]);
          if (r.code !== 0) throw new Error(/File exists/.test(r.stderr) ? `"${name}" already exists.` : r.stderr.trim() || `exit ${r.code}`);
          this.open.add(path);
        }
        made = true;
      } catch (e) {
        const taken = form.kind === "note" && (await this.io.read(path).catch(() => null)) !== null;
        form.error = taken ? `"${name}" already exists.` : reason(e);
      }
      form.busy = false;
      if (made) {
        this.form = null;
        this.input.blur();
        await this.reload();
        if (form.kind === "note") this.show(path, cx);
      }
      cx.notify();
    });
  }

  askDelete(path, dir, cx) {
    if (this.busy) return;
    this.form = null;
    this.openError = null;
    this.lastMove = null;
    this.deleting = { path, dir, error: null, busy: false };
    cx.notify();
  }

  // Moves it to the macOS Trash of the machine it is on. Nothing is removed for good.
  confirmDelete(cx) {
    const item = this.deleting;
    if (!item || item.busy) return;
    item.busy = true;
    item.error = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await this.run("/usr/bin/trash", ["-s", `${this.root}/${item.path}`]);
        if (r.code !== 0) throw new Error(r.stderr.trim() || r.stdout.trim() || `exit ${r.code}`);
        this.deleting = null;
        for (const p of [...this.open]) {
          if (p === item.path || p.startsWith(`${item.path}/`)) {
            this.open.delete(p);
            this.entries.delete(p);
          }
        }
      } catch (e) {
        item.error = `Not deleted: ${reason(e)}`;
      }
      item.busy = false;
      await this.reload();
      cx.notify();
    });
  }

  setPreview(on, cx) {
    const doc = this.doc;
    if (!doc) return;
    this.preview = on;
    if (on) this.save(doc, cx);
    this.focusSoon(cx);
    cx.notify();
  }

  // Saves the note, then opens a tab in the notes folder that runs one of the actions from notes.json.
  startAction(action, cx) {
    const doc = this.doc;
    if (!doc || this.starting) return;
    this.starting = action.label;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        await doc.save();
        // If it could not be saved, the notice above the note says why.
        if (this.doc !== doc || doc.dirty || doc.conflict || doc.error) return;
        const tab = { folder: this.root, ...actionTab(action, doc.path) };
        const name = `${action.label} ${nameOf(doc.path)}`;
        // The tab must be on the machine the notes are on.
        const there = spaces().filter((s) => (s.machine || null) === this.on);
        const space = there.find((s) => s.active) ?? there[0];
        if (space) run("tab.new", { ...tab, name, space: space.id });
        else run("space.new", { ...tab, tab: name, machine: this.on ?? "" });
        cx.notify();
        await cx.sleep(START_MS);
      } finally {
        this.starting = null;
        cx.notify();
      }
    });
  }

  changed(doc, cx) {
    const at = Date.now();
    doc.changedAt = at;
    cx.notify();
    cx.timer.after(AUTOSAVE_MS, (cx) => {
      if (this.doc === doc && doc.changedAt === at) this.save(doc, cx);
    });
  }

  save(doc, cx, start = () => doc.save()) {
    if (this.doc !== doc) return;
    cx.spawn(async (cx) => {
      await start();
      cx.notify();
    });
  }

  // Goes back to the tree, but only once the note is saved.
  back(cx) {
    const doc = this.doc;
    if (!doc) return;
    cx.spawn(async (cx) => {
      await doc.save();
      if (this.doc === doc && !doc.dirty && !doc.conflict) {
        this.discard(doc);
        this.focusSoon(cx);
      }
      cx.notify();
    });
  }

  discard(doc) {
    this.doc = null;
    this.linkError = null;
    this.typing = false;
    doc.state.release();
  }

  // Every note's path, for finding the one a wikilink names.
  async notePaths(folder = "", depth = 0) {
    let entries;
    try {
      entries = await this.list(folder);
    } catch (e) {
      if (!folder) throw e;
      return []; // it was just moved or can't be read
    }
    const paths = [];
    for (const { name, dir } of entries) {
      const path = joined(folder, name);
      if (!dir) { if (isNote(name)) paths.push(path); }
      else if (depth < MAX_DEPTH) paths.push(...await this.notePaths(path, depth + 1));
    }
    return paths;
  }

  // A wikilink opens its note here, once this one is saved. Other links open as usual.
  followLink(doc, url, cx) {
    if (this.doc !== doc || this.following) return;
    this.following = true;
    this.linkError = null;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const target = linkTarget(url);
        if (target === null) {
          if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) throw new Error("only web links and [[wikilinks]] work here");
          const r = await exec("/usr/bin/open", [url]);
          if (r.code !== 0) throw new Error(r.stderr.trim() || `exit ${r.code}`);
          return;
        }
        const path = findNote(await this.notePaths(), target, doc.path);
        if (!path) throw new Error(`there is no note named "${target}"`);
        if (this.doc !== doc || path === doc.path) return;
        await doc.save();
        // If it could not be saved, the notice above the note says why.
        if (this.doc !== doc || doc.dirty || doc.conflict || doc.error) return;
        const preview = this.preview;
        this.discard(doc);
        this.show(path, cx, preview);
      } catch (e) {
        if (this.doc === doc) this.linkError = `Cannot open the link: ${reason(e)}`;
      } finally {
        this.following = false;
        cx.notify();
      }
    });
  }

  useDisk(doc, cx) {
    if (!doc.useDisk()) this.discard(doc);
    cx.notify();
  }

  async close() {
    const doc = this.doc;
    if (doc?.dirty && !doc.conflict) await doc.save();
  }

  rows(prefix, depth, out, t, keys) {
    if (depth > MAX_DEPTH) return out;
    for (const entry of this.entries.get(prefix) ?? []) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      const open = this.open.has(path), item = { path, dir: entry.dir };
      const target = this.drag?.folder && this.drag.folder === path;
      this.flat.push(item);
      out.push(h_flex().id(`note-${path}`).h(ROW).flex_none().pl(8 + depth * 18).pr(8).gap(7).items_center().rounded(7).cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .when(keys && this.cursor === path, (el) => el.bg(t.hover).border_1().border_color(t.accent))
        .when(Boolean(target), (el) => el.bg(t.selected).text_color(t.accent))
        .when(this.drag?.path === path, (el) => el.opacity(0.45))
        .on_mouse_down("left", (e, cx) => this.pressRow(e, item, cx))
        .on_click((_e, cx) => {
          if (this.dragged) return;
          if (entry.dir) this.toggle(path, cx);
          else this.show(path, cx);
        })
        .child(entry.dir ? svg(`mods/notes/chevron-${open ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim) : div().w(12).flex_none())
        .child(svg(`mods/notes/${entry.dir ? "folder" : "file"}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().min_w(0).truncate().child(entry.name))
        .children(entry.dir ? [
          this.action(t, `new-note-${path}`, "new-note", `New note in ${entry.name}`, (cx) => this.startForm("note", path, cx)),
          this.action(t, `new-folder-${path}`, "new-folder", `New folder in ${entry.name}`, (cx) => this.startForm("folder", path, cx)),
        ] : [])
        .child(this.action(t, `rename-${path}`, "notes", `Rename ${entry.name}`, (cx) => this.startRename(path, entry.dir, cx)))
        .child(this.action(t, `delete-${path}`, "trash", `Move ${entry.name} to the Trash`, (cx) => this.askDelete(path, entry.dir, cx))));
      if (entry.dir && open) this.rows(path, depth + 1, out, t, keys);
    }
    return out;
  }

  button(t, id, label, onClick) {
    return h_flex().id(id).h(24).px(8).flex_none().items_center().rounded(6).cursor_pointer().border_1().border_color(t.input).bg(t.raised).text_size(12)
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx)).child(label);
  }

  // A small icon button. It keeps its click from also opening the row it is in.
  action(t, id, icon, tip, onClick) {
    return div().id(id).p(2).flex_none().rounded(4).cursor_pointer().text_color(t.dim)
      .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); onClick(cx); })
      .child(svg(`mods/notes/${icon}.svg`).size(14));
  }

  formView(t, form) {
    const where = joined(this.folderLabel, form.parent);
    return v_flex().id("notes-form").flex_none().px(12).py(8).gap(6).border_b(1).border_color(t.border).text_size(12)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); this.cancelForm(cx); } })
      .child(div().text_color(t.muted).child(form.kind === "rename" ? `Rename "${form.path}"` : `New ${form.kind} in ${where}`))
      .child(Input.new(this.input).h(30).px(8).rounded(6).border_1().border_color(t.input).bg(t.background).text_size(13).text_color(t.foreground))
      .children(form.error ? [div().text_color(t.blocked).child(form.error)] : [])
      .child(h_flex().gap(6)
        .child(this.button(t, "notes-create", form.kind === "rename" ? (form.busy ? "Renaming…" : "Rename") : form.busy ? "Creating…" : "Create", (cx) => this.submitForm(cx)))
        .child(this.button(t, "notes-create-cancel", "Cancel", (cx) => this.cancelForm(cx))));
  }

  deleteView(t, item) {
    return v_flex().id("notes-delete").flex_none().px(12).py(8).gap(6).border_b(1).border_color(t.border).text_size(12)
      .child(div().child(`Move "${item.path}" to the Trash?`))
      .children(item.dir ? [div().text_color(t.blocked).child("Everything in this folder goes too, including files not shown here.")] : [])
      .children(item.error ? [div().text_color(t.blocked).child(item.error)] : [])
      .child(h_flex().gap(6)
        .child(this.button(t, "notes-delete-yes", item.busy ? "Moving…" : "Move to Trash", (cx) => this.confirmDelete(cx)))
        .child(this.button(t, "notes-delete-no", "Cancel", (cx) => { if (!item.busy) { this.deleting = null; cx.notify(); } })));
  }

  movedView(t, last) {
    const what = parentOf(last.from) === parentOf(last.to)
      ? `Renamed "${nameOf(last.from)}" to "${nameOf(last.to)}"`
      : `Moved "${nameOf(last.to)}" to ${joined(this.folderLabel, parentOf(last.to))}`;
    return v_flex().id("notes-moved").flex_none().px(12).py(8).gap(6).border_b(1).border_color(t.border).text_size(12)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(what))
        .child(this.button(t, "notes-undo", "Undo", (cx) => this.undoMove(cx)))
        .child(this.button(t, "notes-moved-close", "OK", (cx) => { this.lastMove = null; cx.notify(); })))
      .children(last.error ? [div().text_color(t.blocked).child(last.error)] : []);
  }

  // What the person has to decide or know about the open note.
  notice(t, doc) {
    if (!doc.conflict && !doc.error) {
      if (!this.linkError) return null;
      return h_flex().id("notes-link-error").flex_none().px(12).py(8).gap(6).items_center().border_b(1).border_color(t.border).text_size(12)
        .child(div().flex_1().min_w(0).text_color(t.blocked).child(this.linkError))
        .child(this.button(t, "notes-link-error-close", "OK", (cx) => { this.linkError = null; cx.notify(); }));
    }
    const gone = doc.conflict?.disk === null;
    const text = !doc.conflict ? `Not saved: ${doc.error}`
      : gone ? "This note was deleted or moved. Nothing more is saved until you choose."
      : "This note also changed somewhere else. Nothing more is saved until you choose.";
    const bar = v_flex().id("notes-notice").flex_none().px(12).py(8).gap(6).border_b(1).border_color(t.border).text_size(12)
      .child(div().text_color(t.blocked).child(text));
    if (!doc.conflict) return bar.child(h_flex().child(this.button(t, "notes-retry", "Try again", (cx) => this.save(doc, cx))));
    return bar.child(h_flex().gap(6)
      .child(this.button(t, "notes-keep", gone ? "Save it again here" : "Keep my version", (cx) => this.save(doc, cx, () => doc.keepMine())))
      .child(this.button(t, "notes-disk", gone ? "Close and discard" : "Use the other version", (cx) => this.useDisk(doc, cx))));
  }

  tree(t) {
    this.flat = [];
    const rows = this.rows("", 0, [], t, this.handle.is_focused());
    const message = !this.configLoaded ? this.machineError ?? "Loading notes…"
      : !this.root ? `Choose a notes folder: set "folder" in ${displayFolder(`${appHome()}/${CONFIG_FILE}`, home())}`
      : this.error ?? (!this.loaded ? "Loading notes…" : rows.length ? null : `No Markdown or HTML files in ${this.folderLabel}`);
    const line = (text, color) => div().flex_none().px(14).pt(10).text_size(12).text_color(color).child(text);
    // The messages stay out of the list, so its rows start at a known place.
    // The pointer is watched only while the button is down on a row.
    return v_flex().id("notes-body").flex_1().min_h(0)
      .children(this.configError ? [line(`${this.configError} (using defaults)`, t.working)] : [])
      .children(this.configLoaded && this.machineError ? [line(`${this.machineError} (notes.json not applied)`, t.working)] : [])
      .children(this.openError ? [line(this.openError, t.blocked)] : [])
      .children(message ? [line(message, this.error ? t.blocked : t.dim)] : [])
      .child(v_flex().id("notes-list").flex_1().min_h(0)
        .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
        .when(this.drag?.folder === "", (el) => el.bg(t.selected))
        .when(Boolean(this.press), (el) => el
          .on_window_mouse_move((e, cx) => this.dragTo(e, cx))
          .on_window_mouse_up("left", (e, cx) => this.drop(e, cx)))
        .child(v_flex().id("notes-tree").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).p(PAD)
          .children(rows)
          // Room to drop something at the top level when the list is full.
          .child(div().id("notes-space").h(ROW).flex_none().on_size_change((size) => {
            const height = size.height / (Number(settings()?.zoom) || 1);
            if (height > 0) this.rowHeight = height;
          }))));
  }

  // Herdr's own code blocks have a fixed text size, and wrap long lines.
  codeView(t, id, code) {
    return h_flex().id(`notes-code-${id}`).flex_none().w_full().items_start().gap(4).p(8).rounded(4)
      .bg(t.surface).border_1().border_color(t.border)
      .child(div().id(`notes-code-scroll-${id}`).flex_1().min_w(0).overflow_x_scrollbar()
        .child(v_flex().flex_none().pb(8).font_family(CODE_FONT).text_size(CODE_SIZE).line_height(`${CODE_LINE}px`)
          .children(code.split("\n").map((line) => div().h(CODE_LINE).flex_none().whitespace_nowrap().child(line.replace(/\t/g, "    "))))))
      .child(this.action(t, `notes-code-copy-${id}`, "copy", "Copy this code", (cx) => cx.write_to_clipboard(code)));
  }

  // Each callout is a box between the parts of the note around it.
  previewView(t, doc) {
    const text = (id, value) => TextView.markdown(`notes-md-${doc.path}-${id}`, renderLinks(value)).raw_html(false).selectable(true)
      .on_link_click((url, cx) => this.followLink(doc, url, cx));
    const body = (id, value) => splitCode(value).map((part, i) => "code" in part
      ? this.codeView(t, `${doc.path}-${id}-${i}`, part.code)
      : div().flex_none().w_full().child(text(`${id}-${i}`, part.text)));
    return v_flex().id("notes-preview-parts").flex_none().w_full().gap(14)
      .children(splitCallouts(doc.state.value()).map(({ callout, text: value }, i) => {
        if (!callout) return v_flex().id(`notes-part-${i}`).flex_none().w_full().gap(14).children(body(i, value));
        const color = t[calloutColor(callout.type)];
        return v_flex().id(`notes-callout-${i}`).flex_none().w_full().gap(6).px(12).py(10).rounded(4)
          .bg(t.surface).border_l(3).border_color(color)
          .child(div().w_full().font_semibold().child(text(`${i}-title`, callout.title)))
          .children(value.trim() ? body(i, value) : []);
      }));
  }

  render(cx) {
    const focused = this.hasKeys;
    this.watchFocus(cx);
    const t = theme(), doc = this.doc;
    const status = this.drag ? (this.drag.folder === null ? "Can't move here" : `Move to ${joined(this.folderLabel, this.drag.folder)}`)
      : !doc ? this.folderLabel : doc.conflict || doc.error ? "Not saved" : doc.job ? "Saving…" : doc.dirty ? "Edited" : "Saved";
    const notice = doc ? this.notice(t, doc)
      : this.form ? this.formView(t, this.form)
      : this.deleting ? this.deleteView(t, this.deleting)
      : this.lastMove ? this.movedView(t, this.lastMove) : null;
    const font = settings();
    return v_flex().id("notes").size_full().min_h(0).rounded(10).overflow_hidden().bg(t.background).border_1().border_color(focused ? t.accent : t.border).text_color(t.foreground).text_size(13)
      .child(h_flex().id("notes-header").h(Math.max(headerHeight(layout()) ?? 30, 30)).flex_none().px(10).gap(8).items_center().border_b(1).border_color(t.border).text_size(12)
        .when(Boolean(doc), (el) => el.child(div().id("notes-back").px(4).flex_none().rounded(4).cursor_pointer().text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground)).tooltip("Back to all notes")
          .on_click((_e, cx) => this.back(cx)).child("←")))
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(doc ? doc.path : "Notes"))
        .child(div().flex_none().text_color(doc && (doc.conflict || doc.error) ? t.blocked : t.dim).child(status))
        .children(doc
          ? [this.button(t, "notes-preview-toggle", this.preview ? "Edit" : "Preview", (cx) => this.setPreview(!this.preview, cx)).h(22).tooltip("Switch between Edit and Preview (⌘E)"),
            ...actionsFor(this.actions, doc.path).map((action, i) =>
              this.button(t, `notes-action-${i}`, this.starting === action.label ? "Starting…" : action.label, (cx) => this.startAction(action, cx)).h(22)
                .tooltip(action.tooltip || `Run ${action.command[0]} on this note in a new tab`))]
          : [
            this.action(t, "notes-new-note", "new-note", "New note", (cx) => this.startForm("note", "", cx)),
            this.action(t, "notes-new-folder", "new-folder", "New folder", (cx) => this.startForm("folder", "", cx)),
          ]))
      .children(notice ? [notice] : [])
      .child(v_flex().id("notes-content").flex_1().min_h(0)
        .child(doc && this.preview
        ? v_flex().id("notes-preview").flex_1().min_h(0).overflow_y_scrollbar().p(14).font_family(PREVIEW_FONT)
          .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx))
          .child(this.previewView(t, doc))
        : doc
        ? v_flex().id("notes-editor").flex_1().min_h(0).on_key_down((e, cx) => this.key(e, cx))
          .child(Editor.new(doc.state).font_family(font?.font_family).text_size(font?.font_size ?? 14).flex_1().min_h(0))
        : this.tree(t)));
  }
}
