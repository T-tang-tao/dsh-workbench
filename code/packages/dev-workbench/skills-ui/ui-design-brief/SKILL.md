---
title: UI 设计简报
name: ui-design-brief
description: 为 major/new 设计任务写 Design Brief 时使用；Use when turning a confirmed requirement into a reviewable design brief with scope, screens, states, source revisions and open questions.
---

# UI 设计简报

把已确认的需求转成设计任务的可评审输入。Brief 不是需求副本，不新增未经确认的产品范围、流程或权限。

## 必填内容

- 目标用户、用户任务、背景与问题。
- 本次包含与不包含、涉及页面/流程、非目标。
- 来源需求 ID 与 revision、相关 AC、产品文档章节。
- 平台、视口、现有设计系统约束、技术栈。
- 可达状态（normal / empty / loading / error / permission / offline / conflict 或业务状态）。
- 验收口径、风险、未决问题和责任人。

## 步骤

1. 读取来源需求、产品文档相关章节、当前设计基线和设计系统快照。
2. 在 SuperAgent 隔离执行中，来源资产从 `dsh_dev_get_workspace` 返回的 `workspaceRoot` 读取；不要求未提交需求出现在隔离 Worktree。产物写当前执行工作区。
2. 逐条确认「本次要改变什么、不改变什么」；范围外内容写入不包含。
3. 给每个来源写 ID 与 revision；找不到 revision 时标记 `missing`，不猜。
4. 从业务状态和权限推导可达状态；业务不适用时写明理由，不机械套用。
5. 生成 Brief 草稿并在对话里先给用户确认；用户确认后才落盘。
6. 来源 revision 变化时追加新版本，不覆盖旧 Brief。

## 输出

- `brief.md`（Markdown，建议 ≤ 8,000 字符）。
- `unresolved[]`：缺产品规则、缺数据字段、缺权限说明、缺页面来源。
- 版本信息：designId、version、来源 revision、生成者、时间。

## 禁止

- 把需求正文整段复制成 Brief。
- 缺产品规则时自行补全业务行为；缺字段时编造字段名。
- 用模糊词代替可验证的范围或状态。
- 把 Brief 当成已批准设计基线。
