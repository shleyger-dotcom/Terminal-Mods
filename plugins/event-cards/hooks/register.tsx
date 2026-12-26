import type { ElementTable, Register, RenderElement } from 'claude-code'

import { cardFor, usageCard, type Card } from './cards'
import { registerSound } from './sound'

function draw({ Box, Text }: ElementTable, card: Card): RenderElement {
  return (
    <Box flexDirection="column" alignSelf="flex-start" borderStyle="round" borderColor={card.color} paddingX={1}>
      <Text bold color={card.color}>
        {card.title}
      </Text>
      {card.lines.map(line => (
        <Text dimColor>{line}</Text>
      ))}
    </Box>
  )
}

export const register: Register = (on, options) => {
  registerSound(on, options)

  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    const card = cardFor(e.props)
    if (card === null) return next(e)
    const table = $.ui.resolve(e)
    const { Box } = table
    return (
      <Box flexDirection="column">
        {await next(e)}
        {draw(table, card)}
      </Box>
    )
  })

  // Calls in a row fold into one count line, which raises no ToolUse for them.
  // An expanded group draws ToolUse rows, and the hook above adds their cards
  on('ui.render', { component: 'ToolGroup' }, async ($, e, next) => {
    const cards = e.props.isExpanded ? [] : e.props.calls.map(cardFor).filter(card => card !== null)
    if (cards.length === 0) return next(e)
    const table = $.ui.resolve(e)
    const { Box } = table
    return (
      <Box flexDirection="column">
        {await next(e)}
        {cards.map(card => draw(table, card))}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // Usage is optional: a failed read means no warning, never a broken band
    const usage = await $.session.usage().catch(() => undefined)
    const card = usage === undefined ? null : usageCard(usage)
    return card === null ? next(e) : draw($.ui.resolve(e), card)
  })

  // New figures arrived: draw the warning again
  on('session.measure', async ($, e, next) => {
    $.ui.invalidate('ui.render')
    return next(e)
  })
}
