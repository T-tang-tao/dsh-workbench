---
title: 测试资产模板
type: template-index
---

# 测试资产模板

使用原生文件工具将 [项目骨架](projects/_template/AGENTS.md) 复制到资产工作区，再填写项目清单并在 `DEV_WORKSPACE.yaml` 注册。模板不含真实账号、运行结果或生产地址。

- [规格与数据模板](specs/case-template.md)
- [命名规范](specs/naming-convention.md)
- [工作区注册表示例](projects/TEST_WORKSPACE.example.yaml)

执行参数来自工作台、共享工具或包内 `runtime/cli.py` 的 collect/run 操作。项目只维护 `test_data/env-*.yaml` 环境资产，无需生成额外运行配置文件。草稿用例保持 planned，真实实现与评审完成后再变更状态。
