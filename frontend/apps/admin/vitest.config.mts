// Unit tests for this app (pure logic and hooks). `pnpm --filter <app> test`. End-to-end flows run against the real
// local API with Playwright from the repository root, not here.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
