export type CallRecord = {
  requestId: string
  ts: number
  sessionID?: string
  project?: string
  providerID?: string
  model?: string
  kind?: string
  gitBranch?: string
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

/** Turn a response body (JSON or SSE) into a record, or undefined when it carries no impact. */
export function extractRecord(body: string): Pick<CallRecord, "requestId" | "model" | "inputTokens" | "outputTokens" | "reasoningTokens" | "energyWh" | "co2g" | "inferenceMs" | "impactVersion"> | undefined {
  const trimmed = body.trimStart()
  let payloads: unknown[]
  if (trimmed.startsWith("{")) {
    try {
      payloads = [JSON.parse(trimmed)]
    } catch {
      payloads = parseSse(body)
    }
  } else payloads = parseSse(body)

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
