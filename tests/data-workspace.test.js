import test from 'node:test'
import assert from 'node:assert/strict'
import {createCompanionHandler,createCompanionService} from '../server/companion.js'
import {inspectPaciArchive} from '../server/paciArchive.js'
import {memoryStore,request} from './fixtures/companion.js'
import {syntheticPaci} from './fixtures/paci.js'
const ownerId='synthetic-owner',collector='collector-test-01234567890123456789'
function setup(){let clock=Date.parse('2026-11-30T00:00:00Z');const store=memoryStore(),service=createCompanionService({store,ownerId,now:()=>clock}),handler=createCompanionHandler({service,ownerId,companionToken:collector,authenticateUser:async token=>token==='owner-token'?{id:ownerId}:null});return {store,service,handler,tick:()=>clock+=1000}}
test('PACI verifies the ZIP directory, CRC, meeting date and complete fields before writes',()=>{
 const input=syntheticPaci(),result=inspectPaciArchive(input,'PACI261130.zip');assert.equal(result.date,'20261130');assert.equal(result.horseCount,2)
 for(const args of [{badDate:true},{badField:true},{traversal:true}])assert.throws(()=>inspectPaciArchive(syntheticPaci(args),'PACI261130.zip'))
 const damaged=Buffer.from(input,'base64');damaged[40]^=1;assert.throws(()=>inspectPaciArchive(damaged.toString('base64'),'PACI261130.zip'))
 assert.throws(()=>inspectPaciArchive(input,'PACI261129.zip'))
})
test('owner can upload a realistic ZIP above the generic text limit without relaxing other payload checks',async()=>{
 const {store,service,handler}=setup(),base64=syntheticPaci({extraBytes:600_000})
 assert.ok(base64.length>200_000)
 const post=(body,token='owner-token')=>request(handler,{method:'POST',body:JSON.stringify(body),token})
 const upload={action:'upload-paci',filename:'PACI261130.zip',base64}
 for(const body of [
  {...upload,filename:'PACI261130.zip?PHPSESSID=private'},
  {...upload,extra:'x'.repeat(200_001)},
  {...upload,password:'private'},
  {...upload,extra:'unexpected'},
  {...upload,base64:base64+'?access_token=private'},
  {...upload,base64:'A'.repeat(2_800_004)},
  {action:'save-journal',record:{note:base64}},
 ])assert.equal((await post(body)).status,400)
 assert.equal((await post(upload,null)).status,401)
 assert.equal((await post(upload,collector)).status,400)
 assert.equal(store.files.size,0)
 const result=await post(upload)
 assert.equal(result.status,200)
 assert.equal(result.body.archive.horseCount,2)
 const jobs=await service.workspace.jobs()
 assert.equal(jobs.jobs.length,1)
 assert.equal(jobs.jobs[0].base64,base64)
 const damaged=Buffer.from(base64,'base64');damaged[40]^=1
 assert.equal((await post({...upload,base64:damaged.toString('base64')})).status,400)
 assert.equal((await service.workspace.jobs()).jobs.length,1)
})
test('owner ZIP upload queues once, failures wait for explicit retry, and deletion preserves journals',async()=>{
 const {store,service,handler,tick}=setup(),base64=syntheticPaci()
 const post=(body,token='owner-token')=>request(handler,{method:'POST',body,token})
 assert.equal((await post({action:'upload-paci',filename:'PACI261130.zip',base64},collector)).status,400)
 assert.equal(store.files.size,0)
 const upload=await post({action:'upload-paci',filename:'PACI261130.zip',base64});assert.equal(upload.status,200)
 const archive=upload.body.archive;assert.equal((await service.workspace.jobs()).jobs.length,1)
 tick();await service.workspace.acknowledge({sha256:archive.sha256,date:archive.date,state:'failed',message:'Synthetic failure'})
 assert.equal((await service.workspace.jobs()).jobs.length,0)
 tick();await post({action:'workspace-date',date:archive.date,state:'active'});assert.equal((await service.workspace.jobs()).jobs.length,1)
 tick();await service.workspace.acknowledge({sha256:archive.sha256,date:archive.date,state:'complete'});assert.equal((await service.workspace.jobs()).jobs.length,0)
 const protectedPath=`${ownerId}/v1/journals/keep.json`;await store.putImmutable(protectedPath,{sentinel:'keep'})
 tick();await post({action:'workspace-date',date:archive.date,state:'trashed'});assert.equal((await service.workspace.jobs()).activeDates.length,0)
 assert.equal((await post({action:'purge-paci',date:archive.date})).status,200)
 assert.equal(await store.get(`${ownerId}/v1/imports/blobs/${archive.sha256}.json`),null)
 assert.deepEqual(await store.get(protectedPath),{sentinel:'keep'})
 tick();await post({action:'workspace-date',date:archive.date,state:'retained'});assert.equal((await service.workspace.state()).dates[0].trashed,false);assert.equal((await service.workspace.state()).zipBytes,0);assert.equal((await post({action:'workspace-date',date:archive.date,state:'active'})).status,400)
 tick();await post({action:'upload-paci',filename:'PACI261130.zip',base64});assert.equal((await service.workspace.jobs()).jobs.length,1)
 assert.equal((await post({action:'workspace-date',date:'20269999',state:'active'})).status,400)
 assert.equal((await post({action:'workspace-date',date:archive.date,state:'purged'})).status,400)
 assert.equal((await request(handler,{query:{workspace:'1'},token:null})).status,401)
})
test('startup identifiers remain stable across background reads without starting a fresh collection',async()=>{
 const {service}=setup();await service.renewViewerActivity('startup-one');await service.renewViewerActivity();assert.equal((await service.getViewerActivity()).startupId,'startup-one');await service.renewViewerActivity('startup-two');assert.equal((await service.getViewerActivity()).startupId,'startup-two')
})
