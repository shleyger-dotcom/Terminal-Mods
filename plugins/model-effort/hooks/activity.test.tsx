import { expect, test } from 'claude-code/testing'

import type { Task } from '../types'
import { duration, endedByNotice, inBox, isKept, isVisible, shortLabel, tailLines } from './activity'

const task = (over: Partial<Task> = {}): Task => ({
  id: 't1',
  kind: 'shell',
  label: 'npm test',
  startedAt: 1000,
  state: 'running',
  tail: [],
  ...over,
})

test('tailLines keeps the last non-empty lines', () => {
  expect(tailLines('a\r\n\nb\nc  \n', 2)).toEqual(['b', 'c'])
  expect(tailLines('', 3)).toEqual([])
  expect(tailLines('a\nb', 0)).toEqual([])
})

test('isVisible hides tasks shorter than 3 seconds', () => {
  expect(isVisible(task(), 3999)).toBe(false)
  expect(isVisible(task(), 4000)).toBe(true)
  expect(isVisible(task({ endedAt: 2000 }), 99999)).toBe(false)
})

test('duration formats seconds and minutes', () => {
  expect(duration(-5)).toBe('0s')
  expect(duration(42_900)).toBe('42s')
  expect(duration(75_000)).toBe('1:15')
})

test('endedByNotice matches a background task by its id', () => {
  const bg = task({ state: 'background', bgId: 'b7x' })
  expect(endedByNotice('<task-id>b7x</task-id><status>completed</status>', bg)).toBe('done')
  expect(endedByNotice('<task-id>b7x</task-id><status>failed</status>', bg)).toBe('failed')
  expect(endedByNotice('<task-id>zzz</task-id>', bg)).toBe(undefined)
  expect(endedByNotice('b7x', task({ bgId: 'b7x' }))).toBe(undefined)
})

test('inBox keeps a finished task 5 seconds, then hides it', () => {
  const done = task({ state: 'done', endedAt: 6000 })
  expect(inBox(task(), 4000)).toBe(true)
  expect(inBox(task(), 2000)).toBe(false)
  expect(inBox(done, 10_999)).toBe(true)
  expect(inBox(done, 11_000)).toBe(false)
})

test('isKept forgets any finished task after 5 seconds, never a live one', () => {
  expect(isKept(task(), 999_999)).toBe(true)
  expect(isKept(task({ state: 'background' }), 999_999)).toBe(true)
  expect(isKept(task({ state: 'failed', endedAt: 2000 }), 6999)).toBe(true)
  expect(isKept(task({ state: 'failed', endedAt: 2000 }), 7000)).toBe(false)
})

test('shortLabel drops a leading cd and shows a subagent by its type', () => {
  const short = (label: string, kind: Task['kind'] = 'shell') => shortLabel(task({ label, kind }), 12)
  expect(short('cd "D:/a b/c" && git push origin main')).toBe('git push ori')
  expect(short("Set-Location 'C:/x'; npm test")).toBe('npm test')
  expect(short('cd src')).toBe('cd src')
  expect(short('')).toBe('')
  expect(short('Explore: find the parser', 'agent')).toBe('Explore')
})

test('the activity box shows a long task, and git runs again only after a task ends or 5 seconds', async ($, on) => {
  let clock = 1000
  let gitRuns = 0
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: { root: 'D:/x', remote: null, internal: false, name: 'x' } }))
  on('process.run', (_, e) => {
    if (e.argv.includes('branch')) gitRuns += 1
    return { value: { exitCode: 0, stdout: '*main\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('tool.call', { tool: 'Bash' }, () => {
    clock += 4000
    return { result: { stdout: 'ok', stderr: '', interrupted: false } }
  })
  const mount = () =>
    $.ui.mount({
      plugin: 'model-effort',
      component: 'PromptHint',
      surface: 'terminal',
      props: { isDraft: false, isWorking: false, hint: '' },
    })

  const idle = await mount()
  expect((await idle.find({ type: 'Text', text: 'idle' }))?.text).toBe('idle')
  await idle.unmount()
  clock += 500
  await (await mount()).unmount()
  expect(gitRuns).toBe(1)

  await $.tool.call({ tool: 'Bash', command: 'cd /x && npm test' })
  clock += 1
  const ui = await mount()
  expect((await ui.find({ type: 'Text', text: /npm test/ }))?.text).toBe(' npm test    ')
  expect((await ui.find({ type: 'Text', text: /4s/ }))?.text).toBe('    4s')
  expect((await ui.find({ type: 'Button', key: 'branch-main' }))?.props.label).toBe('⎇ main')
  expect(gitRuns).toBe(2)
  await ui.unmount()
})

const PANE = {
  plugin: 'model-effort',
  component: 'Pane',
  requestId: 'activity',
  props: {
    title: 'Activity',
    isFocused: false,
    bodyColumns: 60,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

test('a long Bash call shows in the pane with its output; a fast one does not', async ($, on) => {
  let clock = 0
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.status', () => ({ value: undefined }))
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    clock += e.command === 'npm test' ? 5000 : 100
    return { result: { stdout: `${e.command} out\nall passed`, stderr: '', interrupted: false } }
  })

  await $.tool.call({ tool: 'Bash', command: 'git status' })
  await $.tool.call({ tool: 'Bash', command: 'npm test' })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /npm test$/ }))?.text).toBe('npm test')
    expect((await ui.find({ type: 'Text', text: /all passed/ }))?.text).toBe('  all passed')
    expect(await ui.find({ type: 'Text', text: /git status/ })).toBe(undefined)
    await ui.unmount()
  }
})

test('a press on a task shows all tasks, that one in full; the pane closes when the last one leaves the box', async ($, on) => {
  let clock = 1000
  let took = 4000
  const closed: string[] = []
  const opened: string[] = []
  const ids: string[] = []
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: null }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    closed.push(e.id)
    return { value: undefined }
  })
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    ids.push(e.tool_use_id)
    clock += took
    return { result: { stdout: 'ok', stderr: '', interrupted: false } }
  })
  const long = 'long-argument '.repeat(10)
  const command = `cd /x && npm test -- ${long}end`
  await $.tool.call({ tool: 'Bash', command })
  await $.tool.call({ tool: 'Bash', command: `npm run build -- ${long}end` })

  const box = await $.ui.mount({
    plugin: 'model-effort',
    component: 'PromptHint',
    surface: 'terminal',
    props: { isDraft: false, isWorking: false, hint: '' },
  })
  await box.press({ key: `task-${ids[0]}` })
  expect(opened).toEqual(['activity'])
  await box.unmount()

  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /npm test/ }))?.text).toBe(command)
  expect((await pane.find({ type: 'Text', text: /npm run build/ }))?.text).toBe(`npm run build -- ${long}end`.slice(0, 50))
  await pane.unmount()
  expect(closed).toEqual([])

  // Fast commands only make the mod tick. First the pressed task is gone and the other one stays
  took = 100
  clock += 1500
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(closed).toEqual([])
  clock += 6000
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(closed).toEqual(['activity'])
})

test('a skill that runs as a background agent shows until its report; an inline or refused skill does not', async ($, on) => {
  let clock = 1000
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false } }))
  on('tool.call', { tool: 'Skill' }, (_, e) => {
    if (e.skill === 'refused') return { deny: 'no' }
    if (e.skill === 'inline') return { result: { success: true, commandName: e.skill } }
    return { result: { success: true, commandName: e.skill, status: 'forked', background: true, agentId: 'a1', result: 'launched' } }
  })
  on('agent.report', (_, e) => ({ text: e.text }))
  const rows = async (): Promise<(string | undefined)[]> => {
    // A fast command makes the mod tick, so the pane draws at the current time
    await $.tool.call({ tool: 'Bash', command: 'git status' })
    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const found = [
      (await pane.find({ type: 'Text', text: /code-review/ }))?.text,
      (await pane.find({ type: 'Text', text: /running · / }))?.text,
    ]
    await pane.unmount()
    return found
  }

  await $.tool.call({ tool: 'Skill', skill: 'inline' })
  await $.tool.call({ tool: 'Skill', skill: 'refused' }).catch(() => undefined)
  await $.tool.call({ tool: 'Skill', skill: 'code-review', args: 'medium dev' })
  clock += 4000
  expect(await rows()).toEqual(['code-review: medium dev', '1 running · 0 failed'])

  await $.agent.report({
    agentId: 'a1',
    subagentType: 'general-purpose',
    provider: { plugin: 'engine', tier: 'core' },
    status: 'completed',
    text: 'no findings',
  })
  expect(await rows()).toEqual(['code-review: medium dev', '0 running · 0 failed'])
})

test('a skill that reports no success is failed, with the output of a forked one', async ($, on) => {
  let clock = 1000
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('tool.call', { tool: 'Skill' }, (_, e) => {
    clock += 4000
    if (e.skill === 'inline') return { result: { success: false, commandName: e.skill } }
    return { result: { success: false, commandName: e.skill, status: 'forked', agentId: 'a1', result: 'no such branch' } }
  })

  await $.tool.call({ tool: 'Skill', skill: 'inline' })
  await $.tool.call({ tool: 'Skill', skill: 'code-review' })
  const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await pane.find({ type: 'Text', text: /running · / }))?.text).toBe('0 running · 2 failed')
  expect((await pane.find({ type: 'Text', text: /no such branch/ }))?.text).toBe('  no such branch')
  await pane.unmount()
})

test('TaskStop ends the background task it stopped; a failed stop or another id leaves it running', async ($, on) => {
  let clock = 1000
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('tool.call', { tool: 'Bash' }, (_, e) => ({
    result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: e.command === 'sleep 300' ? 'b7x' : undefined },
  }))
  on('tool.call', { tool: 'TaskStop' }, (_, e) =>
    e.task_id === 'b7x' && clock < 5000
      ? { isError: true, result: undefined, text: 'Task b7x is not running' }
      : { result: { message: 'Successfully stopped task', task_id: e.task_id ?? '', task_type: 'local_bash' } },
  )
  const footer = async (): Promise<string | undefined> => {
    const pane = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const text = (await pane.find({ type: 'Text', text: /running · / }))?.text
    await pane.unmount()
    return text
  }

  await $.tool.call({ tool: 'Bash', command: 'sleep 300', run_in_background: true })
  await $.tool.call({ tool: 'TaskStop', task_id: 'b7x' })
  clock += 4000
  await $.tool.call({ tool: 'TaskStop', task_id: 'other' })
  // A fast command makes the mod tick, so the pane draws at the current time
  await $.tool.call({ tool: 'Bash', command: 'git status' })
  expect(await footer()).toBe('1 running · 0 failed')

  await $.tool.call({ tool: 'TaskStop', task_id: 'b7x' })
  expect(await footer()).toBe('0 running · 1 failed')
})

const HINT = {
  plugin: 'model-effort',
  component: 'PromptHint',
  surface: 'terminal',
  props: { isDraft: false, isWorking: false, hint: '' },
} as const

test('a refused timer period does not freeze the box: the next draw starts the timer again', async ($, on) => {
  let clock = 1000
  let periods = 0
  on('clock.now', () => ({ value: clock }))
  on('clock.every', async () => {
    periods += 1
    if (periods === 1 || periods > 20) return { deny: 'refused' }
    clock += 1000
    await new Promise<void>(resolve => setTimeout(resolve, 5))
    return { value: undefined }
  })
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: null }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } }))

  await $.tool.call({ tool: 'Bash', command: 'sleep 90', run_in_background: true })
  clock += 5000
  await (await $.ui.mount(HINT)).unmount()
  await new Promise<void>(resolve => setTimeout(resolve, 100))

  const box = await $.ui.mount(HINT)
  expect((await box.find({ type: 'Text', text: /sleep 90/ }))?.text).toBe(' sleep 90    ')
  await box.unmount()
})

test('a draw starts no timer without tasks, and no second one while the first is alive', async ($, on) => {
  let clock = 1000
  let timers = 0
  on('clock.now', () => ({ value: clock }))
  // A period that never ends: each request here is a new timer
  on('clock.every', () => {
    timers += 1
    return new Promise<never>(() => {})
  })
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: null }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('tool.call', { tool: 'Bash' }, () => ({ result: { stdout: '', stderr: '', interrupted: false, backgroundTaskId: 'b1' } }))
  const draw = async (): Promise<void> => (await $.ui.mount(HINT)).unmount()

  await draw()
  expect(timers).toBe(0)
  await $.tool.call({ tool: 'Bash', command: 'sleep 90', run_in_background: true })
  clock += 2999
  await draw()
  expect(timers).toBe(1)
  clock += 1
  await draw()
  expect(timers).toBe(2)
})
