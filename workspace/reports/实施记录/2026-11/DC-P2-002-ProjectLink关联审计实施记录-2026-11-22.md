# DC-P2-002 ProjectLink 关联审计实施记录（2026-11-22）

## 1. 状态

- **任务：** `DC-P2-002`
- **分支：** `work/DC-P2-002-project-link-audit`（已删除）
- **基线：** 本地 `dev`，提交 `4e086e0`（已包含 DC-P1-004、DC-P2-001）
- **当前阶段：** 已合入本地 `dev`（merge commit `2f74e63`）；实现、定向验证、`pnpm verify:full`、打包、test Profile 安装、SHA256 核对和安装后浏览器验收均已通过，用户已确认当前 TODO 收尾，本任务记录为「已验收」
- **后续边界：** 不启动 `P6-007/P7`；只操作 `test` Profile（3094），不重建 Profile、不部署 Desktop

## 2. 实施内容

- 在 Work 聚合内新增追加式 `projectLinkHistory`，与 `projectLinks`、Work `revision`、`updatedAt` 同一 Storage row 持久化，不建立第二份 ProjectLink 账本。
- Work 创建时若存在 `origin.sourceRef`，在同一条创建记录中写入来源 Project 关联及 `linked` 审计事件。
- `linkProject` 写入 Project 关联时追加 `linked` 事件；切换主 Project 时在同一 CAS 更新中追加旧主关联的 `primary_demoted` 事件；每个事件记录 Work、Project、Link、动作、操作者、时间、原因和 Work revision。
- `unlinkProject` 在删除当前关联的同一 CAS 更新中追加 `unlinked` 事件，保留 Work 和完整历史；旧 Work 行缺失新字段时由 schema 默认兼容为空数组。
- Host Remote 返回同一 Work 视图中的审计历史；未新增公共 Remote API，也未将 ProjectLink 写入暴露给 Agent Tools。

## 3. 自动验证

- `cd code && pnpm exec vitest run packages/dev-workbench/tests/work/service.test.ts packages/dev-workbench/tests/host/work.test.ts --reporter=verbose`：2 个文件、50 个测试通过。
- `cd code && pnpm typecheck`：通过。
- `cd code && pnpm verify`：通过；Vitest 124 个文件、1174 个测试通过，构建、客户端/主题/文档/内容检查通过。
- `pnpm verify` 末尾的产品文档 lint 仍报告 17 条既有 warning（无 FAIL，命令退出 0）；这些 warning 不由本任务引入，未改写既有产品文档。

## 4. 最新 dev 安装后验收

- **自动门禁：** `cd code && pnpm verify:full` 通过；Vitest 124 个文件 / 1174 个测试通过，Python 875 个通过、2 个跳过。
- **打包与安装：** `pnpm pack:plugin` 生成 `dsh-dev-workbench@0.1.5`；`node tools/check-package.mjs` 通过（473 files / 0 errors）；仅更新既有 `test` Profile（3094），未重建 Profile、未部署 Desktop。
- **产物核对：** `lib/host.js`、`lib/client.js`、`lib/client.css`、`lib/client-loader.js` 的源码构建、安装包和已安装 Profile SHA256 一致。
- **浏览器验收：** 在 `http://127.0.0.1:3094/` 实际检查 Work Center、项目关联 Work、空态/错误态、成果版本/来源/审核/晋升状态及项目资产双向回链，全部通过。
- **证据：** `workspace/reports/P2-002-安装后浏览器验收-2026-11-22.md`；截图与运行产物仅保留在本机 `tmp/p2-002-latest-dev/artifacts/`。
- **验收状态：** 用户已确认当前 TODO 收尾，本任务记录为「已验收」；P6-007/P7 不启动。

## 5. 文件与边界

- **代码：** `code/packages/dev-workbench/src/work/model.ts`、`code/packages/dev-workbench/src/work/service.ts`。
- **测试：** `code/packages/dev-workbench/tests/work/service.test.ts`、`code/packages/dev-workbench/tests/host/work.test.ts`。
- **未包含：** ProjectLink 独立 UI、跨用户/团队持久化 ACL、P6-007/P7；这些不在本轮收尾范围内。
