import { defineConfig } from 'vitest/config'

// code/ 是独立 pnpm 工程（不纳入 dsh-base 根 workspace），使用自带 vitest 3。
// 根 vitest.config.ts 只覆盖 src/**，两边互不串场。
export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    pool: 'forks',
    include: ['packages/dev-workbench/tests/**/*.test.ts', 'packages/superagent/tests/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/lib/**'],
  },
})
