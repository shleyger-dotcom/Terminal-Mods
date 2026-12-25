// The engine sets right-to-left rows flush right through Text's `dir`, but Markdown takes no
// `dir`: so a reply is split, Hebrew lines drawn as `dir="rtl"` Text, each fenced code block
// as a block of its own (drawn in a blue frame), and tables and lines with no Hebrew left to
// the engine's own Markdown.
// shortcut: inline markdown on a Hebrew line is reduced to bold, code and link text (italics
// keep their stars). Upgrade if replies lean on richer formatting inside Hebrew lines.

const RTL_CHAR = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u
const FENCE = /^\s*(```|~~~)/
const TABLE_ROW = /^\s*\|/
const HEADING = /^\s{0,3}#{1,6}\s+/
const BULLET = /^(\s*)[-*+]\s+/
const QUOTE = /^\s*>\s?/
const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/
const LINK = /^\[([^\]]+)\]\([^)]+\)$/

export const hasRtl = (text: string): boolean => RTL_CHAR.test(text)

export const hasCode = (text: string): boolean => text.split('\n').some(line => FENCE.test(line))

export type Block =
  | { kind: 'markdown'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'rtl'; text: string; isHeading: boolean }
  | { kind: 'blank' }

export type Segment = { text: string; style?: 'bold' | 'code' }

function rtlBlock(line: string): Block {
  const text = line.replace(HEADING, '').replace(BULLET, '$1• ').replace(QUOTE, '│ ')
  return { kind: 'rtl', text, isHeading: HEADING.test(line) }
}

// Consecutive lines for the engine's Markdown stay one block, so a list or a fence keeps its shape.
function appendMarkdown(blocks: readonly Block[], line: string): Block[] {
  const last = blocks[blocks.length - 1]
  return last?.kind === 'markdown'
    ? [...blocks.slice(0, -1), { kind: 'markdown', text: `${last.text}\n${line}` }]
    : [...blocks, { kind: 'markdown', text: line }]
}

// The lines of an open fence, its closing line included, join the code block it opened.
function appendCode(blocks: readonly Block[], line: string): Block[] {
  const last = blocks[blocks.length - 1]
  return last?.kind === 'code'
    ? [...blocks.slice(0, -1), { kind: 'code', text: `${last.text}\n${line}` }]
    : [...blocks, { kind: 'code', text: line }]
}

/** A markdown reply as the blocks it is drawn in, top to bottom. */
export function splitReply(markdown: string): Block[] {
  type Walk = { blocks: Block[]; inFence: boolean }
  const walked = markdown.split('\n').reduce<Walk>(
    ({ blocks, inFence }, line) => {
      if (FENCE.test(line)) {
        return inFence
          ? { blocks: appendCode(blocks, line), inFence: false }
          : { blocks: [...blocks, { kind: 'code', text: line }], inFence: true }
      }
      if (inFence) return { blocks: appendCode(blocks, line), inFence }
      if (TABLE_ROW.test(line)) return { blocks: appendMarkdown(blocks, line), inFence }
      if (line.trim() === '') return { blocks: [...blocks, { kind: 'blank' }], inFence }
      if (hasRtl(line)) return { blocks: [...blocks, rtlBlock(line)], inFence }
      return { blocks: appendMarkdown(blocks, line), inFence }
    },
    { blocks: [], inFence: false },
  )
  return walked.blocks
}

/** One line's inline markdown as styled runs. */
export function inline(text: string): Segment[] {
  return text
    .split(INLINE)
    .filter(part => part !== '')
    .map((part): Segment => {
      if (part.length > 4 && part.startsWith('**') && part.endsWith('**')) return { text: part.slice(2, -2), style: 'bold' }
      if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) return { text: part.slice(1, -1), style: 'code' }
      return { text: LINK.exec(part)?.[1] ?? part }
    })
}
