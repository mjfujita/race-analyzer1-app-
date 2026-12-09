import test from 'node:test'
import assert from 'node:assert/strict'
import {createPersonalOddsReturn,personalReturnSummary,readPersonalReturns,savePersonalReturn,settlePersonalReturn,personalReturnStorageKey} from '../src/personalOddsReturn.js'
import {comparisonInput,createdAt} from './fixtures/oddsComparison.js'
const close=(a,b)=>assert(Math.abs(a-b)<1e-9,`${a} != ${b}`)
function input(type='3連単'){
  const s=comparisonInput(),count=type==='馬単'?2:3
  const plan={id:'my-forecast',race:s.race,createdAt:'2026-12-12T06:22:00Z',type,method:'formation',field:s.field,snapshot:s.snapshot,grouping:s.grouping,slots:[['E','C'],['D','A'],['C','B']],excluded:[],
    tickets:[[5,4,3],[3,1,2]].map(ns=>({type,numbers:ns.slice(0,count)})),probabilities:{asOf:s.assessment.boundary,horses:s.assessment.rows.map(h=>({no:h.no,...h.probabilities}))}}
  return {race:s.race,plan,snapshot:s.snapshot,observations:[],readAt:createdAt,observedAt:s.snapshot.observedAt,stakes:[100,100],stress:20}
}
const create=changes=>createPersonalOddsReturn({...input(),...changes},createdAt,'personal-return-1')
test('exact user order and tickets are retained, with 100 yen per ticket and no automatic additions or re-ranking',()=>{
  const source=input(),original=JSON.stringify(source.plan),r=createPersonalOddsReturn(source,createdAt)
  assert.deepEqual(r.tickets.map(t=>t.numbers),[[5,4,3],[3,1,2]])
  assert(r.tickets.every(t=>t.stake===100));assert.equal(personalReturnSummary(r).invested,200)
  close(personalReturnSummary(r).probability,2/60);assert.equal(JSON.stringify(source.plan),original)
})
test('expected return and conditional recovery use the cost of all selected tickets, never sum winning payouts as one result',()=>{
  const r=create({text:'3連単 5-4-3 50\n3連単 3-1-2 70'}),s=personalReturnSummary(r)
  assert.equal(s.invested,200);assert.equal(s.tickets[0].payout,5000);assert.equal(s.tickets[0].profit,4800);close(s.tickets[0].conditionalReturn,25)
  close(s.expectedPayout,200);close(s.expectedReturn,1);close(s.expectedProfit,0);close(s.stressExpectedReturn,.8)
})
test('exacta sums third-place outcomes; trio treats permutations as one unordered combination while preserving the user ticket order',()=>{
  const exact=createPersonalOddsReturn({...input('馬単'),text:'馬単 5-4 20\n馬単 3-1 30'},createdAt)
  close(exact.tickets[0].probability,1/20);close(personalReturnSummary(exact).expectedReturn,1.25)
  const trio=createPersonalOddsReturn({...input('3連複'),text:'3連複 3-4-5 10\n3連複 1-2-3 15'},createdAt)
  assert.deepEqual(trio.tickets[0].numbers,[5,4,3]);close(trio.tickets[0].probability,.1);close(personalReturnSummary(trio).expectedReturn,1.25)
  const result={raceId:trio.race.id,raceDate:trio.race.raceDate,status:'normal',numbers:[4,3,5],payouts:[{type:'3連複',per100:1200}]}
  const settled=settlePersonalReturn(trio,result);assert.equal(settled.hit,true);assert.equal(settled.profit,1000);close(settled.returnRate,6)
  const e=settlePersonalReturn(exact,{...result,numbers:[5,4,1],payouts:[{type:'馬単',per100:2200}]});assert.equal(e.payout,2200)
})
test('missing frozen probabilities hold expectations but known conditional payouts remain usable; live models cannot overwrite saved probabilities',()=>{
  const s=input(),missing=create({plan:{...s.plan,probabilities:{groups:[],horses:[],asOf:null}},text:'3連単 5-4-3 50\n3連単 3-1-2 70'})
  const m=personalReturnSummary(missing);assert.equal(m.probability,null);assert.equal(m.expectedReturn,null);assert.equal(m.tickets[0].payout,5000)
  for(const asOf of [null,'2026-12-12T06:24:00Z'])assert.equal(personalReturnSummary(create({plan:{...s.plan,probabilities:{...s.plan.probabilities,asOf}}})).probability,null)
  const partial=personalReturnSummary(create({text:'3連単 5-4-3 50'}));assert.equal(partial.expectedReturn,null);assert.equal(partial.tickets[0].profit,4800)
})
test('foreign races, duplicate selections, excluded or cancelled horses, invalid money and future source times are rejected',()=>{
  const s=input()
  for(const change of [{plan:null},{plan:{...s.plan,race:{...s.race,id:'other'}}},{plan:{...s.plan,createdAt:'2026-12-12T06:26:00Z'}},{plan:{...s.plan,tickets:[s.plan.tickets[0],s.plan.tickets[0]]}},{plan:{...s.plan,excluded:[5]}},{plan:{...s.plan,field:s.plan.field.map(h=>h.no===5?{...h,cancelled:true}:h)}},{stakes:[]},{stakes:[0,100]},{stakes:[NaN,100]},{stress:NaN}])assert.throws(()=>create(change))
  assert.throws(()=>create({text:'馬単 5-4 50'}),/3連単/)
  const late=createPersonalOddsReturn({...s,text:'3連単 5-4-3 50',readAt:'2026-12-12T07:00:00Z'},'2026-12-12T07:00:00Z')
  assert.equal(late.mode,'research-replay');assert.equal(late.verifiedPreRace,false)
})
test('settlement uses the original user ticket set and official dividend, with explicit missing and conflicting states',()=>{
  const r=create({text:'3連単 5-4-3 50'}),result={raceId:r.race.id,raceDate:r.race.raceDate,status:'normal',numbers:[5,4,3],payouts:[{type:'3連単',per100:4500}]}
  const s=settlePersonalReturn(r,result);assert.equal(s.readTimePayout,5000);assert.equal(s.payout,4500);assert.equal(s.profit,4300);assert.equal(s.payoutDifference,-500)
  assert.equal(settlePersonalReturn(r,{...result,numbers:[1,2,3]}).payout,0)
  assert.equal(settlePersonalReturn(r,{...result,payouts:[]}).payout,null)
  assert.equal(settlePersonalReturn(r,{...result,conflict:true}).status,'held');assert.equal(settlePersonalReturn(r,{...result,raceId:'other'}).status,'waiting')
})
test('new personal-return records round-trip and append result revisions; corrupt/foreign/tampered storage is preserved and the old comparison namespace is untouched',async()=>{
  const values=new Map([['race-odds-comparison:v1:old','preserve']]),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)},locks={request:async(_key,run)=>run()},r=create({text:'3連単 5-4-3 50'}),user='owner'
  await savePersonalReturn(storage,user,r.race,{record:r},locks);await savePersonalReturn(storage,user,r.race,{record:r},locks)
  assert.deepEqual(readPersonalReturns(storage,user,r.race).records,[r]);assert.equal(readPersonalReturns(storage,'other',r.race).records.length,0);assert.equal(values.get('race-odds-comparison:v1:old'),'preserve')
  const result={raceId:r.race.id,raceDate:r.race.raceDate,status:'normal',numbers:[5,4,3],payouts:[{type:'3連単',per100:4500}]}
  for(let i=0;i<2;i++)await savePersonalReturn(storage,user,r.race,{settlement:{id:'result-'+i,recordId:r.id,createdAt,result:{...result,payouts:[{type:'3連単',per100:4500+i*100}]}}},locks)
  assert.equal(readPersonalReturns(storage,user,r.race).settlements.length,2)
  await assert.rejects(savePersonalReturn(storage,user,r.race,{record:{...r,stress:10}},locks),/競合/)
  const key=personalReturnStorageKey(user,r.race);storage.setItem(key,'{broken');await assert.rejects(savePersonalReturn(storage,user,r.race,{record:r},locks),/上書き/);assert.equal(storage.getItem(key),'{broken')
  await assert.rejects(savePersonalReturn(storage,user,r.race,{record:r},null),/HTTPS/)
  await assert.rejects(savePersonalReturn({getItem:()=>null,setItem:()=>{throw Error('quota')}},user,r.race,{record:r},locks),/保存できません/)
})
