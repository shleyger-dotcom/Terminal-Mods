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
  const rows = await ui.findAll({ type: 'Box' })
  expect(rows.filter(box => box.props.flexWrap === 'wrap')).toHaveLength(1)
  await ui.unmount()
})
