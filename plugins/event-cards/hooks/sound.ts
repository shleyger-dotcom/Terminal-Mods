import type { EngineInterface, Register } from 'claude-code'

const SOUND_KEY = 'sound' // in $.store: the choice outlives the session
// The person's own sound, or else the Windows one. Neither is copied here: they belong to others.
// $.audio.play is silent in a Windows terminal, so PowerShell plays the file
// The full path: a program with the same name in a PATH folder must not run instead
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const PLAY = [POWERSHELL, '-NoProfile', '-Command', [
  'try { (New-Object System.Media.SoundPlayer "$env:USERPROFILE\\.claude\\sounds\\wait.wav").PlaySync() }',
  'catch { (New-Object System.Media.SoundPlayer "$env:windir\\Media\\notify.wav").PlaySync() }', // no file, or not a PCM WAV
].join(' ')]

const isSoundOn = async ($: EngineInterface): Promise<boolean> => (await $.store.get(SOUND_KEY)) !== false

async function ring($: EngineInterface): Promise<void> {
  try {
    if (!(await isSoundOn($))) return
    const r = await $.process.run(PLAY, { timeoutMs: 10000 })
    if (r.exitCode !== 0) throw new Error(`exit code ${r.exitCode}: ${r.stderr.trim().split(/\r?\n/)[0]}`)
  } catch (err: unknown) {
    $.ui.log(`sound failed: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' })
  }
}

export const registerSound: Register = on => {
  let isInteractive = false
  let isIdle = true
  let isEndUnheard = false // a turn ended by itself, and its sound is not played yet

  // Slower mods hear turn.complete first, so idle can come before it: both events ask this
  const isDone = (): boolean => {
    if (!isIdle || !isEndUnheard) return false
    isEndUnheard = false
    return isInteractive
  }

  on('session.start', async ($, e, next) => {
    isInteractive = e.isInteractive
    const r = await next(e)
    await $.command.register({ name: 'sound', description: 'Звук, когда Claude ждёт вас: включить или выключить' }).catch(() => undefined)
    return r
  })

  on('command.run', { command: 'sound' }, async $ => {
    const isOn = !(await isSoundOn($))
    await $.store.set(SOUND_KEY, isOn)
    return { text: isOn ? 'звук включён' : 'звук выключен' }
  })

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) isEndUnheard = false
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      isEndUnheard = !e.isAborted
      if (isDone()) void ring($)
    }
    return next(e)
  })

  on('session.state', ($, e, next) => {
    // 'dialog open' is a dialog that the person opened, such as /config
    const isAsking = e.status === 'waiting' && e.waitingFor !== 'dialog open'
    isIdle = e.status === 'idle'
    if ((isInteractive && isAsking) || isDone()) void ring($)
    return next(e)
  })
}
