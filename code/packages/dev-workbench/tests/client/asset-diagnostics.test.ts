import { describe, expect, it } from 'vitest'
import { splitAssetErrors } from '../../src/client/asset-diagnostics.js'

describe('asset diagnostics', () => {
  it('does not report a parsed case ID validation error as unreadable data', () => {
    expect(splitAssetErrors(["case_id 格式不合规: 'qa_desktop_pass'"])).toEqual({
      caseValidation: ["case_id 格式不合规: 'qa_desktop_pass'"], readErrors: [],
    })
  })
  it('preserves genuine and unclassified errors, including case-file read failures', () => {
    const problems = ['功能用例 CSV 读取失败: 权限不足', 'requirements.yaml: invalid YAML']
    expect(splitAssetErrors(problems)).toEqual({ caseValidation: [], readErrors: problems })
  })
})
