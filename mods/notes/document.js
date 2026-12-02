// One open note: what the editor holds, what was last seen on disk, and how the
// two are reconciled. It has no Herdr imports, so it can be tested on its own.
//
// io.read(path)                  -> text, or null when the file is gone
// io.write(path, text, expected) -> rejects unless the file still holds `expected`

const reason = (e) => String(e?.message ?? e ?? "failed").replace(/^Error: /, "");

// Only a file that uses CRLF throughout is written back with CRLF.
const usesCrlf = (text) => text.includes("\r\n") && !/(^|[^\r])\n/.test(text);

export class NoteDocument {
  constructor(path, text, state, io) {
    this.path = path;
    this.state = state;
    this.io = io;
    this.disk = text;
    this.crlf = usesCrlf(text);
    this.base = state.value(); // the editor may normalize line endings
    this.conflict = null; // { disk: text | null } while the person has to choose
    this.error = null;
    this.job = null;
    this.changedAt = 0;
  }

  // A null base means "write this version even if the text did not change".
  get dirty() {
    return this.base === null || this.state.value() !== this.base;
  }

  encode(value) {
    return this.crlf ? value.replace(/\r?\n/g, "\r\n") : value;
  }

  // One writer at a time. The running one picks up edits made while it writes.
  save() {
    this.job ??= this.write().finally(() => { this.job = null; });
    return this.job;
  }

  async write() {
    this.error = null;
    while (!this.conflict && this.dirty) {
      const value = this.state.value(), text = this.encode(value);
      try {
        await this.io.write(this.path, text, this.disk);
      } catch (e) {
        let now;
        try { now = await this.io.read(this.path); } catch { this.error = reason(e); return; }
        if (now !== text) {
          if (now !== this.disk) this.conflict = { disk: now };
          else this.error = reason(e);
          return;
        }
      }
      this.disk = text;
      this.base = value;
    }
  }

  // Compares with the disk after something changed there. Never writes.
  async refresh() {
    if (this.job) return false;
    const before = this.disk;
    const now = await this.io.read(this.path);
    // A save ran while this read was waiting: what it read may be out of date.
    if (this.job || this.disk !== before) return false;
    if (now === this.disk) {
      const had = Boolean(this.conflict);
      this.conflict = null;
      return had;
    }
    if (now !== null && now === this.encode(this.state.value())) {
      this.disk = now;
      this.base = this.state.value();
      this.conflict = null;
      return true;
    }
    if (now !== null && !this.dirty) {
      this.adopt(now);
      return true;
    }
    const changed = !this.conflict || this.conflict.disk !== now;
    this.conflict = { disk: now };
    return changed;
  }

  adopt(text) {
    const at = this.state.selected_range();
    this.state.set_value(text);
    this.disk = text;
    this.crlf = usesCrlf(text);
    this.base = this.state.value();
    this.conflict = null;
    this.error = null;
    const end = this.base.length;
    this.state.set_selected_range({ start: Math.min(at.start, end), end: Math.min(at.end, end) });
  }

  // The person chose the editor's version. It replaces only the version on disk
  // they were told about: a newer one is a new conflict.
  keepMine() {
    if (!this.conflict) return this.save();
    this.disk = this.conflict.disk;
    this.conflict = null;
    this.base = null;
    return this.save();
  }

  // The person chose the version on disk. False: the file is gone, so close it.
  useDisk() {
    if (!this.conflict) return true;
    if (this.conflict.disk === null) return false;
    this.adopt(this.conflict.disk);
    return true;
  }
}
