# P6-003 执行隔离与 Git Worktree 实施记录（2026-11-21）

## 状态

- 任务：`DC-P6-003`
- 分支：`work/DC-P6-003-execution-isolation`
- 基线：本地 `dev` 已包含 P6-002 合并提交 `d33d22c`。
- 当前阶段：实现与定向验证完成，已在本地 `dev` 合入；merge commit `c9508af`，远程 `origin/dev` 尚未同步。

## 实现范围

- 新增 `ExecutionIsolationManager` 与 `isolations` 持久化表，租约绑定 Ticket、Assignment、Session、项目根和执行目录。
- Git 项目优先创建独立 detached Worktree；非 Git 项目复制到临时执行目录；只读审核保持共享只读目录，不写入项目。
- 为每个租约建立独立测试数据目录、报告目录和可选端口锁，环境变量写入 `DSH_RUN_ID`、`DSH_RUN_DATA_DIR`、`DSH_RUN_REPORT_DIR`、`DSH_RUN_PORT`。
- 统一校验 Ticket/Assignment/Session 路径片段和生成目录；拒绝路径穿越、同项目并发写租约和端口冲突。
- Report 完成、取消、暂停、超时、启动失败和 Host 恢复时释放租约；失败按策略保留审计记录，避免重启后遗留活动锁。
- Worker Git 操作优先使用当前活动租约的 `executionRoot`，没有租约时兼容回退 Ticket 项目根；测试中的旧 Store fake 仍可工作。

## 验证证据

- `cd code && pnpm typecheck`：通过。
- `cd code && pnpm test -- tests/superagent/isolation.test.ts tests/superagent/cancel.test.ts tests/superagent/recovery.test.ts tests/superagent/runtime.test.ts tests/superagent/wiring.test.ts`：5 个文件、22 个测试通过。
- `cd code && pnpm test -- tests/superagent/gitService.test.ts tests/superagent/prService.test.ts`：2 个文件、13 个测试通过。
- 新增测试覆盖：路径越界、同项目并发写冲突、端口冲突/释放、非 Git 项目复制与清理。

## 风险与边界

- 本记录尚不代表 PR 已合入 `dev`；合并前不标记为“已合并到 dev”。
- Git Worktree 创建由 Host 负责；若创建失败，写入型执行直接阻塞，不降级到共享写目录。
- 当前端口锁提供 Host 侧租约冲突保护，不替代操作系统端口探活；真实测试引擎仍需在 P6-006 做在线核验。
