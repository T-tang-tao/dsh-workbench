import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import ts from 'typescript';
import * as audit from './scenario-crossclass-audit.mjs';
import { operationContracts } from './scenario-operation-contracts.mjs';

test('does not accept an unreviewed operation or a duplicate in a Host inventory', () => {
  assert.throws(() => operationContracts('SuperAgent', ['workspace', 'workspace']), /duplicate Remote name/)
  assert.throws(() => operationContracts('Workbench', []), /stale or duplicate operation contract/)
  const inventory = fs.readFileSync(new URL('../packages/dev-workbench/src/host/index.ts', import.meta.url), 'utf8')
  const names = [...inventory.matchAll(/@Remote\('([^']+)'\)/g)].map(match => match[1])
  const rows = operationContracts('Workbench', names)
  assert.match(rows.get('syncIssues').negative, /不向 GitHub 回写/)
  assert.throws(() => operationContracts('Workbench', [...names, 'newOperation']), /missing operation contracts: newOperation/)
})

test('retains interface, indexed dynamic and builtin call terminals without name heuristics', () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'crossclass-audit-test-'));
  const file=path.join(root,'fixture.ts');
  fs.writeFileSync(file,'interface Adapter { read(id:string):string }; declare const adapter:Adapter; declare const handlers:Record<string,(input:string)=>void>; declare const kind:string; adapter.read("x");handlers[kind]("x");Math.max(1,2);');
  const program=ts.createProgram([file],{noEmit:true});
  const checker=program.getTypeChecker(),source=program.getSourceFile(file),kinds=[];
  function walk(n){if(ts.isCallExpression(n))kinds.push(audit.classifyExternalCall(n,checker.getResolvedSignature(n)?.declaration,null,f=>path.resolve(f).toLowerCase()===path.resolve(file).toLowerCase()));ts.forEachChild(n,walk)}
  walk(source);
  assert.deepEqual(kinds,['local-declaration-no-body','dynamic-indexed-dispatch','builtin-declaration']);
});

test('failed controls never replace a completed immutable audit generation', () => {
  const out=fs.mkdtempSync(path.join(os.tmpdir(),'crossclass-publish-test-'));
  const files={'remote-semantic-matrix.csv':'first\n','remote-semantic-paths.json':'[]','remote-semantic-summary.json':'{}'};
  const published=audit.publishAuditGeneration(out,files,'a'.repeat(64),()=>{});
  const first=fs.readdirSync(out);
  assert.equal(audit.publishAuditGeneration(out,files,'a'.repeat(64),()=>{}),published);
  assert.throws(()=>audit.publishAuditGeneration(out,{...files,'remote-semantic-matrix.csv':'second\n'},'b'.repeat(64),()=>{throw Error('missing required edge')}),/required edge/);
  assert.deepEqual(fs.readdirSync(out),first);
  assert.equal(fs.readFileSync(path.join(published,'remote-semantic-matrix.csv'),'utf8'),'first\n');
  const manifest=JSON.parse(fs.readFileSync(path.join(published,'manifest.json'),'utf8'));
  assert.equal(manifest.sourceSha256,'a'.repeat(64));
  assert.equal(Object.keys(manifest.files).length,3);
});
