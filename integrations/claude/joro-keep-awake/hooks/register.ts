import type { Register } from 'claude-code'
import { settle, type StopSnapshot } from './rule'

// Joro Awake's Claude Code adapter. It sends Joro's helper three events and
// nothing else: a turn started, a turn settled with no work left, the session
// ended. It never sends prompt text, commands, answers or tool output.

type Config = { python: string; helper: string }

const BACKGROUND_TOOLS = new Set(['Monitor', 'Workflow'])

let config: Promise<Config | undefined> | undefined
let lastStop: StopSnapshot | undefined
let launchedBackground = false
let busy = false

async function loadConfig($: any): Promise<Config | undefined> {
  try {
    const value = JSON.parse(await $.fs.read(`${$.plugin.root}/config.json`))
    return typeof value?.python === 'string' && typeof value?.helper === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

async function publish($: any, event: string, promptId: string | undefined) {
  config ??= loadConfig($)
  const paths = await config
  if (!paths) return
  const payload = { hook_event_name: event, session_id: await $.session.id(), prompt_id: promptId ?? null }
  // The helper logs its own failures; a failed publish must not disturb the session.
  await $.process.run([paths.python, paths.helper, 'hook'], { stdin: JSON.stringify(payload), timeoutMs: 15000 })
}

async function currentPrompt($: any): Promise<string | undefined> {
  return (await $.session.info())?.promptId
}

async function liveAgents($: any) {
  try {
    return (await $.agent.list()).map((agent: any) => ({ status: String(agent.status) }))
  } catch {
    return 'unknown' as const
  }
}

export const register: Register = on => {
  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      lastStop = undefined
      launchedBackground = false
      try {
        await publish($, 'JoroTurnStart', await currentPrompt($))
      } catch {
        // keep the turn going
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('tool.call', async ($, e: any, next) => {
    const result: any = await next(e)
    // Only an interrupted turn, which has no Stop list, relies on this: it knows
    // background work by the call's flag or by a tool that always runs in the background.
    if (result?.deny === undefined && (e.run_in_background === true || BACKGROUND_TOOLS.has(e.tool))) {
      launchedBackground = true
    }
    return result
  }).catch(($, e: any, next) => next(e))

  on('classic.Stop', async ($, e: any, next) => {
    const result: any = await next(e)
    // A blocked Stop continues the same turn; only an accepted Stop describes its end.
    if (!result?.block) {
      lastStop = { promptId: e.prompt_id ?? null, tasks: e.background_tasks, crons: e.session_crons }
    }
    return result
  }).catch(($, e: any, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      try {
        const promptId = await currentPrompt($)
        const outcome = settle({
          promptId,
          reason: e.reason,
          stop: lastStop,
          launchedBackground,
          previouslyBusy: busy,
          agents: await liveAgents($),
        })
        busy = outcome.busy
        if (outcome.release) await publish($, 'JoroTurnSettled', promptId)
      } catch {
        busy = true
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  on('session.end', async ($, e, next) => {
    try {
      await publish($, 'JoroSessionEnd', await currentPrompt($))
    } catch {
      // the helper's dead-owner cleanup still applies
    }
    return next(e)
  }).catch(($, e, next) => next(e))
}
