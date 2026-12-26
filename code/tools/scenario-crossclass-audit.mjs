import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolveTaskTemp } from './task-temp.mjs';

// Optional read-only source audit. Resolved static candidates are not authorization or runtime proof.
export function printCrossClassAudit(workbenchRows, superagentRows) {
  const code = fileURLToPath(new URL('../', import.meta.url));
  const pkg = path.join(code, 'packages', 'dev-workbench');
  const src = path.join(pkg, 'src');
  const out = path.join(resolveTaskTemp(code).directory, 'artifacts');
  fs.mkdirSync(out, { recursive: true });
  const inventory = new Map([...workbenchRows.map(row => ['Workbench.' + row.key, row]), ...superagentRows.map(row => ['SuperAgent.' + row.name, row])]);
  const config=path.join(pkg,'tsconfig.host.json'), file=ts.readConfigFile(config,ts.sys.readFile);
  if(file.error)throw Error(ts.flattenDiagnosticMessageText(file.error.messageText,'\n'));
  const parsed=ts.parseJsonConfigFileContent(file.config,ts.sys,path.dirname(config));
  if(parsed.errors.length)throw Error(parsed.errors.map(x=>ts.flattenDiagnosticMessageText(x.messageText,'\n')).join('\n'));
  const program=ts.createProgram({rootNames:parsed.fileNames,options:{...parsed.options,noEmit:true,incremental:false,composite:false},projectReferences:parsed.projectReferences});const checker=program.getTypeChecker();
  const inside=f=>path.resolve(f).toLowerCase().startsWith(path.resolve(src).toLowerCase()+path.sep)&&!f.endsWith('.d.ts');
  const rel=f=>path.relative(src,f).replaceAll('\\','/');
  const loc=n=>{const f=n.getSourceFile();return rel(f.fileName)+':'+(f.getLineAndCharacterOfPosition(n.getStart(f)).line+1)};
  const walk=(n,visit)=>{visit(n);ts.forEachChild(n,c=>walk(c,visit))};
  const candidates=program.getSourceFiles().filter(f=>inside(f.fileName));
  const callable=n=>{if(!n)return null;if((ts.isMethodDeclaration(n)||ts.isFunctionDeclaration(n)||ts.isArrowFunction(n)||ts.isFunctionExpression(n)||ts.isGetAccessorDeclaration(n))&&n.body)return n;if((ts.isVariableDeclaration(n)||ts.isPropertyDeclaration(n)||ts.isPropertyAssignment(n))&&n.initializer)return callable(n.initializer);return null};
  const nameOf=n=>{let here=n;while(here&&!here.name&&(ts.isArrowFunction(here)||ts.isFunctionExpression(here)))here=here.parent;const name=here?.name?.getText?.()||'<lambda>';const klass=here?.parent&&ts.isClassLike(here.parent)?here.parent.name?.getText?.()+'.':'';return klass+name};
  const nodeKey=n=>loc(n)+' '+nameOf(n);
  const roots=[];
  for(const f of candidates)walk(f,n=>{if(!ts.isMethodDeclaration(n)||!n.body)return;for(const d of ts.getDecorators(n)??[]){const e=d.expression;if(!ts.isCallExpression(e)||e.expression.getText(f)!=='Remote')continue;const arg=e.arguments[0];if(!ts.isStringLiteralLike(arg))throw Error('nonliteral Remote name '+loc(n));roots.push({namespace:rel(f.fileName).startsWith('superagent/')?'SuperAgent':'Workbench',method:arg.text,node:n})}});
  if (roots.length !== inventory.size || new Set(roots.map(r => r.namespace + '.' + r.method)).size !== roots.length || roots.some(r => !inventory.has(r.namespace + '.' + r.method))) throw Error('Remote inventory and resolved roots differ');
  // These readiness/scheduling paths are recorded separately. Do not exclude generic
  // attach/apply/initialize: those names may be actual business operations.
  const lifecycle=new Set(['ready','scheduleSoon','scheduleTick','dispose','startScheduler','startHealthCheck']);
  const graph=new Map();
  function resolveCall(call){
   let decl;try{decl=checker.getResolvedSignature(call)?.declaration}catch{}
   let target=callable(decl);if(target)return target;
   try{const expr=call.expression;let sym=checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expr)?expr.name:expr);if(sym?.flags&ts.SymbolFlags.Alias)sym=checker.getAliasedSymbol(sym);for(const d of [sym?.valueDeclaration,...(sym?.declarations??[])]){target=callable(d);if(target)return target}}catch{}
   return null;
  }
  function edges(node){
   const cached=graph.get(node);if(cached)return cached;
   const result=[];walk(node.body,c=>{if(!ts.isCallExpression(c))return;const expr=c.expression.getText().replace(/\s+/g,' ');const basename=ts.isPropertyAccessExpression(c.expression)?c.expression.name.text:expr;const literalArg=c.arguments[0]&&ts.isStringLiteralLike(c.arguments[0])?c.arguments[0].text:undefined;const target=resolveCall(c);const site=loc(c);
    const local=!!target&&inside(target.getSourceFile().fileName);
    // For external library calls no target source/semantic promise is inferred.
    const guard=/assert|ensureWithin|(?:^|\.)check(?:Permission|Scope|Revision|Lease|Gate)|projectLease|require(?:Project|Assignment|Session|Permission|Authority)|with(?:Lock|Lease)|authorize|validate(?:Project|Scope|Permission)/i.test(basename);
    const effect=/write|save|put|append|update|delete|remove|mkdir|rename|move|copy|dispatch|start|execute|runCommand|subprocess|spawn|fetch|request|commit|merge|push|install|grant|revoke|approve|decide|transition|register|cancel|stop/i.test(basename);
    const operation=/^(?:this\.)?(?:query|payload|cachedQuery|ledgerWrite|uploadPayload|projectMutation|dynamicWorkspaceQuery|runCommand)$/i.test(expr);
    result.push({site,expr,basename,literalArg,target:local?target:null,local,guard,effect,operation,lifecycle:lifecycle.has(basename)});
   });graph.set(node,result);return result;
  }
  const rows=[];const detail=[];
  for(const r of roots.sort((a,b)=>(a.namespace+'.'+a.method).localeCompare(b.namespace+'.'+b.method))){
   const queue=[{node:r.node,via:[]}],seen=new Set(),calls=[],guards=[],effects=[],operations=[],external=[],skipped=[];let capped=false;
   while(queue.length){const item=queue.shift();if(seen.has(item.node))continue;seen.add(item.node);if(seen.size>2500){capped=true;break}
    for(const e of edges(item.node)){
     const chain=[...item.via,e.site+' '+e.expr+(e.literalArg===undefined?'':'('+e.literalArg+')')];
     if(e.guard)guards.push(chain);if(e.effect)effects.push(chain);if(e.operation)operations.push(chain);
     if(e.local){
      const cross=e.target.getSourceFile().fileName!==item.node.getSourceFile().fileName || (item.node.parent!==e.target.parent);
      if(cross)calls.push({chain,target:nodeKey(e.target)});
      if(e.lifecycle){skipped.push(chain);continue}
      if(item.via.length<32&&!seen.has(e.target))queue.push({node:e.target,via:chain});else if(item.via.length>=32)capped=true
     } else if(e.guard||e.effect||e.operation||/^(this\.)|^action$|^callback$/.test(e.expr))external.push(chain)
    }
   }
   const unique=(list,key)=>[...new Map(list.map(x=>[key(x),x])).values()];
   const cross=unique(calls,x=>x.target),g=unique(guards,x=>x.at(-1)),ef=unique(effects,x=>x.at(-1)),op=unique(operations,x=>x.at(-1)),ext=unique(external,x=>x.at(-1)),skip=unique(skipped,x=>x.at(-1));
   const owner=inventory.get(r.namespace+'.'+r.method);
   const role=owner.owner??owner.group;
   const tool=r.namespace==='Workbench'?(owner.tool??'explicit tool exclusion'):'separate SuperAgent tool surface';
   rows.push({namespace:r.namespace,method:r.method,owner:role,tool,inventoryGuard:owner.guard,source:loc(r.node),resolvedCallables:seen.size,crossTargets:cross.length,guardCandidates:g.length,effectCandidates:ef.length,cliCandidates:op.length,unresolvedOrExternal:ext.length,excludedLifecycle:skip.length,bounded:capped,firstGuard:g[0]?.at(-1)||'',exampleCrossTarget:cross[0]?.target||''});
   detail.push({namespace:r.namespace,method:r.method,owner:role,tool,inventoryGuard:owner.guard,source:loc(r.node),reachable:[...seen].map(nodeKey),crossTargets:cross,guardCandidates:g,effectCandidates:ef,operationCandidates:op,unresolvedOrExternal:ext,excludedLifecycle:skip,bounded:capped});
  }
  const quote=x=>'"'+String(x??'').replaceAll('"','""')+'"';const keys=Object.keys(rows[0]);fs.writeFileSync(path.join(out,'remote-semantic-matrix.csv'),keys.join(',')+'\n'+rows.map(r=>keys.map(k=>quote(r[k])).join(',')).join('\n')+'\n');
  fs.writeFileSync(path.join(out,'remote-semantic-paths.json'),JSON.stringify(detail,null,2));
  // Positive controls: require known resolved service edges; no caller-name heuristic.
  const requiredEdges = [['Workbench','getScenarioComposition','ScenarioCompositionService.read'],['Workbench','saveScenarioComposition','ScenarioCompositionService.write'],['SuperAgent','startTicket','SuperagentService.startTicket'],['Workbench','deleteWork','WorkService.delete']];
  for (const [namespace,method,target] of requiredEdges) {
    const row=detail.find(x=>x.namespace===namespace&&x.method===method);
    if (!row?.crossTargets.some(edge=>edge.target.endsWith(' '+target))) throw Error('Missing resolved cross-class edge '+namespace+'.'+method+' -> '+target);
  }
  const sourceHash=createHash('sha256');
  for(const f of [...candidates].sort((a,b)=>rel(a.fileName).localeCompare(rel(b.fileName))))sourceHash.update(rel(f.fileName)+'\0').update(fs.readFileSync(f.fileName)).update('\0');
  const summary={sourceSha256:sourceHash.digest('hex'),rootCount:rows.length,sourceFiles:candidates.length,workbench:rows.filter(x=>x.namespace==='Workbench').length,superagent:rows.filter(x=>x.namespace==='SuperAgent').length,withCrossTargets:rows.filter(x=>x.crossTargets>0).length,withGuardCandidates:rows.filter(x=>x.guardCandidates>0).length,bounded:rows.filter(x=>x.bounded).length,withOperationCandidates:rows.filter(x=>x.cliCandidates>0).length,unresolvedOrExternal:rows.filter(x=>x.unresolvedOrExternal>0).length,uniqueResolvedCallables:graph.size};
  fs.writeFileSync(path.join(out,'remote-semantic-summary.json'),JSON.stringify(summary,null,2));
  console.log('Resolved cross-class source audit:', JSON.stringify(summary));
  console.log('Audit artifacts:', path.relative(code, out));
  }
