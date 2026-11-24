---
title: 产品交互与可达状态
name: ui-product-ux
description: 定义页面如何工作、有哪些可达状态与恢复路径时使用；Use when specifying user flows, action semantics, permission states, failure recovery and accessibility alternatives before visual design.
---

# 产品交互与可达状态

决定界面**如何工作**，而不是它长什么样。视觉设计必须建立在这份交互结论上。

## 必须回答

- 对象、动作、作用范围、后果；哪些操作可逆、如何撤销。
- 控件/导航模式为什么匹配当前选择规模与使用频率。
- 主要动作、次要动作、危险操作及确认方式。
- 每个可达业务状态：normal、loading、empty、partial、error、permission、offline、expired/conflict。
- 状态之间的恢复路径：重试、返回、保留草稿、取消、重新加载。
- 表单输入、校验时机、错误就近展示与可访问关联。
- 键盘、焦点、辅助技术替代操作；不能把手势或 hover 作为唯一入口。
- 页面入口、返回、中断后继续；无入口或无法回到任务上下文的页面要标出。

## 输出

- User Flow：入口 → 主要动作 → 成功/失败/取消 → 后续。
- Interaction Matrix：对象 × 动作 × 权限 × 后果 × 可逆性。
- Reachable State Matrix：页面 × 状态 × 展示 × 可用操作 × 恢复。
- Open Questions：缺失的业务规则、权限、数据字段。

## 禁止

- 用视觉稿代替交互规则。
- 只画成功路径，忽略失败、空态、权限和并发冲突。
- 用「友好提示」「合理处理」这类无法验收的表述。
- 在需求未确认时自行新增业务流程或权限。
