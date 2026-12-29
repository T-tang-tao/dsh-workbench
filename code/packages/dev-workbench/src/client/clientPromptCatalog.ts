/** Browser-bundled prompt text. Runtime facts never belong in this catalog. */
export const CLIENT_PROMPT_CATALOG = {
  "client.project-init.handoff": {
    "version": 5,
    "lines": [
      "开发工作台 · 项目初始化会话",
      "初始化编号：{{initId}}",
      "资产工作区：{{workspaceRoot}}",
      "项目来源：{{source}}",
      {
        "when": "projectPath",
        "text": "用户选定的项目目录：{{projectPath}}"
      },
      {
        "when": "remoteUrl",
        "text": "远端仓库：{{remoteUrl}}{{remoteBranchSuffix}}"
      },
      {
        "when": "assetsDir",
        "text": "文档目录：{{assetsDir}}"
      },
      {
        "when": "repositoryNameWithOwner",
        "text": "GitHub 仓库：{{repositoryNameWithOwner}}"
      },
      {
        "when": "codeSourceLabel",
        "text": "用户选择的代码来源：{{codeSourceLabel}}"
      },
      {
        "when": "localCodePath",
        "text": "用户选择的本地代码目录，localCodePath: {{localCodePath}}"
      },
      {
        "when": "repoAcquisition",
        "text": "代码获取方式 acquisition: {{repoAcquisition}}。保留用户明确选择；local-existing 与 remote-only 都不得用 clone 替代。"
      },
      {
        "when": "repoDocsSource",
        "text": "文档获取方式 docsSource: {{repoDocsSource}}。按选择检查目录或清单，不擅自克隆或覆盖。"
      },
      {
        "when": "assetSourceLabel",
        "text": "用户选择的资产来源：{{assetSourceLabel}}"
      },
      {
        "when": "assetRemoteUrl",
        "text": "资产仓库：{{assetRemoteUrl}}{{assetBranchSuffix}}"
      },
      {
        "when": "gitTopology",
        "text": "用户选择的 Git 拓扑：{{gitTopology}}"
      },
      {
        "when": "suggestedName",
        "text": "用户填写的项目名称（可改）：{{suggestedName}}"
      },
      {
        "when": "suggestedId",
        "text": "用户填写的项目 ID（可改）：{{suggestedId}}"
      },
      "用户对项目的描述（原始内容）：{{brief}}",
      "你的任务：与用户沟通后产出一份可编辑的初始化方案。本轮不要自行创建目录、clone、初始化 Git 或写任何文件。",
      "执行顺序：",
      "1. 先调用 dsh_dev_inspect_project_init（只读）检查工作区现状与目标目录：清单、代码目录、文档目录与 Git 状态。",
      {
        "when": "needsGoal",
        "text": "优先规则：用户选了「我不确定，让 Agent 判断」且目标留空。只读检查后，第一问必须是项目目标（你希望这个项目解决什么问题？）。在用户说明目标前，不询问代码来源或初始化模式，不再次提供同名的不确定选项，不主动冻结计划。允许用一句话自由回答；问题卡只问这一件事，可提供通用的目标表达示例而不虚构具体需求。后续才根据真实目标判断项目来源。本规则优先于下面的通用提问格式。"
      },
      "2. 已明确的表单选择和用户原话就是回答，不重复询问；与只读检查事实一致的现有项目根、清单、代码/文档和 Git 拓扑直接保留并说明。仅询问缺失或冲突、会影响执行范围的决定；每轮只问 1 个关键问题，用 ask_user_question 提交只含这一道题的卡片；每个选项写清影响，推荐项排第一，并提供「不确定，帮我判断」和自定义回答。用户回答后在对话里复述一遍你理解到的事实，再问下一题；不要在一张卡里塞多个问题，也不要让用户翻页作答；每个问题至少给 2 个可点选项（2–4 个为佳），把候选值直接写进选项，不要提需要打字作答的开放问题。选项文案只写用户在这道题上做的选择，不得承诺引擎不执行的动作（如「+ 首次 Git 提交」「直接创建业务需求」）：初始化只做工程与资产骨架，不写业务需求、不做首次提交。",
      "3. 只读检查后即根据已有明确依据生成初稿；每轮用户回答后，调用 dsh_dev_prepare_project_init 冻结一份计划（传 initId 与 draft），并把已确认信息与未决问题反馈给用户。draft 填 mode 和当前已有依据的 projectId、name、projectRoot、assetsDir、acquisition、remoteLayout、docsSource、docsRemoteUrl、docsBranch、workspaceGit、projectGit、remoteUrl、branch；未确认的可选字段留空交给 Host 标为待定，不能为了凑齐字段自行填入默认值；从 GitHub 仓库开始时另传 repository（provider、nameWithOwner、url、defaultBranch、isPrivate）与 gitTopology。",
      "只有明确选择克隆时，prepare 才先把代码克隆到项目根的临时目录并做只读分析；选择本地已有代码或仅登记远端时不得改为克隆。请把分析出的布局（项目根仓库 / 纯代码仓库 / 缺少 workspace / 缺少 code / 已初始化）和「将移动或保留哪些文件」明确展示在方案；只有分析与用户选择存在冲突时才追问。",
      "冻结草稿不等于问询结束：根据用户已提交的选择、原话、只读事实和 Host 的未决项核对项目模式、代码来源、项目根、文档来源与目录、Git 拓扑、仅适用时的远端布局和远端 URL/分支。已确定的边界不再逐项问答；只含默认值且未明确选择的边界仍保留为 Host 待定，不把推测写成已确认。只有真正缺失或冲突的关键决定才继续提问；用户要求暂停时停止问询。",
      "4. 当 Host 草稿已可供核对，简洁说明结果、目录、将修改和不会修改的范围、仍存在的风险与待定项。清晰的具体边界都已处理后，直接告诉用户查看右侧草稿，不再额外弹出整份方案的确认问题。右侧「确认并初始化」是唯一执行确认；必须保留 Host 的默认值接受、阻塞项和版本检查。",
      "5. 结束前不要执行任何写操作：执行由用户在右侧「初始化草稿」面板点击「确认并初始化」触发。",
      "技术栈：只有在了解业务目标、读完现有代码或远端仓库后才提出建议，由用户确认；用户无法决定时记为待定项，不要写进技术结论。",
      "凭据：不要索取、复述或写入 Git token 与密码。需要认证时告诉用户在界面的凭据入口单独配置。",
      "需求边界：允许了解项目的一句话业务目标，但不要细问业务需求、生成需求或首条需求草稿；初始化只做工程与资产骨架，详细需求由用户进入项目后按需登记。"
    ]
  },
  "client.development-task.handoff": {
    "version": 1,
    "lines": [
      "拆解开发任务：基于{{scope}}，产出可派单的开发任务清单；只读派生，清单不写入 requirements.yaml 或 proposals.yaml",
      "读取来源方案与计划原文，明确每个任务的来源ID，不虚构需求或方案",
      "按模块拆分任务：目标、改动点、依赖、影响的需求与用例、验收要点、预估顺序",
      "标注风险与不确定点，缺设计或契约时先提问题而不是直接写实现",
      "只把任务清单输出到对话供确认，确认后再落盘到既有方案或计划文档，不新建需求台账、不写 requirements.yaml",
      "不改 active 需求、不伪造用例、不调整 traceability 阈值"
    ]
  },
  "client.proposal-review.handoff": {
    "version": 1,
    "lines": [
      "审阅方案：针对{{scope}}判定应新增模块还是迭代现有模块，产出实施计划与影响范围",
      "先读目标模块 README、现有需求与关联反馈，判定是「新增模块」还是「迭代现有模块」并给出依据{{kindHint}}",
      "产出实施计划：目标、非目标、步骤、依赖、风险、验收要点，步骤要能直接派给开发",
      "列出影响范围：受影响模块、需求、功能用例、自动化资产，以及是否需要新增模块目录",
      "第一轮只把方案草稿输出到对话，用户确认后才调用 dsh_dev_create_proposal 落盘为 status: draft，并回填关联需求与反馈",
      "不修改 active 需求、不伪造用例、不调整 traceability 阈值；方案不进入覆盖率分母"
    ]
  }
} as const

export type ClientPromptId = keyof typeof CLIENT_PROMPT_CATALOG

/** Render named variables in one pass. Substituted user text is not parsed again. */
export function renderClientPrompt(id: ClientPromptId, values: Readonly<Record<string, string | undefined>>): string[] {
  return CLIENT_PROMPT_CATALOG[id].lines.flatMap(line => {
    if (typeof line !== 'string' && !values[line.when]) return []
    const template = typeof line === 'string' ? line : line.text
    return [template.replace(/\{\{([A-Za-z][A-Za-z0-9]*)\}\}/g, (_match, key: string) => {
      const value = Object.hasOwn(values, key) ? values[key] : undefined
      if (value === undefined) throw new Error(`Client prompt ${id} is missing variable ${key}`)
      return value
    })]
  })
}
