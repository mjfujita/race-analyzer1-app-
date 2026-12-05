import test from 'node:test'
import {spawnSync} from 'node:child_process'
import {createCompanionService} from '../server/companion.js'
import {memoryStore} from './fixtures/companion.js'
import {importOddsSnapshots,readOddsHistory} from '../src/oddsHistory.js'
import {groupOdds} from '../src/groupAnalysis.js'
import assert from 'node:assert/strict'
import { safeJrdbUrl, publicSource, postTimestamp, dueCaptures, parseVisibleRace, parseHistoryTable, capturePage } from '../collector/capture.mjs'
import { chunkBundles, companionAction, synchronizePending, reportSyncFailure } from '../collector/run.mjs'
const race={raceId:'08265411',raceDate:'20261115',postTime:'1540',fieldSize:2,horses:[{horseNo:1,name:'架空馬A'},{horseNo:2,name:'架空馬B'}]}
const at='2026-11-15T06:29:00.000Z'
const rows=[1,2].map(no=>({umaban:String(no),bamei9m:`架空馬${no===1?'A':'B'}`,idm:'△60',sirusi_padock:'◎2.5',tanodds:no===1?'3.0':'4.5',kijtanodds:'4.0',fukodds:'1.2',bataiju:'480',zogendsp:'+ 2',se_tyakujun:''}))
const raw=()=>({rows:structuredClone(rows),weather:'稍重 小雨',oddsLabel:'単複表示：15:20現在オッズ',historyTable:[],resultTables:[],payoutTables:[]})
const cell=(text,rowspan=1)=>({text,rowspan,colspan:1})
const history=[['枠','馬','馬名','騎手名','基準オッズ'].map(v=>cell(v,3)).concat([cell('15:10')]),[cell('100万円')],[cell('90万円')],
  ['1','1','架空馬A','騎手A','4.0','3.0'].map(v=>cell(v)),['2','2','架空馬B','騎手B','4.0','4.5'].map(v=>cell(v))]

test('capture clicks the published session-bound link, waits for its field, and closes temporary pages',async t=>{
  let clock=Date.now()
  t.mock.method(Date,'now',()=>clock)
  const visited=[],closed=[]
  let href='/member/n_live_20261115_08265411.html?PHPSESSID=synthetic-session',ready=false,clicked=false
  const racePage={url:()=>`https://jrdb.com${href}`,async waitForLoadState(){},
    async waitForFunction(fn,expected){assert.deepEqual(expected,race.horses);assert.ok(fn.toString().includes('rows.every'));ready=true},
    locator:()=>({async count(){return 0}}),async evaluate(){assert.ok(ready);assert.ok(clicked);return raw()},
    async close(){closed.push('race')}}
  const locator={first(){return this},filter(){return this},async waitFor(){},async getAttribute(){clock+=3500;return href},async click(){clicked=true}}
  const indexPage={async goto(url){visited.push(url);return {status:()=>200}},url:()=>visited.at(-1),locator:()=>locator,getByRole:()=>locator,
    async waitForEvent(event){assert.equal(event,'popup');return racePage},async close(){closed.push('index')}}
  const context={async newPage(){clock+=3500;return indexPage}}
  const page={context:()=>context}
  const captured=await capturePage(page,race)
  assert.deepEqual(visited,['https://jrdb.com/member/new_index.php'])
  assert.deepEqual(closed,['race','index'])
  assert.equal(captured.completeOdds,true)
  assert.equal(captured.observation.payload.source,'https://jrdb.com/member/n_live_20261115_08265411.html')
  assert.ok(!JSON.stringify(captured).includes('synthetic-session'))
  href='/member/n_live_20261115_08265412.html?PHPSESSID=synthetic-session'
  await assert.rejects(()=>capturePage(page,race),/対象レースと一致/)
  assert.equal(closed.at(-1),'index')
  href='/member/n_live_20261115_08265411.html?PHPSESSID=synthetic-session'
  racePage.waitForFunction=async()=>{throw new Error('not ready')}
  await assert.rejects(()=>capturePage(page,race),error=>error.code==='race_unavailable')
  assert.deepEqual(closed.slice(-2),['race','index'])
})

test('a cancelled truncated name requires its full DOM horse-link name and remains excluded from active odds',()=>{
  const data=raw()
  data.rows[1].bamei9m={text:'取消　架空',fullName:'架空馬B'}
  data.rows[1].tanodds=''
  data.historyTable=history
  const captured=parseVisibleRace(data,race,{retrievedAt:at})
  assert.equal(captured.observation.payload.horses[1].cancelled,true)
  assert.deepEqual(captured.observation.payload.activeHorseNumbers,[1])
  assert.equal(captured.observation.payload.releaseFieldSize,2)
  assert.deepEqual(captured.observation.payload.winOdds,{'1':3})
  assert.ok(captured.snapshots.every(snapshot=>!Object.hasOwn(snapshot.odds,'2')))
  data.rows[1].bamei9m={text:'取消　架空'}
  assert.throws(()=>parseVisibleRace(data,race,{retrievedAt:at}),/馬名/)
  data.rows[1].bamei9m.fullName='別の馬'
  assert.throws(()=>parseVisibleRace(data,race,{retrievedAt:at}),/馬名/)
})

test('collector only follows official HTTPS origins and removes secret query strings',()=>{
  assert.equal(publicSource('https://jrdb.com/member/a?PHPSESSID=secret'),'https://jrdb.com/member/a')
  assert.throws(()=>safeJrdbUrl('https://jrdb.com.evil.test/member'))
  assert.throws(()=>safeJrdbUrl('http://jrdb.com/member'))
  assert.throws(()=>safeJrdbUrl('https://secret:secret@jrdb.com/'))
})
test('nine-character JRDB horse names require a matching official ID before truncation is accepted',()=>{
  const field=structuredClone(race)
  field.horses[1]={horseNo:2,name:'エシカルダイヤモンド',kettoId:'20190008'}
  const data=raw()
  data.rows[1].bamei9m={text:'エシカルダイヤモン',fullName:'エシカルダイヤモン',horseId:'20190008'}
  const captured=parseVisibleRace(data,field,{retrievedAt:at})
  assert.equal(captured.completeOdds,true)
  assert.equal(captured.observation.payload.horses[1].name,'エシカルダイヤモンド')
  for(const horseId of [undefined,'20190009']) {
    data.rows[1].bamei9m.horseId=horseId
    assert.throws(()=>parseVisibleRace(data,field,{retrievedAt:at}),/馬名/)
  }
  data.rows[1].bamei9m={text:'別の馬名',fullName:'別の馬名',horseId:'20190008'}
  assert.throws(()=>parseVisibleRace(data,field,{retrievedAt:at}),/馬名/)
})
test('race scheduler takes each intended observation once without backdating missed slots',()=>{
  const start=postTimestamp(race)
  const due=dueCaptures([race],{},start-10*60000)
  assert.equal(due.length,1);assert.equal(due[0].offset,-10)
  assert.equal(dueCaptures([race],{[due[0].key]:{}},start-10*60000).length,0)
  assert.equal(dueCaptures([race],{},start-7*60000).length,0)
})
test('captured source timestamps remain distinct from the retrieval clock',()=>{
  const out=parseVisibleRace(raw(),race,{retrievedAt:at})
  assert.equal(out.snapshots[0].sourcePublishedAt,'2026-11-15T06:20:00.000Z')
  assert.equal(out.snapshots[0].retrievedAt,at)
  assert.equal(out.observation.payload.going,'稍重')
  assert.equal(out.observation.payload.paddock[0].paddockIndex,2.5)
  assert.equal(out.snapshots[1].kind,'baseline');assert.equal(out.snapshots[1].observedAt,at)
})
test('unknown publication is not forged; observed availability is explicit',()=>{
  const input=raw();input.oddsLabel='単複表示'
  const out=parseVisibleRace(input,race,{retrievedAt:at})
  assert.equal(out.snapshots[0].sourcePublishedAt,null)
  assert.equal(out.snapshots[0].timingEvidence,'observed-visible-at')
  assert.equal(out.snapshots[0].availabilityAt,at)
})
test('previous-day live prices retain actual availability instead of a future race-day clock',()=>{
  const input=raw();input.oddsLabel='単複表示：22:17現在オッズ';input.historyTable=history
  const retrievedAt='2026-11-14T13:35:00.000Z'
  const out=parseVisibleRace(input,race,{retrievedAt})
  const observed=out.snapshots.filter(s=>s.kind==='observed')
  assert.equal(observed.length,1)
  assert.equal(observed[0].sourcePublishedAt,null)
  assert.equal(observed[0].observedAt,retrievedAt)
  assert.equal(observed[0].retrievedAt,retrievedAt)
  assert.equal(observed[0].availabilityAt,retrievedAt)
  assert.equal(observed[0].time,'22:35')
  assert.deepEqual(observed[0].odds,{'1':3,'2':4.5})
  assert.equal(out.observation.payload.priceStatus,'publication-time-unverified')
  assert.throws(()=>parseVisibleRace(input,race,{retrievedAt:at}),/未来/)
})
test('previous-day capture persists in Python and round-trips through cloud to complete groups',async()=>{
  const retrievedAt='2026-11-14T13:35:00.000Z'
  const input=raw();input.oddsLabel='単複表示：22:17現在オッズ'
  const capture=parseVisibleRace(input,race,{retrievedAt})
  const persisted=spawnSync('python3',['-c',`
import json,sys,tempfile
from pathlib import Path
from collector.persist import persist
with tempfile.TemporaryDirectory() as directory:
    print(persist(Path(directory)/'market.sqlite',[json.load(sys.stdin)]))
`],{input:JSON.stringify(capture),encoding:'utf8'})
  assert.equal(persisted.status,0,persisted.stderr)
  assert.equal(Number(persisted.stdout.trim()),3)
  const store=memoryStore(),service=createCompanionService({store,ownerId:'synthetic-owner',now:()=>Date.parse(retrievedAt)+1000})
  const info={id:race.raceId,raceDate:race.raceDate,postTime:race.postTime,fieldSize:2,horses:race.horses.map(h=>({...h,no:h.horseNo}))}
  await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:retrievedAt,models:null,
    status:{state:'ready',lastRunAt:retrievedAt},races:[{raceId:race.raceId,raceDate:race.raceDate,race:info,
      snapshots:capture.snapshots,observations:[capture.observation]}]})
  const result=await service.get({raceId:race.raceId,raceDate:race.raceDate})
  const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)}
  importOddsSnapshots('synthetic-next-day',result.snapshots,info,[1,2],storage)
  const current=readOddsHistory('synthetic-next-day',{storage}).find(s=>s.kind==='observed')
  assert.equal(current.observedAt,retrievedAt)
  const groups=groupOdds(info.horses,current.odds,1.5)
  assert.equal(groups.complete,true)
  assert.equal(groups.groups.flatMap(g=>g.horses).length,2)
})
test('final price labels never become pre-race snapshots, and visible payouts stay distinct',()=>{
  const input=raw();input.oddsLabel='単勝最終オッズ';input.rows[0].se_tyakujun='1';input.rows[1].se_tyakujun='2'
  input.resultTables=[['1','1','架空馬A','','1.00.0','34.5','1','','1','1','1','2']]
  input.payoutTables=[['単勝','1番','300円','1人気','馬単','01－02','1,500円','1人気']]
  const out=parseVisibleRace(input,race,{retrievedAt:'2026-11-15T07:00:00Z'})
  assert.equal(out.snapshots.filter(row=>row.kind==='observed').length,0)
  assert.equal(out.observation.payload.finalWinOdds[1],3)
  assert.equal(out.observation.payload.closingPublishedAt,null)
  assert.equal(out.observation.payload.results[0].cornerPass4,2)
  assert.equal(out.observation.payload.payouts[1].key,'馬単:1-2')
  assert.equal(out.observation.payload.payouts[1].per100,1500)
})
test('wrong race, incomplete field and authentication failure stop capture',()=>{
  assert.throws(()=>parseVisibleRace({...raw(),rows:[]},race,{retrievedAt:at}),/ログイン/)
  assert.throws(()=>parseVisibleRace({...raw(),rows:[rows[0]]},race,{retrievedAt:at}),/全頭/)
  const input=raw();input.rows[0].bamei9m='別の馬'
  assert.throws(()=>parseVisibleRace(input,race,{retrievedAt:at}),/馬名/)
})
test('history table expands rowspans, reads actual frame text and keeps late retrieval late',()=>{
  const parsed=parseHistoryTable(history,race,at,'https://jrdb.com/member/sample')
  assert.deepEqual(parsed.frames,{'1':1,'2':2})
  assert.equal(parsed.snapshots.length,1);assert.equal(parsed.snapshots[0].retrievedAt,at)
  assert.equal(parsed.snapshots[0].observedAt,'2026-11-15T06:10:00.000Z')
})
test('sync batches stay bounded and oversized races fail without truncating immutable evidence',()=>{
  const bundle={schemaVersion:1,kind:'race-companion-bundle',races:[{raceId:'one',text:'a'.repeat(100)},{raceId:'two',text:'b'.repeat(100)}]}
  assert.equal(chunkBundles(bundle,250).length,2)
  assert.throws(()=>chunkBundles(bundle,100))
  assert.equal(chunkBundles({...bundle,races:Array.from({length:9},(_,i)=>({raceId:String(i)}))}).length,3)
  const many={raceId:'many',observations:Array.from({length:120},(_,i)=>({id:i}))}
  const chunks=chunkBundles({...bundle,races:[{raceId:'a',observations:[1]},many,{raceId:'b'}]})
  assert.equal(chunks.length,3);assert.equal(chunks[1].races[0].observations.length,120)
})


test('companion command routes accept native fetch Response and reject failed HTTP status',async()=>{
  const config={syncToken:'synthetic-only',syncUrl:'https://race-analyzer-app.vercel.app/api/companion'}
  const out=await companionAction(config,{action:'pull-commands'},async(_url,request)=>{
    assert.equal(JSON.parse(request.body).action,'pull-commands')
    assert.equal(request.headers.Authorization,'Bearer synthetic-only')
    return new Response(JSON.stringify({schemaVersion:1,commands:[]}),{status:200})
  })
  assert.deepEqual(out.commands,[])
  await assert.rejects(()=>companionAction(config,{action:'pull-ledgers'},async()=>new Response('{}',{status:403})),/同期/)
})


test('failed full sync remains pending and is retried even when no new observation arrives',async()=>{
  const bundle={races:[{raceId:'one'}],models:{runtimeModel:{id:'new-model'}}},state={}
  const saved=[]
  await assert.rejects(()=>synchronizePending(bundle,{},state,{changed:true,now:'2026-01-01T00:00:00Z',persistState:async value=>saved.push(structuredClone(value)),send:async()=>{throw new Error('network')}}),/network/)
  assert.equal(state.pendingFullSync,true);assert.equal(saved[0].pendingFullSync,true)
  let sent
  await synchronizePending(bundle,{},state,{changed:false,now:'2026-01-01T00:00:30Z',send:async body=>{sent=body;return {state:'synced'}}})
  assert.equal(sent.races.length,1);assert.equal(sent.models.runtimeModel.id,'new-model');assert.equal(state.pendingFullSync,false)
  const result=await synchronizePending(bundle,{},state,{changed:false,now:'2026-01-01T00:01:00Z',send:async()=>{throw new Error('unexpected')}})
  assert.equal(result.state,'unchanged')
  await synchronizePending(bundle,{},state,{changed:true,now:'2026-01-01T00:02:00Z',send:async body=>{assert.equal(body.races.length,0);assert.equal(body.models.runtimeModel.id,'new-model');return{state:'synced'}}})
  await synchronizePending({...bundle,races:[{raceId:'one',context:{weather:'雨'}}]}, {},state,{changed:true,now:'2026-01-01T00:03:00Z',send:async body=>{assert.equal(body.races.length,1);return{state:'synced'}}})
})

test('sync failure publishes only safe failure status and preserves pending data after heartbeat success',async()=>{
  const state={pendingFullSync:true,lastFullSyncAt:'2026-01-01T00:00:00Z'},status={state:'waiting',failures:[]}
  await reportSyncFailure({races:[{raceId:'one'}],models:{runtimeModel:{id:'one'}}},{},status,state,Object.assign(new Error('private response is not exposed'),{code:'sync_failed',httpStatus:400}),async body=>{
    assert.deepEqual(body.races,[]);assert.equal(body.models,null);assert.equal(body.status.state,'partial')
    assert.equal(body.status.sync.state,'failed');assert.equal(body.status.sync.httpStatus,400)
    assert.equal(JSON.stringify(body).includes('private response'),false)
    return{state:'synced'}
  })
  assert.equal(state.pendingFullSync,true);assert.equal(state.lastFullSyncAt,'2026-01-01T00:00:00Z')
  assert.equal(status.sync.state,'failed');assert.equal(status.lastFullSyncAt,state.lastFullSyncAt)
})
