import test from 'node:test'
import assert from 'node:assert/strict'
import {comparisonPrices,comparisonStorageKey,createOddsComparison,readComparisons,saveComparison as persistComparison,settleComparison,summarizeComparison} from '../src/oddsComparison.js'
import {comparisonInput,createdAt} from './fixtures/oddsComparison.js'
const close=(a,b)=>assert(Math.abs(a-b)<1e-9,`${a} != ${b}`)
const make=(changes={})=>createOddsComparison({...comparisonInput(),...changes},createdAt,'record-1')
const store=()=>{const data=new Map();return {getItem:k=>data.get(k)??null,setItem:(k,v)=>data.set(k,v)}}
const saveComparison=(...args)=>persistComparison(...args,{request:async(_key,run)=>run()})
test('C second-place additions are disjoint, same-count replacements preserve cost, exclusions never redistribute probabilities',()=>{
  const record=make(),[base,add,replace]=record.plans
  assert.deepEqual(base.tickets.map(t=>t.numbers),[[1,2,3],[1,2,4],[1,2,5]])
  assert.equal(add.tickets.length,6);assert.equal(replace.tickets.length,3)
  assert(replace.tickets.every(t=>t.groups[1]>='C'))
  assert.equal(new Set(add.tickets.map(t=>t.numbers.join('-'))).size,6)
  close(summarizeComparison(record,base).probability,.05)
  const excluded=make({excluded:[1]});assert(excluded.plans.every(p=>p.tickets.every(t=>!t.numbers.includes(1))))
  close(excluded.plans[0].tickets[0].probability,1/60)
  const single=make({basis:'groups',selectedTickets:[{type:'3連単',numbers:[1,2,3]}]})
  assert.equal(single.plans[2].tickets.length,1)
})
test('unknown combination prices remain null, never zero or inferred from win odds or final payouts',()=>{
  const partial=make({text:'3連単 1-2-3 50'}),s=summarizeComparison(partial,partial.plans[0])
  assert.equal(s.priced,1);assert.equal(s.expectedReturn,null);assert.equal(s.minPayout,null)
  assert.equal(s.tickets[0].payout,5000);assert.equal(s.tickets[0].profit,4700);assert.equal(s.tickets[1].payout,null)
  const empty=make();assert.equal(summarizeComparison(empty,empty.plans[0]).expectedReturn,null)
})
test('whole-plan expectation weights mutually exclusive payouts; conditional profit subtracts all ticket costs and stress uses the same frozen probabilities',()=>{
  const r=make({text:'3連単 1-2-3 50\n3連単 1-2-4 60\n3連単 1-2-5 70'}),s=summarizeComparison(r,r.plans[0])
  assert.equal(s.invested,300);close(s.expectedPayout,300);close(s.expectedReturn,1);close(s.stressExpectedReturn,.8)
  assert.equal(s.minPayout,5000);assert.equal(s.maxPayout,7000);close(s.profitProbability,.05)
  assert.equal(s.tickets[0].stressProfit,3700)
  const original=JSON.stringify(r),input=comparisonInput();input.snapshot.odds[1]=99;input.assessment.outcomes[0].probability=.99
  assert.equal(JSON.stringify(r),original)
})
test('automatic prices reject foreign, future, stale, baseline and final observations; manual input has independent receipt times',()=>{
  const input=comparisonInput(),event={kind:'ODDS',eventId:'e1',retrievedAt:input.snapshot.retrievedAt,payload:{raceId:input.race.id,raceDate:input.race.raceDate,observedAt:input.snapshot.observedAt,priceStatus:'timestamped',quotes:[{type:'3連単',numbers:[1,2,3],odds:50}]}}
  assert.equal(comparisonPrices({...input,observations:[event]}).length,1)
  for(const bad of [{...event,kind:'HJC'},{...event,retrievedAt:'2026-12-12T06:22:00Z'},
    ...[{raceId:'other'},{raceDate:'20261213'},{observedAt:'2026-12-12T05:00:00Z'},{observedAt:'2026-12-12T06:30:00Z'},...['baseline','final-visible','publication-time-unverified'].map(priceStatus=>({priceStatus}))].map(p=>({...event,payload:{...event.payload,...p}}))])assert.equal(comparisonPrices({...input,observations:[bad]}).length,0)
  const manual=comparisonPrices({...input,observations:[event],text:'3連単 1-2-3 40'})[0]
  assert.equal(manual.source,'manual');assert.equal(manual.odds,40);assert.equal(manual.retrievedAt,input.readAt)
  for(const change of [{observedAt:''},{observedAt:'2026-12-12T06:26:00Z'},{observedAt:'2026-12-11T06:20:00Z'},
    {text:'単勝 1 4'},{text:'3連単 1-1-3 50'},{text:'3連単 1-2-3 50\n3連単 1-2-3 60'},{text:'3連単 1-2-3 50-60'}])assert.throws(()=>make({text:'3連単 1-2-3 50',...change}))
  const late=createOddsComparison({...input,text:'3連単 1-2-3 50',readAt:'2026-12-12T06:35:00Z'},'2026-12-12T06:35:00Z')
  assert.equal(late.mode,'research-replay');assert.equal(late.verifiedPreRace,false)
})
test('invalid/missing models, cancellations and malformed amounts stop rather than fabricate a comparison',()=>{
  const s=comparisonInput()
  for(const change of [{loading:true},{snapshot:null},{assessment:{}},{field:s.field.map((h,i)=>i?h:{...h,cancelled:true})},{grouping:{}},{unit:0},{unit:150},{unit:NaN},{stress:NaN},{stress:81},{basis:'unknown'},{basis:'groups',selectedTickets:[]}])assert.throws(()=>make(change))
})
test('official settlement compares original quote with confirmed payout, preserves misses, holds conflicts and missing payout',()=>{
  const r=make({text:'3連単 1-2-3 50'}),result={raceId:r.race.id,raceDate:r.race.raceDate,status:'normal',numbers:[1,2,3],payouts:[{type:'3連単',per100:4500}]}
  const s=settleComparison(r,result);assert.equal(s.status,'resolved');assert.equal(s.plans[0].payout,4500);assert.equal(s.plans[0].readTimePayout,5000);assert.equal(s.plans[0].payoutDifference,-500);assert.equal(s.plans[0].profit,4200)
  assert.equal(s.plans[2].payout,0);assert.equal(s.plans[2].profit,-300)
  assert.equal(settleComparison(r,{...result,payouts:[]}).plans[0].payout,null)
  assert.equal(settleComparison(r,{...result,status:'held'}).status,'held');assert.equal(settleComparison(r,{...result,conflict:true}).status,'held')
  assert.equal(settleComparison(r,{...result,raceId:'other'}).status,'waiting')
})
test('local records and result corrections append under owner/race scope, never modify the frozen comparison, and fail closed on corruption or quota errors',async()=>{
  const storage=store(),r=make(),user='fixture-owner',before=JSON.stringify(r)
  await saveComparison(storage,user,r.race,{record:r});await saveComparison(storage,user,r.race,{record:r})
  assert.equal(readComparisons(storage,user,r.race).records.length,1);assert.equal(readComparisons(storage,'other',r.race).records.length,0)
  await assert.rejects(saveComparison(storage,user,r.race,{record:{...r,unit:200}}),/競合/)
  const result={raceId:r.race.id,raceDate:r.race.raceDate,status:'normal',numbers:[1,2,3],payouts:[{type:'3連単',per100:4500}]}
  for(let i=0;i<2;i++)await saveComparison(storage,user,r.race,{settlement:{id:'s'+i,recordId:r.id,createdAt,result:{...result,payouts:[{type:'3連単',per100:4500+i*100}]}}})
  assert.equal(readComparisons(storage,user,r.race).settlements.length,2);assert.equal(JSON.stringify(readComparisons(storage,user,r.race).records[0]),before)
  const k=comparisonStorageKey(user,r.race);storage.setItem(k,'{broken');await assert.rejects(saveComparison(storage,user,r.race,{record:r}),/上書き/);assert.equal(storage.getItem(k),'{broken')
  await assert.rejects(saveComparison({getItem:()=>null,setItem:()=>{throw Error('quota')}},user,r.race,{record:r}),/保存できません/)
})
