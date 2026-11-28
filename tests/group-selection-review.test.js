import test from 'node:test'
import assert from 'node:assert/strict'
import {createOutcomeModel} from '../src/portfolio.js'
import {formationTickets,groupOdds} from '../src/groupAnalysis.js'
import {classificationComparison,frozenAssessment,predictionDiagnosis,selectionProbabilities} from '../src/groupSelectionReview.js'
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`)
function fixture(){
  const field=[.5,.3,.2].map((probability,i)=>({no:i+1,name:`馬${i+1}`,probability}))
  const outcomes=createOutcomeModel(field).outcomes
  const horses=field.map(h=>{const p=[0,0,0];for(const o of outcomes)o.order.forEach((no,i)=>{if(no===h.no)p[i]+=o.probability});return {no:h.no,name:h.name,win:p[0],second:p[1],third:p[2],top3:1}})
  const probabilities={asOf:'2026-11-28T01:00:00Z',horses,groups:[]},assessment=frozenAssessment(probabilities,field)
  const snapshot={odds:{1:2,2:5,3:20}},grouping=groupOdds(field,snapshot.odds)
  return {field,probabilities,assessment,snapshot,grouping}
}
test('joint probability uses remaining horses, not products of marginal group probabilities',()=>{
  const {grouping,assessment}=fixture()
  const slots=[['A'],['B'],['C']]
  const exacta=selectionProbabilities({grouping,assessment,slots,type:'馬単'})
  near(exacta.hit,.3);near(exacta.winner,.5);near(exacta.candidateCoverage,.3+.3*.5/.7)
  assert.notEqual(exacta.hit,.5*assessment.rows[1].probabilities.second)
  const triple=selectionProbabilities({grouping,assessment,slots,type:'3連単'})
  near(triple.hit,.3);near(triple.candidateCoverage,1);assert.equal(triple.pointCount,1)
  const trio=selectionProbabilities({grouping,assessment,slots,type:'3連複'})
  near(trio.hit,1);assert.equal(trio.pointCount,1)
})
test('overlapping groups and candidate exclusions deduplicate without redistributing probabilities',()=>{
  const {grouping,assessment}=fixture()
  const options={grouping,assessment,slots:[['A','B','C'],['A','B','C'],['A','B','C']],type:'3連単'}
  const all=selectionProbabilities(options);assert.equal(all.pointCount,6);near(all.hit,1)
  const some=selectionProbabilities({...options,type:'馬単',excluded:[3]})
  assert.equal(some.pointCount,2);near(some.hit,.3+.3*.5/.7)
  const empty=selectionProbabilities({...options,excluded:[1,2]});assert.equal(empty.status,'empty')
  assert.equal(selectionProbabilities({...options,assessment:null}).status,'held')
})
test('saved probabilities survive future model changes but missing or inconsistent marginals are held',()=>{
  const {field,probabilities}=fixture(),before=JSON.stringify(probabilities)
  assert.ok(frozenAssessment(probabilities,field))
  for(const change of [p=>p.horses.pop(),p=>{p.horses[1].no=1},p=>{p.horses[0].win=null},p=>{p.horses[0].second=.99},p=>{p.horses[0].top3=.1}]){
    const copy=structuredClone(probabilities);change(copy);assert.equal(frozenAssessment(copy,field),null)
  }
  assert.equal(frozenAssessment(probabilities,field.slice(1)),null)
  assert.equal(JSON.stringify(probabilities),before)
})
test('result diagnosis distinguishes candidate omissions from order and unordered column restrictions',()=>{
  const {field,grouping}=fixture(),race={id:'race',raceDate:'20261128'},slots=[['A'],['B'],['C']]
  const make=(type,selected=slots)=>({race,field,grouping,slots:selected,type,excluded:[],tickets:formationTickets(grouping,selected,type)})
  const result={raceId:race.id,raceDate:race.raceDate,status:'normal',numbers:[2,1,3]}
  const swapped=predictionDiagnosis(make('3連単'),result)
  assert.equal(swapped.candidatesCovered,true);assert.equal(swapped.winnerIncluded,false);assert.equal(swapped.cause,'着順指定で不一致')
  assert.equal(predictionDiagnosis(make('馬単'),{...result,numbers:[3,1,2]}).cause,'候補馬が不足')
  const trio=predictionDiagnosis(make('3連複'),result);assert.equal(trio.hit,true);assert.equal(trio.winnerIncluded,null)
  assert.equal(predictionDiagnosis(make('3連単'),{...result,status:'held'}),null)
  assert.equal(predictionDiagnosis(make('馬単'),{...result,raceDate:'20261129'}),null)
})
test('automatic comparison restores boundaries from the same frozen snapshot without relabeling saved results',()=>{
  const {field,probabilities,snapshot}=fixture(),grouping=groupOdds(field,snapshot.odds,1.5,[3])
  const plan={field,probabilities,snapshot,grouping,excluded:[],race:{id:'race',raceDate:'20261128'}}
  const before=JSON.stringify(plan),result={raceId:'race',raceDate:'20261128',status:'normal',numbers:[2,1,3]}
  const [manual,automatic]=classificationComparison(plan,result)
  assert.equal(manual.pattern,'A → A → B');assert.equal(automatic.pattern,'B → A → C')
  near(manual.groups[0].win,.8);near(automatic.groups[0].win,.5)
  assert.equal(JSON.stringify(plan),before)
  assert.equal(classificationComparison({...plan,probabilities:{horses:[]}},result)[0].groups.length,0)
})
