/** What the person has typed in the prompt box so far, in typing order. */
export type Draft = string

/** Whether split view is on: code and commands left, text right. Kept across sessions in the store. */
export type Split = boolean

/**
 * Frame colors shared by a step's text and the tool calls it made: by the text (`keyOf` of it,
 * trimmed) and by each call's `tool_use_id`. `lead` is the color of the last main-loop step that
 * went on to call tools, which the calls take as they run; null after a step that called none.
 */
export type Pairs = { texts: Record<string, string>; tools: Record<string, string>; lead: string | null }

declare module 'claude-code' {
  interface PluginState {
    'hebrew-rtl': { draft: Draft; split: Split; pairs: Pairs }
  }
}
