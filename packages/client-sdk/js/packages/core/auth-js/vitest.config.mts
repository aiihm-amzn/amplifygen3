import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}'],
    environment: 'node',
    // The jsdom suites assert on URLs built from the page origin; this is the origin Jest's jsdom used.
    environmentOptions: { jsdom: { url: 'http://localhost/' } },
    silent: true,
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['json', 'html', 'lcov'],
      include: ['src/**/*.{js,ts,tsx}'],
      exclude: ['**/vendor/**'],
    },
  },
})
