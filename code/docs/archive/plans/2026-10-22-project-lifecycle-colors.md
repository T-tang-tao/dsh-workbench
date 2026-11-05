---
title: 内容区颜色与项目管理实施记录
type: implementation-plan
created: 2026-10-22
status: completed
---

# 内容区颜色与项目管理

规格见[工作台规格](../../modules/workbench.md)。

## 实施任务

- [x] T1：共享语义颜色、九模块标签及指标适配。
- [x] T2：Python 新建空项目、接入预览、登记与移除，清单锁/版本/原子写入及回归。
- [x] T3：Host 与 Agent Tools 接口、项目忙碌互斥、调度与缓存联动及回归。
- [x] T4：Client 项目操作表单、零项目入口、切换与缓存保护，移除快照信息。
- [x] T5：独立审查、集成回归、构建、校验、打包与 test Profile UI 验收。

## 接口约定

WorkspaceView 新增可选 revision（兼容旧快照），运行时读取总是返回清单 SHA256。
createProject 接收 workspaceRoot/expectedRevision/id/name/path?，registerProject 接收 workspaceRoot/expectedRevision/path/projectRevision，removeProject 接收 workspaceRoot/expectedRevision/projectId。均返回更新后的 WorkspaceView。
previewProject 接收 workspaceRoot/path，返回 project/revision/source/warnings；revision 是被接入项目清单与扫描配置的指纹，登记前复核。source 使用现有 SourceConfig。
所有参数经 stdin JSON 交给 CLI：create-project、preview-project、register-project、remove-project。Host 校验工作区身份，Python 校验清单版本；工作区仍须先配置。

## 协调与裁决

| 交接 | 约定与检查 |
| --- | --- |
| T1 / T4 | T1 负责 ui.tsx、styles.css 和 modules 中已有页面；T4 负责新建 Projects.tsx、store.ts、Workbench.tsx。T1 为项目弹窗预留可复用语义类，T4 不改 styles.css。 |
| T2 / T3 / T4 | 共用上述类型；主协调者负责 shared/api.ts 和 Host，Client 负责 client/api.ts。 |
| T2 自检 | 空资产从零开始，现有模板的示例不得混入；旧初始化路径不一致一并修复。 |
| T3 自检 | 项目移除与手工/定时分析、保存、正式运行互斥；扫描启动前重查登记。 |
| T4 自检 | 无项目也能创建/接入；保留各项目筛选，清除旧执行/响应；移除确认不提供删文件选项。 |

Ruling: 工作区无 Git 元数据，原地工作并以本地基线快照和此记录审查；不初始化、不提交、不删除用户文件。
Ruling: 已批准用户方案为执行规格；不因技能默认检查点再次询问是否继续。

## 验收记录

完整证据见结构化验收记录。

- 共享 Badge/Status、HTTP 方法和驾驶舱指标按六种语义着色；九模块正文与大卡片保持中性。已关联、已实现、已审阅使用蓝色，真实通过或探活成功才使用绿色。明暗主题、880/540px 无页面横向溢出；540px 项目表单位于视口内，键盘焦点保持在弹窗内。
- 删除内容底部“快照与连接信息”整个折叠区域，环境连接表单仍在环境配置页。
- 真实 test Profile 从空清单创建 orders-ui，默认目录 projects/orders-ui，七项驾驶舱指标均为零。移除后 projects 为空，新建/接入入口可用；原项目 10 个文件的 SHA256 全部保持一致。重新接入预览显示名称、稳定 ID、路径及未启用每日扫描；确认后自动切换并恢复零资产项目。
- 重复 ID/路径、非空目录、预览配置变化、清单并发更新、失败回滚，以及分析/保存/收集/执行期间移除互斥由 Python 与 Host/Client 回归覆盖；不将这些自动化回归记为逐项页面实测。
- 最终 Python 全量回归 293 passed，9 条既有依赖弃用警告；Host/Client 14 文件、107 项回归，类型检查、构建、ModuleLoader 激活/样式清理通过。动态原型 validate、包检查 173 文件/9 Skills 通过。
- 最终单包 dsh-dev-workbench-522c6334f919.tgz，仅更新专用 test Profile 3094。归档 173 个文件与安装逐字节一致；Client、Host、projects.py 也与源码构建哈希一致。在线进程 PID 59848，已恢复原 project-flow-ui 多项目验收工作区，隔离生命周期项目和证据保留。
- 根完整 verify 仍有跨工程 Vitest 误收集限制，prechange 仍受无 .git 限制；不声称根验证整体通过，不初始化 Git、不改根测试配置。无提交、推送或用户文件清理。
