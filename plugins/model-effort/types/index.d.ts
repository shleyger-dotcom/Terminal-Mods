export type TaskState = 'running' | 'background' | 'done' | 'failed'

export type Task = {
  /** tool_use_id of the call that started the task */
  id: string
  kind: 'shell' | 'agent'
  /** The command, or the subagent's description */
  label: string
  startedAt: number
  endedAt?: number
  state: TaskState
  /** Last lines of output, or of the subagent's report */
  tail: string[]
  /** Background task id or agentId: matches the later notification or report */
  bgId?: string
  /** File a background shell writes its output to */
  outputPath?: string
}

declare module 'claude-code' {
  interface PluginState {
    'model-effort': {
      chosenEffort: string | null
      collapsed: boolean
      modelScroll: number | null
      branchScroll: number | null
      dirtyCount: number | null
      tasks: Shaped<Task[]>
      now: number
      openTask: string | null
    }
  }
}
