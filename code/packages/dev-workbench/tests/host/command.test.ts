import { describe, expect, it } from 'vitest'
import { runCommand } from '../../src/host/command.ts'
import type { RunRequest } from '../../src/shared/api.ts'
const config = { workspaceRoot:'C:/a workspace', pythonExecutable:'python', runtimeRoot:'C:/plugin/runtime' }
const request: RunRequest = {projectId:'demo',env:'test',suite:'all',level:'all',selection:'all',caseIds:[],nodeids:[],report:'json'}
describe('runtime command selection', () => {
  it('passes selected IDs as literal independent argv and keyword as intersection', () => {
    const command = runCommand(config,{...request, selection:'selected',caseIds:['LOGIN-01'],nodeids:['tests/test_a.py::test_x[a b]'],keyword:'login or special;echo x'},'run-fixed')
    expect(command.argv).toEqual(expect.arrayContaining(['--case','LOGIN-01','--nodeid','tests/test_a.py::test_x[a b]','--keyword','login or special;echo x','--run-id','run-fixed']))
    expect(command.executable).toBe('python')
  })
  it('rejects empty selected runs instead of executing everything', () => {
    expect(()=>runCommand(config,{...request,selection:'selected'},'run-fixed')).toThrow(/selection/i)
  })
  it('requires failed-run identity and excludes stale selection arrays', () => {
    expect(()=>runCommand(config,{...request,selection:'rerun-failed'},'run-fixed')).toThrow(/rerun/i)
    const command=runCommand(config,{...request,selection:'rerun-failed',rerunFailed:'old-run',caseIds:['stale']},'run-fixed')
    expect(command.argv).toContain('--rerun-failed')
    expect(command.argv).not.toContain('--case')
  })
  it('does not pass stale selections for all', () => {
    expect(runCommand(config,{...request,caseIds:['stale']},'run-fixed').argv).not.toContain('--case')
  })
  it('keeps project-relative output and copies a PowerShell-callable interpreter with spaces',()=>{
    const result=runCommand({...config,pythonExecutable:'C:/Program Files/Python/python.exe'},{...request,output:'reports/nested/custom',keyword:"user's selection"},'run-valid')
    expect(result.argv.slice(result.argv.indexOf('--output')+1,result.argv.indexOf('--output')+2)).toEqual(['reports/nested/custom'])
    expect(result.display).toMatch(/^& 'C:\/Program Files\/Python\/python.exe'/)
    expect(result.display).toContain("'user''s selection'")
  })
  it('passes a manual environment override as one JSON argv payload',()=>{
    const command=runCommand(config,{...request,environmentOverride:{reason:'人工排查后放行',envRevision:'rev-1',at:'2026-11-26T10:00:00+08:00'}},'run-fixed')
    const index=command.argv.indexOf('--environment-override')
    expect(index).toBeGreaterThan(-1)
    expect(JSON.parse(command.argv[index+1]!)).toMatchObject({reason:'人工排查后放行',envRevision:'rev-1'})
  })
  it('rejects a short manual override reason',()=>{
    expect(()=>runCommand(config,{...request,environmentOverride:{reason:'短',envRevision:'rev-1',at:'now'}},'run-fixed')).toThrow(/5 characters/)
  })
})
