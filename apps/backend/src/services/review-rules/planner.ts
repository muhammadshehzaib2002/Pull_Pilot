import type { AiPrConfig } from '../config.service';
import type { RuleRecord } from '../rules.service';
import type { ReviewGroupPlan } from '../review-groups';
import { resolveRules, rolloutMode, mergeGlobalGuidelines, type ResolvedRules } from './resolver';

/** Resolve once before dispatch. Persist this map inside the encrypted plan. */
export function resolveGroupRules(plan: ReviewGroupPlan, config: AiPrConfig, dashboard: RuleRecord[] = [],
  repositoryId?: string, env: NodeJS.ProcessEnv = process.env): Record<string, ResolvedRules> {
  const active = dashboard.filter(rule => rule.enabled);
  const globals = mergeGlobalGuidelines(config.guidelines, active);
  const scoped = active.filter(rule => (rule.include?.length || rule.exclude?.length) && rule.guideline && rule.enforcement !== 'DETERMINISTIC')
    .map(rule => ({ id: `dashboard:${rule.id}`, guideline: rule.guideline!, include: rule.include, exclude: rule.exclude }));
  const mode = rolloutMode(env, repositoryId);
  return Object.fromEntries(plan.groups.map(group => [group.id,
    resolveRules(group.paths, globals, config.review_rules, scoped, mode)]));
}
