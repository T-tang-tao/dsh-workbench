import { describe, expect, it, vi } from 'vitest'
import { WorkbenchStore } from '../../src/client/store.js'
import { interpreterProblem } from '../../src/client/modules/ConnectionSettings.js'
import type { WorkbenchRemote } from '../../src/client/api.js'
import type { ExecutableProbe } from '../../src/shared/api.js'

const ok = <T>(value: T) => Promise.resolve({ ok: true as const, value })
const probe = (value: Partial<ExecutableProbe> = {}): ExecutableProbe => ({ command: 'python3.13', ok: true, resolved: 'C:/Python313/python.exe', error: '', ...value })
function storeWith(probeExecutable: WorkbenchRemote['probeExecutable']): WorkbenchStore {
  return new WorkbenchStore({ probeExecutable } as unknown as WorkbenchRemote)
}

describe('FB-20261031-034 保存连接设置前校验 Python 解释器', () => {
  it('skips the probe when the interpreter value did not change', async () => {
    const probe = vi.fn(async () => '不应该被调用')
    expect(await interpreterProblem('python', 'python', probe)).toBe('')
    expect(probe).not.toHaveBeenCalled()
  })

  it('reports the host reason and keeps the value unsaved when the interpreter is unavailable', async () => {
    const probe = vi.fn(async (command: string) => `Python 解释器不可用：找不到可执行命令「${command}」。`)
    expect(await interpreterProblem(' python3.13 ', 'python', probe)).toBe('Python 解释器不可用：找不到可执行命令「python3.13」。')
    expect(probe).toHaveBeenCalledWith('python3.13')
  })

  it('accepts a resolvable interpreter', async () => {
    expect(await interpreterProblem('python3.13', 'python', async () => '')).toBe('')
  })

  it('saves without a probe when the host provides none', async () => {
    expect(await interpreterProblem('python3.13', 'python')).toBe('')
  })

  it('surfaces the resolved path as available and the empty value as rejected', async () => {
    const store = storeWith(async (command: string) => ok(probe({ command })))
    expect(await store.probeExecutable('python')).toBe('')
    const empty = storeWith(async () => ok(probe({ command: '', ok: false, resolved: '', error: 'Python 解释器不能为空：请填写已安装的解释器（例如 python）或它的完整路径。' })))
    expect(await empty.probeExecutable('')).toContain('不能为空')
  })

  it('localizes the host not-found error instead of leaking the internal prefix', async () => {
    const store = storeWith(async () => Promise.reject(new Error('subprocess-local: command "python3.13" was not found on PATH')))
    const message = await store.probeExecutable('python3.13')
    expect(message).toContain('找不到可执行命令「python3.13」')
    expect(message).not.toContain('subprocess-local')
  })
})
