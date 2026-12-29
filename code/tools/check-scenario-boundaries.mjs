import { readFileSync } from 'node:fs'
import { operationContracts } from './scenario-operation-contracts.mjs'

// Static audit classification only. Never imported by the Host or used to authorize tools.
const owners = {
  "requirements": "documents document documentHistory documentBaseline documentVersion productDocsBaseline reviewSnapshot reviewStatus confirmProductDocument productDocReview productDocCommit bindFeedbackWorkflow getFeedbackWorkflow updateFeedbackWorkflow approveFeedbackWorkflow setFeedbackWorkflowOptions listFeedback createFeedback updateFeedback moduleCreate requirementCreate requirementUpdate requirementVersionGet requirementDeliveryTrace requirementVersionList requirementVersionCreateDraft requirementVersionCompare requirementVersionRestoreAsDraft requirementVersionApprove requirementVersionActivationPreflight requirementVersionActivate issuesSettings setIssuesSettings syncIssues",
  "ui-design": "recordUiImpact listUiDesignVersions listUiDesignDrafts registerUiDesignVersion getUiDesignVersion readUiDesignFile generateUiHandoff getUiDesignCapabilities listProjectUiDesignAssets recordUiQa createUiVisualEdit",
  "development": "listProposals createProposal updateProposal reviseProposal",
  "testing": "environments environmentDocument environmentOperation environmentHealth automation saveAutomation importOpenApi reviewFunctionalCases engines createDefect updateDefect check audit collect preview start stop history historyPage task logs artifact",
  "review": "impact configureSource analyzeChanges saveImpactSuggestions saveVersionPlan setRepositoryCredential repositoryCredential",
  "release": "releases saveReleasePlan setReleaseStatus pushBranch createPr prStatus prMerge syncBaseline",
  "shared": "getScenarioComposition saveScenarioComposition files beginFileUpload uploadFileChunk finishFileUpload cancelFileUpload readFile deleteFile createProject updateWorkspaceConfig previewProject registerProject removeProject migrateProjects inspectProjectInit prepareProjectInit executeProjectInit getProjectInitStatus cancelProjectInit projectInitRecovery resolveProjectInitRecovery listGithubRepositories inspectGithubRepository projectGitStatus gitEnvCheck gitEnvLogin gitEnvRepositories gitEnvProxy projectGitInit projectGitSetRemote projectInitRecords overview cockpit createWork getWork listWorks listWorkPage updateWork transitionWork archiveWork restoreWork deleteWork linkWorkProject unlinkWorkProject listProjectWorks startWorkAgentRun refreshWorkAgentRun startWorkTestRun refreshWorkTestRun cancelWorkRun refreshWorkRun listWorkArtifacts getWorkArtifact createWorkArtifact appendWorkArtifactVersion submitWorkArtifact startWorkArtifactReview decideWorkArtifact promoteWorkArtifact listWorkRuns listWorkRunsPage getWorkRun createWorkRun updateWorkRun confirmWorkRunContext appendWorkRunEvidence listWorkPlans listWorkSteps createWorkPlan transitionWorkPlan createWorkStep updateWorkStep transitionWorkStep acceptWorkStep getWorkCompletionGate listWorkTicketLinks listWorkLegacyPlans runtimeStatus retryRuntime initializeWorkspace workspace probeExecutable projectContext project assets tasks entityPatch writePreview validateEntity refresh"
}

function inspect(host, tools, owners) {
 const errors=[], rows=[], ownerMap=new Map();
 for (const [owner,list] of Object.entries(owners)) for(const key of list.split(/\s+/).filter(Boolean)){if(ownerMap.has(key))errors.push(`Duplicate ownership: ${key}`);ownerMap.set(key,owner)}
 const remotes=[...host.matchAll(/@Remote\('([^']+)'\)/g)];
 const descriptors=[...tools.matchAll(/^\s*(\w+):\{name:'([^']+)'/gm)].map(m=>[m[1],m[2]]);
 const excludedBlock=tools.match(/const AGENT_EXCLUDED=new Set\(\[([^\]]*)\]\)/);
 if(!excludedBlock)errors.push('Missing exclusion list');
 const excluded=[...(excludedBlock?.[1]??'').matchAll(/'([^']+)'/g)].map(m=>m[1]);
 const byName=new Map(descriptors), denied=new Set(excluded), names=new Set(remotes.map(m=>m[1]));
 if(!remotes.length||!descriptors.length)errors.push('Empty Remote or tool inventory');
 if(names.size!==remotes.length||byName.size!==descriptors.length||denied.size!==excluded.length)errors.push('Duplicate Remote, descriptor or exclusion');
 if(new Set(descriptors.map(row=>row[1])).size!==descriptors.length)errors.push('Duplicate tool name');
 for(const key of [...byName.keys(),...denied,...ownerMap.keys()])if(!names.has(key))errors.push(`Stale inventory: ${key}`);
 for(let i=0;i<remotes.length;i++){
  const m=remotes[i], key=m[1], body=host.slice(m.index,remotes[i+1]?.index??host.length);
  if(!ownerMap.has(key))errors.push(`Unowned Remote: ${key}`);
  if(byName.has(key)===denied.has(key))errors.push(`Remote requires exactly one descriptor/exclusion: ${key}`);
  const guard=new RegExp("assertAgentRemoteCall\\(\\s*'"+key+"'\\s*,\\s*this\\.ctx\\s*\\)").test(body);
  if(!guard)errors.push(`Missing invocation guard: ${key}`);
  rows.push({key,owner:ownerMap.get(key),tool:byName.get(key)??null,excluded:denied.has(key),guard});
 }
 return {errors,rows,counts:{remotes:remotes.length,descriptors:descriptors.length,excluded:excluded.length}};
}

const read = name => readFileSync(new URL('../packages/dev-workbench/src/host/' + name, import.meta.url), 'utf8')
const result = inspect(read('index.ts'), read('tools.ts'), owners)
if (result.errors.length) {
  for (const error of result.errors) console.error(error)
  process.exitCode = 1
} else {
  console.log('Scenario Remote inventory:', JSON.stringify(result.counts))
}

// SuperAgent is a shared orchestration service, not a second scenario ACL.
const sharedRemoteInventory = {
  "workspace": "工作区与团队",
  "team": "工作区与团队",
  "board": "工作区与团队",
  "agents": "工作区与团队",
  "getCapabilityCatalog": "工作区与团队",
  "projectAutonomy": "策略与人工授权",
  "projectPolicy": "策略与人工授权",
  "setProjectPolicy": "策略与人工授权",
  "setProjectAutonomy": "策略与人工授权",
  "setTicketAutonomy": "策略与人工授权",
  "approvals": "策略与人工授权",
  "decideApproval": "策略与人工授权",
  "mandates": "策略与人工授权",
  "grantMandate": "策略与人工授权",
  "revokeMandate": "策略与人工授权",
  "workbenchContext": "上下文与资产",
  "assetDetail": "上下文与资产",
  "attachContext": "上下文与资产",
  "refreshContext": "上下文与资产",
  "artifact": "上下文与资产",
  "orchestratorId": "Work 与主控",
  "ensureOrchestrator": "Work 与主控",
  "workControlContext": "Work 与主控",
  "workScenarioDraft": "Work 与主控",
  "confirmWorkScenarioDraft": "Work 与主控",
  "bindWorkControl": "Work 与主控",
  "workflow": "Ticket 与执行",
  "tickets": "Ticket 与执行",
  "ticket": "Ticket 与执行",
  "ticketToolAudit": "Ticket 与执行",
  "createTicket": "Ticket 与执行",
  "previewTicketComposition": "Ticket 与执行",
  "scenarioSources": "Ticket 与执行",
  "planTicket": "Ticket 与执行",
  "previewScenarioReplan": "Ticket 与执行",
  "confirmScenarioReplan": "Ticket 与执行",
  "startTicket": "Ticket 与执行",
  "continueTicket": "Ticket 与执行",
  "recheckDirectoryStepReport": "Ticket 与执行",
  "retryTicket": "Ticket 与执行",
  "confirmVersionHandoff": "Ticket 与执行",
  "startReview": "Ticket 与执行",
  "pauseTicket": "Ticket 与执行",
  "resumeTicket": "Ticket 与执行",
  "cancelTicket": "Ticket 与执行",
  "failTicket": "Ticket 与执行",
  "decideTicket": "已停用",
  "decideTicketV2": "Ticket 与执行",
  "ticketDecisionContext": "Ticket 与执行",
  "decideApprovalV2": "审批与授权",
  "recordWorkKickoff": "工作主控",
  "runCenter": "Ticket 与执行",
  "retryStop": "Ticket 与执行",
  "events": "Ticket 与执行",
  "promptVersions": "Prompt 与迁移",
  "savePrompts": "Prompt 与迁移",
  "migrationCheck": "Prompt 与迁移"
}
const sharedToolInventory = [
  "dsh_superagent_draft",
  "dsh_superagent_submit",
  "dsh_superagent_read",
  "dsh_superagent_agents",
  "dsh_superagent_audit_read",
  "dsh_superagent_test_asset",
  "dsh_superagent_report",
  "dsh_superagent_review",
  "dsh_superagent_deliverable",
  "dsh_superagent_git",
  "dsh_superagent_decide",
  "dsh_superagent_ticket"
]

function inspectShared(host,tools,technicalAudit,known,expectedTools){
 const errors=[],rows=[],found=new Set();
 const remotes=[...host.matchAll(/@Remote\('([^']+)'\)/g)];
 const sharedRun=host.match(/private async run<T>[\s\S]*?(?=@Remote\()/)?.[0]??'';
 const runGuard=sharedRun.includes('this.assertHumanRemote(operation)')&&sharedRun.indexOf('this.assertHumanRemote(operation)')<sharedRun.indexOf('return await action()')&&sharedRun.indexOf('await this.ready()')<sharedRun.indexOf('this.assertHumanRemote(operation)');
 if(!runGuard)errors.push('SuperAgent Remote shared wrapper lacks readiness/human guard before action');
 const ownerOnly=new Set(['ticketDecisionContext','decideTicketV2','decideApprovalV2','recordWorkKickoff','grantMandate','revokeMandate','retryStop']);
 const ownerWrapper=host.match(/private async runOwner<T>[^]*?(?=@Remote\()/)?.[0]??'';
 if(!/await this\.ready\(\)\s+this\.assertOwnerRemote\(operation\)\s+return await action\(\)/.test(ownerWrapper)
   || !/private assertOwnerRemote[^]*?this\.assertHumanRemote\(operation\)[^]*?principal\?\.kind !== 'owner'[^]*?throw new DecisionRejection/.test(host))
   errors.push('SuperAgent owner wrapper lacks readiness, principal or human check');
 for(let i=0;i<remotes.length;i++){
   const match=remotes[i],name=match[1],body=host.slice(match.index,remotes[i+1]?.index??host.length);
   if(found.has(name)||!Object.hasOwn(known,name))errors.push(`Unknown or duplicate SuperAgent Remote: ${name}`);
   found.add(name);
   const direct=new RegExp("this\\.assertHumanRemote\\('"+name+"'\\)").test(body);
   const wrapped=/return this\.run\(\s*async\s*\(\)\s*=>/.test(body);
   const owner=/return this\.runOwner\(/.test(body)&&body.includes(", '"+name+"')");
   if(ownerOnly.has(name)!==owner)errors.push('Incorrect owner guard: '+name);
   if(Number(direct)+Number(wrapped)+Number(owner)!==1)errors.push(`Expected one SuperAgent human Remote guard: ${name}`);
   const service=[...new Set([...body.matchAll(/this\.service!\.(\w+)\(/g)].map(m=>m[1]))];
   const retired=name==='decideTicket'||name==='decideApproval';
   if(retired && (service.length || !direct || !body.includes('throw errorOf(') || /\breturn\b/.test(body)))
     errors.push('Retired Remote must fail closed: '+name);
   if(!retired&&!service.length)errors.push(`Missing visible SuperAgent service delegation: ${name}`);
   rows.push({name,group:known[name],guard:direct?'direct':owner?'owner':'shared run',service});
 }
 for(const name of Object.keys(known))if(!found.has(name))errors.push(`Stale SuperAgent Remote inventory: ${name}`);
 const auditRead=technicalAudit.match(/export const AUDIT_READ = '(dsh_superagent_[a-z_]+)'/)?.[1];
 const names=[...tools.matchAll(/^\s*name:\s*('dsh_superagent_[a-z_]+'|AUDIT_READ|TEST_ASSET_TOOL),/gm)].map(m=>m[1]==='AUDIT_READ'?auditRead:m[1]==='TEST_ASSET_TOOL'?'dsh_superagent_test_asset':m[1].slice(1,-1));
 if(names.length!==new Set(names).size||names.length!==expectedTools.length||names.some(name=>!expectedTools.includes(name))||expectedTools.some(name=>!names.includes(name)))errors.push('SuperAgent tool inventory mismatch');
 return {errors,rows,counts:{remotes:remotes.length,direct:rows.filter(r=>r.guard==='direct').length,owner:rows.filter(r=>r.guard==='owner').length,wrapped:rows.filter(r=>r.guard==='shared run').length,tools:names.length}};
}

const readShared = name => readFileSync(new URL('../packages/dev-workbench/src/superagent/host/' + name, import.meta.url), 'utf8')
const shared = inspectShared(readShared('index.ts'), readShared('tools.ts'), readShared('technical-audit.ts'), sharedRemoteInventory, sharedToolInventory)
if (shared.errors.length) {
  shared.errors.forEach(error => console.error(error))
  process.exitCode = 1
} else console.log('SuperAgent shared Remote inventory:', JSON.stringify(shared.counts))

await import('./check-scenario-client.mjs')

if (!process.exitCode) {
  for (const [namespace, rows] of [['Workbench', result.rows], ['SuperAgent', shared.rows]]) {
    const contracts = operationContracts(namespace, rows.map(row => row.key ?? row.name))
    for (const row of rows) row.contract = contracts.get(row.key ?? row.name)
    console.log(namespace + ' operation contracts: ' + contracts.size)
  }
}

if (process.argv.includes('--methods') && !process.exitCode) {
  const { printMethodAudit } = await import('./scenario-method-audit.mjs')
  printMethodAudit(result.rows, shared.rows)
}

if (process.argv.includes('--cross-class') && !process.exitCode) {
  const { printCrossClassAudit } = await import('./scenario-crossclass-audit.mjs')
  printCrossClassAudit(result.rows, shared.rows)
}
