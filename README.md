# Terminal Mods

A marketplace of mods for Claude Code. It has three mods: `model-effort`, `event-cards` and `hebrew-rtl`.

## The `model-effort` mod

The mod adds a panel of buttons above the Claude Code input line. You do not need to type `/model` and `/effort` by hand: click a button with the mouse.

![The model-effort panel above the Claude Code input line](assets/model-effort.png)

The panel has seven boxes:

- **model** — the available models, newest first, five at a time. `▲` and `▼` scroll the list. Click a model, and the mod runs `/model` with its ID. The current model is highlighted in cyan.
- **parameters** — usage counters:
  - `ctx` — the percentage of the context window in use;
  - `5h` — the percentage of the 5-hour limit used, and the time the limit resets;
  - `7d` — the same for the 7-day limit, with the day of the week it resets.

  Less than one hour before a reset, the mod shows the minutes left instead of the time. The label (`ctx`, `5h`, `7d`) changes color from green to yellow and red when a limit is near. If no data is available for a counter, its row shows `--%`.
- **effort** — the model effort level: `low`, `medium`, `high`, `xhigh`, `max`. Click a level, and the mod runs `/effort`. The selected level is highlighted in cyan.
- **actions** — quick commands, in one row below the other boxes. The box ends after the last command:
  - `/paste` — inserts the clipboard into the input line: text as is; an image is saved as a PNG file in `%TEMP%\claude-paste` and inserted as an `@` mention; files copied in File Explorer are inserted as `@` mentions;
  - `/init` — runs `/init`;
  - `/btw` — inserts `/btw ` into the input line, and you type the question after it;
  - `/rewind` — runs `/rewind`;
  - `/clear` — runs `/clear`;
  - `/resume` — runs `/resume`;
  - `/context`, `/compact`, `/diff` — run the command of the same name.
- **path** — the folder the session works in, to the right of the actions box. In a narrow window it moves to the next line.
- **branches** — a `⎇` button for each branch of the git repository in the current folder. The current branch is first and filled, then the branches with the newest commits. The box shows eight branches and `+N more` for the rest. If there is no repository, the box shows `no git`.
  - Click a branch, and the mod runs `git switch`. If git refuses, a message shows the reason. A switch changes the files in the folder, so do not click while Claude is working.
  - `⧉` marks a branch that another worktree has checked out. A click moves the session into that worktree.
  - A `worktrees` column appears when the repository has two or more worktrees. The worktree of the session is filled.
  - `+ new branch` types `/new-branch ` into the input line. You add the name, and the mod creates the branch and switches to it.
- **activity** — shell commands and subagents that run 3 seconds or longer, up to five: status, name and time. `●` is running, `◐` runs in the background, `✓` is done, `✗` failed. A finished task stays for 5 seconds, and then the mod forgets it. Click a task to open a pane with all current tasks and their last output lines; the clicked one shows its full command. The pane closes when the last task leaves the box. A command that is not in the background shows its output only after it ends. `/activity` opens the same pane, and it stays open.
- **compact** — collapses the panel to one `expand` button, which brings the panel back.

## The `event-cards` mod

The mod draws a colored card under an important tool call. The card text is in Russian.

| Color | Event |
|---|---|
| blue | a file is changed or created |
| green | tests passed, or `git commit` |
| red | a shell command or tests failed |
| magenta | files are deleted, or `git push`, `git reset`, `git clean` |
| yellow | the context window is 60% full or more, or a usage limit is 90% used or more. This card is above the input line |

File reads, searches and commands such as `ls` and `git status` get no card.

The mod also plays a sound. Each group of events has its own:

| Group | When it plays | Windows sound |
|---|---|---|
| `action` | Claude asks for a permission, asks a question, or shows a plan for approval | `chimes.wav` |
| `done` | Claude finished its work | `notify.wav` |
| `error` | An API error stopped Claude, or the model refused to answer | `Windows Critical Stop.wav` |

There is no sound when you stop Claude with Esc during its work, when you open a dialog such as `/config`, or when a command or a test fails. `/sound` turns the sound off and on, and the mod remembers the choice. The sound works only on Windows: PowerShell plays the file from `C:\Windows\Media`.

To use your own sounds, save them in `%USERPROFILE%\.claude\sounds\action`, `done` or `error`. If a folder has several files, the mod plays a random one. They must be PCM WAV files up to 10 seconds long: MP3 does not work. If the `action` folder has no sound, the mod plays `%USERPROFILE%\.claude\sounds\wait.wav` when that file exists.

To install it, add the marketplace as described below, then type `/plugin install event-cards@terminal-mods` and `/reload-plugins`.

The mod recognises tests and deletions by the first words of a command. It misses `xargs rm`, `find -delete` and scripts that delete files. A command such as `npm test | tail` can show a green card when the tests failed. Do not use the cards as a safety control.

## The `hebrew-rtl` mod

The mod shows Hebrew right to left. It changes only the screen: the model receives your text as you typed it.

- While you type Hebrew, a copy of the draft appears above the input line, set right.
- Hebrew lines in your messages and in Claude's replies are set right to left.
- Code blocks in replies are drawn in a blue frame.
- `/split` turns a two-column view on and off: code and commands on the left, text on the right. Text and the code it explains get frames of the same color. The mod remembers the choice.

To install it, add the marketplace as described below, then type `/plugin install hebrew-rtl@terminal-mods` and `/reload-plugins`.

On a Hebrew line, only bold, inline code and link text keep their format: a link loses its address. Tables stay left to right. Arabic text is handled like Hebrew. The split view does not work on mobile.

## Requirements

- Claude Code version 2.1.325 or later.
- Git 2.45 or later for the branch list. An older version shows no branch buttons.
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

## Author

Shleyger Ram
