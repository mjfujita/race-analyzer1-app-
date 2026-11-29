import test from 'node:test'
import assert from 'node:assert/strict'
import {createOutcomeModel} from '../src/portfolio.js'
import {groupOdds} from '../src/groupAnalysis.js'
import {fixedGroups} from '../src/groupDisplay.js'
import {summarizeGroupProbabilities} from '../src/groupProbabilities.js'

const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-10,`${actual} != ${expected}`)
function fixture(weights=[.25,.25,.25,.25]) {
  const field=weights.map((probability,i)=>({no:i+1,name:`馬${i+1}`,probability}))
  const {outcomes}=createOutcomeModel(field)
  const rows=field.map(h=>{
    const p=[0,0,0]
    for(const o of outcomes)for(let i=0;i<3;i++)if(o.order[i]===h.no)p[i]+=o.probability
    return {...h,probabilities:{win:p[0],second:p[1],third:p[2],top3:p.reduce((a,b)=>a+b,0)}}
  })
  return {assessment:{rows,outcomes},grouping:groupOdds(field,Object.fromEntries(field.map(h=>[h.no,h.no<=2?3:10])))}
}

test('group chances enumerate mutually exclusive positions and count any top-three once',()=>{
  const {assessment,grouping}=fixture(),snapshot=JSON.stringify({assessment,grouping})
  const [a,b]=summarizeGroupProbabilities(grouping,assessment)
  for(const s of [a,b]) {
    near(s.win,.5);near(s.second,.5);near(s.third,.5);near(s.averageWin,.25)
    near(s.baselineWin,.5);near(s.relativeWin,1)
    near(s.anyTop3,1) // sum of individual top-three rates would incorrectly be 1.5.
    near(s.firstTwo,1/6);near(s.multipleTop3,.5)
    near(s.leaders.reduce((sum,h)=>sum+h.share,0),1)
  }
  assert.equal(JSON.stringify({assessment,grouping}),snapshot)
})

test('candidate exclusions do not redistribute probability to other horses and expose empty groups',()=>{
  const {assessment,grouping}=fixture()
  const [a,b]=summarizeGroupProbabilities(grouping,assessment,[1])
  near(a.baselineWin,.25);near(a.relativeWin,1)
  near(a.win,.25);near(a.anyTop3,.75);near(a.averageWin,.25);near(b.win,.5)
  near(a.firstTwo,0);near(a.multipleTop3,0)
  assert.equal(a.excludedCount,1);assert.equal(a.leaders[0].no,2);near(a.leaders[0].share,1)
  const empty=summarizeGroupProbabilities(grouping,assessment,[1,2])[0]
  assert.equal(empty.status,'held');assert.equal(empty.win,undefined);assert.match(empty.reason,/候補馬がいません/)
})

test('average and leader contribution distinguish group size from a strong horse',()=>{
  const {assessment,grouping}=fixture([.4,.2,.25,.15])
  const [a,b]=summarizeGroupProbabilities(grouping,assessment)
  near(a.win,.6);near(a.averageWin,.3);near(a.leaders[0].share,2/3)
  assert.deepEqual(a.leaders.map(h=>h.no),[1,2])
  near(b.win,.4);near(b.leaders[0].share,.625)
  const singleton=groupOdds(grouping.groups.flatMap(g=>g.horses),{1:3,2:10,3:10,4:10})
  const single=summarizeGroupProbabilities(singleton,assessment)[0]
  near(single.win,.4);near(single.anyTop3,assessment.rows[0].probabilities.top3)
})

test('missing or held field evidence never turns an incomplete group into 100 percent',()=>{
  const {assessment,grouping}=fixture()
  for(const data of [null,{...assessment,outcomes:[]},{...assessment,rows:assessment.rows.slice(0,3)},{...assessment,rows:assessment.rows.map((h,i)=>i===3?{...h,probabilities:null}:h)}]) {
    assert.ok(summarizeGroupProbabilities(grouping,data).every(g=>g.status==='held'&&g.win===undefined))
  }
  assert.equal(summarizeGroupProbabilities({...grouping,complete:false},assessment)[0].status,'held')
  assert.deepEqual(summarizeGroupProbabilities(null,assessment),[])
})

test('two-horse races keep third probability zero and any top-three probability one',()=>{
  const {assessment,grouping}=fixture([.6,.4])
  const result=summarizeGroupProbabilities(grouping,assessment)[0]
  near(result.win,1);near(result.second,1);near(result.third,0);near(result.anyTop3,1)
  near(result.firstTwo,1);near(result.multipleTop3,1)
})

test('multiple entrants are joint events, not products of group position probabilities',()=>{
  const {assessment,grouping}=fixture([.4,.2,.25,.15])
  const a=summarizeGroupProbabilities(grouping,assessment)[0]
  near(a.firstTwo,.4*.2/.6+.2*.4/.8)
  assert.ok(a.multipleTop3>=a.firstTwo&&a.multipleTop3<=a.anyTop3)
  assert.ok(Math.abs(a.firstTwo-a.win*a.second)>.01)
  const alone=groupOdds(grouping.groups.flatMap(g=>g.horses),{1:2,2:10,3:10,4:10})
  const single=summarizeGroupProbabilities(alone,assessment)[0]
  near(single.firstTwo,0);near(single.multipleTop3,0)
})


test('size comparison favors concentrated strength over a larger group with average horses',()=>{
  const {assessment,grouping:original}=fixture([.25,.1,.1,.1,.1,.1,.0625,.0625,.0625,.0625])
  const field=original.groups.flatMap(g=>g.horses)
  const grouping=groupOdds(field,Object.fromEntries(field.map(h=>[h.no,h.no===1?3:h.no<=6?10:40])))
  const [a,b]=summarizeGroupProbabilities(grouping,assessment)
  near(a.win,.25);near(a.averageWin,.25);near(a.baselineWin,.1);near(a.relativeWin,2.5)
  near(b.win,.5);near(b.averageWin,.1);near(b.baselineWin,.5);near(b.relativeWin,1)
})


test('a fixed classification can receive newer horse estimates without changing membership or old estimates',()=>{
 const race={id:'FIXED',raceDate:'20261129'},before=fixture([.4,.2,.25,.15])
 const field=before.assessment.rows.map(({no,name})=>({no,name}))
 const basis={field,snapshot:{id:'original',kind:'observed',raceId:race.id,raceDate:race.raceDate,odds:{1:3,2:3,3:10,4:10}}}
 const grouping=fixedGroups({race,field,basis,threshold:1.5,boundaries:null})
 const saved=summarizeGroupProbabilities(grouping,before.assessment),copy=structuredClone(saved)
 const latest=fixture([.1,.2,.3,.4]).assessment
 const updated=summarizeGroupProbabilities(grouping,latest)
 near(saved[0].win,.6);near(updated[0].win,.3);near(updated[1].win,.7)
 assert.deepEqual(grouping.membership,{1:'A',2:'A',3:'B',4:'B'})
 assert.deepEqual(saved,copy)
})
