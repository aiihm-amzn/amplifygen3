import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Deno, Bun, Expo, Next.js and Playwright suites under test/ have their own runners, and the
    // .mjs/.cjs files there are plain Node scripts run by test:esm / test:cjs.
    include: ['test/**/*.test.ts'],
    exclude: [
      '**/node_modules/**',
      'test/deno/**',
      'test/integration/bun/**',
      'test/integration/expo/**',
      'test/integration/next/**',
      'test/integration/node-browser/**',
      '**/integration.browser.test.ts',
    ],
    environment: 'node',
    clearMocks: true,
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['json', 'html', 'lcov'],
      include: ['src/**/*.{js,ts}'],
      exclude: ['**/vendor/**'],
    },
  },
})
