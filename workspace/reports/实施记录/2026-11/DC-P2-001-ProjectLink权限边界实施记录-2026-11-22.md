# DC-P2-001 ProjectLink 权限边界实施记录（2026-11-22）

## 1. 状态

- 任务：`DC-P2-001`
- 分支：`work/DC-P2-001-project-acl`
- 基线：本地 `dev`，已包含 DC-P1-004
- 当前阶段：已合入本地 `dev`（merge commit `bc27eba`），实现与定向验证完成
- 后续边界：本轮不引入多租户用户目录或新的持久化 ACL 表；当前 Host 仍以单用户工作区登记为 Project 资源边界

## 2. 实施内容

- 新增 `WorkProjectAccessRequest` / `WorkProjectAccessResolver`，将 `actorId`、`projectId` 和 `read/link/unlink` 动作显式传入 Work Service。
- `linkProject`、`unlinkProject`、`listProjectWorks` 及 legacy Project 投影读取均在服务层复核 Project 权限；拒绝统一返回 `WORK_PROJECT_ACCESS_DENIED`，不依赖 UI 隐藏入口。
- Host Remote 不再把调用方硬编码为 `user`：通过 `callerSessionId()` 传递执行身份；当前单用户 Host 策略允许已登记 Project 的读取，link/unlink 仅允许本地 human actor `user`。
- Project 关联 Remote 和 Agent Tool surface 均保持 Agent 排除，避免 Agent 通过工具绕过 Host 权限边界。

## 3. 自动验证

- `cd code && pnpm exec vitest run packages/dev-workbench/tests/work/service.test.ts packages/dev-workbench/tests/host/work.test.ts --reporter=verbose`：2 个文件、49 个测试通过。
- 覆盖调用方身份传递、link 越权拒绝、Project 读取越权拒绝、unlink 越权拒绝及允许路径。
- `pnpm verify` 与合入后的全量回归在后续门禁统一执行；本记录不宣称已验收；最终全量门禁和在线验收仍按当前收尾范围执行。

## 4. 边界与结论

- 本轮把 ProjectLink 权限检查从隐含的“已登记”布尔值提升为显式 actor/action 授权点，并保留当前单用户工作区的现实边界。
- 尚未实现远程多用户/多角色 ACL 的持久化策略；若后续引入协作身份，应替换 Host 的 resolver，不应把 workspace registration 误称为多租户授权。
