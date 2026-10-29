"""通用函数层（utils）。

与项目无关、可独立 import 的工具集合。Agent 编写用例时按需引入：
- config:      加载 env-<env>.yaml 环境配置
- logger:      贯穿 case_id 的统一日志
- jsonpath:    body.code / body.list[0].id 这类取值
- context:     步骤间变量 + 占位符解析（{uuid}/{env.x}/{var}）
- retry:       指数退避重试装饰器（断言失败严禁重试）
- http_client: 统一 HTTP 封装（超时/401 刷新/埋点）
- probe:       env-check 探活契约解析与执行（issue #29）
- db_client:   MySQL / PostgreSQL / SQLite 连接与断言
- ssh_client:  Linux（paramiko）命令执行与文件传输
- assert_engine: 四层断言引擎（L1 协议 / L2 业务码 / L3 字段 / L4 持久化）
- data_loader: YAML/Excel 用例加载与参数化展开
- executor:    单用例执行器（串联步骤-提取-断言，用例文件只需薄封装）
- result_builder: result.json 收集与落盘
"""
