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
  source?: "reported" | "missing"
  inputTokens: number
  outputTokens: number
  reasoningTokens: number
  energyWh: number
  co2g: number
  inferenceMs: number
  impactVersion: string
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

type Extracted = Pick<CallRecord, "requestId" | "model" | "inputTokens" | "outputTokens" | "reasoningTokens" | "energyWh" | "co2g" | "inferenceMs" | "impactVersion">

function payloadsOf(body: string): unknown[] {
  const trimmed = body.trimStart()
  if (trimmed.startsWith("{")) {
    try {
      return [JSON.parse(trimmed)]
    } catch {}
  }
  return parseSse(body)
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0)

/** Some providers return a very long opaque id: keep the store readable and the key stable. */
function shortId(id: string): string {
  return id.length <= 80 ? id : `h_${createHash("sha1").update(id).digest("hex")}`
}

/**
 * For a model response that carries no usable impact: tokens only, zero energy and CO2e.
 * Understands OpenAI chat completions, OpenAI Responses and Anthropic Messages, as JSON or SSE.
 * Input tokens include cached input (Anthropic reports it separately). Returns undefined when the
 * body is not a model response (no id, or no usage).
 */
export function extractMissing(body: string): Extracted | undefined {
  let id = ""
  let model: string | undefined
  let input = 0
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
      output = num(message.usage.output_tokens)
      found = true
      continue
    }

    if (p.type === "message_delta" && p.usage && typeof p.usage === "object") {
      if (typeof p.usage.output_tokens === "number") output = p.usage.output_tokens
      if (p.usage.input_tokens != null) input = anthropicInput(p.usage)
      continue
    }

    const r = p.response
    if (r?.id && r.usage && typeof r.usage === "object") {
      id = String(r.id)
      model = typeof r.model === "string" ? r.model : model
      input = num(r.usage.input_tokens)
      output = num(r.usage.output_tokens)
      reasoning = num(r.usage.output_tokens_details?.reasoning_tokens)
      found = true
      continue
    }

    if (p.id && p.usage && typeof p.usage === "object") {
      id = String(p.id)
      model = typeof p.model === "string" ? p.model : model
      input = num(p.usage.prompt_tokens ?? p.usage.input_tokens)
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
      inputTokens: Number(usage.prompt_tokens ?? 0),
      outputTokens: Number(usage.completion_tokens ?? 0),
      reasoningTokens: Number(usage.completion_tokens_details?.reasoning_tokens ?? 0),
      energyWh: impact.energyWh,
      co2g: impact.co2g,
      inferenceMs: impact.inferenceMs,
      impactVersion: impact.version,
    }
  }
  return undefined
}
