/**
 * Native reasoning levels for one provider route.
 *
 * DSH's model menu hides the `off` level for the built-in DeepSeek routes
 * (`OFF_HIDDEN_PROVIDERS` in the model-selection client bundle holds
 * `deepseek-account` and `deepseek-official`), so the composer only offers
 * Low / High / Max. The route itself does support Off: the Messages adapter
 * sends `thinking: { type: "disabled" }` for it.
 *
 * The hidden list is keyed by provider id, so the only way to keep the route's
 * original levels is a second route id: this module registers a transparent
 * proxy route that advertises exactly the upstream route's models and levels
 * and forwards every call to the upstream route. No request is rewritten, the
 * upstream adapter still owns the wire protocol, credentials and streaming.
 *
 * Configuration (plugin entry `config`, see cordis.patch.yml):
 *
 *   nativeReasoning:
 *     provider: deepseek-native          # new route id (must be unused)
 *     displayName: DeepSeek（原始推理档位） # group title in the model menu
 *     upstream: deepseek-official        # route whose levels are re-exposed
 *
 * The route is only registered when the upstream route already exists, and it
 * never replaces or alters the upstream route: picking a model from the new
 * group is what selects it.
 */

const DEFAULTS = {
  provider: 'deepseek-native',
  displayName: 'DeepSeek（原始推理档位）',
  upstream: 'deepseek-official',
}

/** Trim one configured string, falling back to the default when absent. */
function text(value, fallback) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback
}

function readOptions(options) {
  if (!options || typeof options !== 'object') return null
  if (options.enabled === false) return null
  const config = {
    provider: text(options.provider, DEFAULTS.provider),
    displayName: text(options.displayName, DEFAULTS.displayName),
    upstream: text(options.upstream, DEFAULTS.upstream),
  }
  return config.provider === config.upstream ? null : config
}

/**
 * Proxy adapter: every answer is the upstream route's answer with the provider
 * id swapped, and every call is the upstream route's call.
 */
function createProxyAdapter(llm, config) {
  const { provider, displayName, upstream } = config
  const adapter = {
    providerInfo() {
      return { id: provider, name: displayName }
    },
    providerRetryPolicy() {
      try {
        return llm.providerRetryPolicy(upstream)
      } catch {
        return undefined
      }
    },
    imageRequestPricing(_provider, model) {
      try {
        return llm.imageRequestPricing(upstream, model)
      } catch {
        return undefined
      }
    },
    imageRequestTarget(_provider, model, image) {
      return llm.imageRequestTarget(upstream, model, image)
    },
    async listModels() {
      const models = await llm.listModels(upstream)
      return models.map((model) => ({ ...model, provider }))
    },
    async resolveModel(_provider, model, signal) {
      const info = await llm.resolveModelInfo(upstream, model, signal)
      return { ...info, provider }
    },
    async prepareCall(_provider, model, signal) {
      return {
        model: await adapter.resolveModel(provider, model, signal),
        stream: (options) => adapter.stream(options),
      }
    },
    stream(options) {
      const { provider: _dropped, ...rest } = options
      return llm.stream({ ...rest, provider: upstream })
    },
  }
  return adapter
}

/**
 * Register the proxy route once the upstream route exists.
 *
 * `llm.registerAdapter()` rejects a duplicate route id, so this is idempotent:
 * the first successful registration is kept and later adapter updates are
 * ignored.
 *
 * @param ctx - plugin context with the `llm` service injectable.
 * @param options - `nativeReasoning` entry config; absent disables the route.
 */
export function installNativeReasoningRoute(ctx, options) {
  const config = readOptions(options)
  if (config === null) return
  ctx.inject(['llm'], (scope) => {
    const llm = scope.llm
    let handle
    /** Set when another registration already owns the route id; retrying cannot help. */
    let blocked = false
    const tryRegister = () => {
      if (handle !== undefined || blocked) return
      let providers
      try {
        providers = llm.listProviders()
      } catch {
        return
      }
      if (!providers.some((entry) => entry.id === config.upstream)) return
      try {
        handle = llm.registerAdapter([config.provider], createProxyAdapter(llm, config))
        console.log(`[idea-shell] native reasoning route "${config.provider}" proxies "${config.upstream}"`)
      } catch (cause) {
        const message = cause && typeof cause.message === 'string' ? cause.message : String(cause)
        if (/already registered|DUPLICATE_ADAPTER/.test(message)) blocked = true
        console.warn('[idea-shell] native reasoning route registration failed:', cause)
      }
    }
    tryRegister()
    scope.on('llm/adapters-updated', () => tryRegister())
    scope.effect(() => () => {
      if (handle === undefined) return
      const dispose = handle
      handle = undefined
      dispose()
    }, 'idea-shell: native reasoning route')
  })
}
