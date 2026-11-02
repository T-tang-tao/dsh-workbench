import React from 'react'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { IdListField, parseIdList } from '../../src/client/ui.js'

/** 只读源码做契约断言：这类「点击前值必须已经同步」的行为在静态渲染里看不出来。 */
const source = readFileSync(new URL('../../src/client/ui.tsx', import.meta.url), 'utf8')

describe('id list field', () => {
  it('splits on half and full width commas, whitespace, and drops duplicates', () => {
    expect(parseIdList('a,b a，c,,')).toEqual(['a', 'b', 'c'])
    expect(parseIdList('  ')).toEqual([])
  })
  it('renders the current ids so the owner can see what is already attached', () => {
    const html = renderToStaticMarkup(React.createElement(IdListField, { title: '回归用例', values: ['C1', 'C2'], onChange: () => {} }))
    expect(html).toContain('回归用例')
    expect(html).toContain('value="C1, C2"')
  })
  it('reports every keystroke to the parent instead of waiting for blur', () => {
    // 只在 blur 提交时，「输入完直接点保存」的 click 闭包读到的还是上一帧的空数组，
    // 正当输入会被判成没填（关闭缺陷时被误拒绝）。所以 onChange 必须同步 emit。
    const field = source.slice(source.indexOf('export function IdListField('))
    expect(field).toContain('onChange={event => { setText(event.target.value); emit(event.target.value) }}')
    expect(field).not.toContain('onChange={event => setText(event.target.value)}')
  })
  it('does not echo a parent value back over the text being typed', () => {
    const field = source.slice(source.indexOf('export function IdListField('))
    expect(field).toContain('if (identity === lastEmitted.current) return')
  })
})
