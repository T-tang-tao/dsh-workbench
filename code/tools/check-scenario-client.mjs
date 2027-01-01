import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Static ownership audit only. Never used to authorize a tool or route a request.
const byOwner = {
  "requirements": [
    "modules/BatchRequirementDialog.tsx",
    "modules/DocumentBaselineDialog.tsx",
    "modules/DocumentHistoryDialog.tsx",
    "modules/Feedback.tsx",
    "modules/FeedbackWorkflowPanel.tsx",
    "modules/ModuleManageDialog.tsx",
    "modules/ModuleSelect.tsx",
    "modules/ModuleTree.tsx",
    "modules/ProductCurationDialog.tsx",
    "modules/ProductDocCommitDialog.tsx",
    "modules/ProductDocReviewDialog.tsx",
    "modules/ProductDocs.tsx",
    "modules/ProductReview.tsx",
    "modules/RequirementForm.tsx",
    "modules/RequirementIntakeDialog.tsx",
    "modules/RequirementVersionDialog.tsx",
    "modules/RequirementTracePanel.tsx",
    "modules/Requirements.tsx",
    "requirementTasks.ts"
  ],
  "ui-design": [
    "WorkUiDesignSection.tsx",
    "modules/UiDesignAssets.tsx",
    "modules/designStudioMetadata.ts"
  ],
  "development": [
    "devTasks.ts",
    "modules/DevTasks.tsx",
    "modules/Proposals.tsx",
    "proposalTasks.ts"
  ],
  "testing": [
    "modules/Analysis.tsx",
    "modules/Artifacts.tsx",
    "modules/Automation.tsx",
    "modules/Cases.tsx",
    "modules/Defects.tsx",
    "modules/EnvironmentHealth.tsx",
    "modules/EnvironmentManager.tsx",
    "modules/EnvironmentTables.tsx",
    "modules/Environments.tsx",
    "modules/Execution.tsx",
    "modules/ExecutionItems.tsx",
    "modules/ExternalIntakeDialog.tsx",
    "modules/Reports.tsx"
  ],
  "review": [
    "modules/Changes.tsx"
  ],
  "release": [
    "modules/CreatePrDialog.tsx",
    "modules/PrStatusDialog.tsx",
    "modules/ProjectGitSummary.tsx",
    "modules/PushBranchDialog.tsx",
    "modules/ReleaseEditor.tsx",
    "modules/Releases.tsx",
    "modules/SyncBaselineDialog.tsx",
    "release-association.ts",
    "release-editor.ts",
    "release-model.ts"
  ],
  "shared": [
    "Projects.tsx",
    "WorkArtifactSection.tsx",
    "WorkCenter.tsx",
    "workCenterPrefs.ts",
    "workTitle.ts",
    "TopWorkSearch.tsx",
    "WorkScenarioConfirmation.tsx",
    "WorkPlanSection.tsx",
    "WorkRunSection.tsx",
    "Workbench.tsx",
    "WorkbenchModeShell.tsx",
    "workbenchMode.ts",
    "agent.ts",
    "agentCenter.ts",
    "api.ts",
    "asset-diagnostics.ts",
    "clientHandoffRules.ts",
    "clientPromptCatalog.ts",
    "desktop-retest.ts",
    "entryCards.ts",
    "index.ts",
    "markdown.tsx",
    "model.ts",
    "modules/AgentRecords.tsx",
    "modules/AgentTask.tsx",
    "modules/CapabilityCenter.tsx",
    "modules/Cockpit.tsx",
    "modules/CurrentProjectOverview.tsx",
    "modules/ProjectHome.tsx",
    "modules/project-overview-metrics.ts",
    "modules/ConnectionSettings.tsx",
    "modules/ContinueWorkButton.tsx",
    "modules/Extensions.tsx",
    "modules/GitEnvironment.tsx",
    "modules/Home.tsx",
    "modules/ProjectAssets.tsx",
    "modules/ProjectConfig.tsx",
    "modules/ProjectFiles.tsx",
    "modules/ProjectInitPanel.tsx",
    "modules/ProjectLifecycle.tsx",
    "modules/ProjectOnboarding.tsx",
    "modules/ProjectWork.tsx",
    "modules/ProjectWorks.tsx",
    "modules/RuntimeSetup.tsx",
    "modules/TeamPolicy.tsx",
    "modules/WorkEntry.tsx",
    "modules/collab.ts",
    "navigation.ts",
    "projections.ts",
    "relations.ts",
    "stages.ts",
    "store.ts",
    "styles.d.ts",
    "ui.tsx",
    "work-create-intent.ts"
  ]
}
const owners = new Map(Object.entries(byOwner).flatMap(([owner, paths]) => paths.map(path => [path, owner])))
const base = fileURLToPath(new URL('../packages/dev-workbench/src/', import.meta.url))
const client = join(base, 'client')
function list(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? list(path) : /\.tsx?$/.test(entry.name) ? [path] : []
  })
}
const rel = (dir, path) => relative(dir, path).replaceAll('\\', '/')
const clientFiles = list(client)
const actual = new Set(clientFiles.map(path => rel(client, path)))
const errors = [], rows = []
for (const name of owners.keys()) if (!actual.has(name)) errors.push('Stale client inventory: ' + name)
function inspect(path) {
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
  const calls = new Set(), imports = new Set()
  let handoffs = 0
  function visit(node) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text.startsWith('.')) imports.add(node.moduleSpecifier.text)
    if (ts.isCallExpression(node)) {
      const expression = node.expression
      if (ts.isPropertyAccessExpression(expression)) {
        const receiver = expression.expression.getText(source)
        if (['api','store','store.api','this.api','props.store','props.store.api','props.api','services','service'].includes(receiver)) calls.add(receiver + '.' + expression.name.text)
        if (expression.name.text === 'onAgent') handoffs++
      } else if (ts.isIdentifier(expression) && expression.text === 'onAgent') handoffs++
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return { calls: [...calls].sort(), imports: [...imports].sort(), handoffs }
}
for (const path of clientFiles) {
  const name = rel(client, path)
  const owner = owners.get(name) ?? (name.startsWith('modules/agentCenter/') ? 'shared-agent-center' : undefined)
  if (!owner) errors.push('Unclassified client source: ' + name)
  rows.push({ name: rel(base, path), owner: owner ?? 'unclassified', ...inspect(path) })
}
for (const [folder,owner] of [['superagent/client','shared-superagent'],['scenarios/client','scenario-composition']]) {
  for (const path of list(join(base,folder))) rows.push({ name: rel(base,path), owner, ...inspect(path) })
}
if (errors.length) {
  errors.forEach(error => console.error(error))
  process.exitCode = 1
} else {
  const counts = {}
  for (const row of rows) counts[row.owner] = (counts[row.owner] ?? 0) + 1
  console.log('Scenario client inventory:', JSON.stringify({ files: rows.length, owners: counts }))
}
if (process.argv.includes('--report')) {
  console.log('| Source | Primary owner | Direct calls | Agent handoffs | Relative imports |')
  console.log('| --- | --- | --- | --- | --- |')
  for (const row of rows.sort((a,b) => a.name.localeCompare(b.name))) console.log('| ' + row.name + ' | ' + row.owner + ' | ' + (row.calls.join(', ') || '—') + ' | ' + row.handoffs + ' | ' + (row.imports.join(', ') || '—') + ' |')
}
