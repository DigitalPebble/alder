import type { CallRecord } from "./impact.ts"

export type CarbonIntensity = {
  gco2ePerKwh: number
  location: string
}

export const DEFAULT_CARBON_INTENSITY: CarbonIntensity = {
  gco2ePerKwh: 287,
  location: "AWS us-east-1 (methodology baseline)",
}

const METHODOLOGY_BASELINE_G_PER_KWH = 287
const CACHE_READ_FACTOR = 0.08

// Claude Carbon factors, in gCO2e per million tokens. Source and derivation:
// https://github.com/gwittebolle/claude-carbon/blob/main/METHODOLOGY.md
const CLAUDE_FACTORS = {
  haiku: { input: 2, output: 42 },
  sonnet: { input: 39, output: 826 },
  opus: { input: 78, output: 1652 },
  fable: { input: 156, output: 3304 },
} as const

type ModelFamily = keyof typeof CLAUDE_FACTORS

type EstimateInput = {
  call: Pick<CallRecord, "inputTokens" | "cacheReadTokens" | "outputTokens">
  providerID?: string
  model?: string
  carbonIntensity: CarbonIntensity
}

type EstimateValues = Pick<CallRecord, "energyWh" | "co2g" | "embodiedCo2g"> & {
  modelFamily?: string
  carbonIntensityGPerKwh: number
  carbonIntensityLocation: string
}

type EstimationMethod = {
  id: string
  version: string
  estimate(input: EstimateInput): EstimateValues | undefined
}

export type Estimate = EstimateValues & {
  methodologyId: string
  methodologyVersion: string
}

export function carbonIntensityFromOptions(options: unknown): CarbonIntensity {
  const value = (options as { carbonIntensity?: unknown } | undefined)?.carbonIntensity
  if (!value || typeof value !== "object") return DEFAULT_CARBON_INTENSITY

  const candidate = value as Record<string, unknown>
  const gco2ePerKwh = candidate.gco2ePerKwh
  if (typeof gco2ePerKwh !== "number" || !Number.isFinite(gco2ePerKwh) || gco2ePerKwh < 0) {
    return DEFAULT_CARBON_INTENSITY
  }

  const location = typeof candidate.location === "string" && candidate.location.trim()
    ? candidate.location.trim()
    : "User configured"
  return { gco2ePerKwh, location }
}

function claudeFamily(providerID: string | undefined, model: string | undefined): ModelFamily | undefined {
  const normalizedModel = model?.toLowerCase() ?? ""
  if (!normalizedModel) return undefined
  if (providerID?.toLowerCase() !== "anthropic" && !normalizedModel.includes("claude")) return undefined

  if (normalizedModel.includes("fable") || normalizedModel.includes("mythos")) return "fable"
  if (normalizedModel.includes("opus")) return "opus"
  if (normalizedModel.includes("sonnet")) return "sonnet"
  if (normalizedModel.includes("haiku")) return "haiku"
  return undefined
}

const claudeCarbon: EstimationMethod = {
  id: "claude-carbon",
  version: "1",
  estimate({ call, providerID, model, carbonIntensity }) {
    const family = claudeFamily(providerID, model)
    if (!family) return undefined

    const factors = CLAUDE_FACTORS[family]
    const inputTokens = Math.max(0, call.inputTokens)
    const cacheReadTokens = Math.min(inputTokens, Math.max(0, call.cacheReadTokens ?? 0))
    const outputTokens = Math.max(0, call.outputTokens)

    // Factors include the methodology's baseline grid intensity. Convert to Wh first,
    // then apply the configured intensity so the location assumption is explicit.
    const co2AtBaselinePerMillion =
      (inputTokens - cacheReadTokens) * factors.input +
      cacheReadTokens * factors.input * CACHE_READ_FACTOR +
      outputTokens * factors.output
    const energyWh = (co2AtBaselinePerMillion / 1_000_000) * (1000 / METHODOLOGY_BASELINE_G_PER_KWH)
    const co2g = (energyWh / 1000) * carbonIntensity.gco2ePerKwh

    return {
      energyWh,
      co2g,
      modelFamily: family,
      carbonIntensityGPerKwh: carbonIntensity.gco2ePerKwh,
      carbonIntensityLocation: carbonIntensity.location,
    }
  },
}

// Keep methodology selection separate from capture and aggregation. New methods can
// implement this contract and be added here without changing the response hook.
const ESTIMATORS: EstimationMethod[] = [claudeCarbon]

/** Estimate a supported model call. Returns undefined when no registered method matches. */
export function estimateImpact(call: EstimateInput["call"], input: Omit<EstimateInput, "call">): Estimate | undefined {
  const methodInput = { ...input, call }
  for (const method of ESTIMATORS) {
    const estimate = method.estimate(methodInput)
    if (estimate) return { ...estimate, methodologyId: method.id, methodologyVersion: method.version }
  }
  return undefined
}
