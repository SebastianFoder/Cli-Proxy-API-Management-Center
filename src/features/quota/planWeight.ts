import { normalizePlanType } from '@/utils/quota/parsers';
import {
  PRO_CODEX_PLAN_TYPE,
  PRO_LITE_CODEX_PLAN_TYPES,
  PRO_MAX_CODEX_PLAN_TYPES,
} from '@/utils/quota/planTier';
import type { QuotaProviderType } from './providers/types';

/**
 * How much quota a credential holds compared with the base plan of its provider, so the overall
 * "% left" counts 100% on a 10x account as twice 100% on a 5x account.
 * Claude: Pro 1, Max 5x 5, Max 10x 10. Codex (multiples of Plus, OpenAI changes these):
 * Pro 100 10, Pro 200 20, Pro 500 50. Unknown plans and other providers count as 1.
 */
export function planWeight(provider: QuotaProviderType, planType: string | null | undefined) {
  if (provider === 'claude') {
    // Anthropic still reports the old Max 20x tier id, but the plan is now sold and limited as 10x.
    if (planType === 'plan_max20') return 10;
    if (planType === 'plan_max5' || planType === 'plan_max') return 5;
    return 1;
  }
  if (provider === 'codex') {
    const normalized = normalizePlanType(planType);
    if (!normalized) return 1;
    if (PRO_MAX_CODEX_PLAN_TYPES.has(normalized)) return 50;
    if (normalized === PRO_CODEX_PLAN_TYPE) return 20;
    if (PRO_LITE_CODEX_PLAN_TYPES.has(normalized)) return 10;
  }
  return 1;
}
