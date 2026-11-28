import { defineConfig } from 'vitest/config'

// code/ 是独立 pnpm 工程（不纳入 dsh-base 根 workspace），使用自带 vitest 3。
// 根 vitest.config.ts 只覆盖 src/**，两边互不串场。
export default defineConfig({
  test: {
    globals: false,
    environment: 'node',
    pool: 'forks',
    // 默认 5s 对这批用例太紧：生成物加载、git 子进程、临时目录 IO 在本机与 CI 都会偶发越线；
    // git/PR 用例单条在满载并发下会从 8s 涨到 60s 以上（真实 git 进程排队）。
    // 超时只防挂死，不承载断言；需要更短上限的用例自己传 timeout。
    testTimeout: 120_000,
    hookTimeout: 120_000,
    include: ['packages/dev-workbench/tests/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/lib/**'],
  },
})
