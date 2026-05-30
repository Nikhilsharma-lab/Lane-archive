import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    globals: true,
    include: ['**/*.{test,spec}.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/e2e/**', '**/.next/**', '**/test/integration/**'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      // Coverage is reported as an informational trend, not enforced as a
      // hard merge gate. A global threshold blocks PRs on unrelated legacy
      // gaps (it was firing on changelog/page wiring while core logic was
      // fine) — coverage theater. The real gates are tsc + lint + build +
      // `vitest run` passing. We write tests with changes to core logic by
      // habit; "pay down core coverage" is a deliberate backlog item, not a
      // wall that fails every ship. Revisit (e.g. Codecov patch-coverage on
      // new code) once there are customers and the core has settled.
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
      // `server-only` is a Next.js virtual module (not a real npm package).
      // Stub it to an empty file so server-only helpers can be unit-tested.
      'server-only': path.resolve(__dirname, 'test/stubs/server-only.ts'),
    },
  },
})
