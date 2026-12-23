/** Queue the planning turn only for an explicit handoff, not when reopening a conversation. */
export function createWorkControlKickoff(prompt: (sessionId: string, text: string) => Promise<void>) {
  const sends = new Map<string, Promise<void>>()
  return (workId: string, sessionId: string): Promise<void> => {
    const existing = sends.get(workId)
    if (existing) return existing
    const message = [
      `请开始规划已绑定的工作 ${workId}。从当前 Work 上下文读取目标、项目和场景；不得新建 Work。`,
      '目标和关键约束足够时，本轮直接调用 dsh_superagent_draft 生成看板草稿，让用户看到流程、角色和验收条件；不要先在对话要求批准才展示。只有确实缺关键输入才提具体问题，保留页面建单、审批和派发门禁。',
    ].join('\n')
    const sending = Promise.resolve().then(() => prompt(sessionId, message)).catch(error => {
      sends.delete(workId)
      throw error
    })
    sends.set(workId, sending)
    return sending
  }
}
