import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderChildren, TurnStepResult } from 'claude-code'

import { hasCode, hasRtl, inline, splitReply } from './rtl'
import type { Block } from './rtl'
import { colorOf, keyOf, pairBlocks, recordStep, recordTool } from './split'

const draft = atom({ plugin: 'hebrew-rtl', key: 'draft' } as const, '')
const split = atom({ plugin: 'hebrew-rtl', key: 'split' } as const, false)
const pairs = atom({ plugin: 'hebrew-rtl', key: 'pairs' } as const, { texts: {}, tools: {}, lead: null })
const SPLIT_KEY = 'split' // in $.store: the choice outlives the session
const HALF = '50%'

// `dir="rtl"`: the row reads right to left even when it opens with a Latin word or a number,
// and sits flush right. Lines with no Hebrew keep the engine's own reading.
const dirOf = (line: string): 'rtl' | undefined => (hasRtl(line) ? 'rtl' : undefined)

// Only while split view is on: nothing else reads the pairs.
async function recordIfSplit($: EngineInterface, step: Pick<TurnStepResult, 'answer' | 'toolUses'>): Promise<void> {
  if (await read($, split)) await update($, pairs, p => recordStep(p, step.answer, step.toolUses.length > 0))
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    await $.command.register({ name: 'split', description: 'Split view: code and commands left, text right' }).catch(() => undefined)
    const stored = await $.store.get(SPLIT_KEY).catch(() => undefined)
    await update($, split, () => stored === true).catch(() => undefined)
    return r
  })

  on('command.run', { command: 'split' }, async $ => {
    const isOn = !(await read($, split))
    await update($, split, () => isOn)
    await $.store.set(SPLIT_KEY, isOn).catch(() => undefined)
    return { text: isOn ? 'split view on: code and commands left, text right' : 'split view off' }
  })

  // Which text led into which tool calls, so the split view frames both in one color. Awaited, so
  // the color leads before the step's calls run. A subagent's steps draw no rows of their own here.
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    if (e.agentId === undefined) await recordIfSplit($, r).catch(() => undefined)
    return r
  })

  // Each main-loop call takes the color its step's text led with, by the id its rows carry.
  on('tool.call', async ($, e, next) => {
    if (e.agentId === undefined && (await read($, split).catch(() => false))) {
      await update($, pairs, p => recordTool(p, e.tool_use_id)).catch(() => undefined)
    }
    return next(e)
  })

  // The prompt box itself takes no `dir` from a mod, so show the draft above it, set right.
  on('prompt.edit', async ($, e, next) => {
    const r = await next(e)
    // Never hold up or lose a keystroke over the preview.
    if (r.text !== e.text) void update($, draft, () => r.text).catch(() => undefined)
    return r
  })

  // History recall, a clear, the box emptied on submit.
  on('prompt.change', ($, e, next) => {
    void update($, draft, () => e.text).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const text = await read($, draft)
    if (e.props.hasSurvey || !hasRtl(text)) return next(e)

    const { Box, Text } = $.ui.resolve(e)
    // The tail is where the person is typing; keep it when the draft is taller than the band.
    const lines = text.split('\n').slice(-Math.max(1, e.props.maxRows))

    return (
      <Box flexDirection="column">
        {lines.map(line => (
          <Text color="cyan" dir={dirOf(line)}>
            {line}
          </Text>
        ))}
      </Box>
    )
  })

  // Display only: what the model receives is the prompt exactly as typed.
  on('ui.render', { component: 'UserMessage' }, ($, e, next) => {
    if (e.props.origin.kind !== 'composer' || !hasRtl(e.props.text)) return next(e)

    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="row">
        <Text dimColor>{'> '}</Text>
        <Box flexDirection="column" flexGrow={1}>
          {e.props.text.split('\n').map(line => (
            <Text dir={dirOf(line)}>{line}</Text>
          ))}
        </Box>
      </Box>
    )
  })

  // Claude's replies: Hebrew lines right to left, code in a blue frame, tables and English
  // through Markdown. A reply with neither Hebrew nor code is left to the engine, unless split
  // view is on: then every reply's text sits in the right column and its code in the left.
  on('ui.render', { component: 'AssistantMessage' }, async ($, e, next) => {
    // In split view a summary of a reply is text too, so it takes the right column.
    const isSplit = e.surface !== 'mobile' && (await read($, split))
    if (!isSplit && (e.props.isSummary || !(hasRtl(e.props.text) || hasCode(e.props.text)))) return next(e)

    const { Box, Markdown, Text } = $.ui.resolve(e)
    const draw = (block: Block) => {
      if (block.kind === 'markdown') return <Markdown text={block.text} />
      if (block.kind === 'code') {
        return (
          <Box borderStyle="round" borderColor="blue" paddingX={1}>
            <Markdown text={block.text} />
          </Box>
        )
      }
      if (block.kind === 'blank') return <Text> </Text>
      return (
        <Text dir="rtl" weight={block.isHeading ? 'bold' : undefined}>
          {inline(block.text).map(s =>
            s.style === 'bold' ? (
              <Text weight="bold">{s.text}</Text>
            ) : s.style === 'code' ? (
              <Text color="cyan">{s.text}</Text>
            ) : (
              s.text
            ),
          )}
        </Text>
      )
    }
    const bullet = <Text>{e.props.isFirstOfReply ? '● ' : '  '}</Text>
    const blocks = splitReply(e.props.text)

    if (!isSplit) {
      return (
        <Box flexDirection="row">
          {bullet}
          <Box flexDirection="column" flexGrow={1}>
            {blocks.map(draw)}
          </Box>
        </Box>
      )
    }

    // Text that led into tool calls takes their color; each code block, the prose beside it.
    const ledIntoTools = (await read($, pairs)).texts[keyOf(e.props.text.trim())]
    const framed = (color: string | undefined, children: RenderChildren[]) =>
      color ? (
        <Box borderStyle="round" borderColor={color} flexDirection="column" paddingX={1}>
          {children}
        </Box>
      ) : (
        <Box flexDirection="column">{children}</Box>
      )

    return (
      <Box flexDirection="row">
        {bullet}
        <Box flexDirection="column" flexGrow={1}>
          {pairBlocks(blocks).map(pair => {
            const color = pair.code ? colorOf(pair.code.text) : ledIntoTools
            return (
              <Box flexDirection="row">
                <Box width={HALF} flexDirection="column">
                  {pair.code ? framed(color, [<Markdown text={pair.code.text} />]) : ''}
                </Box>
                <Box width={HALF} flexDirection="column">
                  {pair.prose.length > 0 ? framed(color, pair.prose.map(draw)) : ''}
                </Box>
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })

  // Split view: a command's rows in the left column, framed in the color of the text that ran it.
  // Calls folded into one line ("Read 2 files") are a ToolGroup; an expanded group draws each call
  // as its own ToolUse row instead, which is framed on its own. A call's result (an Edit's diff)
  // is a ToolResult row under it.
  on('ui.render', { component: ['ToolUse', 'ToolGroup', 'ToolResult'] }, async ($, e, next) => {
    const row = await next(e)
    const isExpandedGroup = e.component === 'ToolGroup' && e.props.isExpanded
    if (e.surface === 'mobile' || isExpandedGroup || !(await read($, split))) return row

    const { Box } = $.ui.resolve(e)
    const { tools } = await read($, pairs)
    const ids = e.component === 'ToolGroup' ? e.props.calls.map(call => call.tool_use_id) : [e.props.tool_use_id]
    const color = ids.map(id => (id === undefined ? undefined : tools[id])).find(Boolean)

    return (
      <Box flexDirection="row">
        <Box width={HALF} flexDirection="column">
          {color ? (
            <Box borderStyle="round" borderColor={color} flexDirection="column" paddingX={1}>
              {row}
            </Box>
          ) : (
            row
          )}
        </Box>
        <Box width={HALF} />
      </Box>
    )
  })
}
