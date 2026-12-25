// Pure rules: which event gets a card, its color and its text. No engine calls here.

export type Card = { color: 'blue' | 'green' | 'red' | 'magenta' | 'yellow'; title: string; lines: string[] }

/** The part of a ToolUse row's props that decides its card */
export type Call = {
  tool: string
  input: unknown
  output?: unknown
  isRunning: boolean
  isErrored: boolean
  isInterrupted: boolean
}

export type Usage = {
  context?: { percent?: number }
  rateLimits: readonly { kind: string; percentUsed: number }[]
}

const CTX_WARN = 60
const LIMIT_WARN = 90
const LINE_WIDTH = 60

// shortcut: commands are recognised by their first words, so `xargs rm`, `find -delete` or a script
// that deletes get no card, and `npm test | tail` hides a failed test; upgrade to a real shell parser
const DANGER = /^(rm|rmdir|rd|del|ri|Remove-Item|git( -C \S+)? (push|reset|clean|rm|branch -D))( |$)/i
const TEST =
  /^((npm|pnpm|yarn|bun)( run)? test|(uv run )?(python3? -m )?(pytest|unittest)|(npx )?(jest|vitest)|(cargo|go|dotnet) test|node --test|claude plugin test)( |:|$)/i
const COMMIT = /^git( -C \S+)? commit( |$)/i

// Event input and stored results reach a mod untyped: narrow them instead of casting
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

const cut = (line: string): string => (line.length > LINE_WIDTH ? `${line.slice(0, LINE_WIDTH - 1)}…` : line)

const fileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

// The commands of a shell line, without quoted text, here-documents and comments:
// `echo "rm -rf"` must not look like a delete
export function segments(command: string): string[] {
  return command
    .replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, '_')
    .replace(/<<-?\s*(['"]?)(\w+)\1[\s\S]*?\n\s*\2\b/g, '_')
    .replace(/"(?:\\[\s\S]|[^"\\])*"|'[^']*'/g, '_')
    .replace(/(^|\s)#.*$/gm, '')
    .split(/&&|\|\||[;|\r\n]/)
    .map(part => part.trim().replace(/^(\w+=\S* +|sudo +)+/, '').replace(/\s+/g, ' '))
    .filter(part => part !== '')
}

// Added and removed lines of an Edit or Write patch
export function countChanges(patch: unknown): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const hunk of Array.isArray(patch) ? patch : []) {
    const lines = record(hunk).lines
    for (const line of Array.isArray(lines) ? lines : []) {
      if (text(line).startsWith('+')) added += 1
      else if (text(line).startsWith('-')) removed += 1
    }
  }
  return { added, removed }
}

function fileCard(call: Call): Card | null {
  // A failed edit changed nothing, and Claude retries it: not an event
  if (call.isErrored) return null
  const input = record(call.input)
  const output = record(call.output)
  if (output.staged === true || text(output.error) !== '') return null
  const path = text(input.file_path) || text(input.notebook_path)
  if (path === '') return null

  if (call.tool === 'Write' && output.type === 'create') {
    const lines = text(output.content).replace(/\n$/, '')
    const count = lines === '' ? 0 : lines.split('\n').length
    return { color: 'blue', title: '✎ НОВЫЙ ФАЙЛ', lines: [cut(`${fileName(path)}   +${count}`)] }
  }
  const { added, removed } = countChanges(output.structuredPatch)
  const counts = added + removed === 0 ? '' : `   +${added} −${removed}`
  return { color: 'blue', title: '✎ ПРАВКА', lines: [cut(`${fileName(path)}${counts}`)] }
}

function shellCard(call: Call): Card | null {
  const command = text(record(call.input).command)
  const parts = segments(command)
  const isTest = parts.some(part => TEST.test(part))

  if (call.isErrored) {
    const why = text(call.output)
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(line => line !== '')
      .slice(0, 2)
    return {
      color: 'red',
      title: isTest ? '✗ ТЕСТЫ УПАЛИ' : '✗ ОШИБКА',
      lines: (why.length > 0 ? why : [command]).map(cut),
    }
  }

  const output = record(call.output)
  // Moved to the background or stopped: the command has no result yet
  if (text(output.backgroundTaskId) !== '' || output.interrupted === true) return null

  const git = record(output.gitOperation)
  const shown = cut(command.replace(/\s+/g, ' ').trim())
  if (git.push !== undefined || parts.some(part => DANGER.test(part)))
    return { color: 'magenta', title: '⚠ УДАЛЕНИЕ / PUSH / RESET', lines: [shown] }
  if (isTest) return { color: 'green', title: '✓ ТЕСТЫ ПРОШЛИ', lines: [shown] }
  const sha = text(record(git.commit).sha)
  if (sha !== '' || parts.some(part => COMMIT.test(part)))
    return { color: 'green', title: '✓ КОММИТ', lines: [sha === '' ? shown : sha.slice(0, 7)] }
  return null
}

export function cardFor(call: Call): Card | null {
  if (call.isRunning || call.isInterrupted) return null
  if (call.tool === 'Edit' || call.tool === 'Write' || call.tool === 'NotebookEdit') return fileCard(call)
  if (call.tool === 'Bash' || call.tool === 'PowerShell') return shellCard(call)
  return null
}

// The context window and the usage limits have no tool row: they are warned about above the prompt
export function usageCard(usage: Usage): Card | null {
  const lines: string[] = []
  const ctx = usage.context?.percent
  if (ctx !== undefined && ctx >= CTX_WARN) lines.push(`ctx ${Math.round(ctx)}% — контекст заполняется`)
  for (const [kind, name] of [['five_hour', '5h'], ['seven_day', '7d']] as const) {
    const used = usage.rateLimits.find(limit => limit.kind === kind)?.percentUsed
    if (used !== undefined && used >= LIMIT_WARN) lines.push(`${name} ${Math.round(used)}% — лимит почти исчерпан`)
  }
  return lines.length === 0 ? null : { color: 'yellow', title: '⚠ ВНИМАНИЕ', lines }
}
