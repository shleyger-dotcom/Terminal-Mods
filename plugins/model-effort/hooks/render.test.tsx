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

// A repository with the current branch, a free one, and one checked out in another worktree
function branchEngine(on: any, draft = '', exitCode = 0, status = '', filters = '') {
  const seen = { git: [] as string[][], entered: [] as string[], filled: [] as string[], toasts: [] as string[] }
  const list = '*main\tD:/x\n dev\t\n fix\tD:/x-fix\n'
  on('session.model', () => ({ value: 'claude-opus-5-6' }))
  on('session.usage', () => ({ deny: 'no usage' }))
  on('session.repo', () => ({ value: { root: 'D:/x', remote: null, internal: false, name: 'x' } }))
  on('clock.now', () => ({ value: 0 }))
  on('process.run', (_: any, e: any) => {
    seen.git.push([...e.argv])
    const isList = e.argv[1] === 'branch'
    // git config exits 1 when nothing matches
    if (e.argv[1] === 'config')
      return { value: { exitCode: filters ? 0 : 1, stdout: filters, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
    const isStatus = e.argv.includes('status')
    return { value: { exitCode: isList ? 0 : exitCode, stdout: isList ? list : isStatus ? status : '', stderr: isList ? '' : 'fatal: refused\nmore', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('tool.call', { tool: 'EnterWorktree' }, (_: any, e: any) => {
    seen.entered.push(e.path)
    return { result: { worktreePath: e.path, message: 'ok' } }
  })
  on('prompt.read', () => ({ value: { text: draft, cursor: draft.length } }))
  on('prompt.fill', (_: any, e: any) => {
    seen.filled.push(e.text)
    return { isFilled: true }
  })
  on('ui.toast', (_: any, e: any) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.render', ($: any, e: any) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return seen
}

const switches = (git: string[][]) => git.filter(argv => argv[1] === 'switch')
const settled = () => new Promise(resolve => setTimeout(resolve, 20))

test('a press on a free branch runs git switch', async ($, on) => {
  const seen = branchEngine(on)
  const ui = await $.ui.mount(HINT)
  await ui.press({ key: 'branch-dev' })
  await settled()
  expect(switches(seen.git)).toEqual([['git', 'switch', 'dev']])
  expect(seen.entered).toEqual([])
  await ui.unmount()
})

test('a branch held by another worktree moves the session there instead', async ($, on) => {
  const seen = branchEngine(on)
  const ui = await $.ui.mount(HINT)
  expect((await ui.find({ type: 'Text', text: /fix ⧉/ }))?.text).toBe('fix ⧉')
  await ui.press({ key: 'branch-fix' })
  await ui.press({ key: 'tree-D:/x-fix' })
  await settled()
  expect(seen.entered).toEqual(['D:/x-fix', 'D:/x-fix'])
  expect(switches(seen.git)).toEqual([])
  await ui.unmount()
})

test('a refused switch shows the first line of the git error', async ($, on) => {
  const seen = branchEngine(on, '', 128)
  const ui = await $.ui.mount(HINT)
  await ui.press({ key: 'branch-dev' })
  await settled()
  expect(seen.toasts).toEqual(['switch dev: fatal: refused'])
  await ui.unmount()
})

test('+ new branch types the command into an empty prompt', async ($, on) => {
  const seen = branchEngine(on)
  const ui = await $.ui.mount(HINT)
  await ui.press({ key: 'new-branch' })
  await settled()
  expect(seen.filled).toEqual(['/new-branch '])
  await ui.unmount()
})

test('+ new branch keeps a draft the person is writing', async ($, on) => {
  const seen = branchEngine(on, 'half a question')
  const ui = await $.ui.mount(HINT)
  await ui.press({ key: 'new-branch' })
  await settled()
  expect(seen.filled).toEqual([])
  expect(seen.toasts).toHaveLength(1)
  await ui.unmount()
})

test('/new-branch creates the branch, and does nothing without a name', async ($, on) => {
  const seen = branchEngine(on)
  const run = (args: string) => $.command.run({ command: 'new-branch', args })
  expect((await run('  ')).text).toBe('usage: /new-branch <name>')
  expect(switches(seen.git)).toEqual([])
  expect((await run('topic')).text).toBe('on new branch topic')
  expect(switches(seen.git)).toEqual([['git', 'switch', '-c', 'topic']])
})

for (const [name, status, exitCode, badge] of [
  ['changed files show their count', ' M a.ts\n?? b.ts\n', 0, ' ●2'],
  ['a clean tree shows no count', '', 0, undefined],
  ['a failed git status shows no count', ' M a.ts\n', 128, undefined],
] as const)
  test(`branches title: ${name}`, async ($, on) => {
    branchEngine(on, '', exitCode, status)
    const ui = await $.ui.mount(HINT)
    expect((await ui.find({ type: 'Text', text: /●/ }))?.text).toBe(badge)
    await ui.unmount()
  })

test('the context, compact and diff buttons run their command', async ($, on) => {
  const ran: string[] = []
  branchEngine(on)
  on('command.run', (_: any, e: any) => {
    ran.push(e.command)
    return {}
  })
  const ui = await $.ui.mount(HINT)
  for (const key of ['context', 'compact', 'diff']) await ui.press({ key })
  await settled()
  expect(ran).toEqual(['context', 'compact', 'diff'])
  await ui.unmount()
})

test('the unasked git status does not start a program named in the repository config', async ($, on) => {
  const seen = branchEngine(on)
  const ui = await $.ui.mount(HINT)
  const status = seen.git.find(argv => argv.includes('status'))
  expect(status).toContain('core.fsmonitor=false')
  expect(status).toContain('safe.bareRepository=explicit')
  await ui.unmount()
})

for (const [name, filters, runsStatus, badge] of [
  ['a filter from the repository stops the unasked status', 'local\tfilter.x.clean\n', false, ' ●?'],
  ['a filter from a worktree config stops it too', 'worktree\tfilter.x.process\n', false, ' ●?'],
  ['the global git-lfs filter does not', 'global\tfilter.lfs.clean\n', true, ' ●1'],
] as const)
  test(`branches title: ${name}`, async ($, on) => {
    const seen = branchEngine(on, '', 0, ' M a.ts\n', filters)
    const ui = await $.ui.mount(HINT)
    expect(seen.git.some(argv => argv.includes('status'))).toBe(runsStatus)
    expect((await ui.find({ type: 'Text', text: /●/ }))?.text).toBe(badge)
    await ui.unmount()
  })
