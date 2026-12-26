import { relative } from 'node:path'
import type { ReleasesView } from '../../shared/api.ts'
import type { TicketVersionTarget, TicketView, VersionDelivery } from '../shared/api.ts'
import { parseGitHubRemote } from './gh.ts'
import { containsCommit, taskBranch, assertExactGitRoot, exactBranchCommit, remoteUrl, type GitInput } from './git.ts'

/** Only the project release ledger can bind a ticket to a version. */
export async function resolveVersionTarget(view: ReleasesView, projectId: string, projectRoot: string, requirementIds: readonly string[], sourceCheckoutPath?: string): Promise<TicketVersionTarget | undefined> {
  const ids = [...new Set(requirementIds.filter(Boolean))].sort()
  if (!ids.length) return undefined
  if (view.projectId !== projectId || view.errors.length) throw new Error('版本台账项目或数据无效，拒绝确定 Git 目标')
  const matches = view.releases.filter(release => (release.status === 'active' || release.status === 'draft')
    && release.requirements.some(row => ids.includes(row.requirementId)))
  if (!matches.length) return undefined
  const active = matches.filter(release => release.status === 'active')
  if (active.length !== 1 || ids.some(id => !active[0].requirements.some(row => row.requirementId === id))) {
    throw new Error('需求未唯一归属同一启用版本，不能推断 Git 目标')
  }
  const release = active[0]
  const integrationBranch = release.targetBranch.trim()
  const finalTarget = release.baselineBranch.trim()
  if (!release.owner.trim() || !integrationBranch || !finalTarget || integrationBranch === finalTarget
    || release.requirements.some(row => ids.includes(row.requirementId) && row.targetBranch !== integrationBranch)) {
    throw new Error('版本负责人或集成/最终分支配置不一致')
  }
  const registered = release.repository?.trim()
  if (!registered || !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(registered) || registered.split('/').some(part => part === '.' || part === '..')) throw new Error('版本仓库未由维护人登记')
  if (!sourceCheckoutPath || !projectRoot || release.repositoryStatus !== 'confirmed') throw new Error('版本仓库或登记源码路径未核实')
  const root = await assertExactGitRoot(sourceCheckoutPath)
  if (!view.git.available || !view.git.repos.some(repo => relative(repo.root, root) === '')) throw new Error('版本计划未绑定当前登记源码仓库')
  const url = await remoteUrl(root, 'origin')
  const repository = url && parseGitHubRemote(url)
  if (!repository || `${repository.owner}/${repository.repo}`.toLowerCase() !== registered) throw new Error('登记版本仓库与当前源码 origin 不一致')
  const initialBaseCommit = await exactBranchCommit(root, integrationBranch, true)
  await exactBranchCommit(root, finalTarget)
  return { releaseId: release.releaseId, ledgerRevision: view.revision, repository: registered,
    integrationBranch, finalTarget, owner: release.owner, requirementIds: ids, initialBaseCommit }
}

/** A different version, repository, owner, or branch is not an automatic rebinding. */
export async function verifyVersionTarget(saved: TicketVersionTarget, view: ReleasesView, projectId: string, projectRoot: string, requirementIds: readonly string[], sourceCheckoutPath?: string): Promise<void> {
  const fresh = await resolveVersionTarget(view, projectId, projectRoot, requirementIds, sourceCheckoutPath)
  if (!fresh || ['releaseId','repository','integrationBranch','finalTarget','owner'].some(key => saved[key as keyof TicketVersionTarget] !== fresh[key as keyof TicketVersionTarget])
    || JSON.stringify(saved.requirementIds) !== JSON.stringify(fresh.requirementIds)) {
    throw new Error('版本目标或需求归属已变化，拒绝继续 Git 操作；请重新确认版本任务')
  }
}

export function versionGitInput(target: TicketVersionTarget, input: GitInput): GitInput {
  if (input.base !== undefined && input.base !== target.integrationBranch) throw new Error(`Ticket 版本集成分支为 ${target.integrationBranch}，拒绝其他目标`)
  if (input.remote !== undefined && input.remote !== 'origin') throw new Error('Ticket 版本仓库仅允许 origin')
  return { ...input, base: target.integrationBranch, remote: 'origin' }
}

/** Read-only local projection. A task merge never certifies the whole version. */
export async function versionDelivery(ticket: Pick<TicketView, 'ticketId' | 'projectId' | 'versionTarget' | 'pullRequest'>,
  view: ReleasesView, root: string): Promise<VersionDelivery | undefined> {
  const { versionTarget: target, pullRequest: pr } = ticket
  if (!target || pr?.state !== 'MERGED' || pr.branch !== taskBranch(ticket.ticketId) || pr.base !== target.integrationBranch
    || view.projectId !== ticket.projectId || !view.ledgerFound || view.errors.length || !view.git.available
    || !view.git.repos.some(repo => relative(repo.root, root) === '')) return
  const matches = view.releases.filter(row => row.releaseId === target.releaseId)
  const release = matches[0]
  if (matches.length !== 1 || release.repositoryStatus !== 'confirmed' || release.repository !== target.repository
    || release.owner !== target.owner || release.targetBranch !== target.integrationBranch || release.baselineBranch !== target.finalTarget
    || !target.requirementIds.every(id => release.requirements.some(row => row.requirementId === id && row.targetBranch === target.integrationBranch))) return
  const merged: VersionDelivery = { state: 'integrated' }
  if (!pr.mergeCommit) return merged
  const proof = release.evidence
  if (release.status === 'active') {
    const candidate = await exactBranchCommit(root, target.integrationBranch, true).catch(() => undefined)
    return candidate && await containsCommit(root, candidate, pr.mergeCommit) ? { state: 'pending', candidate } : merged
  }
  if (!['released','archived'].includes(release.status) || !proof || proof.repository !== target.repository
    || proof.baselineBranch !== target.finalTarget || !proof.verificationRef.trim() || !proof.artifactRef.trim()
    || !/^[a-f0-9]{64}$/i.test(proof.artifactSha256)) return merged
  const tip = await exactBranchCommit(root, target.finalTarget, true).catch(() => undefined)
  return tip && await containsCommit(root, tip, proof.baselineCommit)
    && await containsCommit(root, proof.baselineCommit, proof.commit)
    && await containsCommit(root, proof.commit, pr.mergeCommit) ? { state: 'final', candidate: proof.commit } : merged
}
