import type { EngineInterface, Register } from 'claude-code'

const SOUND_KEY = 'sound' // in $.store: the choice outlives the session
// action: Claude waits for the person; done: a turn ended with an answer; error: an API error or a refusal ended it
type Group = 'action' | 'done' | 'error'

// The Windows sound of each group. No sound is copied here: they belong to others
const WINDOWS_SOUND: Record<Group, string> = {
  action: 'chimes.wav',
  done: 'notify.wav',
  error: 'Windows Critical Stop.wav',
}

// $.audio.play is silent in a Windows terminal, so PowerShell plays the file
// The full path: a program with the same name in a PATH folder must not run instead
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'

// Plays a random file from the person's folder of the group, or else the next file that can play
function playCommand(group: Group): string[] {
  const own = '$env:USERPROFILE\\.claude\\sounds'
  const files = [
    `@(Get-ChildItem -LiteralPath "${own}\\${group}" -Filter *.wav -ErrorAction SilentlyContinue | Get-Random | ForEach-Object FullName)`,
    ...(group === 'action' ? [`"${own}\\wait.wav"`] : []), // the only own sound before the groups
    `"$env:windir\\Media\\${WINDOWS_SOUND[group]}"`,
  ].join(' + ')
  return [POWERSHELL, '-NoProfile', '-Command', [
    `foreach ($file in ${files}) {`,
    'try { (New-Object System.Media.SoundPlayer $file).PlaySync(); exit 0 }',
    'catch { $failure = $_ } }', // no file, or not a PCM WAV
    'throw $failure',
  ].join(' ')]
}

const isSoundOn = async ($: EngineInterface): Promise<boolean> => (await $.store.get(SOUND_KEY)) !== false

async function ring($: EngineInterface, group: Group): Promise<void> {
  try {
    if (!(await isSoundOn($))) return
    const r = await $.process.run(playCommand(group), { timeoutMs: 10000 })
    if (r.exitCode !== 0) throw new Error(`exit code ${r.exitCode}: ${r.stderr.trim().split(/\r?\n/)[0]}`)
  } catch (err: unknown) {
    $.ui.log(`sound failed: ${err instanceof Error ? err.message : String(err)}`, { to: 'debug' })
  }
}

export const registerSound: Register = on => {
  let isInteractive = false
  let isIdle = true
  let unheardEnd: Group | null = null // a turn ended by itself, and its sound is not played yet

  // Slower mods hear turn.complete first, so idle can come before it: both events ask this
  const takeEnd = (): Group | null => {
    if (!isIdle) return null
    const end = unheardEnd
    unheardEnd = null
    return isInteractive ? end : null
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
    if (e.agentId === undefined) unheardEnd = null
    return next(e)
  })

  on('turn.complete', ($, e, next) => {
    if (e.agentId === undefined) {
      unheardEnd = e.isAborted ? null : e.reason === 'answer' ? 'done' : 'error'
      const end = takeEnd()
      if (end !== null) void ring($, end)
    }
    return next(e)
  })

  on('session.state', ($, e, next) => {
    // 'dialog open' is a dialog that the person opened, such as /config
    const isAsking = e.status === 'waiting' && e.waitingFor !== 'dialog open'
    isIdle = e.status === 'idle'
    const group = isInteractive && isAsking ? 'action' : takeEnd()
    if (group !== null) void ring($, group)
    return next(e)
  })
}
