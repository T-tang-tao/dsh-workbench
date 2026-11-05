---
title: 测试工程师工作台模块化实施计划
type: implementation-plan
created: 2026-10-21
updated: 2026-10-22
status: active
---

# 测试工程师工作台实施计划

**Goal:** 从真实需求、设计、自动化、执行和缺陷资产建立可追溯工作台，让工程师按工作对象操作并将任务交给 Agent。

**Architecture:** Python 负责外部资产投影与测试执行，Host 负责共享服务、缓存及进程生命周期，Client 按业务模块展示共享快照；Agent 使用同一服务和项目资产。沿用 DSH 0.2.1-rc.2 与 Typert，不加入根 workspace。

**Spec:** [模块规格](../../modules/workbench.md)

## 约束

- 保留用户资产、不可覆盖归档、精确 nodeid、环境门禁及证据核验；不生成 run.yaml。
- 只更新 test Profile 3094；不改 web 或 Desktop。
- 目录没有 Git 元数据，不初始化、提交或清理用户文件。
- 冷收集保留 pytest 插件兼容性；成功缓存与失效必须有测试。

## 实施

- [x] 调研已有资产、DSH 原生导航/会话契约与性能基线。
- [x] Python: 新增 assets 与 history-page CLI，CSV/需求/缺陷真实映射；静态导入消除 pytest；报告只定位目标运行。验证自定义路径、中文 CSV、分页、证据错误及原 CLI 回归。
- [x] Host: 对资产/收集按配置和文件指纹缓存、请求合并、失败不缓存；增加 refresh/assets/historyPage 共享接口和有意图的 Tool 描述，保持查询取消与进程清理语义。
- [x] Client: 七个原生侧栏入口、共享数据层与独立模块组件；需求和用例追踪、执行配置/日志、缺陷回归、分页报告和环境检查；原生 Agent 任务交接。
- [x] 整合验证: 类型/单测/构建/打包、动态 validate、prechange/verify，安装专用 test 实例并实测模块导航、执行、Agent 草稿、缓存性能、窄屏与明暗主题。

实施项已完成，实际结果见 [实施记录](../../implementation-progress.md)。插件独立验证、安装与上述页面场景通过；根 verify 的跨工程测试误收集与无 Git 的 prechange 限制已记录，未标记整体通过。真实 Agent 仅完成任务交接及共享资产/collection 只读调用；完整 Agent 正向、错误恢复、无需工具和资产写入/执行闭环仍为 `runtime-unverified`，不因本计划勾选而视为完成。

## 性能基线

Python 3.12 独立 CLI 中位数：demo workspace 183ms / project 479ms / history 365ms / collect 2934ms；OAMS project 522ms / history 492ms（冷读2293ms）/ collect 3038ms。主要固定成本为 pytest 插件导入；静态 project 误导入 pytest 约304ms。历史不再作为项目展示前置依赖，不默认关闭第三方 pytest 插件。

## 调研依据

- [Azure Test Plans](https://learn.microsoft.com/en-us/azure/devops/test/overview?view=azure-devops)：需求、用例、配置、执行与追踪分离。
- [TestRail Cases API](https://support.testrail.com/hc/en-us/articles/7077292642580-Cases)：复用用例与执行历史分离，列表分页。
- [pytest invocation](https://docs.pytest.org/en/stable/how-to/usage.html)：nodeid/参数实例精确选择，collect-only，避免同进程重复 pytest.main 的模块缓存影响。
