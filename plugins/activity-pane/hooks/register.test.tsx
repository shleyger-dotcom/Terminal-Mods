import { expect, test } from 'claude-code/testing'

import type { Task } from '../types'
import { duration, endedByNotice, inBand, isVisible, tailLines } from './register'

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

test('inBand keeps a finished task 5 seconds, then hides it', () => {
  const done = task({ state: 'done', endedAt: 6000 })
  expect(inBand(task(), 4000)).toBe(true)
  expect(inBand(task(), 2000)).toBe(false)
  expect(inBand(done, 10_999)).toBe(true)
  expect(inBand(done, 11_000)).toBe(false)
})

test('the band above the prompt shows a long task and its last line', async ($, on) => {
  let clock = 0
  on('clock.now', () => ({ value: clock }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('tool.call', { tool: 'Bash' }, (_, e) => {
    clock += 4000
    return { result: { stdout: 'line 1\nlast line', stderr: '', interrupted: false } }
  })

  await $.tool.call({ tool: 'Bash', command: 'npm test' })

  const ui = await $.ui.mount({
    plugin: 'activity-pane',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: {
      hasSurvey: false,
      isCollapsed: false,
      isWorking: true,
      maxRows: 5,
      bodyColumns: 100,
      scroll: { offset: 0, bodyRows: 5 },
      view: {},
    },
  })
  expect((await ui.find({ type: 'Text', text: /^npm test$/ }))?.text).toBe('npm test')
  expect((await ui.find({ type: 'Text', text: /last line/ }))?.text).toBe('› last line')
  await ui.unmount()
})

const PANE = {
  plugin: 'activity-pane',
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
