# herdr-plugins

Open-source plugins for the [Herdr](https://herdr.dev) desktop app, installed as Herdr mods.

| Mod | What it does |
| --- | --- |
| [k8s](mods/k8s) | Browse Kubernetes pods across contexts and open a console, shell or logs in a new tab. Has a demo video. |
| [notes](mods/notes) | Browse, edit and preview a folder of Markdown notes, with wikilinks, callouts and your own actions. Has a demo video. |
| [usage](mods/usage) | A calm Claude usage gauge for the right end of the status bar: the 5-hour and weekly limits with reset times, and a detail popover. Has a demo video. |

## Install

```sh
git clone https://github.com/rafaelqfigueiredo/herdr-plugins
cd herdr-plugins
./install.sh
```

This copies every folder in `mods/` into `~/.config/herdr-app/mods/`.
Herdr picks the mods up on save, so no restart is needed.

## Develop

```sh
npm test
herdr-app check ~/.config/herdr-app/mods/k8s
```

Each mod keeps its logic in plain modules that run under node, so the tests do not need the app.
