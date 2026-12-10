import { describe, expect, it } from 'vitest'
import { checkText, environmentCheckTab } from '../../src/client/modules/EnvironmentManager.js'
import { formatTime, statusName } from '../../src/client/ui.js'

describe('environment check messages drop internal keys', () => {
  it('renders runtime-wrapped HTTP and missing environment variable reasons in user language', () => {
    expect(checkText('环境 configuration: http.base_url: 缺少有效 http.base_url')).toBe('HTTP 基础地址：缺少有效地址')
    expect(checkText('环境 credential: variable.TEST_API_BASE_URL: 必需环境变量未设置: TEST_API_BASE_URL')).toBe('必需环境变量 TEST_API_BASE_URL 未设置')
    expect(environmentCheckTab('环境 configuration: http.base_url: 缺少有效 http.base_url')).toBe('http')
    expect(environmentCheckTab('环境 credential: variable.TEST_API_BASE_URL: 必需环境变量未设置: TEST_API_BASE_URL')).toBeNull()
  })

  it('turns a variable prefix into a readable subject', () => {
    expect(checkText('variable.TEST_API_BASE_URL: 未设置')).toBe('环境变量 TEST_API_BASE_URL：未设置')
  })

  it('turns a configuration prefix into a readable subject', () => {
    expect(checkText('configuration: http.base_url: 未填写')).toBe('配置项 http.base_url：未填写')
  })

  it('keeps a plain message unchanged', () => {
    expect(checkText('服务未启动，探活失败。')).toBe('服务未启动，探活失败。')
  })

  it('drops a bare configuration prefix', () => {
    expect(checkText('configuration: 环境文件缺失')).toBe('环境文件缺失')
  })
})

describe('workbench tables render host values in Chinese and local time', () => {
  it('translates a bare English status', () => {
    expect(statusName('completed')).toBe('已完成')
    expect(statusName(' Unknown ')).toBe('')
  })

  it('formats an ISO timestamp without milliseconds or zone marker', () => {
    expect(formatTime('2026-10-31T15:06:10.511Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)
  })

  it('keeps an unparsable or missing value readable', () => {
    expect(formatTime('')).toBe('——')
    expect(formatTime(undefined)).toBe('——')
    expect(formatTime('未记录')).toBe('未记录')
  })
})
