// Three-engine final acceptance only: fixed requests and complete output hashes.
// Run with Node >=20, MWI_FASTSIM_ROOT and MWI_PLAYWRIGHT_PATH configured.
// Requires the reviewed historical .bench artifacts and frozen e1c238f/final pkg.
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
const req=createRequire(import.meta.url),current=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),out=path.join(current,'.bench/architecture-refactor'),repo=process.argv[2]||path.resolve(current,'../MWICombatSimulatorTest'),live=path.join(repo,'.bench/deploy-simulation-export');
fs.mkdirSync(out,{recursive:true});
const fast=process.env.MWI_FASTSIM_ROOT,sha=v=>crypto.createHash('sha256').update(v).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const {compilePayload,exportGameData}=await import(pathToFileURL(path.join(fast,'node/app/engine-core.mjs')));
const shrineMod=await import('data:text/javascript;base64,'+fs.readFileSync(path.join(live,'src/guildCombatShrines.js')).toString('base64'));
const gameData=fs.readFileSync(path.join(live,'.wasm-build/data/combat-data.json'),'utf8'),defs=JSON.parse(gameData),game={$e:defs.definitions};
const rel=path.join(live,'.bench/release-rust-20261123');
const {normalizeSimulationRequest}=req(path.join(rel,'inputs.cjs'));
const cases=read(path.join(rel,'long-cases.json')).filter(x=>x.name.startsWith('24h-'));
const lookup=read(path.join(repo,'.bench/combat-four-opts-20261123-180456/timing.json')).cases;
const inputs={ours:[],fast:[]},keys=cases.map(c=>c.name.slice(4)),caseInfo={};
for(const [i,{workerRequest:w}] of cases.entries()){
 const r=normalizeSimulationRequest(w,7), k=keys[i];
 assert.equal(r.timeLimit,24*3600e9);assert.equal(r.visualization,false);assert.equal(r.players.length,i<2?3:5);
 const their=compilePayload(game,{...w,players:r.players.map(({input:p})=>({...Object.fromEntries(['stamina','intelligence','attack','melee','defense','ranged','magic'].map((x,i)=>[x+'Level',p.levels[i]])),hrid:p.hrid,equipment:Object.fromEntries(p.equipment.map(e=>[e.slot,e])),food:p.food,drinks:p.drinks,abilities:p.abilities,houseRooms:p.houseRooms,achievements:p.achievements,debuffOnLevelGap:p.debuffOnLevelGap,guildBuffs:[]})),extra:{...w.extra,seals:w.extra.personalBuffs||[]},seed:7});
 for(const [j,p] of their.players.entries()){
   const ch=r.players[j].input;assert.equal(ch.guildBuffs.length,0);
   const levels=Object.fromEntries(shrineMod.GUILD_COMBAT_SHRINE_DETAILS.map(({key},idx)=>[key,ch.shrines[idx]]));
   for(const {buffTypes} of shrineMod.GUILD_COMBAT_SHRINE_DETAILS)for(const typeHrid of buffTypes)for(const boost of shrineMod.getNormalizedGuildCombatShrineBoosts(typeHrid,levels)){
    const existing=p.permanentBuffs.find(b=>b.typeHrid===typeHrid);
    if(existing){existing.flatBoost+=boost.flatBoost;existing.ratioBoost+=boost.ratioBoost;}
    else p.permanentBuffs.push({uniqueHrid:'/buff_uniques/bench_guild_'+typeHrid.split('/').at(-1),typeHrid,...boost,duration:0});
   }
   assert.deepEqual(p.levels,ch.levels); assert.equal(p.abilities.filter(Boolean).length,ch.abilities.filter(Boolean).length);
 }
 inputs.ours.push(JSON.stringify(r));inputs.fast.push(JSON.stringify(their));
 caseInfo[k]={players:r.players.length,zone:r.zone,expectedHash:cases[i].expectedHash,inputHash:sha(inputs.ours[i]),fastInputHash:sha(inputs.fast[i])};
}
const historical=path.join(current,'.bench/post-event-1795526486280'),prior=read(path.join(historical,'timing.json')), assets=read(path.join(historical,'artifacts.json'));
assert.deepEqual(caseInfo,prior.caseInfo,'All input hashes must match the previous comparison');
const client=String.raw`let engine,what,inputs,memory;
self.onmessage=async e=>{try{
 const m=e.data;if(m.init){
 what=m.what;inputs=m.inputs;
 if(what==='fast'){const {WasmEngine}=await import('/fast.mjs');engine=await WasmEngine.create(await fetch('/fast.wasm').then(r=>r.arrayBuffer()));engine.loadGameData(await fetch('/fast.json').then(r=>r.text()));memory=engine.x.memory;}
 else {const a=await import('/'+what+'.js');const wasm=await a.default({module_or_path:await fetch('/'+what+'.wasm').then(r=>r.arrayBuffer())});memory=wasm.memory;engine=new a.PrototypeEngine(await fetch('/ours.json').then(r=>r.text()),m.fingerprint);}
 postMessage({ready:true,memory:memory.buffer.byteLength});return;
 }
 const start=performance.now();
 let raw,hourOneMemory;
 if(m.progress){const probe=engine.create_simulation(inputs[m.i]);try{while(!probe.done()){const p=JSON.parse(probe.advance(1000));if(p.time>=3600e9)hourOneMemory??=memory.buffer.byteLength;}raw=probe.finish();}finally{probe.free();}}
 else raw=what==='fast'?engine.run(inputs[m.i],true):engine.simulate(inputs[m.i]);const after=performance.now();
 const env=JSON.parse(raw),end=performance.now();if(env.error)throw Error(env.error);
 const r=env.result,bytes=new TextEncoder().encode(raw),trace={events:env.processed??env.events,encounters:r.encounters,wipes:r.dungeonsFailed,clears:r.dungeonsCompleted,logs:(r.wipeEvents||[]).reduce((a,x)=>a+x.logs.length,0),bytes:bytes.length,time:r.simulatedTime};
 const toHex=bytes=>Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
 const hash=toHex(await crypto.subtle.digest('SHA-256',bytes));
 let normalizedHash;
 if(m.verify && what==='e1c238f'){
   for(const wipe of r.wipeEvents||[])delete wipe.timestamp;
   const sort=x=>x&&typeof x==='object'?(Array.isArray(x)?x.map(sort):Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])]))):x;
   normalizedHash=toHex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(sort(r)))));
 }
 postMessage({memory:memory.buffer.byteLength,hourOneMemory,ms:end-start,coreMs:after-start,parseMs:end-after,hash,normalizedHash,trace});
 }catch(err){postMessage({error:String(err.stack||err)});}};`;
const versions=['e1c238f','final','fast'];
const files={'/fast.wasm':path.join(historical,'fast.wasm'),'/fast.mjs':path.join(fast,'node/app/wasm-engine.mjs')};
for(const [v,dir] of [['e1c238f',path.join(historical,'e1c238f/pkg')],['final',path.join(historical,'final/pkg')]]){files['/'+v+'.js']=path.join(dir,'combat_wasm.js');files['/'+v+'.wasm']=path.join(dir,'combat_wasm_bg.wasm');}
fs.writeFileSync(path.join(out,'benchmark-inputs.json'),JSON.stringify({inputs,caseInfo},null,2));
const mem={'/':'<html></html>','/worker.js':client,'/ours.json':gameData,'/fast.json':JSON.stringify(exportGameData(game))};
const server=http.createServer((request,res)=>{const k=request.url;res.setHeader('Content-Type',k==='/'?'text/html':k.endsWith('.wasm')?'application/wasm':k.endsWith('.json')?'application/json':'text/javascript');if(Object.hasOwn(mem,k))res.end(mem[k]);else if(files[k])fs.createReadStream(files[k]).pipe(res);else res.writeHead(404).end();});
await new Promise(rs=>server.listen(0,'127.0.0.1',rs));
const pw=req(process.env.MWI_PLAYWRIGHT_PATH || 'playwright');
let browser;try{
 browser=await pw.chromium.launch({channel:'msedge',headless:true,args:['--disable-background-timer-throttling']});
 const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port);
 await page.evaluate(()=>{const ws={};window.rpc=(key,m)=>new Promise((ok,no)=>{const w=ws[key]??=new Worker('/worker.js',{type:'module'});w.onmessage=e=>e.data.error?no(Error(e.data.error)):ok(e.data);w.onerror=e=>no(Error(e.message));w.postMessage(m);});});
 const call=(v,m)=>page.evaluate(([k,x])=>window.rpc(k,x),[v,m]);
 const rows=[],outcome={};
 const report={browser:browser.version(),cpu:os.cpus()[0].model,date:new Date().toISOString(),seed:7,hours:24,caseInfo,hashes:Object.fromEntries(versions.map(k=>[k,sha(fs.readFileSync(files['/'+k+'.wasm']))])),rows};
 assert.equal(report.hashes.e1c238f,'31e8691a6d817529f457a968876018fe48831426a18378ea5cf0484bf514f964');assert.equal(report.hashes.fast,assets.fast.sha256);assert.notEqual(report.hashes.final,report.hashes.e1c238f);assert.equal(report.hashes.final,sha(fs.readFileSync(path.join(current,'.wasm-build/pkg/combat_wasm_bg.wasm'))));
 report.protocol={compilerSha256:sha(fs.readFileSync(path.join(fast,'node/app/engine-core.mjs'))),wrapperSha256:sha(fs.readFileSync(path.join(fast,'node/app/wasm-engine.mjs'))),historicalInputHashesMatched:true,compilerCommit:execFileSync('git',['-C',fast,'rev-parse','HEAD'],{encoding:'utf8'}).trim()};
 assert.equal(sha(gameData),sha(fs.readFileSync(path.join(current,'.wasm-build/data/combat-data.json'))));
 report.historicalArtifacts=assets;report.timedRounds=10;report.warmupsPerMapPerEngine=2;report.recordAttacks=true;report.visualization=false;
 for(const v of versions)await call(v,{init:true,what:v,inputs:v==='fast'?inputs.fast:inputs.ours,fingerprint:defs.sourceSha256});
 for(const [i,k] of keys.entries())for(let round=-2;round<report.timedRounds;round++){
  const pair=Math.floor(Math.max(0,round)/2);
  const off=(pair+i)%versions.length;
  const seq=versions.slice(off).concat(versions.slice(0,off));
  const order=(round%2===0)?seq:[...seq].reverse();
  for(const v of order){const s=await call(v,{i,verify:round===-2});if(s.normalizedHash)assert.equal(s.normalizedHash,caseInfo[k].expectedHash,k);
    assert.equal(s.hash,prior.rows.find(row=>row.k===k&&row.v===(v==='fast'?'fast':'ours')).hash,k+' '+v+' differs from complete baseline');
    const id=k+'/'+(v==='fast'?'fast':'ours');if(outcome[id])assert.equal(s.hash,outcome[id],id+' output changed');else outcome[id]=s.hash;
    assert(s.trace.events>0 && s.trace.time>=24*3600e9 && s.trace.time<25*3600e9,k+' invalid workload');rows.push({k,round,v,...s});}
  fs.writeFileSync(path.join(out,'benchmark.json'),JSON.stringify(report,null,2));
  console.log(k,round,rows.slice(-versions.length).map(r=>r.v+'='+r.ms.toFixed(0)).join(' '));
 }
 await page.evaluate(()=>{window.fresh=async(init,run)=>{const w=new Worker('/worker.js',{type:'module'});const rpc=m=>new Promise((ok,no)=>{w.onmessage=e=>e.data.error?no(Error(e.data.error)):ok(e.data);w.onerror=e=>no(Error(e.message));w.postMessage(m);});try{const start=await rpc(init);return {initialMemory:start.memory,...await rpc(run)};}finally{w.terminate();}};});
 const independent=[];
 for(const [i,k]of keys.entries())for(const v of versions){const r=await page.evaluate(([init,run])=>window.fresh(init,run),[{init:true,what:v,inputs:v==='fast'?inputs.fast:inputs.ours,fingerprint:defs.sourceSha256},{i}]);assert.equal(r.hash,rows.find(x=>x.k===k&&x.v===v).hash);independent.push({k,v,hours:24,...r});console.log('MEM',k,v,(r.memory/1048576).toFixed(2));}
 const long=[];const crab=read(path.join(rel,'long-cases.json')).find(x=>x.name==='24h-crab')||read(path.join(rel,'long-cases.json')).find(x=>x.name.includes('crab'));
 const workloads=[{k:'sea',request:JSON.parse(inputs.ours[0])}];
 if(crab)workloads.push({k:'crab',request:normalizeSimulationRequest(crab.workerRequest,crab.workerRequest.seed)});
 else {const request=JSON.parse(inputs.ours[0]);request.zone={hrid:'/actions/combat/crab',difficultyTier:0};request.players=request.players.slice(0,1);workloads.push({k:'crab',request});}
 for(const {k,request}of workloads)for(const hours of [24,72])for(const v of ['e1c238f','final']){const input=JSON.stringify({...request,timeLimit:hours*3600e9});const r=await page.evaluate(([init,run])=>window.fresh(init,run),[{init:true,what:v,inputs:[input],fingerprint:defs.sourceSha256},{i:0,progress:true}]);long.push({k,v,hours,inputHash:sha(input),...r});console.log('LONG',k,hours,v,(r.memory/1048576).toFixed(2));}
 for(const r of long.filter(x=>x.v==='final')){const base=long.find(x=>x.k===r.k&&x.hours===r.hours&&x.v==='e1c238f');assert.equal(r.hash,base.hash,'long-run complete output parity');r.overBaselineBytes=r.memory-base.memory;assert(r.memory-r.hourOneMemory<8*1024*1024,'long-run arena growth after hour one');if(r.k==='crab')assert(r.memory<64*1024*1024,'crab 72h memory bound');}
 const memoryReport={browser:report.browser,hashes:report.hashes,independent,long};fs.writeFileSync(path.join(out,'memory.json'),JSON.stringify(memoryReport,null,2));

}finally{if(browser)await browser.close();await new Promise(rs=>server.close(rs));}

