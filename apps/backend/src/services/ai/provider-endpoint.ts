import { AiRequestError } from './ai-request-policy';

/** Prevent a stale custom URL from sending a company's vault key to another. */
export function assertProviderEndpoint(provider: 'GROK' | 'GROQ' | 'DEEPSEEK' | 'OLLAMA', value: string): void {
  try {
    const url = new URL(value);
    // Ollama is intentionally operator-configured, including private LAN hosts.
    // No client request or repository content may supply this deployment URL.
    const hosts = provider === 'GROK' ? ['api.x.ai', 'us.api.x.ai']
      : provider === 'GROQ' ? ['api.groq.com'] : ['api.deepseek.com'];
    const paths = provider === 'GROQ' ? ['/openai/v1', '/openai/v1/']
      : provider === 'DEEPSEEK' ? ['/', '/v1', '/v1/'] : ['/v1', '/v1/'];
    if ((provider === 'OLLAMA' ? !['http:', 'https:'].includes(url.protocol)
      : url.protocol !== 'https:' || !hosts.includes(url.hostname) || !!url.port) ||
        url.username || url.password || url.search || url.hash ||
        !paths.includes(url.pathname)) throw new Error();
  } catch {
    const label = { GROK: 'Grok', GROQ: 'Groq', DEEPSEEK: 'DeepSeek', OLLAMA: 'Ollama' };
    throw new AiRequestError('ai-invalid-configuration', label[provider]);
  }
}
