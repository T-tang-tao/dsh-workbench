---
title: GitHub Actions CI/CD 发布说明
type: engineering-guide
created: 2026-11-22
updated: 2026-11-22
status: active
audience: 维护者
---

# GitHub Actions CI/CD 发布说明

本仓库的插件包由 `.github/workflows/plugin-release.yml` 构建，不把构建产物重新提交到 `release/`。

## `dev` 分支

每次 push 或 PR 合并到 `dev` 后，工作流会安装锁定版本的 pnpm 依赖，执行 `pnpm verify`，执行 `pnpm pack:plugin` 与 `node tools/check-package.mjs`，生成 `.tgz` 与 SHA256 文件，并上传为 GitHub Actions Artifact，保留 30 天。

Artifact 名称包含插件版本和提交 SHA，可在对应 GitHub Actions 运行记录中下载最新开发包。

## 本地自动同步 test Profile

`dev` 代码更新后，除 GitHub Actions 构建 Artifact 外，本地还需要把新包安装到 `test` Profile（3094）。标准入口：

```powershell
cd code
pnpm dev:sync          # verify → pack → check → 停旧 → remove/add → 重启 → 核对 SHA256
pnpm dev:sync:fast     # 跳过 verify，只打包安装
pnpm hooks:install     # 安装 post-merge / post-checkout，dev 更新后后台自动同步
```

同步脚本 `code/tools/sync-test-profile.mjs` 只在 `dev` 分支执行；work 分支、dirty 工作区默认拒绝。产物、日志、备份与状态写入 `tmp/dev-sync/{artifacts,logs,backup,state.json}`；同一时间只允许一个同步进程。安装前备份 Profile 清单与当前本地包，失败时保留备份并输出原因。GitHub Release 仍只由 tag 触发，本地同步不创建 Release。

## `master` 发布集成

`master` 只接收 `dev` 上已验收内容的整体合入（`git merge --no-ff dev`），不在 `master` 上单独提交；合入后 `master` 与 `dev` 的文件树一致。正式 tag 打在该合入提交或对应的 `dev` 提交上。

## 正式 Release

正式发布使用版本 tag，tag 必须与 `code/packages/dev-workbench/package.json` 的版本一致：

```powershell
# 先将 package.json version 改为 0.1.6，并合并到 dev
git tag v0.1.6
git push origin v0.1.6
```

`v*.*.*` tag 会触发相同的验证和打包流程，然后创建 GitHub Release，上传插件包和 `SHA256SUMS.txt`。如果 tag 版本与 package.json 不一致，发布任务会失败，不会创建错误版本的 Release。

## 约束

- `dev` 构建包是 CI Artifact，不是正式 GitHub Release；
- `tmp/` 保持忽略，避免把二进制构建产物提交进源码仓库；历史 `release/` 目录已删除；
- tag 发布需要仓库 Actions 允许 `contents: write`；
- 版本号以 `code/packages/dev-workbench/package.json` 为唯一来源。
