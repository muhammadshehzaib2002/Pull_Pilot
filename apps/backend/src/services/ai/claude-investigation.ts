import { runInvestigation } from './investigation-loop';
export { INVESTIGATION_TOOLS } from './investigation-loop';

/** Keep the original Claude entry point while every provider shares the loop. */
export const runClaudeInvestigation = (input: Omit<Parameters<typeof runInvestigation>[0], 'provider'>) =>
  runInvestigation({ ...input, provider: 'CLAUDE' });
