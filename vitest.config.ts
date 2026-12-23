import { defineConfig } from 'vitest/config';

// Blank, so tests never use the real keys in .env: they would be slow, change with the service, and spend the day's allowance.
const env = Object.fromEntries(['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'CRICKET_API_KEY', 'RAPIDAPI_KEY'].map((k) => [k, '']));

export default defineConfig({ test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000, env } });
