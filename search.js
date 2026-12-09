/**
 * @local/idea-shell/search — a credential-free search provider for the DSH web seam.
 *
 * The shipped `web-search-deepseek` provider posts to api.deepseek.com with the
 * gateway token and fails with HTTP 401 in this deployment, while the gateway
 * itself exposes neither `/v1/tools/search` nor the `web_search_20250305`
 * server tool. This provider replaces it with plain HTTP against endpoints that
 * are reachable from this network:
 *
 * - Bing (cn.bing.com) for general web pages;
 * - Bilibili site search for Chinese video, with a `site:bilibili.com` Bing
 *   query as a second pass when the request looks like "find the video".
 *
 * No credential, no extra model call: one search is two or three concurrent
 * HTTP GETs. Sources are merged, de-duplicated by URL and capped.
 */

/** Cordis plugin name used by loader diagnostics. */
export const name = 'idea-shell-search'

/** The web seam this provider registers into. */
export const inject = ['web']

/** Stable provider id; `web.searchProvider` selects it. */
export const PROVIDER_ID = 'idea-shell-search'

const BING = 'https://cn.bing.com/search'
const BILIBILI = 'https://search.bilibili.com/all'
const TIMEOUT_MS = 9000
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const VIDEO_INTENT = /视频|视频完整|完整版|全集|回放|录播|直播|录像|video|full\s*(video|hearing)|youtube|bilibili/i
/** Queries that ask for the whole recording, not a clip. */
const COMPLETE_INTENT = /完整|全程|全场|全片|全长|full|complete|entire/i
/** Technical queries where video results are usually noise, not answers. */
const TECHNICAL_INTENT = /(?:\b(?:github|gitlab|npm|pnpm|node|deno|bun|api|sdk|cli|bug|error|exception|traceback|stack|typescript|javascript|python|rust|golang|java|kotlin|docker|kubernetes|sql|regex|compile|repository|repo|commit|issue|pull\s*request|plugin|webhook|环境变量)\b|代码|报错|异常|编译|仓库|提交|插件|接口|文档)/i
/** `site:example.com` operators, kept for Bing and enforced locally. */
const SITE_OPERATOR = /(?:^|\s)site:([^\s]+)/gi

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', mdash: '—', ndash: '–',
}

/**
 * Decode the character references Bing/Bilibili emit.
 * @param text - raw HTML fragment.
 * @returns text with tags removed and entities decoded.
 */
function toText(text) {
  const decodeOnce = value => String(value)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (whole, key) => NAMED_ENTITIES[key.toLowerCase()] ?? whole)
  // Some Bing/Bilibili titles arrive double-encoded (`&amp;quot;`), so the
  // entity pass runs twice before whitespace is collapsed.
  return decodeOnce(decodeOnce(text)).replace(/\s+/g, ' ').trim()
}

/**
 * Extract Bing organic results.
 * @param html - the Bing result page.
 * @returns results in page order.
 */
export function parseBing(html) {
  const out = []
  const blocks = String(html).match(/<li[^>]+class="b_algo[^"]*"[\s\S]*?<\/li>/g) ?? []
  for (const block of blocks) {
    const link = /<h2[^>]*>\s*<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block)
    if (link === null) continue
    const snippet = /<p[^>]*>([\s\S]*?)<\/p>/.exec(block)?.[1] ?? ''
    const title = toText(link[2])
    const url = link[1]
    if (title === '' || url.startsWith('https://www.bing.com')) continue
    out.push({ url, title, snippet: toText(snippet).slice(0, 240) })
  }
  return out
}

/**
 * Extract Bilibili video cards.
 * @param html - the Bilibili search page.
 * @returns results in page order.
 */
export function parseBilibili(html) {
  const out = []
  const page = String(html)
  const re = /<h3[^>]*bili-video-card__info--tit[^>]*title="([^"]+)"/g
  let match
  while ((match = re.exec(page)) !== null) {
    const before = page.slice(Math.max(0, match.index - 4000), match.index)
    const bv = [...before.matchAll(/\/video\/(BV[0-9A-Za-z]{10})/g)].pop()
    if (bv === undefined) continue
    const title = toText(match[1])
    if (title === '') continue
    const after = page.slice(match.index, match.index + 3000)
    // The duration badge sits on the cover, i.e. BEFORE the title node.
    const duration = /stats__duration"[^>]*>([\d:]+)</.exec(before)?.[1]
      ?? /stats__duration"[^>]*>([\d:]+)</.exec(after)?.[1]
    out.push({
      url: `https://www.bilibili.com/video/${bv[1]}`,
      title,
      snippet: duration === undefined ? 'Bilibili 视频' : `Bilibili 视频 · ${duration}`,
    })
  }
  return out
}

/**
 * Score one source against the query so the most on-topic hits lead: whole
 * query terms weigh more in the title than in the snippet, and every CJK
 * bigram counts as one term.
 * @param source - one candidate.
 * @param terms - query terms.
 * @param whole - the normalized query string.
 * @returns a descending sort key.
 */
function relevance(source, terms, whole, anchors) {
  const title = String(source.title ?? '').toLowerCase()
  const snippet = String(source.snippet ?? '').toLowerCase()
  let score = 0
  if (whole !== '' && title.includes(whole)) score += 12
  for (const term of terms) {
    if (term.length < 2) continue
    if (title.includes(term)) score += 3
    if (snippet.includes(term)) score += 1
  }
  // The subject of the query (its leading name/noun terms) must appear
  // somewhere in the hit, or a generic "Senate hearing" clip outranks it.
  if (anchors.length > 0 && !anchors.some(anchor => title.includes(anchor) || snippet.includes(anchor))) {
    score -= 15
  }
  return score
}

/**
 * The leading subject terms of a query: the first two content words, or the
 * first two CJK bigrams.
 * @param query - the user's query.
 * @returns lowercase anchors.
 */
function queryAnchors(query) {
  const lower = query.toLowerCase()
  const latin = lower.split(/\s+/).filter(word => /^[a-z0-9][a-z0-9.-]{2,}$/.test(word))
  if (latin.length >= 2) return latin.slice(0, 2)
  const cjk = query.match(/[\u4e00-\u9fff]{2,}/u)
  if (cjk !== null) {
    const run = cjk[0]
    return [run.slice(0, 2), ...(run.length >= 4 ? [run.slice(2, 4)] : [])]
  }
  return latin.slice(0, 1)
}

/**
 * Query terms: whitespace-split words for Latin text, plus CJK bigrams.
 * @param query - the user's query.
 * @returns terms used for scoring.
 */
function queryTerms(query) {
  const terms = new Set()
  for (const word of query.toLowerCase().split(/[\s,，。;；:：/\\()（）[\]"']+/u)) {
    if (word.length >= 2) terms.add(word)
  }
  const cjk = query.match(/[\u4e00-\u9fff]+/gu) ?? []
  for (const run of cjk) {
    for (let index = 0; index + 1 < run.length; index += 1) terms.add(run.slice(index, index + 2))
    if (run.length === 1) terms.add(run)
  }
  return [...terms]
}

/**
 * Split `site:` operators from the human query.
 *
 * The operator is still sent to Bing, but Bing sometimes ignores it (or
 * returns unrelated sponsored/geo results), so the parsed domains are also
 * enforced locally before a hit is accepted.
 * @param query - raw user query.
 * @returns the readable query plus normalized domains.
 */
function splitSiteQuery(query) {
  const sites = []
  const text = String(query).replace(SITE_OPERATOR, (_, raw) => {
    const site = raw
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/[/?#].*$/, '')
      .replace(/^www\./, '')
    if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(site)) sites.push(site)
    return ' '
  })
  return {
    query: text.replace(/\s+/g, ' ').trim(),
    sites: [...new Set(sites)],
  }
}

/**
 * Whether a URL belongs to one of the requested `site:` domains.
 * @param url - candidate URL.
 * @param sites - normalized domains; empty means no filter.
 * @returns true when accepted.
 */
function matchesSite(url, sites) {
  if (sites.length === 0) return true
  try {
    const host = new URL(url).hostname.toLowerCase()
    return sites.some(site => host === site || host.endsWith(`.${site}`))
  } catch {
    return false
  }
}

/**
 * Whether the query is a code/operations question where Bilibili is usually
 * not the right source. Explicit video intent always wins.
 * @param query - readable query without `site:` operators.
 * @returns true for technical intent.
 */
function technicalQuery(query) {
  return TECHNICAL_INTENT.test(query)
}

/**
 * Fetch one page as text.
 * @param url - absolute URL.
 * @param signal - optional caller cancellation.
 * @returns the body text.
 */
async function fetchText(url, signal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  const response = await fetch(url, {
    headers: {
      'user-agent': USER_AGENT,
      'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
      accept: 'text/html,application/xhtml+xml',
    },
    redirect: 'follow',
    signal: combined,
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`)
  return await response.text()
}

/**
 * Fetch one JSON document.
 * @param url - absolute URL.
 * @param signal - optional caller cancellation.
 * @returns the parsed JSON, or undefined when unavailable.
 */
async function fetchJson(url, signal) {
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': USER_AGENT, 'accept-language': 'zh-CN,zh;q=0.9', referer: 'https://www.bilibili.com/' },
      signal: combined,
    })
    if (!response.ok) return undefined
    return await response.json()
  } catch {
    return undefined
  }
}

/**
 * Format seconds as `h:mm:ss` or `m:ss`.
 * @param seconds - total seconds.
 * @returns the clock form.
 */
function clock(seconds) {
  const total = Math.max(0, Math.round(seconds))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const rest = total % 60
  const pad = value => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`
}

/**
 * Enrich Bilibili hits with the public view API: real duration, part count and
 * publish date. The video pages themselves answer with a captcha for plain
 * fetches, so the metadata is fetched here instead.
 * @param items - parsed Bilibili results (mutated in place).
 * @param signal - optional caller cancellation.
 */
async function enrichBilibili(items, signal) {
  await Promise.all(items.slice(0, 8).map(async (item) => {
    const bvid = /\/video\/(BV[0-9A-Za-z]{10})/.exec(item.url)?.[1]
    if (bvid === undefined) return
    const payload = await fetchJson(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`, signal)
    const data = payload?.data
    if (payload?.code !== 0 || data === undefined || data === null) return
    const pages = Array.isArray(data.pages) ? data.pages : []
    const total = pages.length > 0
      ? pages.reduce((sum, page) => sum + (Number(page.duration) || 0), 0)
      : Number(data.duration) || 0
    if (Number.isFinite(total) && total > 0) item.durationSeconds = total
    const facts = []
    if (total > 0) facts.push(`时长 ${clock(total)}`)
    if (pages.length > 1) facts.push(`${pages.length}P`)
    if (typeof data.pubdate === 'number' && data.pubdate > 0) {
      facts.push(`发布 ${new Date(data.pubdate * 1000).toISOString().slice(0, 10)}`)
    }
    if (facts.length > 0) item.snippet = `Bilibili 视频 · ${facts.join(' · ')}`
    if (typeof data.title === 'string' && data.title !== '') item.title = data.title
  }))
}

/**
 * The provider object registered into `ctx.web`.
 * @type {import('@deepseek-ai/dsh-web').WebSearchProvider}
 */
export const provider = {
  id: PROVIDER_ID,
  title: 'Bing + Bilibili',
  description: {
    en: 'Credential-free search: Bing web results plus Bilibili video search, merged and de-duplicated.',
    zh: '免密钥搜索：Bing 网页结果 + Bilibili 视频搜索，合并去重。',
  },
  available() {
    return true
  },
  async ready() {
    return true
  },
  async search(request, signal) {
    const rawQuery = String(request.query ?? '').trim()
    if (rawQuery === '') return { sources: [], truncated: false }
    const { query, sites } = splitSiteQuery(rawQuery)
    const limit = Math.max(1, Math.min(request.maxResults ?? 8, 20))
    const videoIntent = VIDEO_INTENT.test(query)
    const cjk = /[\u4e00-\u9fff]/u.test(query)
    const bingUrl = cjk
      ? `${BING}?q=${encodeURIComponent(rawQuery)}&count=${limit}`
      : `https://www.bing.com/search?q=${encodeURIComponent(rawQuery)}&mkt=en-US&count=${limit}`

    // A site-restricted query must not pick up Bilibili unless the requested
    // domain *is* Bilibili. Technical questions skip video search as well:
    // tutorial clips rarely answer an API/error question and crowd out docs.
    const siteAllowsBilibili = sites.length === 0 ||
      sites.some(site => site === 'bilibili.com' || site.endsWith('.bilibili.com'))
    const allowBilibili = siteAllowsBilibili && (videoIntent || !technicalQuery(query))
    const bingJob = fetchText(bingUrl, signal).then(parseBing).catch(() => [])
    const bilibiliJob = allowBilibili
      ? fetchText(`${BILIBILI}?keyword=${encodeURIComponent(query)}`, signal).then(parseBilibili).catch(() => [])
      : Promise.resolve([])
    const videoJob = videoIntent && siteAllowsBilibili
      ? fetchText(`${BING}?q=${encodeURIComponent(`site:bilibili.com ${query}`)}&count=${limit}`, signal)
        .then(parseBing)
        .catch(() => [])
      : Promise.resolve([])

    const [bingRaw, bilibiliRaw, siteVideoRaw] = await Promise.all([bingJob, bilibiliJob, videoJob])

    let bing = bingRaw.filter(item => matchesSite(item.url, sites))
    if (sites.length > 0 && bing.length === 0) {
      // Bing may silently drop `site:`. Retry the plain query and apply the
      // domain filter locally; if that is empty too, returning no hits is
      // better than returning unrelated pages.
      const fallbackUrl = cjk
        ? `${BING}?q=${encodeURIComponent(query)}&count=${limit}`
        : `https://www.bing.com/search?q=${encodeURIComponent(query)}&mkt=en-US&count=${limit}`
      bing = (await fetchText(fallbackUrl, signal).then(parseBing).catch(() => []))
        .filter(item => matchesSite(item.url, sites))
    }
    const bilibili = bilibiliRaw.filter(item => matchesSite(item.url, sites))
    const siteVideo = siteVideoRaw.filter(item => matchesSite(item.url, sites))
    if (bilibili.length > 0) await enrichBilibili(bilibili, signal)
    const ordered = videoIntent
      ? [...bilibili, ...siteVideo, ...bing]
      : [...bing, ...siteVideo, ...bilibili]

    const complete = COMPLETE_INTENT.test(query)
    const terms = queryTerms(query)
    const anchors = queryAnchors(query)
    const whole = query.toLowerCase()
    const unique = new Map()
    for (const item of ordered) {
      if (!unique.has(item.url)) unique.set(item.url, item)
    }
    const ranked = [...unique.values()]
      .map((item, index) => {
        let score = relevance(item, terms, whole, anchors)
        // A "完整/全程" request wants the long recording: nudge by duration,
        // bounded so a relevant clip still outranks an unrelated marathon.
        if (complete && Number.isFinite(item.durationSeconds)) {
          score += Math.min(8, Math.log10(item.durationSeconds + 10) * 2.5)
        }
        return { item, index, score }
      })
      .sort((left, right) => right.score - left.score || left.index - right.index)
      .slice(0, limit)
      .map(entry => entry.item)

    return {
      sources: ranked.map(({ durationSeconds, ...source }) => source),
      truncated: unique.size > limit,
    }
  },
}

/**
 * Register the provider with the web seam.
 * @param ctx - host context carrying `ctx.web`.
 */
export function apply(ctx) {
  ctx.effect(() => {
    const dispose = ctx.web.registerSearchProvider(provider)
    return () => { dispose() }
  }, 'idea-shell: register search provider')
}