import { expect, test } from 'claude-code/testing'
import { clipToPrompt } from './register'

test('clipboard text goes in as is', () => {
  expect(clipToPrompt({ kind: 'text', value: 'hello\nworld' })).toBe('hello\nworld')
  expect(clipToPrompt({ kind: 'text', value: '' })).toBe('')
})

test('an image or copied files become @-mentions, quoted when the path has a space', () => {
  expect(clipToPrompt({ kind: 'files', value: ['C:\\T\\paste-1.png'] })).toBe('@C:\\T\\paste-1.png ')
  expect(clipToPrompt({ kind: 'files', value: ['C:\\a b\\x.txt', 'D:\\y.pdf'] })).toBe('@"C:\\a b\\x.txt" @D:\\y.pdf ')
})
