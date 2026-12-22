# Terminal Mods

A marketplace of mods for Claude Code. It has two mods: `model-effort` and `activity-pane`.

## The `model-effort` mod

The mod adds a panel of buttons above the Claude Code input line. You do not need to type `/model` and `/effort` by hand: click a button with the mouse.

![The model-effort panel above the Claude Code input line](assets/model-effort.png)

The panel has six boxes:

- **model** — the available models, newest first, five at a time. `▲` and `▼` scroll the list. Click a model, and the mod runs `/model` with its ID. The current model is highlighted in cyan.
- **parameters** — usage counters:
  - `ctx` — the percentage of the context window in use;
  - `5h` — the percentage of the 5-hour limit used, and the time the limit resets;
  - `7d` — the same for the 7-day limit, with the day of the week it resets.

  The number changes color from green to yellow and red when a limit is near. If no data is available, the box shows `--%`.
- **effort** — the model effort level: `low`, `medium`, `high`, `xhigh`, `max`. Click a level, and the mod runs `/effort`. The selected level is highlighted in cyan.
- **commands** — quick commands:
  - `/paste` — inserts the clipboard into the input line: text as is; an image is saved as a PNG file in `%TEMP%\claude-paste` and inserted as an `@` mention; files copied in File Explorer are inserted as `@` mentions;
  - `/init` — runs `/init`;
  - `/btw` — inserts `/btw ` into the input line, and you type the question after it;
  - `/rewind` — runs `/rewind`;
  - `/clear` — runs `/clear`.
- **branches** — the branches of the git repository in the current folder, five at a time, with `▲` and `▼` to scroll. The list opens at the current branch. If there is no repository, the box shows `no git`.
- **activity** — shell commands and subagents that run 3 seconds or longer, up to five: status, name and time. `●` is running, `◐` runs in the background, `✓` is done, `✗` failed. A finished task stays for 5 seconds. `/activity` opens a pane with the last output lines of each task.
- **compact** — collapses the panel to one `expand` button, which brings the panel back.

## Requirements

- Claude Code version 2.1.325 or later.
- Windows for the `/paste` button: it reads the clipboard through Windows PowerShell. On macOS and Linux the button shows an error message.

## Installation

Type the commands in the Claude Code input line, not in PowerShell. Administrator rights are not required.

1. Start Claude Code.
2. Add the GitHub repository as a marketplace:
   ```
   /plugin marketplace add shleyger-dotcom/Terminal-Mods
   ```
3. Install the mod:
   ```
   /plugin install model-effort@terminal-mods
   ```
4. Reload the plugins:
   ```
   /reload-plugins
   ```
   If the boxes do not appear, restart Claude Code.

To get a new version of the mod, update the marketplace:
```
/plugin marketplace update terminal-mods
```

## Check

1. Type `/plugin`. `model-effort` must be in the list of installed plugins.
2. Click a model in the model box. The `/model` command must run.

## Troubleshooting

- Error "marketplace already exists": a marketplace with this name is already added. You do not need to install it again.
- The boxes are doubled: two copies of `model-effort` are installed. Disable one copy with `/plugin`.

## The `activity-pane` mod

`model-effort` 1.1.0 and later includes this mod as the **activity** box. Do not use both: each task would show twice.

The mod shows what Claude Code is waiting for. A shell command or a subagent that runs 3 seconds or longer gets one line above the input line: status, command, time and the last output line. A finished line stays for 5 seconds. `/activity` opens a pane with the last output lines of each task.

A background command shows its output while it runs. A foreground command shows its output after it ends.

Install it after you add the marketplace (see Installation):
```
/plugin install activity-pane@terminal-mods
```

## Author

Shleyger Ram
