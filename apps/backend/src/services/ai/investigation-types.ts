/** Deployment opt-in only. Repository prompts cannot enable this capability. */
export const investigationEnabled = (provider: string, env = process.env) =>
  ['OPENAI', 'GEMINI', 'CLAUDE', 'GROK', 'GROQ', 'DEEPSEEK', 'OLLAMA'].includes(provider) && env.REVIEW_INVESTIGATION_ENABLED === 'true';

export type InvestigationReason = 'TURN_LIMIT' | 'TOOL_LIMIT' | 'SOURCE_LIMIT' | 'OUTPUT_LIMIT' |
  'TREE_PARTIAL' | 'TOOL_UNAVAILABLE' | 'SEARCH_PARTIAL' | 'INTERRUPTED';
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
}
