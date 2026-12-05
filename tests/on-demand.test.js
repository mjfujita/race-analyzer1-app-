import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {runOnDemand,cleanScreenCopies} from '../collector/onDemand.mjs'
const stamp=Date.parse('2026-11-30T00:10:00Z')
test('an acquired race is visible before the next slow/auth-failing race finishes',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'progressive-races-')),state={},persisted=new Map(),published=new Set();let closed=0
 await mkdir(join(dir,'downloads'));await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[]}))
 const races=['R1','R2'].map(raceId=>({raceId,raceDate:'20261130',postTime:'1000'}))
 const deps={now:()=>stamp,action:async body=>body.action==='viewer-activity'?{active:true,startupId:'progressive'}:body.action==='workspace-jobs'?{dates:[],activeDates:['20261130'],jobs:[]}:{commands:[]},
  save:async(path,value)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,JSON.stringify(value))},
  python:async args=>{
   if(args[1]==='collector.catalog')return JSON.stringify({races})
   if(args[2]==='persist'){let added=0;for(const row of JSON.parse(await readFile(join(dir,'capture-input.json'),'utf8'))){if(!persisted.has(row.observation.id))added++;persisted.set(row.observation.id,row)}return JSON.stringify({added})}
   await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[...persisted.keys()].map(id=>({id}))}));return '{}'
  },
  sync:async bundle=>{for(const race of bundle.races)published.add(race.id);return {state:'synced'}},
  launch:async()=>({pages:()=>[{}],close:async()=>closed++}),pause:async()=>{},
  capture:async(_,race)=>{if(race.raceId==='R2'){assert.ok(published.has('R1'),'first race must already be published');throw Object.assign(new Error('auth'),{code:'auth_required'})}return {raw:{},observation:{id:race.raceId,retrievedAt:'2026-11-30T00:10:00Z'},snapshots:[]}}
 }
 try{const result=await runOnDemand({stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'},state,deps);assert.equal(result.state,'partial');assert.equal(result.capturedRaces,1);assert.equal(result.addedRecords,1);assert.ok(published.has('R1'));assert.equal(persisted.get('R1').observation.retrievedAt,'2026-11-30T00:10:00Z');assert.equal(closed,1)}finally{await rm(dir,{recursive:true,force:true})}
})
test('a failed progressive sync retries the captured prefix without duplicate records or premature acknowledgements',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'progressive-retry-')),state={},persisted=new Set(),published=new Set(),acks=[];let failed=false
 await mkdir(join(dir,'downloads'));await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[]}))
 const races=['R1','R2','R3'].map(raceId=>({raceId,raceDate:'20261130',postTime:'1000'})),commands=races.map(r=>({...r,id:r.raceId,expiresAt:'2026-11-30T00:14:00Z'}))
 const deps={now:()=>stamp,action:async body=>{if(body.action==='viewer-activity')return {active:true,startupId:'retry'};if(body.action==='workspace-jobs')return {dates:[],activeDates:['20261130'],jobs:[]};if(body.action==='pull-commands')return {commands};if(body.action==='ack-command'){assert.ok(published.has(body.id));acks.push(body);return {ok:true}}assert.fail('unexpected action')},
  save:async(path,value)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,JSON.stringify(value))},
  python:async args=>{if(args[1]==='collector.catalog')return JSON.stringify({races});if(args[2]==='persist'){let added=0;for(const row of JSON.parse(await readFile(join(dir,'capture-input.json'),'utf8'))){if(!persisted.has(row.observation.id))added++;persisted.add(row.observation.id)}return JSON.stringify({added})}await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[...persisted].map(id=>({id}))}));return '{}'},
  sync:async bundle=>{if(bundle.races.length&&!failed){failed=true;return {state:'sync_failed'}}for(const race of bundle.races)published.add(race.id);return {state:'synced'}},
  launch:async()=>({pages:()=>[{}],close:async()=>{}}),pause:async()=>{},
  capture:async(_,race)=>{assert.equal(acks.length,0);if(race.raceId==='R3')assert.deepEqual([...published],['R1','R2']);return {raw:{},observation:{id:race.raceId},snapshots:[]}}
 }
 try{const result=await runOnDemand({stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'},state,deps);assert.equal(result.state,'completed');assert.equal(result.addedRecords,3);assert.equal(result.capturedRaces,3);assert.deepEqual([...published],['R1','R2','R3']);assert.equal(acks.length,3);assert.ok(acks.every(a=>a.status==='completed'))}finally{await rm(dir,{recursive:true,force:true})}
})
test('startup runs once per session, closes Chromium, and only captures selected today/future races',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'on-demand-test-'));await mkdir(join(dir,'downloads'));let opened=0,closed=0,captured=0,synced=0,session='first';const state={}
 const config={stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic',profile:'synthetic'}
 const races=[{raceId:'R1',raceDate:'20261130',postTime:'0950'},{raceId:'R2',raceDate:'20261130',postTime:'0900'}]
 await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[]}))
 const dependencies={now:()=>stamp,action:async body=>body.action==='viewer-activity'?{active:true,startupId:session}:body.action==='workspace-jobs'?{dates:[],activeDates:['20261130','20261201'],jobs:[]}:body.action==='pull-commands'?{commands:[]}:assert.fail('unexpected action'),python:async args=>{if(args[1]==='collector.catalog')return JSON.stringify({races});if(args[2]==='bundle')await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[]}));return JSON.stringify({added:1})},save:async(path,value)=>{await mkdir(join(path,'..'),{recursive:true});await writeFile(path,JSON.stringify(value))},sync:async()=>{synced++;return {state:'synced'}},launch:async()=>{opened++;return {pages:()=>[{}],close:async()=>{closed++}}},capture:async()=>{captured++;return {raw:{},observation:{},snapshots:[]}},pause:async()=>{}}
 try{
  const first=await runOnDemand(config,state,dependencies);assert.equal(first.capturedRaces,1);assert.equal(captured,1);assert.equal(opened,1);assert.equal(closed,1);const afterFirst=synced
  await runOnDemand(config,state,dependencies);assert.equal(opened,1);assert.equal(synced,afterFirst)
  session='second';await runOnDemand(config,state,dependencies);assert.equal(opened,2);assert.equal(closed,2)
 }finally{await rm(dir,{recursive:true,force:true})}
})
test('failed login closes the browser and cannot relaunch on the same startup heartbeat',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'on-demand-auth-'));await mkdir(join(dir,'downloads'));let launches=0,closes=0;const state={}
 await writeFile(join(dir,'companion.bundle.json'),'{}')
 const deps={now:()=>stamp,action:async body=>body.action==='viewer-activity'?{active:true,startupId:'one'}:body.action==='workspace-jobs'?{dates:[],activeDates:['20261130'],jobs:[]}:{commands:[]},python:async args=>{if(args[1]==='collector.catalog')return JSON.stringify({races:[{raceId:'R1',raceDate:'20261130',postTime:'1000'}]});await writeFile(join(dir,'companion.bundle.json'),'{}');return '{}'},save:async()=>{},sync:async()=>({state:'synced'}),launch:async()=>{launches++;return {pages:()=>[{}],close:async()=>{closes++}}},capture:async()=>{throw Object.assign(new Error('login'),{code:'auth_required'})}}
 try{const result=await runOnDemand({stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'},state,deps);assert.equal(result.state,'partial');await runOnDemand({stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'},state,deps);assert.equal(launches,1);assert.equal(closes,1)}finally{await rm(dir,{recursive:true,force:true})}
})
test('cache maintenance deletes only generated DOM copies, never parsed or user files',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'screen-copies-'));try{for(let i=0;i<23;i++)await writeFile(join(dir,`20261130-R${i}-0123456789abcdef.json`),'{}');await writeFile(join(dir,'user-notes.json'),'{}');assert.equal(await cleanScreenCopies(dir),3)}finally{await rm(dir,{recursive:true,force:true})}
})

test('derived cleanup keeps active and rollback databases, excludes originals and unknown directories',async()=>{
 const {cleanDerivedCopies}=await import('../collector/onDemand.mjs'),{access}=await import('node:fs/promises')
 const dir=await mkdtemp(join(tmpdir(),'derived-cleanup-')),root=join(dir,'derived')
 try{
  for(const name of ['daily-20261128-100-old','daily-20261129-200-previous','daily-20261130-300-active','user-folder']){await mkdir(join(root,name),{recursive:true});await writeFile(join(root,name,'race.db'),'synthetic')}
  await writeFile(join(root,'race.20261116T080400.db.backup'),'synthetic');await writeFile(join(root,'race.db'),'original')
  const active=join(root,'daily-20261130-300-active','race.db')
  const removed=await cleanDerivedCopies({stateDir:dir,sourceDb:active,originalSourceDb:join(root,'race.db')});assert.equal(removed,2)
  await access(active);await access(join(root,'race.db'));await access(join(root,'user-folder','race.db'))
 }finally{await rm(dir,{recursive:true,force:true})}
})

test('a startup with no target publishes one lightweight status without opening a browser or running Python',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'startup-empty-')),state={};let sent=0
 await mkdir(join(dir,'downloads'));await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[{sentinel:'retained'}],models:{}}))
 const deps={now:()=>stamp,action:async body=>body.action==='viewer-activity'?{active:true,startupId:'empty-start'}:body.action==='workspace-jobs'?{dates:[],jobs:[],activeDates:[]}:{commands:[]},save:async(path,value)=>writeFile(path,JSON.stringify(value)),sync:async value=>{sent++;assert.equal(value.status.runMode,'startup-only');assert.deepEqual(value.races,[]);return {state:'synced'}},launch:async()=>assert.fail('no browser'),python:async()=>assert.fail('no pipeline')}
 try{await runOnDemand({stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'},state,deps);await runOnDemand({stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'},state,deps);assert.equal(sent,1)}finally{await rm(dir,{recursive:true,force:true})}
})

test('an interrupted startup cannot leave a permanent capturing state or relaunch its browser',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'startup-interrupted-')),state={completedStartupSessions:['interrupted']};let sent=0
 await mkdir(join(dir,'downloads'));await writeFile(join(dir,'status.json'),JSON.stringify({runMode:'startup-only',state:'capturing'}));await writeFile(join(dir,'companion.bundle.json'),JSON.stringify({races:[]}))
 const deps={now:()=>stamp,action:async body=>body.action==='viewer-activity'?{active:true,startupId:'interrupted'}:body.action==='workspace-jobs'?{dates:[],jobs:[],activeDates:['20261130']}:{commands:[]},save:async(path,value)=>writeFile(path,JSON.stringify(value)),sync:async value=>{sent++;assert.equal(value.status.state,'partial');assert.equal(value.status.failures[0].code,'capture_interrupted');return {state:'synced'}},launch:async()=>assert.fail('no restart browser'),python:async()=>assert.fail('no pipeline')}
 try{const config={stateDir:dir,downloads:join(dir,'downloads'),output:dir,sourceDb:'synthetic'};await runOnDemand(config,state,deps);await runOnDemand(config,state,deps);assert.equal(sent,1)}finally{await rm(dir,{recursive:true,force:true})}
})
