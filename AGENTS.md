# AGENTS.md

This repo holds plugins for the Herdr desktop app.
Herdr itself calls them mods: a plugin is a folder in `~/.config/herdr-app/mods/`.
Read `~/.config/herdr-app/AGENTS.md` for the app's own guide before changing any plugin, and never edit it or the generated `.d.ts` files.

## Layout

```
mods/<name>/          one folder per plugin, named in lowercase
  mod.json            placement, command palette entries and, for popup plugins, the overlay
  main.js             the view only: layout, keys, calls into the app
  <logic>.js          plain modules with no `herdr` or `gpui-kit` imports
  <name>.example.json the optional user config, when the plugin has one
  README.md           what it does, keys, configuration
test/<name>.test.mjs  node tests for the plugin's plain modules
demo/<name>/demo.html scripted demo of one plugin, with a demo-duration meta tag
demo/record.sh        renders a plugin's demo: demo/record.sh <name>
docs/<name>/          generated demo.gif and demo.mp4 for that plugin
install.sh            copies mods/* into ~/.config/herdr-app/mods/
```

## Adding a plugin

1. Create `mods/<name>/` with the files above.
2. Keep decisions in plain modules and keep `main.js` thin, so the logic runs under node without the app.
3. Add `test/<name>.test.mjs`, including a test that the example config parses.
4. Add a row to the table in the root `README.md`.
5. Write `mods/<name>/README.md` with the keys table, the configuration table and the demo.
6. Add `demo/<name>/demo.html`, run `demo/record.sh <name>`, and embed `docs/<name>/demo.gif` in the plugin README only.

## Conventions

- User configuration lives in `~/.config/herdr-app/<name>.json`, outside the plugin folder, so reinstalling never overwrites it.
- Every field in that file is optional, and a broken file falls back to defaults with one visible warning.
- Plugin defaults stay generic.
  Anything specific to one person or company goes in the user's config, never in the code or the example.
- Match shortcuts on `event.keystroke` (for example `ctrl-s`), not `event.key`.
- Give every shortcut a clickable equivalent.
- Guard startup side effects with `checking()` so `herdr-app check` does not run them.
- Run commands with explicit flags instead of changing global state, for example `kubectl --context`.
- Use `theme()` colors, not hardcoded ones, apart from fixed status tones.
- Do not add comments the code already says.
  Prefer a clear name or a smaller function.

## Verify

```sh
npm test
./install.sh
herdr-app check ~/.config/herdr-app/mods/<name>
herdr-app status
```

`check` passing is not enough for UI changes.
Open the plugin in the running window and look at `herdr-app shot` before calling it done.
Never automate keys or the pointer on the real display.

## Demo media

- Each plugin owns its demo: source in `demo/<name>/demo.html`, media in `docs/<name>/`.
- The demo is a scripted recreation of the UI with mock data, and `demo/record.sh <name>` renders it.
- The video appears in that plugin's README, not in the root README.
- Demos use only invented names such as `acme-staging` and `backend-5d9c7b6f4-x8k2m`.
  Never copy names, hashes, namespaces or hosts from a real environment.
- Regenerate the media whenever the plugin's UI changes visibly.

## Writing and git

- Markdown: one sentence per line.
- No em dashes anywhere, use a plain dash.
- Do not add generated files such as `gpui-kit.d.ts` or `jsconfig.json`.
- Commit messages are short and imperative.
  Do not add a co-author line.
