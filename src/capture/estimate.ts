import { estimateImpact, type CarbonIntensity, type Estimate } from "../core/estimate.ts"
import type { CallRecord } from "../core/impact.ts"
import { somaEstimate, type SomaFactors } from "../core/soma.ts"

type FactorSource = { factors(model: string): Promise<SomaFactors | null | undefined> }

/** SOMA first when a client is configured; Claude Carbon when SOMA has no factors or cannot be reached. */
export async function estimateCall(
  call: Pick<CallRecord, "inputTokens" | "cacheReadTokens" | "outputTokens">,
  input: { providerID?: string; model?: string; carbonIntensity: CarbonIntensity; soma?: FactorSource },
): Promise<Estimate | undefined> {
  const { providerID, model, carbonIntensity, soma } = input
  const factors = soma && model ? await soma.factors(model) : undefined
  if (factors) return somaEstimate(call, factors, carbonIntensity)
  return estimateImpact(call, { providerID, model, carbonIntensity })
}
