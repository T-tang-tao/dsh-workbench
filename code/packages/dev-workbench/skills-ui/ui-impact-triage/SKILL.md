---
title: UI 影响判定
name: ui-impact-triage
description: 判断一个 Work 是否需要 UI 设计流程时使用；Use when classifying whether a work item has user-visible UI impact (none/minor/major/new/unknown) and recording the evidence.
---

# UI 影响判定

判断「这次工作需要先做 UI 设计吗」，并给出可复核的理由；不负责设计本身。

## 输入

- Work 目标、标题、描述与来源对象（需求 / 缺陷 / 方案 / 反馈）。
- 来源需求 ID 与 revision、相关验收标准、产品文档相关章节。
- 已有页面目录、设计基线与设计系统快照。
- 用户本次的范围、非目标和明确约束。

## 步骤

1. 判断产出是否会被用户看到或操作：页面、路由、组件、表单、表格、状态、文案、可访问性或视觉变化。
2. 找到受影响页面与共享组件/token；搜索现有页面目录与已批准基线，说明复用还是新建。
3. 判断影响等级：
   - `none`：纯后端、数据修复、内部逻辑，无用户可见变化。
   - `minor`：现有页面、组件和交互契约内的局部视觉、文案或组件微调。
   - `major`：已有页面结构、主要信息层级或核心交互变化。
   - `new`：新页面、新任务流程或新的关键用户路径。
   - `unknown`：上下文不足，无法判断；不得当作 `none`。
4. 写出判定依据、缺失上下文、涉及页面和来源 revision。
5. 发现共享 token、公共组件、导航或全局布局受影响时，按 `major` 重新评估，不因「只改 CSS」自动降为 minor。

## 输出

在报告中给出结构化块：`level`、`reason`、`screenIds[]`、`sharedComponents[]`、`missingContext[]`、`sourceRefs[]`、`suggestedNext`。结论必须能被另一个人按同样的输入复核。

## 禁止

- 未读需求、产品文档或页面上下文就声称「没有 UI 影响」。
- 把 `unknown` 写成 `none`，或用「大概」「应该」替代依据。
- 自己把判定结果标记为已批准或已记录；判定 Artifact 由主控/用户在 Work 中登记。
- 用关键词（如「CSS」「样式」）单独决定等级。
