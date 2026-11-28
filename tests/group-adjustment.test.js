import test from 'node:test'
import assert from 'node:assert/strict'
import {groupOdds} from '../src/groupAnalysis.js'
import {createOutcomeModel} from '../src/portfolio.js'
import {compareGroupAdjustment} from '../src/groupAdjustment.js'
import {createPrediction,validatePrediction} from '../src/predictionJournal.js'
import {createGroupRegistration,validateGroupRegistration} from '../src/groupRegistration.js'
import {race,horses,demoSnapshots} from '../dev/fixtures.js'
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`)
function fixture(){
  const field=[1,2,3,4].map(no=>({no,name:`馬${no}`,probability:.25})),outcomes=createOutcomeModel(field).outcomes
  const assessment={outcomes,rows:field.map(h=>({...h,probabilities:{win:.25,second:.25,third:.25,top3:.75}}))}
  const odds={1:2,2:3,3:4,4:10},grouping=groupOdds(field,odds,1.5,[4])
  const before={grouping,excluded:[],slots:[['A'],['B'],[]],type:'馬単'}
  return {field,odds,assessment,before}
}
test('boundary edits show added/removed probability and actual ticket differences without changing inputs',()=>{
  const {field,odds,assessment,before}=fixture(),grouping=groupOdds(field,odds,1.5,[3]),saved=JSON.stringify(before)
  const diff=compareGroupAdjustment({before,grouping,assessment,slots:before.slots,type:'馬単'})
  assert.equal(diff.before.pointCount,3);assert.equal(diff.after.pointCount,4);assert.equal(diff.deltaPoints,1)
  const a=diff.groups[0],b=diff.groups[1]
  assert.deepEqual([a.beforeCount,a.afterCount],[3,2]);near(a.deltaWin,-.25);assert.equal(a.removed[0].no,3)
  near(b.deltaWin,.25);near(b.added[0].win,.25)
  near(diff.before.hit,.25);near(diff.after.hit,1/3)
  assert.equal(JSON.stringify(before),saved)
})
test('disappearing groups and all-excluded candidates remain empty, never relabeled or renormalized',()=>{
  const {field,odds,assessment,before}=fixture(),grouping=groupOdds(field,odds,1.5,[])
  const diff=compareGroupAdjustment({before,grouping,assessment,slots:before.slots,type:'馬単'})
  assert.equal(diff.after.status,'empty');assert.equal(diff.after.pointCount,0);assert.deepEqual(diff.after.slots[1],[])
  assert.equal(diff.groups.find(g=>g.label==='B').afterCount,0);near(diff.groups.find(g=>g.label==='B').afterWin,0)
  const excluded=compareGroupAdjustment({before,grouping:before.grouping,assessment,excluded:[1,2,3],slots:before.slots,type:'馬単'})
  near(excluded.groups[0].afterWin,0);near(excluded.groups[1].afterWin,.25);assert.equal(excluded.after.pointCount,0)
})
test('missing ability still compares real group sizes and ticket counts while probabilities stay held',()=>{
  const {before}=fixture()
  const diff=compareGroupAdjustment({before,grouping:before.grouping,assessment:null,slots:before.slots,type:'馬単'})
  assert.equal(diff.before.pointCount,3);assert.equal(diff.before.status,'held')
  assert.equal(diff.groups[0].beforeWin,null);assert.equal(diff.groups[0].afterWin,null);assert.equal(diff.groups[0].deltaWin,null)
})
test('optional multiple-place estimates round-trip in both record types and reject invalid ranges',()=>{
  const at='2026-11-15T06:25:00Z',input={race,field:horses,snapshot:demoSnapshots()[2],type:'馬単',slots:[['A'],['B'],[]]}
  const probabilities={asOf:at,horses:[],groups:[{label:'A',firstTwo:.1,multipleTop3:.2}]}
  const p=createPrediction({...input,probabilities},at,'new-multiple-p'),g=createGroupRegistration({...input,probabilities},at,'new-multiple-g')
  validatePrediction(p);validateGroupRegistration(g)
  assert.equal(p.probabilities.groups[0].firstTwo,.1);assert.equal(g.probabilities.groups[0].multipleTop3,.2)
  for(const key of ['firstTwo','multipleTop3'])for(const value of [-.1,1.1,Infinity,NaN]){
    const bad={...probabilities,groups:[{label:'A',[key]:value}]}
    assert.throws(()=>createPrediction({...input,probabilities:bad},at));assert.throws(()=>createGroupRegistration({...input,probabilities:bad},at))
  }
  validatePrediction(createPrediction(input,at,'old-probability-p'))
  validateGroupRegistration(createGroupRegistration(input,at,'old-probability-g'))
})
