---
title: 本地构建与发布
type: engineering-guide
created: 2026-11-22
updated: 2026-12-08
status: active
audience: 维护者
---

# 本地构建与发布

`dev` 和 `master` 已移除自动构建/发布工作流。push、PR 合并和版本 tag 都不自动跑校验、不生成安装包、不发布。历史 Actions Artifact 只对应其标注提交，不能当作最新 `dev` 的产物。

## 手动交付

```sh
cd code
pnpm verify
pnpm pack:plugin
node tools/check-package.mjs
```

在交付记录保留完整源码 Commit、安装包名或制品定位、SHA-256 及实际完成的验证。产物不提交源码仓库。需要干净安装验证且获准后，可运行 `node tools/install-smoke.mjs --tgz <package.tgz>`；临时 Profile 和真实环境验收不是同一个门槛。可追加 `--previous <上一良好包.tgz>`，用相同宿主依次验证旧包、升级、重装、回退、再次升级和卸载。两个包须声明相同的目标宿主且归一化文件清单/内容摘要不同，压缩或 tar 元数据不同不算升级。默认通过隔离 Chromium（可指定 `DSH_INSTALL_SMOKE_BROWSER`）从本轮已认证 Web 宿主取得真实 Runtime Remote 回执：状态 ready、托管、版本一致、健康检查时间晚于本轮启动、无回退告警；不读取共享旧 state.json 作为本轮就绪证据。显式 `--skip-runtime` 仅记录为跳过。升级、回退和再次升级直接使用 DSH plugin add 原位切换，重装才先卸载。每一步在宿主启动前后核对预先写入的示例项目清单、需求台账、文档和历史报告原始字节，卸载后也立即核对；每次安装、宿主关闭后均核对归档摘要与全部安装文件，拒绝未打包的残留文件；仅排除包管理器依赖目录与对应在包源码的 Runtime Python 缓存。结果只覆盖临时 Profile，不替代真实设备入口和用户资产验收。未指定旧包时只测安装、重装和卸载。

## 本地 test Profile

获准更新本地 test Profile 时可从 `code/` 运行 `pnpm dev:sync`（验证、打包、停旧实例、重装、重启并按 SHA256 不可变候选包安装并逐个核对全部包内文件）。`pnpm dev:sync:fast` 跳过验证。已安装 `pnpm hooks:install` 的本地副本可在更新 `dev` 后自动同步自己的 test Profile；这不运行 GitHub Actions，也不替代维护者验收。同步工件、日志和备份在 `tmp/dev-sync/`。

## 版本证据与正式发布

`master` 只整体接收已验收的 `dev`，不直接开发。维护者如需创建正式 Release，先核对插件 package.json 版本、完整 Commit、实际制品和 SHA-256；版本 tag 不触发远端发布，推送 tag 或上传须由维护者另行授权。

版本计划只负责登记：将 active 版本人工推进为 released 时，记录完整发布 Commit、安装包标识和 SHA-256、验收报告或 Run 编号，以及本地 Git 检查时的基线提交。应用只证明该 Commit 已进入本地可见基线，不校验外部制品内容，不声称真实验收通过，也不运行构建、部署或回滚。没有记录的历史版本仍可读，不补造证据。

## 发布后问题与回退

从版本详情「记录版本问题」进入已有问题台账，来源固定绑定版本 ID 和发布 Commit，版本详情也可回查这些条目。仅记实际观察到的问题或健康检查异常；不自动生成需求或改变问题状态。若需要回退，先在问题中记录异常证据、当前包与上一已知良好版本的 Commit/包哈希，由维护者审核回退范围与目标后执行。随后把实际回退结果和复验记录补到原问题。WorkBench 不自动执行部署或回退。

### DSH 桌面宿主版本迁移（2026-12-25）

TT 宿主升级至 0.3.0-rc.5 后会拒绝仅声明 0.3.0-rc.4 的插件。候选迁移将 engines.dsh、全部版本化 DSH peer/build SDK、生成器和宿主题令牌同步至 rc.5，重新生成锁文件与构建产物，并在无凭证隔离桌面验证真实入口和旧资产。当前候选只声明实际验证的 rc.5；旧 rc.4 候选包独立保留用于同版宿主回滚，不扩大引擎范围、不启用风险豁免、不修改正式 Profile。12 月 27 日真实桌面已升级到 0.4.0-rc.1，rc.5 包被原生兼容门禁拒绝并回滚；新候选按实际宿主同步 SDK、Cordis、锁文件及令牌，验收前不声明通过。旧 rc.5 包不可作为 0.4 宿主回滚包。
