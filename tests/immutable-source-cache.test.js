import test from 'node:test'
import assert from 'node:assert/strict'
import {createSupabaseObjectStore} from '../server/supabaseStore.js'

function fixture(options){
  const files=new Map(),calls=new Map()
  const store=createSupabaseObjectStore({storage:{from:()=>({
    download:async path=>{calls.set(path,(calls.get(path)??0)+1);await Promise.resolve();return files.has(path)?{data:new Blob([files.get(path)])}:{error:{status:404,message:'not found'}}},
    list:async()=>({data:[...files.keys()].map(name=>({name,id:'object'}))}),
  })}},'race-research',options)
  return {files,calls,store}
}
const path='owner/v1/races/20261206/R1/observations/hash.json'

test('immutable source reads coalesce and remain isolated by owner and caller mutation',async()=>{
  const {files,calls,store}=fixture()
  files.set(path,JSON.stringify({snapshots:[{id:'a'}]}))
  const [a,b]=await Promise.all([store.get(path),store.get(path)])
  a.snapshots[0].id='changed';assert.equal(b.snapshots[0].id,'a')
  assert.equal((await store.get(path)).snapshots[0].id,'a');assert.equal(calls.get(path),1)
  const other=path.replace('owner/','another/');files.set(other,JSON.stringify({owner:'another'}))
  assert.deepEqual(await store.get(other),{owner:'another'});assert.equal(calls.get(other),1)
  const next=path.replace('hash.json','next.json');files.set(next,JSON.stringify({snapshots:[{id:'b'}]}))
  assert.equal((await store.list('owner/v1/races/20261206/R1/observations')).length,3)
  assert.equal((await store.get(next)).snapshots[0].id,'b')
})

test('missing and invalid sources retry, while mutable activity and saved-user records stay fresh',async()=>{
  const {files,calls,store}=fixture()
  assert.equal(await store.get(path),null);files.set(path,'invalid')
  await assert.rejects(store.get(path),/形式/);files.set(path,'{"ok":true}')
  assert.deepEqual(await store.get(path),{ok:true});assert.equal(calls.get(path),3)
  for(const name of ['owner/v1/viewer-activity.json','owner/v1/races/20261206/R1/ledger/receipts/a.json','owner/v1/races/20261206/R1/journal/a.json']){
    files.set(name,'{"version":1}');assert.equal((await store.get(name)).version,1)
    files.set(name,'{"version":2}');assert.equal((await store.get(name)).version,2);assert.equal(calls.get(name),2)
  }
})

test('immutable source cache evicts by memory budget instead of growing with history',async()=>{
  const {files,calls,store}=fixture({maxCacheBytes:40})
  const next=path.replace('hash.json','next.json')
  files.set(path,'{"v":"123456"}');files.set(next,'{"v":"654321"}')
  await store.get(path);await store.get(next);await store.get(path)
  assert.equal(calls.get(path),2)
})
