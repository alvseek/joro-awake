// When may Joro release a Claude Code session's keep-awake claim?
//
// Measured on Claude Code 2.1.332 (VS Code): a main-loop turn ends with exactly
// one `turn.complete`, after its last accepted Stop. A blocked Stop does not
// end the turn. A Stop lists the session's in-flight background tasks and its
// scheduled wakeups. An interrupted turn ends with `reason: 'aborted'` and no
// Stop at all. Finished background work and scheduled wakeups start a new turn
// of their own, which claims again.

export type StopSnapshot = {
  promptId: string | null
  tasks: unknown
  crons: unknown
}

export type AgentState = { status: string }

export type TurnFacts = {
  /** The prompt the session is on when the turn completes. */
  promptId: string | undefined
  /** `turn.complete`'s reason: answer, aborted, refusal or error. */
  reason: string
  /** The last Stop of this turn that was not blocked, if one arrived. */
  stop: StopSnapshot | undefined
  /** A tool call in this turn started background work. */
  launchedBackground: boolean
  /** The previous decision left work outstanding. */
  previouslyBusy: boolean
  /** `$.agent.list()`, or 'unknown' when it could not be read. */
  agents: readonly AgentState[] | 'unknown'
}

export type Settlement = {
  release: boolean
  /** Whether work may still be outstanding after this turn. */
  busy: boolean
  why: string
}

const LIVE_AGENT = new Set(['pending', 'running', 'waiting'])

const hold = (why: string): Settlement => ({ release: false, busy: true, why })

export function settle(facts: TurnFacts): Settlement {
  if (!facts.promptId) return hold('no prompt identity')
  if (facts.agents === 'unknown') return hold('subagents unreadable')
  if (facts.agents.some(agent => LIVE_AGENT.has(agent.status))) return hold('a subagent is still live')

  const stop = facts.stop
  const hasSnapshot = stop !== undefined && stop.promptId === facts.promptId
  if (hasSnapshot) {
    // An absent list is not an empty one.
    if (!Array.isArray(stop.tasks) || !Array.isArray(stop.crons)) return hold('Stop lists missing')
    if (stop.tasks.length > 0) return hold('background work running')
    if (stop.crons.length > 0) return hold('a wakeup is scheduled')
    return { release: true, busy: false, why: 'finished' }
  }

  if (facts.reason === 'answer') return hold('no Stop for this prompt')

  // Interrupted or failed turns end without a Stop: fall back on what was seen.
  if (facts.launchedBackground) return hold('background work started this turn')
  if (facts.previouslyBusy) return hold('earlier work may still run')
  return { release: true, busy: false, why: facts.reason }
}
