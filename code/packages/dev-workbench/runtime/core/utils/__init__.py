"""通用函数层（utils）。

与项目无关、可独立 import 的工具集合。Agent 编写用例时按需引入：
- config:      加载 env-<env>.yaml 环境配置
- logger:      贯穿 case_id 的统一日志
- context:     步骤间变量 + 占位符解析（{uuid}/{env.x}/{var}）
- probe:       env-check 探活契约解析与执行
- data_loader: YAML/Excel 用例加载与参数化展开
- case_schema: 用例 DSL 契约校验
- executor:    单用例执行器（串联步骤-提取-断言，用例文件只需薄封装）
- result_builder: result.json 收集与落盘
- result_validation: result / env-check / manifest 联合校验
- readiness:   环境就绪检查
- project_cases: case_data YAML 绑定与参数化

接口能力已迁移到 ``testrunner.api``（http_client / db_client / ssh_client /
auth / assert_engine / jsonpath / retry）。``core/utils`` 下的同名模块是兼容
旧 import 的再导出层；新代码从 ``testrunner.api`` 引入，避免两个实现漂移。
"""
