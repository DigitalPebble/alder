import { createHash } from "node:crypto"

export type CallRecord = {
  requestId: string
  ts: number
  sessionID?: string
  project?: string
  providerID?: string
  model?: string
  kind?: string
  gitBranch?: string
  /** Absent on records written before this field existed: treat as "reported". */
  source?: "reported" | "estimated" | "missing"
  inputTokens: number
  /** Cached input tokens are included in inputTokens. */
  cacheReadTokens?: number
  cacheWriteTokens?: number
  outputTokens: number
  reasoningTokens: number
  energyWh: number
  co2g: number
  /** Embodied hardware emissions, when the method gives them. Not included in co2g. */
  embodiedCo2g?: number
  inferenceMs: number
  impactVersion: string
  methodologyId?: string
  /** For SOMA, the factor_version of the factors used. */
  methodologyVersion?: string
  modelFamily?: string
  carbonIntensityGPerKwh?: number
  carbonIntensityLocation?: string
}

type Quantity = { total: number; unit: string }

// divisor: value / divisor = Wh
const WH_DIVISOR: Record<string, number> = {
  Wms: 3_600_000,
  Ws: 3600,
  J: 3600,
  Wh: 1,
  kWh: 1 / 1000,
}

const G_DIVISOR: Record<string, number> = {
  ugCO2e: 1_000_000,
  mgCO2e: 1000,
  gCO2e: 1,
  kgCO2e: 1 / 1000,
}

function quantity(value: unknown): Quantity | undefined {
  if (!value || typeof value !== "object") return undefined
  const { total, unit } = value as Record<string, unknown>
  if (typeof total !== "number" || typeof unit !== "string") return undefined
  return { total, unit }
}

/** The only place units are converted. Returns undefined for an unknown shape or unit. */
export function normalizeImpact(impact: unknown): { energyWh: number; co2g: number; inferenceMs: number; version: string } | undefined {
  if (!impact || typeof impact !== "object") return undefined
  const raw = impact as Record<string, unknown>
  const energy = quantity(raw.energy)
  const emissions = quantity(raw.emissions)
  if (!energy || !emissions) return undefined
  const energyFactor = WH_DIVISOR[energy.unit]
  const emissionsFactor = G_DIVISOR[emissions.unit]
  if (energyFactor === undefined || emissionsFactor === undefined) return undefined
  const time = quantity(raw.inferenceTime)
  return {
    energyWh: energy.total / energyFactor,
    co2g: emissions.total / emissionsFactor,
    inferenceMs: time?.unit === "ms" ? time.total : 0,
    version: typeof raw.version === "string" ? raw.version : "",
  }
}

/** Extract the JSON bodies carried by an SSE stream, ignoring [DONE] and malformed lines. */
export function parseSse(text: string): unknown[] {
  const out: unknown[] = []
  for (const line of text.split("\n")) {
    if (!line.startsWith("data:")) continue
    const data = line.slice(5).trim()
    if (!data || data === "[DONE]") continue
    try {
      out.push(JSON.parse(data))
    } catch {}
  }
  return out
}

type Extracted = Pick<CallRecord, "requestId" | "model" | "inputTokens" | "cacheReadTokens" | "cacheWriteTokens" | "outputTokens" | "reasoningTokens" | "energyWh" | "co2g" | "inferenceMs" | "impactVersion">

function payloadsOf(body: string): unknown[] {
  const trimmed = body.trimStart()
  if (trimmed.startsWith("{")) {
    try {
      return [JSON.parse(trimmed)]
    } catch {}
  }
  return parseSse(body)
}

/** Do not substitute an estimate when a provider supplied impact data we cannot normalize. */
export function hasProviderImpact(body: string): boolean {
  return payloadsOf(body).some((payload) => {
    if (!payload || typeof payload !== "object") return false
    const p = payload as Record<string, any>
    return p.impact != null || p.response?.impact != null
  })
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0)

function cachedTokens(usage: Record<string, any>): number {
  const details = usage.prompt_tokens_details ?? usage.input_tokens_details ?? {}
  return num(details.cached_tokens ?? details.cache_read_input_tokens ?? usage.cache_read_input_tokens)
}

/** Some providers return a very long opaque id: keep the store readable and the key stable. */
function shortId(id: string): string {
  return id.length <= 80 ? id : `h_${createHash("sha1").update(id).digest("hex")}`
}

/**
 * For a model response that carries no usable impact: tokens only, zero energy and CO2e.
 * Understands OpenAI chat completions, OpenAI Responses and Anthropic Messages, as JSON or SSE.
 * Input tokens include cached input. Returns undefined when the body is not a model response.
 */
export function extractMissing(body: string): Extracted | undefined {
  let id = ""
  let model: string | undefined
  let input = 0
  let cacheRead = 0
  let cacheWrite = 0
  let output = 0
  let reasoning = 0
  let found = false

  const anthropicInput = (u: Record<string, any>) => num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens)

  for (const payload of payloadsOf(body)) {
    if (!payload || typeof payload !== "object") continue
    const p = payload as Record<string, any>

    const message = p.type === "message_start" ? p.message : p.type === "message" ? p : undefined
    if (message?.id && message.usage && typeof message.usage === "object") {
      id = String(message.id)
      model = typeof message.model === "string" ? message.model : model
      input = anthropicInput(message.usage)
      cacheRead = num(message.usage.cache_read_input_tokens)
      cacheWrite = num(message.usage.cache_creation_input_tokens)
      output = num(message.usage.output_tokens)
      found = true
      continue
    }

    if (p.type === "message_delta" && p.usage && typeof p.usage === "object") {
      if (typeof p.usage.output_tokens === "number") output = p.usage.output_tokens
      if (p.usage.input_tokens != null) input = anthropicInput(p.usage)
      if (p.usage.cache_read_input_tokens != null) cacheRead = num(p.usage.cache_read_input_tokens)
      if (p.usage.cache_creation_input_tokens != null) cacheWrite = num(p.usage.cache_creation_input_tokens)
      continue
    }

    const r = p.response
    if (r?.id && r.usage && typeof r.usage === "object") {
      id = String(r.id)
      model = typeof r.model === "string" ? r.model : model
      input = num(r.usage.input_tokens)
      cacheRead = cachedTokens(r.usage)
      output = num(r.usage.output_tokens)
      reasoning = num(r.usage.output_tokens_details?.reasoning_tokens)
      found = true
      continue
    }

    if (p.id && p.usage && typeof p.usage === "object") {
      id = String(p.id)
      model = typeof p.model === "string" ? p.model : model
      input = num(p.usage.prompt_tokens ?? p.usage.input_tokens)
      cacheRead = cachedTokens(p.usage)
      output = num(p.usage.completion_tokens ?? p.usage.output_tokens)
      reasoning = num(p.usage.completion_tokens_details?.reasoning_tokens)
      found = true
    }
  }

  if (!found || !id) return undefined
  return {
    requestId: shortId(id),
    model,
    inputTokens: input,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    outputTokens: output,
    reasoningTokens: reasoning,
    energyWh: 0,
    co2g: 0,
    inferenceMs: 0,
    impactVersion: "",
  }
}

/** Turn a response body (JSON or SSE) into a record, or undefined when it carries no impact. */
export function extractRecord(body: string): Extracted | undefined {
  const payloads = payloadsOf(body)

  for (const payload of payloads.reverse()) {
    if (!payload || typeof payload !== "object") continue
    const p = payload as Record<string, any>
    const impact = normalizeImpact(p.impact)
    if (!impact) continue
    const usage = p.usage ?? {}
    return {
      requestId: String(p.id ?? ""),
      model: typeof p.model === "string" ? p.model : undefined,
      inputTokens: usage.prompt_tokens != null
        ? num(usage.prompt_tokens)
        : num(usage.input_tokens) + (usage.cache_read_input_tokens != null || usage.cache_creation_input_tokens != null
          ? num(usage.cache_read_input_tokens) + num(usage.cache_creation_input_tokens)
          : 0),
      cacheReadTokens: cachedTokens(usage),
      cacheWriteTokens: num(usage.cache_creation_input_tokens),
      outputTokens: num(usage.completion_tokens ?? usage.output_tokens),
      reasoningTokens: num(usage.completion_tokens_details?.reasoning_tokens ?? usage.output_tokens_details?.reasoning_tokens),
      energyWh: impact.energyWh,
      co2g: impact.co2g,
      inferenceMs: impact.inferenceMs,
      impactVersion: impact.version,
    }
  }
  return undefined
}
