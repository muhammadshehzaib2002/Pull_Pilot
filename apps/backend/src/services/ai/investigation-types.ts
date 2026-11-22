import { AiRequestError } from './ai-request-policy';

export const INVESTIGATION_PROVIDERS = ['OPENAI', 'GEMINI', 'CLAUDE', 'GROK', 'GROQ', 'DEEPSEEK', 'OLLAMA'];

/**
 * Operator-controlled: the reviewer may find, search and read files at the reviewed commit. On by default;
 * `REVIEW_INVESTIGATION_ENABLED=false` turns it off. Repository prompts cannot change it.
 */
export const investigationEnabled = (provider: string, env = process.env) => {
  const value = env.REVIEW_INVESTIGATION_ENABLED;
  if (value !== undefined && value !== 'true' && value !== 'false') throw new AiRequestError('ai-invalid-configuration');
  return INVESTIGATION_PROVIDERS.includes(provider) && value !== 'false';
};

export type InvestigationReason = 'TURN_LIMIT' | 'TOOL_LIMIT' | 'SOURCE_LIMIT' | 'OUTPUT_LIMIT' |
  'TREE_PARTIAL' | 'TOOL_UNAVAILABLE' | 'SEARCH_PARTIAL' | 'INTERRUPTED' | 'TIME_LIMIT' |
  /** Too large to leave room for tools; the group was reviewed in one pass without file reading. */
  'PROMPT_LIMIT';
export interface InvestigationReport {
  version: 1;
  status: 'COMPLETE' | 'PARTIAL';
  requests: number;
  toolCalls: number;
  reasons: InvestigationReason[];
}
export interface InvestigationToolResult {
  content: string;
  isError?: boolean;
  partial?: boolean;
  reason?: InvestigationReason;
  reasons?: InvestigationReason[];
}
export interface InvestigationToolBudget { maxOutputBytes: number }
export interface InvestigationOptions {
  execute(name: string, input: unknown, signal: AbortSignal, budget?: InvestigationToolBudget): Promise<InvestigationToolResult>;
  /** Encrypted per-group receipts, supplied by the hosted worker only. */
  checkpoint<T>(step: string, run: () => Promise<T>): Promise<T>;
  beforeTurn(): Promise<void>;
  onComplete?(report: InvestigationReport): void;
  /** Wall-clock limit for the whole conversation (default 120 s). Only benchmark adapters with slower transports set it. */
  deadlineMs?: number;
}
