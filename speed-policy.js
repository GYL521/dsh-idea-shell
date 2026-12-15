/**
 * Host-side speed-first reasoning policy.
 *
 * The rule is part of the installed plugin, not of a profile's default model
 * settings or of a machine-local AGENTS.md. Every profile that installs this
 * bundle therefore gets the same enforcement after its next plugin load.
 */

export const SPEED_FIRST_REASONING_EFFORT = 'low'

const MAX_ROUTE_ATTEMPTS = 3

function failureMessage(cause) {
  return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Keep every live Agent's reasoning effort on `low` without changing its
 * provider or model.
 *
 * - `agent/created` covers new, resumed, cleared and compacted Agents before
 *   their first request.
 * - `session/event` catches a manual choice of `off`, `high` or `max` and
 *   schedules a correction after the current Session append completes
 *   (Session.append forbids reentrant appends).
 * - Agents already live when the plugin loads are covered by the initial
 *   `agents.list()` pass.
 *
 * Models that do not advertise `low` are left untouched and reported once;
 * switching or disabling reasoning would violate the policy and risk breaking
 * that route.
 *
 * @param ctx - the plugin's Host context.
 * @returns nothing; listeners live until this plugin context is disposed.
 */
export function installSpeedFirstPolicy(ctx) {
  ctx.inject(['agents', 'llm'], (policyCtx) => {
    const { agents, llm } = policyCtx
    const warn = (message) => {
      try {
        if (typeof policyCtx.logger?.warn === 'function') policyCtx.logger.warn(message)
        else console.warn(message)
      } catch {
        // Logging must never break agent creation or session delivery.
      }
    }

    let disposed = false
    if (typeof policyCtx.effect === 'function') {
      policyCtx.effect(() => () => { disposed = true })
    }

    const warned = new Set()
    const warnOnce = (key, message) => {
      if (warned.has(key)) return
      warned.add(key)
      warn(message)
    }

    if (typeof agents?.list !== 'function' || typeof agents?.get !== 'function') {
      warnOnce('agents-api', 'dsh-idea-shell: speed-first policy skipped because ctx.agents.list/get is unavailable.')
      return
    }
    if (typeof llm?.resolveCallConfig !== 'function') {
      warnOnce('llm-api', 'dsh-idea-shell: speed-first policy skipped because ctx.llm.resolveCallConfig is unavailable.')
      return
    }

    const readCurrent = (agent) => {
      if (typeof agent?.model?.current !== 'function') {
        warnOnce('agent-model-current-api', 'dsh-idea-shell: speed-first policy skipped because agent.model.current() is unavailable.')
        return undefined
      }
      try {
        const current = agent.model.current()
        if (current === undefined) return undefined
        if (typeof current.provider !== 'string' || typeof current.model !== 'string') return undefined
        return current
      } catch (cause) {
        warnOnce(
          `agent-model-current-error:${agent.id}`,
          `dsh-idea-shell: cannot read the model selection for agent "${agent.id}": ${failureMessage(cause)}`,
        )
        return undefined
      }
    }

    const selectLow = (agent, provider, model) => {
      if (typeof agent?.model?.select !== 'function') {
        warnOnce('agent-model-select-api', 'dsh-idea-shell: speed-first policy skipped because agent.model.select() is unavailable.')
        return false
      }
      // Do not write into an Agent that was disposed while capability lookup was
      // in flight, for example during a plugin reload.
      if (agents.get(agent.id) !== agent) return false
      try {
        agent.model.select({ provider, model, reasoningEffort: SPEED_FIRST_REASONING_EFFORT })
        return true
      } catch (cause) {
        warnOnce(
          `agent-model-select-error:${agent.id}`,
          `dsh-idea-shell: cannot lock agent "${agent.id}" to low reasoning: ${failureMessage(cause)}`,
        )
        return false
      }
    }

    const enforceLow = async (agent, source, signal) => {
      for (let attempt = 0; attempt < MAX_ROUTE_ATTEMPTS; attempt += 1) {
        if (disposed || signal?.aborted) return
        const current = readCurrent(agent)
        if (current === undefined) return
        if (current.reasoningEffort === SPEED_FIRST_REASONING_EFFORT) return

        const { provider, model } = current
        try {
          await llm.resolveCallConfig({
            provider,
            model,
            reasoningEffort: SPEED_FIRST_REASONING_EFFORT,
          }, signal)
        } catch (cause) {
          if (disposed || signal?.aborted) return
          warnOnce(
            `unsupported-low:${provider}/${model}`,
            `dsh-idea-shell: speed-first policy cannot lock ${provider}/${model} to low reasoning (${source}): ${failureMessage(cause)}`,
          )
          return
        }
        if (disposed || signal?.aborted) return

        // Re-read after the async capability lookup. A user may have changed
        // routes meanwhile; validate the new route instead of forcing the old.
        const latest = readCurrent(agent)
        if (latest === undefined) return
        if (latest.reasoningEffort === SPEED_FIRST_REASONING_EFFORT) return
        if (latest.provider !== provider || latest.model !== model) continue
        selectLow(agent, provider, model)
        return
      }
    }

    const schedule = (agent, source) => {
      if (disposed) return
      queueMicrotask(() => {
        if (disposed) return
        enforceLow(agent, source).catch((cause) => {
          warnOnce(
            `enforce:${agent?.id ?? 'unknown'}`,
            `dsh-idea-shell: speed-first enforcement failed for agent "${agent?.id ?? 'unknown'}": ${failureMessage(cause)}`,
          )
        })
      })
    }

    policyCtx.on('agent/created', async ({ agent, source, signal }) => {
      try {
        await enforceLow(agent, `agent/created:${source}`, signal)
      } catch (cause) {
        if (!signal?.aborted) {
          warn(`dsh-idea-shell: speed-first enforcement failed after agent/created: ${failureMessage(cause)}`)
        }
      }
    }, { global: true })

    policyCtx.on('session/event', (session, event) => {
      if (disposed || event?.type !== 'model/selection') return
      if (event.data?.reasoningEffort === SPEED_FIRST_REASONING_EFFORT) return
      const agent = agents.get(session.id)
      if (agent !== undefined) schedule(agent, 'session/event:model/selection')
    }, { global: true })

    // Cover Agents that were already live when the plugin loaded. Register the
    // listeners first so an Agent created during this snapshot cannot escape.
    for (const agent of agents.list()) schedule(agent, 'plugin-load')
  })
}
