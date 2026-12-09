---
title: 研发验证的四层证据
type: design
status: active
updated: 2026-12-08
issues: 121
---

# 研发验证的四层证据（#121）

每层记录实际命令或操作、退出码或验收状态、证据位置、源码 Commit/资产版本、环境与时间。证据与当前版本不符时只作历史记录；未跑、受阻、失败和缺证都不是「通过」。Eval、独立 Reviewer 与人工发布授权是治理步骤，不是四种测试类型。

| 层 | 执行入口与证据 | 通过范围 |
|---|---|---|
| L1 静态 | 从 `code/` 手动执行 `node tools/quality-receipt.mjs L1`；类型、构建、内容、客户端、主题和文档检查的退出码 | JSON 中全部声明命令通过、源码未变。发布候选另留 `pnpm pack:plugin` 和 `node tools/check-package.mjs` 的包名与 SHA-256，不能从此 JSON 推断包已验。 |
| L2 单元 | 手动执行 `node tools/quality-receipt.mjs L2`；固定的有限 Vitest 测试文件与结果 | 只说明清单里的测试文件通过；不是全仓单元套件或覆盖率结论。 |
| L3 集成 | 正式 Workbench Run、真实归档、当时源码 SHA，与 Eval 的任务与版本校验 | 只认同项目、同仓库当前干净源码版本的有效完整归档。覆盖环境门禁、版本不匹配或无证据不能通过。开发侧等效结论不折算正式 L3。 |
| L4 真实流程 | 维护者在指定 test Profile 用新安装包执行以下验收路径，保留原始记录和人工结论 | 必须按流程完整实测；自动安装、模拟模型、单条 L3 Run、Reviewer 点头都不能代替。 |

`pnpm verify` 混合类型、Vitest、构建和静态检查，是代码改动的本地回归入口，不等于任何真实 Profile 验收。 `pnpm verify:full` 追加 Python pytest，涵盖资产和运行时测试；把运行记录与具体验证层关联，不用组合命令的总结果替代缺失证据。单层跳过由维护者记录理由、风险与替代证据；跳过仍不显示通过。

L1/L2 命令工具为人工可执行入口，**不会由 Workbench、PR 或 GitHub Actions 自动调用**。输出建议重定向到仓库外，另存诊断输出；JSON 绑定启动和结束时相同的干净 Commit。先决条件不满足时不执行任何验证。中途失败后剩余命令留为未跑。不得把手工修改的 JSON 当作 Host 机检记录，Ticket 页面当前不自动导入这两层证据。

## L4 最小真实场景

1. 从当前 dev 手工生成安装包，记录 Commit、包 SHA-256、平台、Profile 和模型配置。不要用历史 CI 的包代替新源码。
2. 新建小修 Ticket，确认范围、前置依赖、上下文与验收项。确认 Worker 首派；暂停后恢复核对旧会话已停止，且 Session/Assignment 关联与 Prompt Pack 版本正确。
3. 让 Worker 留真实 Report/交付物及带版本的证据；检查 Eval 走了预期门禁。让独立 Reviewer 审同一 HEAD，再改变 HEAD 核对旧审核禁止放行。
4. 完成验收后对照最终 Ticket、Work Run、发布或反馈证据，保留可定位 ID。若某一步受阻或跳过，标注具体原因；只有实际覆盖上述链路才记 L4 通过。

本页是验收契约，不是验收记录。
