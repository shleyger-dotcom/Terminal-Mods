import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { boxTasks, COLOR, duration, ICON, registerActivity, shortLabel, showTask } from './activity'

// shortcut: the engine gives a mod no direct read of the current effort; the highlight follows the
// last press and the effort of each main-loop request. Upgrade when the API exposes the session's effort.
const chosenEffort = atom({ plugin: 'model-effort', key: 'chosenEffort' } as const, null)
const collapsed = atom({ plugin: 'model-effort', key: 'collapsed' } as const, false)
// null: the window follows the current row; a number: where the arrows left it
const modelScroll = atom({ plugin: 'model-effort', key: 'modelScroll' } as const, null)

const ROWS = 5
const MAX_BRANCH_BUTTONS = 8
const MAGENTA = '#d946ef'

// Newest release first. shortcut: a fixed list, a mod cannot ask for the available models; edit it on a new release
export const MODELS = [
  { label: 'Opus 5.6', id: 'claude-opus-5-6', family: 'opus' },
  { label: 'Sonnet 5.6', id: 'claude-sonnet-5-6', family: 'sonnet' },
  { label: 'Fable 5.2', id: 'claude-fable-5-2', family: 'fable' },
  { label: 'Haiku 5.5', id: 'claude-haiku-5-5', family: 'haiku' },
  { label: 'Sonnet 5.5', id: 'claude-sonnet-5-5', family: 'sonnet' },
  { label: 'Opus 5.5', id: 'claude-opus-5-5', family: 'opus' },
  { label: 'Fable 5.1', id: 'claude-fable-5-1', family: 'fable' },
  { label: 'Opus 5', id: 'claude-opus-5', family: 'opus' },
  { label: 'Sonnet 5', id: 'claude-sonnet-5', family: 'sonnet' },
  { label: 'Fable 5', id: 'claude-fable-5', family: 'fable' },
  { label: 'Opus 4.8', id: 'claude-opus-4-8', family: 'opus' },
  { label: 'Opus 4.7', id: 'claude-opus-4-7', family: 'opus' },
  { label: 'Sonnet 4.6', id: 'claude-sonnet-4-6', family: 'sonnet' },
  { label: 'Opus 4.6', id: 'claude-opus-4-6', family: 'opus' },
  { label: 'Haiku 4.5', id: 'claude-haiku-4-5', family: 'haiku' },
] as const

// The session's model may carry a date or a context suffix; a bare alias means the newest of its family
export function currentModel(current: string): number {
  const name = current.toLowerCase().replace(/(-\d{8})?(\s*(\[.*\]|\(.*\)))?$/, '')
  const exact = MODELS.findIndex(m => m.id === name || m.label.toLowerCase() === name)
  return exact >= 0 ? exact : MODELS.findIndex(m => m.family === name)
}

// First visible row: centred on the current one until the arrows set it, never past either end
export function windowStart(offset: number | null, current: number, total: number, rows: number): number {
  const wanted = offset ?? current - Math.floor(rows / 2)
  return Math.max(0, Math.min(wanted, total - rows))
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const COMMANDS = ['paste', 'init', 'btw', 'rewind', 'clear', 'resume', 'context', 'compact', 'diff'] as const
type CommandName = (typeof COMMANDS)[number]

// The full path: a program with the same name in a PATH folder must not run instead
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

// Saves a clipboard image to %TEMP%\claude-paste as PNG; prints {kind:'files'|'text', value} as JSON
const PASTE_PS =
  "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $i=Get-Clipboard -Format Image; if($i){$d=Join-Path $env:TEMP 'claude-paste'; [void](New-Item -ItemType Directory -Force $d); $p=Join-Path $d ('paste-'+(Get-Date -Format 'yyyyMMdd-HHmmss-fff')+'.png'); $i.Save($p,[Drawing.Imaging.ImageFormat]::Png); ConvertTo-Json -Compress @{kind='files';value=@($p)}; exit}; $f=Get-Clipboard -Format FileDropList; if($f){ConvertTo-Json -Compress @{kind='files';value=@($f|ForEach-Object FullName)}; exit}; ConvertTo-Json -Compress @{kind='text';value=[string](Get-Clipboard -Raw)}"

type Clip = { kind: 'files'; value: string[] } | { kind: 'text'; value: string }

// Images and copied files become @-mentions, the only way a mod can attach a file to the prompt
export function clipToPrompt(clip: Clip): string {
  if (clip.kind === 'text') return clip.value
  return clip.value.map(p => (/\s/.test(p) ? `@"${p}"` : `@${p}`)).join(' ') + ' '
}

// Only the main loop carries the session's effort; subagents and numeric efforts are not the picker's
export function stepEffort(e: { effort?: string | number; agentId?: string }): string | undefined {
  return e.agentId === undefined && typeof e.effort === 'string' ? e.effort : undefined
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const pad2 = (n: number) => String(n).padStart(2, '0')
const levelColor = (p: number, warn: number, danger: number) => (p >= danger ? 'red' : p >= warn ? 'yellow' : 'green')

// Under an hour: countdown; otherwise local time (the week's limit adds the day)
function resetLabel(iso: string | undefined, now: number, withDay: boolean): string {
  const at = iso ? Date.parse(iso) : NaN
  if (Number.isNaN(at)) return ''
  const left = at - now
  if (left < 3600000) return ` ${Math.max(0, Math.ceil(left / 60000))}m`
  const d = new Date(at)
  return ` ${withDay ? `${DAYS[d.getDay()]} ` : ''}${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

// The activity box redraws every second while a task runs: keep the branches instead of running git each time
const BRANCHES_MS = 5000
let branchCache: { at: number; branches: Branch[]; worktrees: Worktree[] } | undefined

/** `tree`: the worktree that has the branch checked out, '' for none. */
export type Branch = { name: string; isHead: boolean; tree: string; isReal: boolean }

// `git branch --format=%(HEAD)%(refname:short)%09%(worktreepath)`
export function parseBranches(stdout: string): Branch[] {
  return stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      const [name = '', tree = ''] = line.slice(1).split('\t')
      // A detached HEAD is listed as "(HEAD detached at x)": a branch name never has a space
      return { name, isHead: line.startsWith('*'), tree, isReal: !name.includes(' ') }
    })
}

/** The branch buttons: the current one first, then the rest as git sorts them, at most `max`. */
export function branchChoices(branches: readonly Branch[], max: number): { shown: Branch[]; more: number } {
  const all = branches.filter(b => b.isReal).sort((a, b) => Number(b.isHead) - Number(a.isHead))
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) }
}

/** One checkout of the repository: where it lives, what it has out, and whether the session is in it. */
export type Worktree = { path: string; branch: string; isCurrent: boolean }

/** `git worktree list --porcelain` as checkouts; the one holding `cwd` (the deepest match) is the current one. */
export function parseWorktrees(text: string, cwd: string): Worktree[] {
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const trees = text
    .split(/\r?\n\r?\n/)
    .map(block => block.split(/\r?\n/))
    .filter(lines => lines.some(l => l.startsWith('worktree ')))
    .map(lines => {
      const path = lines.find(l => l.startsWith('worktree '))!.slice('worktree '.length).replace(/\\/g, '/')
      const ref = lines.find(l => l.startsWith('branch '))?.slice('branch '.length).replace('refs/heads/', '')
      return { path, branch: ref ?? (lines.includes('bare') ? 'bare' : 'detached') }
    })
  const here = norm(cwd)
  const holder = trees
    .filter(t => here === norm(t.path) || here.startsWith(`${norm(t.path)}/`))
    .sort((a, b) => b.path.length - a.path.length)[0]
  return trees.map(t => ({ ...t, isCurrent: t === holder }))
}

const baseName = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path
const errorText = (err: unknown): string => String((err as Error)?.message ?? err).slice(0, 80)
const firstLine = (text: string): string => (text.trim().split('\n')[0] ?? '').slice(0, 120)

// The branches and the current one changed: read them again
async function reloadBranches($: EngineInterface): Promise<void> {
  branchCache = undefined
  $.ui.invalidate('ui.render')
}

async function enterWorktree($: EngineInterface, path: string): Promise<void> {
  try {
    const r = await $.tool.call({ tool: 'EnterWorktree', path })
    if ('deny' in r && r.deny) $.ui.toast(`worktree ${path}: ${r.deny}`)
    else if ('isError' in r && r.isError) $.ui.toast(`worktree ${path}: not entered`)
  } catch (err: unknown) {
    $.ui.toast(`worktree ${path}: ${errorText(err)}`)
  }
  await reloadBranches($)
}

// A branch held by another worktree cannot be switched to here (git refuses), so go to that worktree
async function chooseBranch($: EngineInterface, branch: string, worktrees: readonly Worktree[]): Promise<void> {
  const holder = worktrees.find(t => t.branch === branch && !t.isCurrent)
  if (holder) return enterWorktree($, holder.path)
  try {
    const r = await $.process.run(['git', 'switch', branch], { timeoutMs: 15000 })
    if (r.exitCode !== 0) $.ui.toast(`switch ${branch}: ${firstLine(r.stderr)}`)
  } catch (err: unknown) {
    $.ui.toast(`switch ${branch} failed: ${errorText(err)}`)
  }
  await reloadBranches($)
}

// The name goes to git as one argument: git itself refuses one it cannot take
async function newBranch($: EngineInterface, name: string): Promise<string> {
  if (name === '') return 'usage: /new-branch <name>'
  try {
    const r = await $.process.run(['git', 'switch', '-c', name], { timeoutMs: 15000 })
    await reloadBranches($)
    return r.exitCode === 0 ? `on new branch ${name}` : `new branch ${name}: ${firstLine(r.stderr)}`
  } catch (err: unknown) {
    return `new branch ${name} failed: ${errorText(err)}`
  }
}

// The command needs a name, so the button types it into the prompt, never over a draft
async function seedNewBranch($: EngineInterface): Promise<void> {
  const box = await $.prompt.read().catch(() => undefined)
  if (box && box.text.trim() !== '') return void $.ui.toast('the prompt has a draft: send or clear it first')
  const filled = await $.prompt.fill({ text: '/new-branch ', mode: 'replace' }).catch(() => undefined)
  if (!filled?.isFilled) $.ui.toast('could not fill the prompt: a dialog is open')
}

export const register: Register = (on, options) => {
  registerActivity(on, options)

  on('command.run', { command: 'new-branch' }, async ($, e) => ({ text: await newBranch($, e.args.trim()) }))

  on('turn.step', async function* ($, e, next) {
    const level = stepEffort(e)
    if (level !== undefined) await update($, chosenEffort, prev => (prev === level ? prev : level))
    const result = yield* next(e)
    // The context grows with each request inside a turn: draw the ctx row again
    if (!e.agentId) $.ui.invalidate('ui.render')
    return result
  })

  on('ui.render', { component: 'PromptHint' }, async ($, e, next) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const engineLine = await next(e)
    const toggle = () => void update($, collapsed, c => !c)
    // Collapsed: skip the usage and git reads, show only the button that brings the menu back
    if (await read($, collapsed))
      return (
        <Box flexDirection="column">
          {engineLine}
          <Box justifyContent="center" width="100%">
            <Button key="toggle" onPress={toggle}>
              <Text dimColor>expand</Text>
            </Button>
          </Box>
        </Box>
      )
    const current = currentModel(await $.session.model())
    const modelStart = windowStart(await read($, modelScroll), current, MODELS.length, ROWS)
    const effort = await read($, chosenEffort)

    // Usage is optional: a failed read leaves the ctx box with placeholders, never breaks the picker
    const usage = await $.session.usage().catch(() => undefined)
    const now = await $.clock.now()
    const limits = usage?.rateLimits ?? []
    const h5 = limits.find(l => l.kind === 'five_hour')
    const d7 = limits.find(l => l.kind === 'seven_day')
    const gauge = (label: string, p: number | undefined, warn: number, danger: number, extra = '') =>
      p === undefined ? (
        <Text dimColor>{`${label} --%`}</Text>
      ) : (
        <Box>
          <Text color={levelColor(p, warn, danger)}>{label}</Text>
          <Text color="cyan">{` ${Math.round(p)}%`}</Text>
          <Text color="blue">{extra}</Text>
        </Box>
      )

    const repo = await $.session.repo().catch(() => null)
    const cwd = await $.session.cwd().catch(() => undefined)
    const activity = await boxTasks($, ROWS)
    if (!repo) branchCache = undefined
    else if (!branchCache || now - branchCache.at >= BRANCHES_MS || activity.lastEnd >= branchCache.at) {
      const [git, trees] = await Promise.all([
        $.process
          // The sort reads commits: without the flag, a partial clone's config can run a program on the fetch
          .run(['git', '--no-lazy-fetch', 'branch', '--sort=-committerdate', '--format=%(HEAD)%(refname:short)%09%(worktreepath)'], { timeoutMs: 3000 })
          .catch(() => undefined),
        $.process.run(['git', '--no-optional-locks', 'worktree', 'list', '--porcelain'], { timeoutMs: 3000 }).catch(() => undefined),
      ])
      branchCache = {
        at: now,
        branches: git?.exitCode === 0 ? parseBranches(git.stdout) : [],
        worktrees: trees?.exitCode === 0 ? parseWorktrees(trees.stdout, cwd ?? '') : [],
      }
    }
    const choices = branchChoices(branchCache?.branches ?? [], MAX_BRANCH_BUTTONS)
    const worktrees = branchCache?.worktrees ?? []

    // Title row with the arrows, so scrolling costs no height; a list that fits has none
    const title = (
      name: 'models',
      text: string,
      color: string,
      start: number,
      total: number,
      move: (to: number) => void,
    ) => (
      <Box>
        <Text bold color={color}>{text}</Text>
        {total > ROWS && (
          <Box marginLeft={1}>
            <Button key={`${name}-up`} onPress={() => move(windowStart(start - 1, 0, total, ROWS))}>
              <Text dimColor={start === 0}>▲</Text>
            </Button>
            <Box marginLeft={1}>
              <Button key={`${name}-down`} onPress={() => move(windowStart(start + 1, 0, total, ROWS))}>
                <Text dimColor={start >= total - ROWS}>▼</Text>
              </Button>
            </Box>
          </Box>
        )}
      </Box>
    )

    // A rejected run (unknown command, busy session) is a trust boundary: tell the person.
    const run = (command: string, args: string) =>
      $.command.run({ command, args }).catch((err: unknown) => {
        $.ui.toast(`/${command} failed: ${String((err as Error)?.message ?? err).slice(0, 80)}`)
        throw err
      })

    // shortcut: clipboard is read through Windows PowerShell; macOS/Linux get a toast. Upgrade when the API reads a clipboard
    const paste = async () => {
      try {
        const r = await $.process.run([POWERSHELL, '-NoProfile', '-Command', PASTE_PS], { timeoutMs: 10000 })
        const clip = r.exitCode === 0 ? (JSON.parse(r.stdout) as Clip) : undefined
        const text = clip ? clipToPrompt(clip) : ''
        if (text === '') return void $.ui.toast('paste: clipboard is empty')
        await $.prompt.fill({ text, mode: 'insert' })
      } catch (err: unknown) {
        $.ui.toast(`paste failed: ${String((err as Error)?.message ?? err).slice(0, 80)}`)
      }
    }

    // /btw needs a question after its name, so the button only seeds the prompt
    const press: Record<CommandName, () => void> = {
      paste: () => void paste(),
      init: () => void run('init', '').catch(() => {}),
      btw: () => void $.prompt.fill({ text: '/btw ', mode: 'insert' }),
      rewind: () => void run('rewind', '').catch(() => {}),
      clear: () => void run('clear', '').catch(() => {}),
      resume: () => void run('resume', '').catch(() => {}),
      context: () => void run('context', '').catch(() => {}),
      compact: () => void run('compact', '').catch(() => {}),
      diff: () => void run('diff', '').catch(() => {}),
    }

    return (
      <Box flexDirection="column">
        {engineLine}
        <Box justifyContent="center" flexWrap="wrap" width="100%">
        <Box flexDirection="column" borderStyle="round" borderColor="green" paddingX={1}>
          {title('models', 'model', 'green', modelStart, MODELS.length, to => void update($, modelScroll, () => to))}
          {MODELS.slice(modelStart, modelStart + ROWS).map(m => (
            <Button key={m.id} onPress={() => void run('model', m.id).catch(() => {})}>
              <Text bold={m === MODELS[current]} color={m === MODELS[current] ? 'cyan' : undefined}>
                {m.label}
              </Text>
            </Button>
          ))}
        </Box>
        <Box flexDirection="column" borderStyle="round" borderColor="magenta" paddingX={1} marginLeft={1}>
          <Text bold color="magenta">parameters</Text>
          {gauge('ctx', usage?.context?.percent, 45, 60)}
          {gauge('5h', h5?.percentUsed, 70, 90, resetLabel(h5?.resetsAt, now, false))}
          {gauge('7d', d7?.percentUsed, 70, 90, resetLabel(d7?.resetsAt, now, true))}
        </Box>
        <Box flexDirection="column" borderStyle="round" borderColor="blue" paddingX={1} marginLeft={1}>
          <Text bold color="blue">effort</Text>
          {EFFORTS.map(level => (
            <Button
              key={level}
              onPress={() =>
                void run('effort', level)
                  .then(() => update($, chosenEffort, () => level))
                  .catch(() => {})
              }
            >
              <Text bold={effort === level} color={effort === level ? 'cyan' : undefined}>
                {level}
              </Text>
            </Button>
          ))}
        </Box>
        {/* Click a branch to switch to it, a worktree to move into it; the filled button is where this session is. */}
        <Box borderStyle="round" borderColor={MAGENTA} flexDirection="row" paddingX={1} marginLeft={1}>
          <Box flexDirection="column">
            <Text color={MAGENTA} weight="bold">branches</Text>
            {repo ? '' : <Text dimColor>no git</Text>}
            {choices.shown.map(branch => (
              <Button
                key={`branch-${branch.name}`}
                label={`⎇ ${branch.name}${worktrees.some(t => t.branch === branch.name && !t.isCurrent) ? ' ⧉' : ''}`}
                variant={branch.isHead ? 'primary' : 'secondary'}
                onPress={() => void chooseBranch($, branch.name, worktrees)}
              />
            ))}
            {choices.more > 0 ? <Text dimColor>{`+${choices.more} more`}</Text> : ''}
            {repo ? <Button key="new-branch" label="+ new branch" variant="secondary" onPress={() => void seedNewBranch($)} /> : ''}
          </Box>
          {worktrees.length > 1 ? (
            <Box flexDirection="column" paddingLeft={1}>
              <Text color={MAGENTA} weight="bold">worktrees</Text>
              {worktrees.map(tree => (
                <Button
                  key={`tree-${tree.path}`}
                  label={`${baseName(tree.path)} · ${tree.branch}`}
                  variant={tree.isCurrent ? 'primary' : 'secondary'}
                  onPress={() => void enterWorktree($, tree.path)}
                />
              ))}
            </Box>
          ) : (
            ''
          )}
        </Box>
        <Box flexDirection="column" borderStyle="round" borderColor="cyan" paddingX={1} marginLeft={1} minWidth={24}>
          <Text bold color="cyan">activity</Text>
          {activity.shown.length === 0 && <Text dimColor>idle</Text>}
          {activity.shown.map(task => (
            <Box key={task.id}>
              <Text color={COLOR[task.state]}>{ICON[task.state]}</Text>
              <Button key={`task-${task.id}`} plain onPress={() => void showTask($, task.id).catch(() => {})}>
                <Text>{` ${shortLabel(task, 12).padEnd(12)}`}</Text>
              </Button>
              <Text color="blue">{` ${duration((task.endedAt ?? activity.at) - task.startedAt).padStart(5)}`}</Text>
            </Box>
          ))}
        </Box>
        <Box marginLeft={1} paddingTop={1}>
          <Button key="toggle" onPress={toggle}>
            <Text dimColor>compact</Text>
          </Button>
        </Box>
        </Box>
        <Box flexWrap="wrap" width="100%" columnGap={1}>
          <Box flexWrap="wrap" flexShrink={1} columnGap={3} borderStyle="round" borderColor="yellow" paddingX={1}>
            <Text bold color="yellow">actions</Text>
            {COMMANDS.map(name => (
              <Button key={name} onPress={press[name]}>
                <Text>{`/${name}`}</Text>
              </Button>
            ))}
          </Box>
          <Box flexShrink={1} columnGap={3} borderStyle="round" borderColor="white" paddingX={1}>
            <Text bold color="white">path</Text>
            <Text>{cwd ?? '--'}</Text>
          </Box>
        </Box>
      </Box>
    )
  })
}
