import test from 'node:test'
import assert from 'node:assert/strict'
import {createOutcomeModel} from '../src/portfolio.js'
import {FIXED_TICKET_RULE,createFixedTicketRecord,fixedTicketDecision} from '../src/fixedTicketRule.js'

function input(weights=Array(8).fill(1)){
  const total=weights.reduce((a,b)=>a+b,0),field=weights.map((p,i)=>({no:i+1,name:`架空馬${i+1}`,probability:p/total}))
  const {outcomes}=createOutcomeModel(field)
  const rows=field.map(h=>{const p={win:0,second:0,third:0,top3:0};for(const o of outcomes)for(let i=0;i<3;i++)if(o.order[i]===h.no){p[['win','second','third'][i]]+=o.probability;p.top3+=o.probability}p.top3=Math.min(1,p.top3);return {no:h.no,probabilities:p}})
  return {race:{id:'RULE261212',raceDate:'20261212',postTime:'1540'},field,now:Date.parse('2026-12-12T06:25:00Z'),
    snapshot:{id:'s1',kind:'observed',raceId:'RULE261212',raceDate:'20261212',observedAt:'2026-12-12T06:20:00Z',retrievedAt:'2026-12-12T06:21:00Z',sourcePublishedAt:'2026-12-12T06:20:00Z',odds:Object.fromEntries(field.map(h=>[h.no,5]))},
    assessment:{boundary:'2026-12-12T06:21:00Z',rows,outcomes,indexModel:{active:true,id:FIXED_TICKET_RULE.modelId,retrospective:false}}}
}
const close=(a,b)=>assert(Math.abs(a-b)<1e-10,`${a} != ${b}`)
test('fixed top 30 joint outcomes, rather than marginal ranks or group size, control the decision',()=>{
  const source=input([50,25,15,3,2,2,2,1]),before=JSON.stringify(source),result=fixedTicketDecision(source)
  assert.equal(result.status,'ready');assert.equal(result.tickets.length,30);assert.equal(result.decision,'candidate');assert.equal(result.mode,'pre-cutoff-local')
  const ranked=[...source.assessment.outcomes].sort((a,b)=>b.probability-a.probability)
  close(result.probability,ranked.slice(0,30).reduce((sum,o)=>sum+o.probability,0))
  assert(result.tickets.every(t=>new Set(t.numbers).size===3))
  assert.equal(JSON.stringify(source),before)
  assert.deepEqual(fixedTicketDecision({...source,result:[8,7,6],payouts:{'8-7-6':999999},grouping:{membership:{1:'Z'}}}),result)
})
test('uniform fields skip at low coverage; exactly 50% is included without a rounded-percent gate',()=>{
  const low=fixedTicketDecision(input());assert.equal(low.decision,'skip');close(low.probability,30/336)
  const half=fixedTicketDecision(input(Array(5).fill(1)));close(half.probability,.5);assert.equal(half.decision,'candidate')
  const small=fixedTicketDecision(input(Array(3).fill(1)));assert.equal(small.tickets.length,6);close(small.probability,1)
  assert.equal(new Set(half.tickets.map(t=>t.numbers.join('-'))).size,30)
})
test('candidate exclusions do not redistribute probability and tie ordering is numeric and deterministic',()=>{
  const source=input(Array(5).fill(1)),full=fixedTicketDecision(source),excluded=fixedTicketDecision({...source,excluded:[1]})
  assert.deepEqual(full.tickets[0].numbers,[1,2,3]);assert.deepEqual(full.tickets[1].numbers,[1,2,4])
  assert(excluded.tickets.every(t=>!t.numbers.includes(1)));assert.equal(excluded.tickets.length,24);close(excluded.probability,24/60);assert.equal(excluded.decision,'skip')
  assert.deepEqual(fixedTicketDecision({...source,assessment:{...source.assessment,outcomes:[...source.assessment.outcomes].reverse()}}),full)
})
test('missing, stale, foreign, future and cancelled inputs hold instead of falling back to another model',()=>{
  const s=input([50,25,15,3,2,2,2,1])
  for(const altered of [
    {...s,loading:true},{...s,snapshot:null},{...s,field:[]},{...s,field:null},{...s,field:[null]},{...s,excluded:null},{...s,excluded:[99]},
    {...s,field:s.field.map((h,i)=>i? h:{...h,cancelled:true})},
    {...s,snapshot:{...s.snapshot,kind:'baseline'}},{...s,snapshot:{...s.snapshot,raceId:'other'}},
    {...s,snapshot:{...s.snapshot,odds:{1:2}}},{...s,snapshot:{...s.snapshot,observedAt:'2026-12-12T05:00:00Z',sourcePublishedAt:'2026-12-12T05:00:00Z'}},
    {...s,snapshot:{...s.snapshot,retrievedAt:'2026-12-12T06:35:00Z'}},
    {...s,assessment:{...s.assessment,indexModel:{active:false}}},{...s,assessment:{...s.assessment,indexModel:{active:true,id:'different-model'}}},
    {...s,assessment:{...s.assessment,boundary:'2026-12-12T06:28:00Z'}},{...s,assessment:{...s.assessment,rows:[]}},
    {...s,assessment:{...s.assessment,outcomes:[]}},
    {...s,assessment:{...s.assessment,rows:[s.assessment.rows[0],...s.assessment.rows.slice(0,-1)]}},
  ]){const result=fixedTicketDecision(altered);assert.equal(result.status,'held',result.reason);assert.equal(result.decision,null);assert.equal(result.probability,null);assert.equal(result.tickets.length,0)}
})
test('duplicate or inconsistent outcomes cannot manufacture coverage',()=>{
  const s=input(),outcomes=structuredClone(s.assessment.outcomes)
  outcomes[0]=structuredClone(outcomes[1])
  assert.equal(fixedTicketDecision({...s,assessment:{...s.assessment,outcomes}}).status,'held')
  const bad=structuredClone(s.assessment);bad.outcomes[0].probability=.9
  assert.equal(fixedTicketDecision({...s,assessment:bad}).status,'held')
  bad.outcomes[0].probability=NaN;assert.equal(fixedTicketDecision({...s,assessment:bad}).status,'held')
})
test('historical and post-deadline research files preserve rule, probabilities and timing without claiming a live receipt',()=>{
  const s=input([50,25,15,3,2,2,2,1]),createdAt='2026-12-12T06:25:00Z'
  const record=createFixedTicketRecord(s,createdAt)
  assert.equal(record.kind,'fixed-rule-research-snapshot');assert.equal(record.verifiedPreRace,false)
  assert.equal(record.rule.maxTickets,30);assert.equal(record.rule.minProbability,.5);assert.equal(record.tickets.length,30)
  const original=JSON.stringify(record);s.field[0].name='changed';s.assessment.outcomes[0].probability=0;assert.equal(JSON.stringify(record),original)
  const past=input([50,25,15,3,2,2,2,1]);past.assessment.indexModel.retrospective=true
  assert.equal(fixedTicketDecision(past).mode,'research-replay')
  assert.equal(createFixedTicketRecord(input(),'2026-12-12T06:31:00Z').mode,'research-replay')
  assert.throws(()=>createFixedTicketRecord({...input(),loading:true}),/読み込み中/)
})
