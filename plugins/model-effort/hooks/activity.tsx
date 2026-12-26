import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, Timer } from 'claude-code'

import type { Task, TaskState } from '../types'

const PANE = 'activity'
const TITLE = 'Activity'
const SHOW_AFTER_MS = 3000
const TAIL_LINES = 6
const TAIL_BYTES = 8192
const MAX_TASKS = 50
const TIMER_DEAD_MS = 3000

// Change the tag when Task's fields change: it declines what an earlier version stored
const tasks = atom({ plugin: 'model-effort', key: 'tasks' } as const, [], { shape: 'tasks-1' })
const now = atom({ plugin: 'model-effort', key: 'now' } as const, 0)
// The task whose row was pressed: the pane shows its full command, and closes after the last task; null: opened by /activity
const openTask = atom({ plugin: 'model-effort', key: 'openTask' } as const, null)

export function tailLines(text: string, n: number): string[] {
  if (n <= 0) return []
  return text
    .split(/\r?\n/)
    .map(line => line.trimEnd())
    .filter(line => line !== '')
    .slice(-n)
}

// Fast tasks never reach the pane: only those that ran (or run) 3 s or longer
export function isVisible(task: Task, at: number): boolean {
  return (task.endedAt ?? at) - task.startedAt >= SHOW_AFTER_MS
}

export function isLive(task: Task): boolean {
  return task.state === 'running' || task.state === 'background'
}

export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// shortcut: a task notification is matched by its text holding the task id; upgrade when the API hands the id over
export function endedByNotice(text: string, task: Task): TaskState | undefined {
  if (task.state !== 'background' || task.bgId === undefined || !text.includes(task.bgId)) return undefined
  return /<status>\s*(failed|killed|stopped|error)/i.test(text) ? 'failed' : 'done'
}

export const ICON: Record<TaskState, string> = { running: '●', background: '◐', done: '✓', failed: '✗' }
export const COLOR: Record<TaskState, string> = { running: 'yellow', background: 'cyan', done: 'green', failed: 'red' }

const LINGER_MS = 5000

// The box shows tasks that run 3 s or longer, and keeps a finished one 5 s so its result is seen
export function inBox(task: Task, at: number): boolean {
  return isVisible(task, at) && isKept(task, at)
}

// A finished task is forgotten when the box drops it
export function isKept(task: Task, at: number): boolean {
  return isLive(task) || at - (task.endedAt ?? at) < LINGER_MS
}

// The box is narrow: a leading `cd <dir> &&` would fill it, and a subagent's type says enough
export function shortLabel(task: Task, width: number): string {
  const text =
    task.kind === 'agent'
      ? task.label.replace(/: .*/s, '')
      : task.label.trim().replace(/^(cd|Set-Location)\s+("[^"]*"|'[^']*'|[^\s;&]+)\s*(&&|;|\n)\s*/i, '')
  return text.replace(/\s+/g, ' ').slice(0, width)
}

// What the box draws, and when a task last ended (a finished command may have changed the branches)
export async function boxTasks($: Engine, rows: number): Promise<{ at: number; shown: Task[]; lastEnd: number }> {
  const at = (await read($, now)) || (await $.clock.now())
  const list = await read($, tasks)
  if (list.length > 0) await keepTicking($)
  return {
    at,
    shown: list.filter(t => inBox(t, at)).slice(-rows),
    lastEnd: Math.max(-1, ...list.map(t => t.endedAt ?? -1)),
  }
}

let timer: Timer | undefined
let lastBeat = 0

async function patch($: Engine, id: string, fn: (task: Task) => Task): Promise<void> {
  await update($, tasks, list => list.map(task => (task.id === id ? fn(task) : task)))
}

async function readTail($: Engine, path: string): Promise<string[] | undefined> {
  try {
    const { size } = await $.fs.stat(path)
    const offset = Math.max(0, size - TAIL_BYTES)
    const text = await $.fs.read(path, { offset, length: size - offset })
    return typeof text === 'string' ? tailLines(text, TAIL_LINES) : undefined
  } catch {
    return undefined // the file is gone or not readable: keep the last tail
  }
}

// Once a second while anything runs or lingers: redraw timers, read background output, forget finished tasks
async function tick($: Engine): Promise<void> {
  const at = await $.clock.now()
  await update($, now, () => at)
  await update($, tasks, all => all.filter(t => isKept(t, at)))
  const list = await read($, tasks)

  if ((await read($, openTask)) !== null && !list.some(t => inBox(t, at))) {
    await update($, openTask, () => null)
    await $.ui.close({ id: PANE })
  }

  for (const task of list) {
    if (task.state !== 'background' || task.outputPath === undefined) continue
    const tail = await readTail($, task.outputPath)
    if (tail !== undefined) await patch($, task.id, t => ({ ...t, tail }))
  }

  if (list.length === 0) {
    timer?.cancel()
    timer = undefined
  }
}

// One refused period ends an interval and reports nothing: replace a timer that is silent for 3 s
// shortcut: only a new task or a draw of the box checks it; upgrade when the API reports the end of a timer
async function keepTicking($: Engine): Promise<void> {
  const at = await $.clock.now()
  if (timer !== undefined && at - lastBeat < TIMER_DEAD_MS) return
  timer?.cancel()
  lastBeat = at
  timer = $.clock.every(1000, () => void beat($).catch(() => {}))
}

async function beat($: Engine): Promise<void> {
  lastBeat = await $.clock.now()
  await tick($)
}

async function start($: Engine, task: Omit<Task, 'startedAt' | 'state' | 'tail'>): Promise<void> {
  const startedAt = await $.clock.now()
  await update($, tasks, list => [...list, { ...task, startedAt, state: 'running' as const, tail: [] }].slice(-MAX_TASKS))
  await keepTicking($)
}

async function finish($: Engine, id: string, state: TaskState, tail: string[], extra: Partial<Task> = {}): Promise<void> {
  const endedAt = await $.clock.now()
  await patch($, id, t => ({ ...t, ...extra, state, tail, endedAt: state === 'background' ? undefined : endedAt }))
  void tick($).catch(() => {})
}

// A press on a row of the box. The timer closes the pane, also when the task ended just before the press
export async function showTask($: Engine, id: string): Promise<void> {
  await update($, openTask, () => id)
  await $.ui.open({ id: PANE, title: TITLE })
  await keepTicking($)
}

async function drop($: Engine, id: string): Promise<void> {
  await update($, tasks, list => list.filter(t => t.id !== id))
}

export const registerActivity: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'activity', description: 'Show running shell commands and subagents' })
    // register.tsx answers it; a module may hook session.start only once
    await $.command
      .register({ name: 'new-branch', description: 'Create a git branch here and switch to it', argumentHint: '<name>' })
      .catch(() => undefined)
    // A reload stops the timer but keeps the tasks: start it again to update or forget them
    if ((await read($, tasks)).length > 0) await keepTicking($)
    return next(e)
  })

  on('command.run', { command: 'activity' }, async $ => {
    await update($, openTask, () => null)
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Activity pane opened.' }
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    await start($, { id: e.tool_use_id, kind: 'shell', label: e.command })
    const ran = await next(e)
    if (ran.deny !== undefined) await drop($, e.tool_use_id)
    else if (ran.isError === true) await finish($, e.tool_use_id, 'failed', tailLines(ran.text ?? '', TAIL_LINES))
    else if (ran.result.backgroundTaskId !== undefined)
      await finish($, e.tool_use_id, 'background', [], {
        bgId: ran.result.backgroundTaskId,
        outputPath: ran.result.backgroundOutputPath,
      })
    else
      await finish(
        $,
        e.tool_use_id,
        ran.result.interrupted ? 'failed' : 'done',
        tailLines(`${ran.result.stdout}\n${ran.result.stderr}`, TAIL_LINES),
      )
    return ran
  })

  on('tool.call', { tool: 'PowerShell' }, async ($, e, next) => {
    await start($, { id: e.tool_use_id, kind: 'shell', label: e.command })
    const ran = await next(e)
    if (ran.deny !== undefined) await drop($, e.tool_use_id)
    else if (ran.isError === true) await finish($, e.tool_use_id, 'failed', tailLines(ran.text ?? '', TAIL_LINES))
    else if (ran.result.backgroundTaskId !== undefined)
      await finish($, e.tool_use_id, 'background', [], {
        bgId: ran.result.backgroundTaskId,
        outputPath: ran.result.backgroundOutputPath,
      })
    else
      await finish(
        $,
        e.tool_use_id,
        ran.result.interrupted ? 'failed' : 'done',
        tailLines(`${ran.result.stdout}\n${ran.result.stderr}`, TAIL_LINES),
      )
    return ran
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    await start($, { id: e.tool_use_id, kind: 'agent', label: `${e.subagent_type ?? 'agent'}: ${e.description}` })
    const ran = await next(e)
    if (ran.deny !== undefined) await drop($, e.tool_use_id)
    else if (ran.isError === true) await finish($, e.tool_use_id, 'failed', tailLines(ran.text ?? '', 3))
    else if ('status' in ran.result && ran.result.status === 'async_launched')
      await finish($, e.tool_use_id, 'background', [], { bgId: ran.result.agentId })
    else await finish($, e.tool_use_id, 'done', [])
    return ran
  })

  // A forked skill, such as /code-review, runs as a subagent that no Agent call started
  on('tool.call', { tool: 'Skill' }, async ($, e, next) => {
    await start($, { id: e.tool_use_id, kind: 'agent', label: e.args ? `${e.skill}: ${e.args}` : e.skill })
    const ran = await next(e)
    if (ran.deny !== undefined) await drop($, e.tool_use_id)
    else if (ran.isError === true) await finish($, e.tool_use_id, 'failed', tailLines(ran.text ?? '', 3))
    else if (!ran.result.success)
      await finish($, e.tool_use_id, 'failed', ran.result.status === 'forked' ? tailLines(ran.result.result, 3) : [])
    else if (ran.result.status === 'forked' && ran.result.background === true)
      await finish($, e.tool_use_id, 'background', [], { bgId: ran.result.agentId })
    else await finish($, e.tool_use_id, 'done', [])
    return ran
  })

  // A background subagent ends here; the report passes on unchanged
  on('agent.report', async ($, e, next) => {
    const task = (await read($, tasks)).find(t => t.bgId === e.agentId && t.state === 'background')
    if (task !== undefined) await finish($, task.id, e.status === 'completed' ? 'done' : 'failed', tailLines(e.text, 3))
    return next(e)
  })

  // A shell that Claude stops sends no task notification: the call's result is the only sign
  on('tool.call', { tool: 'TaskStop' }, async ($, e, next) => {
    const ran = await next(e)
    if (ran.deny !== undefined || ran.isError === true) return ran
    const task = (await read($, tasks)).find(t => t.bgId === ran.result.task_id && t.state === 'background')
    if (task !== undefined) await finish($, task.id, 'failed', task.tail)
    return ran
  })

  // A background shell ends when its task notification arrives
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'task-notification') {
      for (const task of await read($, tasks)) {
        const state = endedByNotice(e.text, task)
        if (state !== undefined) await finish($, task.id, state, task.tail)
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const at = (await read($, now)) || (await $.clock.now())
    const opened = await read($, openTask)
    const shown = (await read($, tasks)).filter(t => inBox(t, at))
    const width = Math.max(20, e.props.bodyColumns - 10)
    const running = shown.filter(isLive).length
    const failed = shown.filter(t => t.state === 'failed').length

    return (
      <Box flexDirection="column" gap={1}>
        {shown.length === 0 && <Text dimColor>Nothing runs longer than 3 seconds now.</Text>}
        {shown
          .slice(-12)
          .reverse()
          .map(task => (
            <Box flexDirection="column">
              <Box flexDirection="row" gap={1}>
                <Text color={COLOR[task.state]}>{ICON[task.state]}</Text>
                <Text bold={isLive(task)}>{task.id === opened ? task.label : task.label.replace(/\s+/g, ' ').slice(0, width)}</Text>
                <Text dimColor>{duration((task.endedAt ?? at) - task.startedAt)}</Text>
              </Box>
              {task.tail.map(line => (
                <Text dimColor>{`  ${line.slice(0, width)}`}</Text>
              ))}
            </Box>
          ))}
        <Text dimColor>{`${running} running · ${failed} failed`}</Text>
      </Box>
    )
  })
}
