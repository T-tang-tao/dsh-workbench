汇总交付物、文档与验收记录，确认可交付；需要合并且已通过 review 时：GitHub 仓库用 dsh_superagent_git op="pr-merge" 合并 PR，非 GitHub 远端用 op="merge" 合并回基线分支（都需人工审批）；不做部署，不修改已 active 的需求。
