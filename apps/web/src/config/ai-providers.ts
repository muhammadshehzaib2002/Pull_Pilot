/** Public integrations, not a promise of a particular deployed model/version. */
export const AI_PROVIDERS = [
  { value: 'OPENAI', label: 'OpenAI', hint: 'OpenAI API', requiresKey: true },
  { value: 'GEMINI', label: 'Google Gemini', hint: 'Google AI API', requiresKey: true },
  { value: 'CLAUDE', label: 'Anthropic Claude', hint: 'Anthropic API', requiresKey: true },
  { value: 'GROK', label: 'xAI Grok', hint: 'xAI API · api.x.ai', requiresKey: true },
  { value: 'GROQ', label: 'Groq', hint: 'Groq API · api.groq.com', requiresKey: true },
  { value: 'DEEPSEEK', label: 'DeepSeek', hint: 'DeepSeek API', requiresKey: true },
  { value: 'OLLAMA', label: 'Ollama', hint: 'Requires operator server setup', requiresKey: false },
] as const;

export type Provider = typeof AI_PROVIDERS[number]['value'];
export const PROVIDER_NAMES = AI_PROVIDERS.map(provider => provider.label).join(', ');
