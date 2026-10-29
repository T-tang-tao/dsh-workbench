---
title: pytest 测试命名与身份
---

# 命名与身份

case_id 全小写 `<前缀>_<模块>_<功能>_<测试点>_<两位序号>`，同一场景从设计、数据到结果沿用一个稳定 ID。ID 不设长度上限，前缀较长（如 `ORDER_CENTER`）时仍按结构合法，末尾序号必须为数字。测试文件为 `test_<功能>_<测试点>_<序号>.py`，编号不回收。模块数据置于 `testcases/<module>/data/`。

priority 和 type 从 YAML 筛选；纯原生 pytest 以实际收集 nodeid 为身份。参数化单项用完整 nodeid 选择，canonical case ID 选择其关联执行项；keyword 仅形成交集。未实现与 manual/planned 不能统计为实际执行通过。

环境保留 `test_data/env-<env>.yaml`。collect 与 run 直接接收 project/env/suite/level/case/nodeid/keyword/report/output/rerun-failed 参数，不新增固定运行配置。
