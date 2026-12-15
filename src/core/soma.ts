import type { CarbonIntensity, Estimate } from "./estimate.ts"
import type { CallRecord } from "./impact.ts"

export const SOMA_METHODOLOGY_ID = "soma"
export const SOMA_METHODOLOGY_URL = "https://app.somaai.earth/methodology"
export const SOMA_ATTRIBUTION = `Carbon data for SOMA estimates powered by SOMA (${SOMA_METHODOLOGY_URL}).`

/** Facility energy (Wh, PUE included) and embodied emissions (kgCO2e), per million tokens. */
export type SomaTokenFactors = { facilityWh: number; embodiedKg: number }

export type SomaFactors = {
  input: SomaTokenFactors
  cachedInput: SomaTokenFactors
  output: SomaTokenFactors
  modelClass?: string
  version: string
}

function tokenFactors(node: any): SomaTokenFactors | undefined {
  const facilityWh = node?.facility_wh
  const embodiedKg = node?.kg_co2e?.embodied
  if (typeof facilityWh !== "number" || typeof embodiedKg !== "number") return undefined
  return { facilityWh, embodiedKg }
}

/**
 * Reads the `data` object of an ai-factors response. Returns null when SOMA has no usable text
 * factors for the model: it did not recognise it (class_assumed), or the model is not a text model
 * (per-unit factors). Throws when the shape is unexpected.
 */
export function parseSomaFactors(data: unknown): SomaFactors | null {
  if (!data || typeof data !== "object") throw new Error("SOMA response has no data")
  const d = data as Record<string, any>
  if ("units" in d) return null
  if (typeof d.class_assumed !== "boolean") throw new Error("SOMA response has no class_assumed")
  // SOMA answers with its largest class for a model it does not know: do not use that
  if (d.class_assumed) return null
  const byType = d.energy?.by_token_type
  const input = tokenFactors(byType?.input)
  const cachedInput = tokenFactors(byType?.cached_input)
  const output = tokenFactors(byType?.output)
  if (!input || !cachedInput || !output) throw new Error("SOMA response has no factors per token type")
  const version = typeof d.factor_version === "string" ? d.factor_version.trim() : ""
  return {
    input,
    cachedInput,
    output,
    modelClass: typeof d.model_class === "string" ? d.model_class : undefined,
    version,
  }
}

/**
 * Energy is SOMA's facility energy; operational CO2e applies the configured carbon intensity to it.
 * Embodied emissions are kept apart so totals stay comparable with the other methods.
 * Cache writes are already counted in inputTokens and use the input factors, as in SPRUCE.
 */
export function somaEstimate(
  call: Pick<CallRecord, "inputTokens" | "cacheReadTokens" | "outputTokens">,
  factors: SomaFactors,
  carbonIntensity: CarbonIntensity,
): Estimate {
  const inputTokens = Math.max(0, call.inputTokens)
  const cached = Math.min(inputTokens, Math.max(0, call.cacheReadTokens ?? 0))
  const output = Math.max(0, call.outputTokens)
  const parts: [number, SomaTokenFactors][] = [
    [inputTokens - cached, factors.input],
    [cached, factors.cachedInput],
    [output, factors.output],
  ]
  let energyWh = 0
  let embodiedKg = 0
  for (const [tokens, f] of parts) {
    energyWh += (tokens / 1_000_000) * f.facilityWh
    embodiedKg += (tokens / 1_000_000) * f.embodiedKg
  }
  return {
    energyWh,
    co2g: (energyWh / 1000) * carbonIntensity.gco2ePerKwh,
    embodiedCo2g: embodiedKg * 1000,
    modelFamily: factors.modelClass ? `class ${factors.modelClass}` : undefined,
    carbonIntensityGPerKwh: carbonIntensity.gco2ePerKwh,
    carbonIntensityLocation: carbonIntensity.location,
    methodologyId: SOMA_METHODOLOGY_ID,
    methodologyVersion: factors.version,
  }
}
