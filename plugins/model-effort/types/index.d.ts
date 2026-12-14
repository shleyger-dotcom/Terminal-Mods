declare module 'claude-code' {
  interface PluginState {
    'model-effort': { chosenEffort: string | null; collapsed: boolean }
  }
}
