import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        // Integration tests run server code, also in jsdom files: Payload 4's
        // `browser` export (dist/exports/shared.js) has no buildConfig or Local API.
        resolve: {
          conditions: ['@delmaredigital/source', 'module', 'node', 'development|production'],
        },
        ssr: {
          resolve: {
            conditions: ['@delmaredigital/source', 'module', 'node', 'development|production'],
          },
        },
        test: {
          name: 'plugin-integration',
          root: 'packages/payload-experiments',
          include: ['tests-integration/**/*.itest.ts'],
          environment: 'node',
          globals: true,
          pool: 'forks',
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
          env: { NODE_ENV: 'test' },
        },
      },
    ],
  },
})
