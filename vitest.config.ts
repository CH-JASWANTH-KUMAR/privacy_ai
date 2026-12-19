import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['tests/browser/**/*.test.ts'],
    clearMocks: true,
    restoreMocks: true,
  },
});
