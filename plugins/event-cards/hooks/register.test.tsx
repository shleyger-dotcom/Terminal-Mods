import { expect, test } from 'claude-code/testing'

import { cardFor, countChanges, segments, usageCard, type Call } from './cards'

const call = (over: Partial<Call> = {}): Call => ({
  tool: 'Bash',
  input: { command: 'ls' },
  output: { stdout: '', stderr: '', interrupted: false },
  isRunning: false,
  isErrored: false,
  isInterrupted: false,
  ...over,
})

const bash = (command: string, over: Partial<Call> = {}) => cardFor(call({ input: { command }, ...over }))

test('segments drops quoted text, here-documents and comments', () => {
  expect(segments('echo "rm -rf x" && ls # git push')).toEqual(['echo _', 'ls'])
  expect(segments("cat <<'EOF'\nrm a\nEOF\npwd")).toEqual(['cat _', 'pwd'])
  expect(segments("git commit -m @'\ngit push\n'@")).toEqual(['git commit -m _'])
  expect(segments('CI=1 sudo  rm a')).toEqual(['rm a'])
  expect(segments('')).toEqual([])
})

test('an edit is blue with its line counts; a failed, staged or running one has no card', () => {
  const edit = (over: Partial<Call>) =>
    cardFor(
      call({
        tool: 'Edit',
        input: { file_path: 'D:\\a b\\register.tsx' },
        output: { structuredPatch: [{ lines: [' a', '+b', '+c', '-d'] }] },
        ...over,
      }),
    )
  expect(edit({})).toEqual({ color: 'blue', title: '~ ПРАВКА', lines: ['register.tsx   +2 −1'] })
  expect(edit({ isErrored: true })).toBe(null)
  expect(edit({ isRunning: true })).toBe(null)
  expect(edit({ output: { staged: true } })).toBe(null)
  expect(edit({ input: {} })).toBe(null)
})

test('a new file counts its lines, an empty one counts zero', () => {
  const write = (content: string) =>
    cardFor(call({ tool: 'Write', input: { file_path: '/x/a.md' }, output: { type: 'create', content } }))?.lines
  expect(write('one\ntwo\n')).toEqual(['a.md   +2'])
  expect(write('')).toEqual(['a.md   +0'])
  expect(countChanges(undefined)).toEqual({ added: 0, removed: 0 })
})

test('a failed command is red, with the first two lines of the error', () => {
  expect(bash('npm run build', { isErrored: true, output: 'Exit code 1\n\nerror TS2322\nmore' })).toEqual({
    color: 'red',
    title: '✗ ОШИБКА',
    lines: ['Exit code 1', 'error TS2322'],
  })
  expect(bash('uv run pytest', { isErrored: true, output: '' })).toEqual({
    color: 'red',
    title: '✗ ТЕСТЫ УПАЛИ',
    lines: ['uv run pytest'],
  })
})

test('delete, push and reset are magenta; the same words in quotes are not', () => {
  for (const command of ['rm -rf dist', 'git push origin main', 'cd x; git reset --hard', 'Remove-Item a -Recurse'])
    expect(bash(command)?.color).toBe('magenta')
  expect(bash('grep "git push" README.md')).toBe(null)
  expect(bash('npm run rmrf')).toBe(null)
})

test('passed tests and a commit are green', () => {
  expect(bash('claude plugin test plugins/event-cards')?.title).toBe('✓ ТЕСТЫ ПРОШЛИ')
  expect(bash('git add a && git commit -m x', { output: { gitOperation: { commit: { sha: 'abcdef123456' } } } })).toEqual({
    color: 'green',
    title: '✓ КОММИТ',
    lines: ['abcdef1'],
  })
})

test('quiet commands, background and interrupted calls have no card', () => {
  expect(bash('git status')).toBe(null)
  expect(bash('npm test', { output: { backgroundTaskId: 'b1' } })).toBe(null)
  expect(bash('rm a', { isInterrupted: true })).toBe(null)
  expect(cardFor(call({ tool: 'Read' }))).toBe(null)
})

test('usage warns from 60% context and 90% of a limit', () => {
  expect(usageCard({ context: { percent: 59.9 }, rateLimits: [] })).toBe(null)
  expect(usageCard({ rateLimits: [] })).toBe(null)
  expect(
    usageCard({ context: { percent: 60 }, rateLimits: [{ kind: 'seven_day', percentUsed: 91.4 }] })?.lines,
  ).toEqual(['ctx 60% — контекст заполняется', '7d 91% — лимит почти исчерпан'])
})

test('the card is drawn under the tool row, on every surface', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({
      plugin: 'event-cards',
      component: 'ToolUse',
      surface,
      requestId: 't1',
      props: { tool_use_id: 't1', ...call({ input: { command: 'git push' } }) },
    })
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe('engine')
    expect((await ui.find({ type: 'Text', text: /PUSH/ }))?.text).toBe('! УДАЛЕНИЕ / PUSH / RESET')
    await ui.unmount()
  }
})

test('a folded group keeps its line and shows a card for each important call in it', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const mount = (calls: Call[]) =>
    $.ui.mount({
      plugin: 'event-cards',
      component: 'ToolGroup',
      surface: 'terminal',
      requestId: 'g1',
      props: { calls, isActive: false, isExpanded: false },
    })

  const loud = await mount([
    call(),
    call({ input: { command: 'git push' } }),
    call({ isErrored: true, output: 'Exit code 2' }),
  ])
  expect((await loud.findAll({ type: 'Text' })).map(found => found.text)).toEqual([
    'engine',
    '! УДАЛЕНИЕ / PUSH / RESET',
    'git push',
    '✗ ОШИБКА',
    'Exit code 2',
  ])
  await loud.unmount()

  for (const calls of [[], [call()]]) {
    const quiet = await mount(calls)
    expect((await quiet.findAll({ type: 'Text' })).map(found => found.text)).toEqual(['engine'])
    await quiet.unmount()
  }
})

test('the warning stands above the prompt only when usage is high', async ($, on) => {
  let percent = 10
  on('session.usage', () => ({ value: { startedAt: 0, context: { percent, window: 200000 }, rateLimits: [] } }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const mount = () =>
    $.ui.mount({
      plugin: 'event-cards',
      component: 'AbovePrompt',
      surface: 'terminal',
      requestId: 'band',
      props: {
        hasSurvey: false,
        isCollapsed: false,
        isFocused: false,
        isWorking: false,
        maxRows: 10,
        bodyColumns: 80,
        scroll: { offset: 0, bodyRows: 10 },
        view: {},
      },
    })

  const quiet = await mount()
  expect((await quiet.find({ type: 'Text' }))?.text).toBe('engine')
  await quiet.unmount()

  percent = 75
  const loud = await mount()
  expect((await loud.find({ type: 'Text', text: /ctx/ }))?.text).toBe('ctx 75% — контекст заполняется')
  await loud.unmount()
})
