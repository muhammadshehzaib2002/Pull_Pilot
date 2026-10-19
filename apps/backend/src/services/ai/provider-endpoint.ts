import { AiRequestError } from './ai-request-policy';

/** Prevent a stale custom URL from sending a company's vault key to another. */
export function assertProviderEndpoint(provider: 'GROK' | 'GROQ', value: string): void {
  try {
    const url = new URL(value);
    const hosts = provider === 'GROK' ? ['api.x.ai', 'us.api.x.ai'] : ['api.groq.com'];
    const path = provider === 'GROK' ? '/v1' : '/openai/v1';
    if (url.protocol !== 'https:' || !hosts.includes(url.hostname) || url.port ||
        url.username || url.password || url.search || url.hash ||
        ![path, `${path}/`].includes(url.pathname)) throw new Error();
  } catch {
    throw new AiRequestError('ai-invalid-configuration', provider === 'GROK' ? 'Grok' : 'Groq');
  }
}
