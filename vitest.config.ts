import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'sdk',
          root: resolve(import.meta.dirname, 'packages/sdk'),
          include: ['tests/*.test.ts'],
          environment: 'node',
          testTimeout: 15_000,
        },
      },
      {
        test: {
          name: 'cli',
          root: resolve(import.meta.dirname, 'packages/cli'),
          include: ['tests/*.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
        },
      },
    ],
  },
})
