// Split view: code and commands in the left column, the text about them in the right, and text
// framed in the same color as the code or the commands it explains.
import type { Pairs } from '../types'
import type { Block } from './rtl'

// The frame colors, picked by a hash so the same text always gets the same one.
const PALETTE = ['magenta', 'yellow', 'green', 'cyan', 'blue', '#f97316'] as const

const MAX_PAIRS = 300

const hashOf = (text: string): number => [...text].reduce((h, ch) => (h * 31 + (ch.codePointAt(0) ?? 0)) | 0, 7)

export const colorOf = (text: string): string => PALETTE[Math.abs(hashOf(text)) % PALETTE.length] ?? 'magenta'

// A short key in place of a reply's text. The `h` keeps keys out of integer-key ordering, so the
// oldest come first, and away from Object.prototype's names.
export const keyOf = (text: string): string => `h${hashOf(text)}`

const newest = (map: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(map).slice(-MAX_PAIRS))

/** One row of a split reply: prose on the right, the code block it leads into on the left. */
export type Pair = { prose: Block[]; code: Extract<Block, { kind: 'code' }> | null }

/** A reply's blocks as rows: the prose before each code block beside it, trailing prose alone. */
export function pairBlocks(blocks: readonly Block[]): Pair[] {
  const walked = blocks.reduce<{ pairs: Pair[]; prose: Block[] }>(
    ({ pairs, prose }, block) =>
      block.kind === 'code' ? { pairs: [...pairs, { prose, code: block }], prose: [] } : { pairs, prose: [...prose, block] },
    { pairs: [], prose: [] },
  )
  const hasRest = walked.prose.some(block => block.kind !== 'blank')
  return hasRest ? [...walked.pairs, { prose: walked.prose, code: null }] : walked.pairs
}

/**
 * A model step that said something and then called tools: its text gets a color, and that color
 * leads the calls about to run. Any other step leads none.
 */
export function recordStep(pairs: Pairs, answer: string, callsTools: boolean): Pairs {
  const text = answer.trim()
  if (text === '' || !callsTools) return { ...pairs, lead: null }
  const color = colorOf(text)
  return { ...pairs, texts: newest({ ...pairs.texts, [keyOf(text)]: color }), lead: color }
}

/** A call as it runs, by its id, in the color of the step text that led into it. */
export function recordTool(pairs: Pairs, toolUseId: string): Pairs {
  return pairs.lead ? { ...pairs, tools: newest({ ...pairs.tools, [toolUseId]: pairs.lead }) } : pairs
}
