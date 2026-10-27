import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.{test,spec}.ts'],
    env: {
      // Legacy protocol/transport fixtures exercise the original single-request path.
      // Dedicated verification tests explicitly enable the production default.
      REVIEW_FINDING_VERIFICATION_ENABLED: 'false',
      JWT_SECRET: 'unit-test-secret-DO-NOT-USE-IN-PROD',
      ENCRYPTION_KEY: 'unit-test-encryption-key-DO-NOT-USE-IN-PROD',
      FRONTEND_URL: 'http://frontend.test',
      BACKEND_URL: 'http://backend.test',
      GITHUB_CLIENT_ID: 'test-client-id',
      GITHUB_CLIENT_SECRET: 'test-client-secret',
      GROK_BASE_URL: 'https://api.x.ai/v1',
      GROK_MODEL: 'grok-4.7',
      GROQ_BASE_URL: 'https://api.groq.com/openai/v1',
      GROQ_MODEL: 'openai/gpt-oss-120b',
      DEEPSEEK_BASE_URL: 'https://api.deepseek.com/v1',
      DEEPSEEK_MODEL: 'deepseek-flash',
      OLLAMA_BASE_URL: 'http://127.0.0.1:11434/v1',
      OLLAMA_MODEL: 'qwen2.5-coder:7b',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.{test,spec}.ts', 'src/index.ts', 'src/app.ts', 'src/test-utils/**'],
    },
  },
});
