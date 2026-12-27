import { existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const packagesRoot = resolve(import.meta.dirname, 'packages')
const packageProjects = readdirSync(packagesRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(resolve(packagesRoot, entry.name, 'tests')))
  .map((entry) => ({
    test: {
      name: entry.name,
      root: resolve(packagesRoot, entry.name),
      include: ['tests/*.test.ts'],
      exclude: ['tests/package.test.ts'],
      environment: 'node' as const,
      testTimeout: entry.name === 'cli' ? 30_000 : 15_000,
    },
  }))

// Only register post-build `sdk-package` when explicitly requested via `--project sdk-package`.
const includeSdkPackage = process.argv.includes('sdk-package')

export default defineConfig({
  test: {
    projects: [
      ...packageProjects,
      ...(includeSdkPackage
        ? [
            {
              test: {
                name: 'sdk-package',
                root: resolve(packagesRoot, 'sdk'),
                include: ['tests/package.test.ts'],
                environment: 'node' as const,
                testTimeout: 15_000,
              },
            },
          ]
        : []),
      {
        test: {
          name: 'scripts',
          root: resolve(import.meta.dirname, 'scripts'),
          include: ['*.test.ts'],
          environment: 'node',
          testTimeout: 15_000,
        },
      },
    ],
  },
})
