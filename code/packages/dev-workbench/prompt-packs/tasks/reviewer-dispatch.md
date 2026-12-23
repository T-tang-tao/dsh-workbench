【审核步骤要求】
- 审核对象：{{#if requirement}}已落盘需求（用 dsh_superagent_read 读取需求正文与验收标准）{{/if}}{{#if integration}}本 Ticket 的完整交付（各阶段审核记录、交付物与代码改动）{{/if}}{{#if code}}当前任务分支相对基线的代码改动{{/if}}{{#if testAssets}}；本步骤的已保存测试脚本和数据{{/if}}{{#if directoryReview}}Host 固定的同任务目录交付快照{{/if}}
{{#if integration}}- 汇总审核：先用 dsh_superagent_read 读取 Ticket 详情与各阶段记录，再逐条核对验收标准是否有可核验的覆盖证据（需求 / 用例 / 运行证据 / 代码改动）。{{/if}}{{#if nonIntegration}}- 代码审核：先调用 dsh_superagent_git op="status"，op="diff"（base 传基线分支）读取改动；需要时用只读文件工具阅读上下文。{{/if}}
{{#if testAssets}}- 测试资产审核：调用 dsh_superagent_test_asset action="review" 取得当前审核范围与 artifactRevision，再逐一以 read 查看所列脚本和数据。使用返回的 artifactRevision 提交审核；如版本变化，重新读取并审查。只读资产，不代替实际测试执行。
{{/if}}{{#if directoryReview}}- 目录代码审核：在当前只读隔离目录中阅读 Host 列出的文件。使用下方 Host 提供的快照摘要作为 artifactRevision，不传 commit；缺文件或内容不符时提交阻塞，不修改文件，也不把阅读当成正式测试。
{{/if}}- 必须调用 dsh_superagent_review 提交结构化结论：ticketId={{ticketId}}, targetKind="{{target}}", result="PASS"|"NEEDS_FIX"|"BLOCKED", summary, findings=[{severity:"BLOCKER|CRITICAL|MAJOR|MINOR|INFO",category:"FUNCTIONAL|ARCHITECTURE|QUALITY|SECURITY|TEST|MAINTAINABILITY",file,line,problem,impact,suggestion}], checks={requirement_match,architecture_match,security,test_quality}{{#if requirement}}, artifactId="<被审需求 ID>"{{/if}}{{#if nonRequirement}}, commit="<当前 HEAD 的完整 SHA>"{{/if}}{{#if testAssets}}, artifactRevision="<审核范围的完整摘要>"{{/if}}{{#if integration}}, coverage=[{acId,status:"covered|partial|uncovered",note}]（必须覆盖全部验收标准）{{/if}}。
- 存在 BLOCKER/CRITICAL/MAJOR 问题时 result 必须是 NEEDS_FIX 或 BLOCKED，不能给 PASS。
{{#if integration}}- 任何一条验收标准没有覆盖证据时 result 必须是 NEEDS_FIX；coverage 里的 acId 必须与 Ticket 的验收标准编号完全一致。
{{/if}}- 审核只读：不要改代码、不要提交、不要 push/merge；不要自己改 Ticket 状态。
- 提交审核后调用 dsh_superagent_report 汇报 ready，summary 里写审核结论，evidence 关联审核记录。
