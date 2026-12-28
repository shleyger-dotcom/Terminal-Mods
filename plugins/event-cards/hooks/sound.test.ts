import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

const RAN = { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false }
const END = { answer: '', durationMs: 1, turnId: 't1' }

// Starts a session and returns the list of sounds played: one entry for each player process
async function open($: Engine, on: On, isInteractive = true, result = RAN): Promise<string[]> {
  const played: string[] = []
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('session.state', (_, e) => ({ status: e.status }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('process.run', (_, e) => {
    played.push(e.argv.join(' '))
    return { value: result }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive })
  return played
}

const start = ($: Engine, agentId?: string) => $.turn.start({ turnId: 't1', text: '', ...(agentId && { agentId }) })

test('a finished turn plays the done sound once', async ($, on) => {
  const played = await open($, on)
  await start($)
  await $.session.state({ status: 'busy' })
  await $.turn.complete({ ...END, reason: 'answer', isAborted: false })
  expect(played).toEqual([])
  await $.session.state({ status: 'idle' })
  await $.session.state({ status: 'idle' })
  expect(played.length).toBe(1)
  expect(played[0]).toMatch(/^C:\\Windows\\System32\\.*powershell\.exe .*\.claude\\sounds\\done".*Media\\notify\.wav/)
  expect(played[0]).not.toMatch(/wait\.wav/)
})

test('a turn whose end is heard after idle plays the sound once', async ($, on) => {
  const played = await open($, on)
  await $.session.state({ status: 'busy' })
  await start($)
  await $.session.state({ status: 'idle' })
  expect(played).toEqual([])
  await $.turn.complete({ ...END, reason: 'answer', isAborted: false })
  expect(played.length).toBe(1)
  await $.session.state({ status: 'idle' })
  expect(played.length).toBe(1)
})

test('an interrupted turn whose end is heard after idle is silent', async ($, on) => {
  const played = await open($, on)
  await $.session.state({ status: 'busy' })
  await start($)
  await $.session.state({ status: 'idle' })
  await $.turn.complete({ ...END, reason: 'aborted', isAborted: true })
  await $.session.state({ status: 'busy' })
  expect(played).toEqual([])
})

test('a turn that leaves a background agent running plays the sound when the agent ends', async ($, on) => {
  const played = await open($, on)
  await $.session.state({ status: 'busy' })
  await start($)
  await $.turn.complete({ ...END, reason: 'answer', isAborted: false })
  expect(played).toEqual([])
  await $.session.state({ status: 'idle' })
  expect(played.length).toBe(1)
})

test('a turn that an error or a refusal ended plays the error sound', async ($, on) => {
  const played = await open($, on)
  for (const end of [{ reason: 'error' }, { reason: 'refusal', refusal: { category: null, explanation: null } }] as const) {
    await start($)
    await $.session.state({ status: 'busy' })
    await $.turn.complete({ ...END, ...end, isAborted: false })
    await $.session.state({ status: 'idle' })
  }
  expect(played.length).toBe(2)
  for (const command of played) expect(command).toMatch(/\.claude\\sounds\\error".*Media\\Windows Critical Stop\.wav/)
})

test('a good turn after a failed one plays the done sound', async ($, on) => {
  const played = await open($, on)
  for (const reason of ['error', 'answer'] as const) {
    await start($)
    await $.session.state({ status: 'busy' })
    await $.turn.complete({ ...END, reason, isAborted: false })
    await $.session.state({ status: 'idle' })
  }
  expect(played.length).toBe(2)
  expect(played[1]).toMatch(/sounds\\done"/)
})

test('a turn the person interrupted is silent', async ($, on) => {
  const played = await open($, on)
  await start($)
  await $.turn.complete({ ...END, reason: 'aborted', isAborted: true })
  await $.session.state({ status: 'idle' })
  expect(played).toEqual([])
})

test('a permission prompt and a question during a turn play the action sound', async ($, on) => {
  const played = await open($, on)
  await start($)
  for (const waitingFor of ['permission prompt', 'input needed'] as const)
    await $.session.state({ status: 'waiting', waitingFor })
  expect(played.length).toBe(2)
  for (const command of played) expect(command).toMatch(/\.claude\\sounds\\action".*sounds\\wait\.wav".*Media\\chimes\.wav/)
})

test('a dialog the person opened during a turn is silent, the end of that turn is not', async ($, on) => {
  const played = await open($, on)
  await start($)
  await $.session.state({ status: 'busy' })
  await $.session.state({ status: 'waiting', waitingFor: 'dialog open' })
  await $.turn.complete({ ...END, reason: 'answer', isAborted: false })
  expect(played).toEqual([])
  await $.session.state({ status: 'idle' })
  expect(played.length).toBe(1)
})

test('a dialog the person opened between turns is silent, a background agent asking is not', async ($, on) => {
  const played = await open($, on)
  await $.session.state({ status: 'waiting', waitingFor: 'dialog open' })
  await $.session.state({ status: 'idle' })
  expect(played).toEqual([])
  await $.session.state({ status: 'waiting', waitingFor: 'permission prompt' })
  expect(played.length).toBe(1)
})

test('the end of a subagent is silent', async ($, on) => {
  const played = await open($, on)
  await start($)
  await start($, 'a1')
  await $.turn.complete({ ...END, agentId: 'a1', reason: 'answer', isAborted: false })
  await $.session.state({ status: 'busy' })
  expect(played).toEqual([])
})

test('/sound turns the sound off and on', async ($, on) => {
  const played = await open($, on)
  const sound = () => $.command.run({ command: 'sound', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })
  expect((await sound()).text).toBe('звук выключен')
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' })
  expect(played).toEqual([])
  expect((await sound()).text).toBe('звук включён')
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' })
  expect(played.length).toBe(1)
})

test('a headless session is silent', async ($, on) => {
  const played = await open($, on, false)
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' })
  expect(played).toEqual([])
})

test('a player that fails leaves its exit code and error in the debug log', async ($, on) => {
  const logged: string[] = []
  on('ui.log', (_, e) => {
    logged.push(e.text)
    return { value: undefined }
  })
  await open($, on, true, { ...RAN, exitCode: 1, stderr: 'no sound file\r\nAt line:1' })
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' })
  await $.session.state({ status: 'busy' }) // the hook does not wait for the player: let it finish
  expect(logged).toEqual(['sound failed: exit code 1: no sound file'])
})

test('a player that works logs nothing', async ($, on) => {
  const logged: string[] = []
  on('ui.log', (_, e) => {
    logged.push(e.text)
    return { value: undefined }
  })
  const played = await open($, on)
  await $.session.state({ status: 'waiting', waitingFor: 'input needed' })
  expect(played.length).toBe(1)
  await $.session.state({ status: 'busy' }) // the hook does not wait for the player: let it finish
  expect(logged).toEqual([])
})
