import { expect, test } from 'claude-code/testing'
import { clipToPrompt, stepEffort } from './register'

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
