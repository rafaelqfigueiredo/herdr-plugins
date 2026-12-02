# notes

A Markdown notes panel for Herdr.
Browse a folder of notes, edit them with autosave, and preview them with Obsidian-style wikilinks and callouts.

![notes plugin demo](../../docs/notes/demo.gif)

The recording is a scripted recreation of the panel with invented notes, not a capture of a real vault.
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

It works on macOS only, because it uses `osascript`, `open` and `trash` (macOS 14 or later).

## Open it

Pick "Notes" in the command palette.
It opens as a window you can drag by its header.
Running it again closes it.

To keep it docked instead, add a block with `{ "mod": "notes" }` to a layout in `~/.config/herdr-app/layouts/`.

To toggle the preview with a key, add this to `~/.config/herdr-app/keys.json`:

```json
"mod:notes": { "cmd-e": "notes.preview" }
```

## Keys

| Key | Action |
| --- | --- |
| Up, Down, Home, End | Move in the tree |
| Right, Left | Open or close a folder, or go to its parent |
| Enter, Space | Open the note or toggle the folder |
| Esc | Back to the tree from a note, or close the window from the tree |
| Enter in the preview | Back to editing |
| Cmd+E (if bound) | Switch between Edit and Preview |

Every key has a button: the back arrow, Edit and Preview, and the icons on each row.

## Configure

Create `~/.config/herdr-app/notes.json`, using [notes.example.json](notes.example.json) as a starting point.
Every field is optional, but the panel shows nothing until `folder` is set.
Changes apply within a few seconds, without a restart.
A broken file shows one warning line in the panel and the defaults are used.

| Field | Default | Meaning |
| --- | --- | --- |
| `folder` | none | The notes folder: absolute, `~/...`, or relative to your home folder |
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

## Credits

Icons are from [Lucide](https://lucide.dev) (ISC license).
