import { expect, test } from 'claude-code/testing'

const HINT = {
  plugin: 'model-effort',
  component: 'PromptHint',
  surface: 'terminal',
  props: { isDraft: false, isWorking: false, hint: '' },
} as const

for (const [isCollapsed, label] of [[false, 'compact'], [true, 'expand']] as const)
  test(`the panel draws its ${label} button`, async ($, on) => {
    on('state.get', (_, e) => ({ value: { value: e.key === 'collapsed' ? isCollapsed : null, version: 1 } }))
    on('session.model', () => ({ value: 'claude-opus-5-6' }))
    on('session.usage', () => ({ deny: 'no usage' }))
    on('session.repo', () => ({ value: null }))
    on('clock.now', () => ({ value: 0 }))
    on('process.run', () => ({ value: { exitCode: 1, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('ui.render', ($, e) => {
      const { Text } = $.ui.resolve(e)
      return <Text>engine</Text>
    })

    const ui = await $.ui.mount(HINT)
    expect((await ui.find({ type: 'Text', text: label }))?.text).toBe(label)
    const d = new Date(0)
    const clockText = [d.getHours(), d.getMinutes()].map(n => String(n).padStart(2, '0')).join(':')
    expect(await ui.find({ type: 'Text', text: clockText })).toBe(undefined)
    await ui.unmount()
  })

test('the down button moves the model list by one row', async ($, on) => {
  on('session.model', () => ({ value: 'claude-fable-5-2' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: null }))
  on('clock.now', () => ({ value: 0 }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

  const ui = await $.ui.mount(HINT)
  const shows = async (text: string) => (await ui.find({ type: 'Text', text })) !== undefined
  expect(await shows('Opus 5.6')).toBe(true)
  expect(await shows('Opus 5.5')).toBe(false)
  await ui.press({ key: 'models-down' })
  expect(await shows('Opus 5.6')).toBe(false)
  expect(await shows('Opus 5.5')).toBe(true)
  await ui.press({ key: 'models-up' })
  expect(await shows('Opus 5.6')).toBe(true)
  await ui.unmount()
})

test('the boxes wrap to the next line, so a narrow window does not cut the arrows', async ($, on) => {
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: null }))
  on('clock.now', () => ({ value: 0 }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })

  const ui = await $.ui.mount(HINT)
  const rows = (await ui.findAll({ type: 'Box' })).filter(box => box.props.flexWrap === 'wrap')
  // The boxes first, then the actions box as a full-width row below them
  expect(rows).toHaveLength(2)
  expect(rows[1]?.props.borderColor).toBe('yellow')
  expect(rows[1]?.props.width).toBe('100%')
  expect(rows[1]?.props.flexDirection).toBe(undefined)
  await ui.unmount()
})

// The engine in memory for the ctx row; percent() is what $.session.usage() reports
function usageEngine(on: any, percent: () => number | undefined) {
  const redraws: string[] = []
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ value: { context: { window: 1000000, percent: percent() }, rateLimits: [] } }))
  on('session.repo', () => ({ value: null }))
  on('clock.now', () => ({ value: 0 }))
  on('ui.invalidate', (_: any, e: any) => {
    redraws.push(e.event)
    return { value: undefined }
  })
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  on('turn.step', async function* (_: any, e: any) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use', usage: null }
  })
  return redraws
}

async function step($: any, agentId?: string) {
  const input = { turnId: 't1', index: 0, model: 'claude-opus-5-6', messageCount: 1 }
  for await (const _ of $.turn.step(agentId ? { ...input, agentId } : input));
}

test('no context percent: the ctx row shows --%, not 0%', async ($, on) => {
  usageEngine(on, () => undefined)
  const ui = await $.ui.mount(HINT)
  expect((await ui.find({ type: 'Text', text: 'ctx --%' }))?.text).toBe('ctx --%')
  expect(await ui.find({ type: 'Text', text: ' 0%' })).toBe(undefined)
  await ui.unmount()
})

test('a real 0% stays 0%', async ($, on) => {
  usageEngine(on, () => 0)
  const ui = await $.ui.mount(HINT)
  expect((await ui.find({ type: 'Text', text: ' 0%' }))?.text).toBe(' 0%')
  await ui.unmount()
})

test('a main-loop request asks for a redraw, a subagent request does not', async ($, on) => {
  const redraws = usageEngine(on, () => 30)
  await step($, 'a1')
  expect(redraws).toHaveLength(0)
  await step($)
  expect(redraws).toEqual(['ui.render'])
})
