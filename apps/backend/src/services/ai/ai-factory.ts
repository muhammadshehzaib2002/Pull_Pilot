import { AiProvider } from '@prisma/client';
import { BaseAiProvider } from './providers/base.provider';
import { GeminiProvider } from './providers/gemini.provider';
import { OpenAiProvider } from './providers/openai.provider';
import { ClaudeProvider } from './providers/claude.provider';
import { GrokProvider } from './providers/grok.provider';
import { GroqProvider } from './providers/groq.provider';
import { DeepSeekProvider } from './providers/deepseek.provider';
import { OllamaProvider } from './providers/ollama.provider';
import { AiRequestError } from './ai-request-policy';

export class AiProviderFactory {
  static getProvider(providerType: AiProvider, apiKey: string): BaseAiProvider {
    if (providerType !== AiProvider.OLLAMA && !apiKey?.trim()) throw new AiRequestError('ai-invalid-key', providerType);
    switch (providerType) {
      case AiProvider.GEMINI:
        return new GeminiProvider(apiKey);
      case AiProvider.OPENAI:
        return new OpenAiProvider(apiKey);
      case AiProvider.CLAUDE:
        return new ClaudeProvider(apiKey);
      case AiProvider.GROK:
        return new GrokProvider(apiKey);
      case AiProvider.GROQ:
        return new GroqProvider(apiKey);
      case AiProvider.DEEPSEEK:
        return new DeepSeekProvider(apiKey);
      case AiProvider.OLLAMA:
        return new OllamaProvider(apiKey);
      default:
        throw new Error(`Unknown or unsupported AI Provider: ${providerType}`);
    }
  }
}
