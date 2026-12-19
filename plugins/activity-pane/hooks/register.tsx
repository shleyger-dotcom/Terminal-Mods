import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, Timer } from 'claude-code'

import type { Task, TaskState } from '../types'

const PANE = 'activity'
const TITLE = 'Activity'
const SHOW_AFTER_MS = 3000
const TAIL_LINES = 6
const TAIL_BYTES = 8192
const MAX_TASKS = 50

// Change the tag when Task's fields change: it declines what an earlier version stored
const tasks = atom({ plugin: 'activity-pane', key: 'tasks' } as const, [], { shape: 'tasks-1' })
const now = atom({ plugin: 'activity-pane', key: 'now' } as const, 0)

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

const ICON: Record<TaskState, string> = { running: '●', background: '◐', done: '✓', failed: '✗' }
const COLOR: Record<TaskState, string> = { running: 'yellow', background: 'cyan', done: 'green', failed: 'red' }

const LINGER_MS = 5000
const BAND_ROWS = 3

// The band shows tasks that run 3 s or longer, and keeps a finished one 5 s so its result is seen
export function inBand(task: Task, at: number): boolean {
  if (!isVisible(task, at)) return false
  return isLive(task) || at - (task.endedAt ?? at) < LINGER_MS
}

let timer: Timer | undefined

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

// Once a second while anything runs or lingers: redraw timers, read background output
async function tick($: Engine): Promise<void> {
  const at = await $.clock.now()
  await update($, now, () => at)
  const list = await read($, tasks)

  for (const task of list) {
    if (task.state !== 'background' || task.outputPath === undefined) continue
    const tail = await readTail($, task.outputPath)
    if (tail !== undefined) await patch($, task.id, t => ({ ...t, tail }))
  }

  if (!list.some(t => isLive(t) || inBand(t, at))) {
    timer?.cancel()
    timer = undefined
  }
}

async function start($: Engine, task: Omit<Task, 'startedAt' | 'state' | 'tail'>): Promise<void> {
  const startedAt = await $.clock.now()
  await update($, tasks, list => [...list, { ...task, startedAt, state: 'running' as const, tail: [] }].slice(-MAX_TASKS))
  timer ??= $.clock.every(1000, () => void tick($).catch(() => {}))
}

async function finish($: Engine, id: string, state: TaskState, tail: string[], extra: Partial<Task> = {}): Promise<void> {
  const endedAt = await $.clock.now()
  await patch($, id, t => ({ ...t, ...extra, state, tail, endedAt: state === 'background' ? undefined : endedAt }))
  void tick($).catch(() => {})
}

async function drop($: Engine, id: string): Promise<void> {
  await update($, tasks, list => list.filter(t => t.id !== id))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'activity', description: 'Show running shell commands and subagents' })
    // A reload stops the timer but keeps the tasks: start it again for those still running
    if ((await read($, tasks)).some(isLive)) timer ??= $.clock.every(1000, () => void tick($).catch(() => {}))
    return next(e)
  })

  on('command.run', { command: 'activity' }, async $ => {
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

  // A background subagent ends here; the report passes on unchanged
  on('agent.report', async ($, e, next) => {
    const task = (await read($, tasks)).find(t => t.bgId === e.agentId && t.state === 'background')
    if (task !== undefined) await finish($, task.id, e.status === 'completed' ? 'done' : 'failed', tailLines(e.text, 3))
    return next(e)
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

  // One line per task above the prompt: icon, command, time, last output line
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const at = (await read($, now)) || (await $.clock.now())
    const room = Math.min(BAND_ROWS, e.props.maxRows)
    const rows = room > 0 ? (await read($, tasks)).filter(t => inBand(t, at)).slice(-room) : []
    if (e.props.hasSurvey || rows.length === 0) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    const width = Math.max(30, e.props.bodyColumns - 4)
    const labelWidth = Math.floor(width * 0.45)

    return (
      <Box flexDirection="column">
        {rows.map(task => {
          const label = task.label.replace(/\s+/g, ' ').slice(0, labelWidth)
          const time = duration((task.endedAt ?? at) - task.startedAt)
          const last = task.tail.at(-1) ?? ''
          return (
            <Box flexDirection="row" gap={1}>
              <Text color={COLOR[task.state]}>{ICON[task.state]}</Text>
              <Text>{label}</Text>
              <Text dimColor>{time}</Text>
              {last !== '' && <Text dimColor>{`› ${last.slice(0, Math.max(0, width - label.length - time.length - 6))}`}</Text>}
            </Box>
          )
        })}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const at = (await read($, now)) || (await $.clock.now())
    const shown = (await read($, tasks)).filter(t => isVisible(t, at))
    const width = Math.max(20, e.props.bodyColumns - 10)
    const running = shown.filter(isLive).length
    const failed = shown.filter(t => t.state === 'failed').length
    const clear = () => void update($, tasks, list => list.filter(isLive)).catch(() => {})

    return (
      <Box flexDirection="column" gap={1}>
        {shown.length === 0 && <Text dimColor>Nothing has run longer than 3 seconds yet.</Text>}
        {shown
          .slice(-12)
          .reverse()
          .map(task => (
            <Box flexDirection="column">
              <Box flexDirection="row" gap={1}>
                <Text color={COLOR[task.state]}>{ICON[task.state]}</Text>
                <Text bold={isLive(task)}>{task.label.replace(/\s+/g, ' ').slice(0, width)}</Text>
                <Text dimColor>{duration((task.endedAt ?? at) - task.startedAt)}</Text>
              </Box>
              {task.tail.map(line => (
                <Text dimColor>{`  ${line.slice(0, width)}`}</Text>
              ))}
            </Box>
          ))}
        <Box flexDirection="row" gap={1}>
          <Text dimColor>{`${running} running · ${failed} failed`}</Text>
          <Button key="clear" onPress={clear}>
            Clear
          </Button>
        </Box>
      </Box>
    )
  })
}
