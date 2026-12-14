import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { parseSomaFactors, type SomaFactors } from "../core/soma.ts"
import { defaultStorePath } from "../store/calls.ts"

export const SOMA_TOKEN_VARIABLE = "SOMA_TOKEN"
const DEFAULT_URL = "https://app.somaai.earth"

// the API sends Cache-Control: private, max-age=86400
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
// after a failure (bad key, network), do not call again on every model response
const FAILURE_BACKOFF_MS = 10 * 60 * 1000
// 120 requests per minute per key, with Retry-After on 429
const MAX_ATTEMPTS = 5
const DEFAULT_RETRY_SECONDS = 10
const MAX_RETRY_SECONDS = 60

type CacheEntry = { fetchedAt: number; factors: SomaFactors | null }

export type SomaOptions = {
  token: string
  url?: string
  cachePath?: string
  fetch?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

/** The environment variable takes precedence over the plugin options, as in SPRUCE. */
export function somaOptionsFrom(options: unknown, env: Record<string, string | undefined> = process.env): SomaOptions | undefined {
  const soma = (options as { soma?: Record<string, unknown> } | undefined)?.soma
  const fromOptions = typeof soma?.token === "string" ? soma.token : undefined
  const token = (env[SOMA_TOKEN_VARIABLE] || fromOptions || "").trim()
  if (!token) return undefined
  return { token, url: typeof soma?.url === "string" ? soma.url : undefined }
}

export function retrySeconds(retryAfter: string | null): number {
  if (retryAfter == null || !/^\d+$/.test(retryAfter.trim())) return DEFAULT_RETRY_SECONDS
  return Math.min(Number(retryAfter.trim()), MAX_RETRY_SECONDS)
}

export class SomaClient {
  private readonly memory = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, Promise<SomaFactors | null | undefined>>()
  private failedAt: number | undefined
  private readonly url: string
  private readonly cachePath: string
  private readonly fetchImpl: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly token: string

  constructor(options: SomaOptions) {
    this.token = options.token
    this.url = (options.url ?? DEFAULT_URL).replace(/\/+$/, "")
    this.cachePath = options.cachePath ?? join(dirname(defaultStorePath()), "soma-factors.json")
    this.fetchImpl = options.fetch ?? fetch
    this.sleep = options.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.now = options.now ?? Date.now
    this.loadDiskCache()
  }

  /**
   * Factors for a model: null when SOMA has none for it, undefined when SOMA could not be asked
   * (error, bad key, network). Never throws.
   */
  async factors(model: string): Promise<SomaFactors | null | undefined> {
    const cached = this.memory.get(model)
    if (cached && this.now() - cached.fetchedAt < CACHE_TTL_MS) return cached.factors
    if (this.failedAt !== undefined && this.now() - this.failedAt < FAILURE_BACKOFF_MS) return undefined
    const pending = this.inFlight.get(model)
    if (pending) return pending
    const request = this.fetchFactors(model)
      .then((factors) => {
        this.failedAt = undefined
        this.memory.set(model, { fetchedAt: this.now(), factors })
        this.saveDiskCache()
        return factors
      })
      .catch(() => {
        this.failedAt = this.now()
        return undefined
      })
      .finally(() => this.inFlight.delete(model))
    this.inFlight.set(model, request)
    return request
  }

  private async fetchFactors(model: string): Promise<SomaFactors | null> {
    const endpoint = `${this.url}/api/v1/ai-factors?model=${encodeURIComponent(model)}`
    for (let attempt = 1; ; attempt++) {
      const response = await this.fetchImpl(endpoint, {
        headers: { Authorization: `Bearer ${this.token}`, Accept: "application/json" },
      })
      if (response.ok) {
        const body = (await response.json()) as { data?: unknown }
        return parseSomaFactors(body.data)
      }
      // a type of model SOMA does not cover
      if (response.status === 422) return null
      const retryable = response.status === 429 || response.status >= 500
      if (!retryable || attempt === MAX_ATTEMPTS) throw new Error(`SOMA API returned HTTP ${response.status}`)
      await this.sleep(retrySeconds(response.headers.get("Retry-After")) * 1000)
    }
  }

  private loadDiskCache(): void {
    try {
      if (!existsSync(this.cachePath)) return
      const entries = JSON.parse(readFileSync(this.cachePath, "utf8")) as Record<string, CacheEntry>
      for (const [model, entry] of Object.entries(entries)) {
        if (entry && typeof entry.fetchedAt === "number") this.memory.set(model, entry)
      }
    } catch {}
  }

  private saveDiskCache(): void {
    try {
      const fresh = [...this.memory].filter(([, e]) => this.now() - e.fetchedAt < CACHE_TTL_MS)
      mkdirSync(dirname(this.cachePath), { recursive: true })
      writeFileSync(this.cachePath, JSON.stringify(Object.fromEntries(fresh)))
    } catch {}
  }
}
