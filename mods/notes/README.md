# notes

A Markdown notes panel for Herdr.
Browse a folder of notes, edit them with autosave, and preview them with Obsidian-style wikilinks and callouts.

![notes plugin demo](../../docs/notes/demo.gif)

The recording is a scripted recreation of the docked panel with invented notes, not a capture of a real vault.
[MP4 version](../../docs/notes/demo.mp4).

## What it does

- Shows a tree of the Markdown (`.md`, `.markdown`) and HTML files in one folder.
  Hidden files and folders are left out.
- Opens a note in an editor that saves 0.7 seconds after you stop typing, and when you leave it.
- Never overwrites a change made somewhere else.
  If the file changed on disk while you were editing, it asks which version to keep.
- Previews notes, including `[[wikilinks]]`, `[[note|text]]`, `[[note#heading]]` and `> [!note]` callouts.
  Clicking a wikilink opens that note, found by name in any folder like Obsidian does.
- Opens HTML files in your default browser.
- Creates, renames and deletes notes and folders, and moves them by dragging.
  Deleting moves the item to the Trash, and a move or rename can be undone.
- Runs your own actions on the open note in a new tab, for example a Claude Code skill.
- Works on a notes folder on another Mac that Herdr is linked to, see [Notes on another machine](#notes-on-another-machine).

It works on macOS only, because it uses `osascript`, `open` and `trash` (macOS 14 or later).

## Dock it

Notes is a docked panel, not a window.
Add a block with `{ "mod": "notes" }` to a layout in `~/.config/herdr-app/layouts/`.
Shipped layouts are read-only, so clone one first:

```sh
herdr-app do layout.clone '{"name":"main","as":"work"}'
```

Then add the block next to the main pane in `work.json`:

```json
{ "id": "notes", "type": "block", "size": { "px": 380 }, "min": 260, "max": 900, "content": { "mod": "notes" } }
```

Cloning also selects the layout, so it stays your default.

To show or hide the panel with a key, and to toggle the preview, add this to the `global` section of `~/.config/herdr-app/keys.json`:

```json
"cmd-shift-e": "layout.toggle:notes",
"cmd-e": "notes.preview"
```

The command palette entry "Notes: show panel" shows the panel when it is hidden.

## Keys

| Key | Action |
| --- | --- |
| Up, Down, Home, End | Move in the tree |
| Right, Left | Open or close a folder, or go to its parent |
| Enter, Space | Open the note or toggle the folder |
| Esc | Back to the tree from a note |
| Enter in the preview | Back to editing |
| Cmd+E (if bound) | Switch between Edit and Preview |
| Cmd+Shift+E (if bound) | Show or hide the panel |

Every key has a button: the back arrow, Edit and Preview, and the icons on each row.

## Configure

Create `~/.config/herdr-app/notes.json`, using [notes.example.json](notes.example.json) as a starting point.
Every field is optional, but the panel shows nothing until `folder` is set.
Changes apply within a few seconds, without a restart.
A broken file shows one warning line in the panel and the defaults are used.

| Field | Default | Meaning |
| --- | --- | --- |
| `folder` | none | The notes folder: absolute, `~/...`, or relative to your home folder |
| `machine` | this computer | The machine the folder is on, as `hc machine ls` names it |
| `actions` | `[]` | Buttons shown above an open note, in order |
| `actions[].label` | required | The button's text and the new tab's name |
| `actions[].command` | required | The program and its arguments, as a list |
| `actions[].task` | none | The first message for an agent such as `claude` |
| `actions[].tooltip` | none | Text shown when hovering the button |
| `actions[].exclude` | `[]` | Case-insensitive regexes, matched against the note's path, that hide the button |

In `command` and `task`, `{path}` becomes the note's path relative to the notes folder.
The note is saved first, and the tab opens in the notes folder.

### Example: Claude Code skills

If your notes folder has Claude Code skills in `.claude/skills/`, an action can run one on the open note:

```json
{
  "label": "Tidy",
  "command": ["claude"],
  "task": "/tidy-note {path}",
  "tooltip": "Clean up this note",
  "exclude": ["^Templates/", "(^|/)CLAUDE\\.md$"]
}
```

The skill itself is yours to write.
This plugin only starts it.

## Notes on another machine

Set `machine` to edit notes that live on another Mac you added in Settings > Machines:

```json
{
  "folder": "~/Notes",
  "machine": "studio-mac"
}
```

Then `folder` is on that machine, and `~` is its home folder.
Everything works as it does locally, with these differences:

- Changes made on the other machine show up within 3 seconds, because a remote folder can't be watched.
- Saving still never overwrites a change made somewhere else.
- Deleting moves the item to the other machine's Trash.
- HTML files are copied to `~/Library/Caches/herdr-notes/` on this Mac and opened from there.
- Actions run in a tab on the other machine, so skills and tools must be installed there.

If the machine can't be reached, the panel says so and tries again every few seconds.

## Credits

Icons are from [Lucide](https://lucide.dev) (ISC license).
