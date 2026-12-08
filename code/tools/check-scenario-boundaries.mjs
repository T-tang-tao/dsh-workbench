import { readFileSync } from 'node:fs'

// Static audit classification only. Never imported by the Host or used to authorize tools.
const owners = {
  "requirements": "documents document documentHistory documentBaseline documentVersion productDocsBaseline reviewSnapshot reviewStatus confirmProductDocument productDocReview productDocCommit bindFeedbackWorkflow getFeedbackWorkflow updateFeedbackWorkflow approveFeedbackWorkflow setFeedbackWorkflowOptions listFeedback createFeedback updateFeedback moduleCreate requirementCreate requirementUpdate requirementVersionGet requirementVersionList requirementVersionCreateDraft requirementVersionCompare requirementVersionRestoreAsDraft requirementVersionApprove requirementVersionActivationPreflight requirementVersionActivate issuesSettings setIssuesSettings syncIssues",
  "ui-design": "recordUiImpact listUiDesignVersions listUiDesignDrafts registerUiDesignVersion getUiDesignVersion readUiDesignFile generateUiHandoff getUiDesignCapabilities listProjectUiDesignAssets recordUiQa createUiVisualEdit",
  "development": "listProposals createProposal updateProposal reviseProposal",
  "testing": "environments environmentDocument environmentOperation environmentHealth automation saveAutomation importOpenApi reviewFunctionalCases engines createDefect updateDefect check audit collect preview start stop history historyPage task logs artifact",
  "review": "impact configureSource analyzeChanges saveImpactSuggestions saveVersionPlan setRepositoryCredential repositoryCredential",
  "release": "releases saveReleasePlan setReleaseStatus pushBranch createPr prStatus prMerge syncBaseline",
  "shared": "files beginFileUpload uploadFileChunk finishFileUpload cancelFileUpload readFile deleteFile createProject updateWorkspaceConfig previewProject registerProject removeProject migrateProjects inspectProjectInit prepareProjectInit executeProjectInit getProjectInitStatus cancelProjectInit projectInitRecovery resolveProjectInitRecovery listGithubRepositories inspectGithubRepository projectGitStatus gitEnvCheck gitEnvLogin gitEnvRepositories gitEnvProxy projectGitInit projectGitSetRemote projectInitRecords overview cockpit createWork getWork listWorks listWorkPage updateWork transitionWork archiveWork restoreWork deleteWork linkWorkProject unlinkWorkProject listProjectWorks startWorkAgentRun refreshWorkAgentRun startWorkTestRun refreshWorkTestRun cancelWorkRun refreshWorkRun listWorkArtifacts getWorkArtifact createWorkArtifact appendWorkArtifactVersion submitWorkArtifact startWorkArtifactReview decideWorkArtifact promoteWorkArtifact listWorkRuns listWorkRunsPage getWorkRun createWorkRun updateWorkRun confirmWorkRunContext appendWorkRunEvidence listWorkPlans listWorkSteps createWorkPlan transitionWorkPlan createWorkStep updateWorkStep transitionWorkStep acceptWorkStep getWorkCompletionGate listWorkTicketLinks listWorkLegacyPlans runtimeStatus retryRuntime initializeWorkspace workspace probeExecutable projectContext project assets tasks entityPatch writePreview validateEntity refresh"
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

// SuperAgent is a shared orchestration service; no scenario owns its permissions.
const superRead = name => readFileSync(new URL('../packages/dev-workbench/src/superagent/host/' + name, import.meta.url), 'utf8')
const sharedRemotes = ["workspace","team","board","projectAutonomy","projectPolicy","setProjectPolicy","setProjectAutonomy","setTicketAutonomy","workflow","workbenchContext","assetDetail","attachContext","refreshContext","tickets","ticket","agents","getCapabilityCatalog","orchestratorId","ensureOrchestrator","workControlContext","bindWorkControl","createTicket","planTicket","startTicket","continueTicket","retryTicket","startReview","pauseTicket","resumeTicket","cancelTicket","failTicket","decideTicket","approvals","decideApproval","mandates","grantMandate","revokeMandate","promptVersions","savePrompts","artifact","runCenter","migrationCheck","events"]
const sharedTools = ["dsh_superagent_draft","dsh_superagent_submit","dsh_superagent_read","dsh_superagent_agents","dsh_superagent_audit_read","dsh_superagent_report","dsh_superagent_review","dsh_superagent_deliverable","dsh_superagent_git","dsh_superagent_decide","dsh_superagent_ticket"]
const superHost = superRead('index.ts')
const superTools = superRead('tools.ts')
const auditRead = superRead('technical-audit.ts').match(/export const AUDIT_READ = '([^']+)'/)?.[1]
const superRemotes = [...superHost.matchAll(/@Remote\('([^']+)'\)/g)]
const actualTools = [...superTools.matchAll(/^\s*name: ('dsh_superagent_[^']+'|AUDIT_READ),/gm)].map(m => m[1] === 'AUDIT_READ' ? auditRead : m[1].slice(1, -1))
const superErrors = []
function compareInventory(expected, actual, label) {
  if (new Set(actual).size !== actual.length || expected.length !== actual.length || expected.some(item => !actual.includes(item))) superErrors.push('Changed or duplicate SuperAgent ' + label + ' inventory')
}
compareInventory(sharedRemotes, superRemotes.map(m => m[1]), 'Remote')
compareInventory(sharedTools, actualTools, 'tool')
const runBody = superHost.slice(superHost.indexOf('private async run<T>'), superRemotes[0]?.index)
if (!runBody.includes('this.assertHumanRemote(operation)') || !runBody.includes('await this.ready()')) superErrors.push('SuperAgent common Remote guard missing')
for (let i = 0; i < superRemotes.length; i++) {
  const m = superRemotes[i], body = superHost.slice(m.index, superRemotes[i + 1]?.index ?? superHost.length)
  if (!body.includes('return this.run(') && !body.includes("this.assertHumanRemote('" + m[1] + "')")) superErrors.push('Missing SuperAgent Remote guard: ' + m[1])
}
if (superErrors.length) {
  for (const error of superErrors) console.error(error)
  process.exitCode = 1
} else {
  console.log('Shared SuperAgent inventory:', JSON.stringify({ remotes: superRemotes.length, tools: actualTools.length }))
}
