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
    on('session.model', () => ({ value: 'claude-opus-5-5' }))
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
