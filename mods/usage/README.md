# usage

A calm Claude usage gauge for the right end of Herdr's status bar.
Two thin bars show the current 5-hour window and the weekly limit, with the percentage and the time until the window resets.
Click it for the details.

![usage plugin demo](../../docs/usage/demo.gif)

The recording is a scripted recreation with invented numbers, not a capture of a real account.
[MP4 version](../../docs/usage/demo.mp4).

## Install

Run `./install.sh` from the repo root, as described in the [root README](../../README.md#install).
The gauge then needs a layout block, see "Dock it" below.

## What you see

- Two 4 px bars, 5 hours on top and 7 days below, then the 5-hour percentage and its reset countdown.
- A faint tick on the 5-hour bar marks how much of the window has elapsed.
  A fill past the tick means you are using it faster than the clock.
- The fill is the theme's accent while things are fine.
  It turns amber when usage reaches 70%, or when you are at 40% or more and burning at least 1.25 times faster than the window elapses.
  It turns red only from 92%.
- A `~` before a percentage means it is an estimate.
- Click the gauge, or run "Usage: show details" from the command palette, to open a popover with both windows, reset times, tokens today and over 7 days, and the split by model.
- A `!` appears next to the gauge when `usage.json` is broken.
  Hovering it shows the error, and the defaults are used.

Why bars and not a ring or text only: the status bar is 28 px tall and its neighbours are muted 12 px text.
Two thin bars read as shape and colour at a glance, take 56 px, and stay quiet next to the text.
The number is only there for when you want it, and `showText: false` hides it.

## Data source: real or estimated

Anthropic does not store your subscription utilization anywhere readable on disk, and this plugin never calls an Anthropic API or reads credentials or the keychain.
That leaves two local sources.

**Estimate (works with zero setup).**
The plugin reads the token usage that Claude Code writes into `~/.claude/projects/**/*.jsonl`, including sub-agent transcripts.
It counts input, output and cache-creation tokens once per message, and ignores cache reads.
The 5-hour window starts at the hour of the first message after the previous window ended, as Claude's own windows do.
The weekly figure is a rolling 7 days.
Both are divided by caps you set in `usage.json`.
The defaults (3M and 30M tokens) are generic starting points: Anthropic does not publish the real limits, so the percentage is only as accurate as the caps you set.
Calibrate them once: when Claude Code reports you are at the limit, put the number the popover shows as the cap.
The popover says "estimate" and every percentage carries a `~`.

**Real percentages (one-time opt in).**
Claude Code passes `rate_limits` (`five_hour` and `seven_day`, each with `used_percentage` and `resets_at`) to a configured status line script.
`statusline.sh` in this folder saves that input to `~/.config/herdr-app/data/usage-limits.json` and the plugin then shows those exact numbers and the exact reset times, with no `~`.
The file only holds what Claude Code hands to a status line script (model, working folder, cost, rate limits), never credentials.
Add this to `~/.claude/settings.json`, using the path of your installed copy:

```json
{
  "statusLine": { "type": "command", "command": "~/.config/herdr-app/mods/usage/statusline.sh" }
}
```

If you already have a status line script, pass it as an argument and it keeps working:

```json
{
  "statusLine": { "type": "command", "command": "~/.config/herdr-app/mods/usage/statusline.sh ~/.claude/my-statusline.sh" }
}
```

The values update while a Claude Code session is running, and the popover shows how old they are.
A window whose reset time has passed reads as empty until Claude Code reports again.
Until the file exists, or for a window it does not contain, the estimate is used.
This is not set up for you, because it edits your Claude Code settings.

## Cost

The first scan reads the last 8 days of transcripts in the background, a few seconds that never block the window.
After that, each refresh lists the files, and reads only the bytes appended since the last refresh.
It refreshes every 60 seconds, including while the window is covered, so the gauge is current when you look.
Nothing runs under `herdr-app check`.

## Dock it

The gauge is a block in a layout.
Shipped layouts are read-only, so clone one first, for example `main` as `work`:

```sh
herdr-app do layout.clone '{"name":"main","as":"work"}'
```

Replace the `status` block with a row holding the shipped status bar and the gauge:

```json
{
  "id": "status",
  "type": "row",
  "size": { "px": 28 },
  "resizable": false,
  "children": [
    { "id": "status-main", "type": "block", "content": { "mod": "workspace-status" } },
    { "id": "status-usage", "type": "block", "size": { "px": 190 }, "content": { "mod": "usage" } }
  ]
}
```

`workspace-status` keeps all its items and takes the remaining width.
To undo, put the original block back: `{ "id": "status", "type": "block", "content": { "mod": "workspace-status" }, "size": { "px": 28 } }`.

## Keys

The popover takes the keyboard when it opens.

| Key | Action |
| --- | --- |
| R | Refresh now |
| Esc | Close the popover |

Every key has a button in the popover, and the gauge itself opens it on click.
The command palette has "Usage: show details" and "Usage: refresh".
To bind them yourself, add this to the `global` section of `~/.config/herdr-app/keys.json`:

```json
"cmd-shift-u": "mod.open:usage"
```

and, to refresh without opening the popover, `"cmd-alt-u": "usage.refresh"`.

## Configure

Create `~/.config/herdr-app/usage.json`, using [usage.example.json](usage.example.json) as a starting point.
Every field is optional.
Changes apply on the next refresh.
A broken file shows a `!` on the gauge and the defaults are used.

| Field | Default | Meaning |
| --- | --- | --- |
| `show` | `["fiveHour", "weekly"]` | Which bars to draw, in order: `fiveHour`, `weekly` |
| `showText` | `true` | Show the percentage and countdown next to the bars |
| `caps.fiveHour` | `3000000` | Tokens that count as 100% of the 5-hour window, for the estimate |
| `caps.weekly` | `30000000` | Tokens that count as 100% of the week, for the estimate |
| `thresholds.warn` | `0.7` | Usage at which the bar turns amber |
| `thresholds.critical` | `0.92` | Usage at which the bar turns red |
| `refreshSeconds` | `60` | How often to refresh, 15 or more |
| `projectsDir` | `~/.claude/projects` | Where Claude Code keeps its transcripts |
| `snapshotFile` | `~/.config/herdr-app/data/usage-limits.json` | Where `statusline.sh` saves the real limits |

It is tested on macOS and needs `sh`, `find`, `xargs`, `tail` and `awk`.
