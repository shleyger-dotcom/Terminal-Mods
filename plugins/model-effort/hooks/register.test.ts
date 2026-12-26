import { expect, test } from 'claude-code/testing'
import { branchChoices, clipToPrompt, currentModel, MODELS, parseBranches, parseWorktrees, stepEffort, windowStart } from './register'

test('a main-loop step names the effort to highlight', () => {
  expect(stepEffort({ effort: 'high' })).toBe('high')
  expect(stepEffort({ effort: 'high', agentId: 'a1' })).toBe(undefined)
  expect(stepEffort({ effort: 4000 })).toBe(undefined)
  expect(stepEffort({})).toBe(undefined)
})

test('clipboard text goes in as is', () => {
  expect(clipToPrompt({ kind: 'text', value: 'hello\nworld' })).toBe('hello\nworld')
  expect(clipToPrompt({ kind: 'text', value: '' })).toBe('')
})

test('an image or copied files become @-mentions, quoted when the path has a space', () => {
  expect(clipToPrompt({ kind: 'files', value: ['C:\\T\\paste-1.png'] })).toBe('@C:\\T\\paste-1.png ')
  expect(clipToPrompt({ kind: 'files', value: ['C:\\a b\\x.txt', 'D:\\y.pdf'] })).toBe('@"C:\\a b\\x.txt" @D:\\y.pdf ')
})

test('the list window follows the current row until a button moves it, and stays inside the list', () => {
  expect(windowStart(null, 0, 15, 5)).toBe(0)
  expect(windowStart(null, 8, 15, 5)).toBe(6)
  expect(windowStart(null, 14, 15, 5)).toBe(10)
  expect(windowStart(null, -1, 15, 5)).toBe(0)
  expect(windowStart(3, 14, 15, 5)).toBe(3)
  expect(windowStart(-1, 0, 15, 5)).toBe(0)
  expect(windowStart(99, 0, 15, 5)).toBe(10)
  expect(windowStart(2, 0, 3, 5)).toBe(0)
  expect(windowStart(null, -1, 0, 5)).toBe(0)
})

test('only the exact current model is highlighted, not its whole family', () => {
  const label = (current: string) => MODELS[currentModel(current)]?.label
  expect(label('claude-opus-5')).toBe('Opus 5')
  expect(label('claude-opus-5-6[1m]')).toBe('Opus 5.6')
  expect(label('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(label('Sonnet 5.6 (1M context)')).toBe('Sonnet 5.6')
  expect(label('opus')).toBe('Opus 5.6')
  expect(label('claude-opus-4-5')).toBe(undefined)
  expect(label('')).toBe(undefined)
})

test('git branch output becomes branches with their worktree; a detached HEAD is not one to switch to', () => {
  expect(parseBranches('*main\tD:/x\r\n dev\t\r\n')).toEqual([
    { name: 'main', isHead: true, tree: 'D:/x', isReal: true },
    { name: 'dev', isHead: false, tree: '', isReal: true },
  ])
  expect(parseBranches('*(HEAD detached at abc)\t\n')[0]?.isReal).toBe(false)
  expect(parseBranches('')).toEqual([])
})

test('branch buttons: the current one first, a detached HEAD left out, the rest counted', () => {
  const branches = parseBranches(' a\t\n b\t\n*c\t\n(HEAD detached at abc)\t\n')
  const { shown, more } = branchChoices(branches, 2)
  expect(shown.map(b => b.name)).toEqual(['c', 'a'])
  expect(more).toBe(1)
  expect(branchChoices([], 8)).toEqual({ shown: [], more: 0 })
})

test('git worktree output becomes checkouts; the deepest one holding the folder is current', () => {
  const out = 'worktree D:/x\r\nbranch refs/heads/main\r\n\r\nworktree D:/x/.wt\r\ndetached\r\n'
  expect(parseWorktrees(out, 'd:\\X\\.wt\\src')).toEqual([
    { path: 'D:/x', branch: 'main', isCurrent: false },
    { path: 'D:/x/.wt', branch: 'detached', isCurrent: true },
  ])
  expect(parseWorktrees(out, '').some(t => t.isCurrent)).toBe(false)
  expect(parseWorktrees('', 'D:/x')).toEqual([])
})
