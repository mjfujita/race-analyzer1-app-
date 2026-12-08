import test from 'node:test'
import assert from 'node:assert/strict'
import {INDEX_FIELDS,indexFeatures,indexSoftmax} from '../src/indexProbabilityMath.js'
import {INDEX_PROBABILITY_MODEL,indexProbabilityField,validIndexProbabilityModel} from '../src/indexProbability.js'
import {mergeRaceStatistics} from '../src/indexStatistics.js'
import {adoptIndexModel,readIndexModelAdoption} from '../src/indexModelStore.js'
import {buildAbilityField} from '../src/marketModel.js'
import {buildAceAssessment} from '../src/aceAssessment.js'
import {groupOdds} from '../src/groupAnalysis.js'
import {summarizeGroupProbabilities} from '../src/groupProbabilities.js'
import {frozenAssessment} from '../src/groupSelectionReview.js'

const race={id:'synthetic-index-race',raceDate:'20261212',postTime:'1540',fieldSize:8,name:'架空の指数比較',surface:'芝',distance:1800,placeCode:'07'}
const horses=[60,58,54,52,50,49,47,46].map((idm,i)=>({no:i+1,name:`架空${i+1}`,idm,
  pastRuns:[{date:'20261101',rank:3,field_size:12,dist:'芝1800m',placeCode:'07'}]}))
const statistics=horses.map((h,i)=>({race_key:race.id,horse_no:h.no,idm:h.idm,jockey_idx:[1,2,2,3,1,1,1,1][i],info_idx:i%3,
  total_idx:h.idm+i%3+1,training_idx:[-5,5,20,25,1,0,-2,-3][i],stable_idx:i,gekisou_idx:10+i,running_style:i%4+1}))
const boundary='2026-12-12T06:20:00Z',now=Date.parse(boundary)
const baseline=buildAbilityField({race,horses,statistics})
const build=extra=>buildAceAssessment({race,horses,statistics,now,asOf:boundary,indexAdoptedAt:INDEX_PROBABILITY_MODEL.generatedAt,...extra})
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`)

test('shared transformation preserves ties and rejects missing values instead of treating them as zero',()=>{
  const x=indexFeatures([[50,1,0,0,0,0,0],[40,1,0,0,0,0,0],[30,2,0,0,0,0,0]])
  close(x[0][0],1);close(x[1][1],-.25);close(x[2][1],.5)
  assert.equal(indexFeatures([[50,1,0,0,0,0,0],[40,null,0,0,0,0,0]]),null)
  close(indexSoftmax([10000,10000,10000]).reduce((s,p)=>s+p,0),1)
})
test('model applies all seven frozen features and preserves normalized horse and group positions',()=>{
  assert.ok(validIndexProbabilityModel(INDEX_PROBABILITY_MODEL))
  const report=build(),old=build({probabilityMode:'existing'})
  assert.equal(report.indexModel.active,true)
  assert.equal(report.model.id,INDEX_PROBABILITY_MODEL.id)
  assert.notDeepEqual(report.rows.map(h=>h.probabilities),old.rows.map(h=>h.probabilities))
  for(const key of ['win','second','third'])close(report.rows.reduce((sum,h)=>sum+h.probabilities[key],0),1)
  const grouping=groupOdds(horses,{1:2,2:3,3:3.5,4:5.5,5:6,6:7,7:8,8:9},1.5)
  const summary=summarizeGroupProbabilities(grouping,report)
  for(const key of ['win','second','third'])close(summary.reduce((s,g)=>s+g[key],0),1)
  assert.ok(report.rows.every(h=>h.contributions.length===INDEX_FIELDS.length))
  // No labels, final prices or payouts are ever inputs to the index fit at inference.
  assert.deepEqual(build({cloud:{results:[{no:8,rank:1}],finalWinOdds:{8:1}}}).rows,report.rows)
})
test('late, invalid, wrong-race and incomplete index inputs never silently replace the protected model',()=>{
  const input={race,horses,statistics,baseline,boundary,now,adoptedAt:INDEX_PROBABILITY_MODEL.generatedAt}
  const missing=indexProbabilityField({...input,statistics:statistics.map((s,i)=>i===7?{...s,training_idx:null}:s)})
  assert.equal(missing.info.active,false);assert.equal(missing.ability,baseline)
  assert.match(missing.info.reason,/調教/)
  const wrong=indexProbabilityField({...input,statistics:statistics.map(s=>({...s,race_key:'other-race'}))})
  assert.equal(wrong.info.active,false)
  const bad=indexProbabilityField({...input,model:{...INDEX_PROBABILITY_MODEL,coefficients:[NaN]}})
  assert.equal(bad.info.active,false)
  const late=indexProbabilityField({...input,boundary:'2026-12-01T00:00:00Z'})
  assert.equal(late.info.active,false);assert.equal(late.info.previewAvailable,true)
  const beforeCreation=indexProbabilityField({...input,now:Date.parse('2026-12-01T00:00:00Z'),preview:true})
  assert.equal(beforeCreation.info.active,false)
  const unknownAdoption=indexProbabilityField({...input,adoptedAt:null})
  assert.equal(unknownAdoption.info.active,false)
  const futureAdoption=indexProbabilityField({...input,adoptedAt:'2026-12-13T00:00:00Z'})
  assert.equal(futureAdoption.info.active,false)
})
test('historical model comparison is explicit and never runs on fitted or validated target dates',()=>{
  const pastRace={...race,raceDate:'20261206'},pastBoundary='2026-12-06T06:20:00Z'
  const old=build({race:pastRace,asOf:pastBoundary,now:Date.parse('2026-12-09T00:00:00Z')})
  assert.equal(old.indexModel.active,false)
  const replay=build({race:pastRace,asOf:pastBoundary,now:Date.parse('2026-12-09T00:00:00Z'),indexPreview:true})
  assert.equal(replay.indexModel.active,true);assert.equal(replay.indexModel.retrospective,true)
  const trained=indexProbabilityField({race:{...race,raceDate:INDEX_PROBABILITY_MODEL.validatedThrough},horses,statistics,baseline,boundary,now,preview:true})
  assert.equal(trained.info.active,false)
})
test('new field probabilities remain restorable without changing saved forecasts or candidate-exclusion normalization',()=>{
  const report=build(),probabilities={horses:report.rows.map(h=>({no:h.no,name:h.name,...h.probabilities}))}
  const original=JSON.stringify(probabilities),frozen=frozenAssessment(probabilities,horses)
  assert.ok(frozen)
  build({statistics:statistics.map(s=>({...s,jockey_idx:99}))})
  assert.equal(JSON.stringify(probabilities),original)
  for(const [i,h] of frozen.rows.entries())close(h.probabilities.win,report.rows[i].probabilities.win)
  const grouping=groupOdds(horses,Object.fromEntries(horses.map(h=>[h.no,h.no+1])),1.5)
  const groups=summarizeGroupProbabilities(grouping,report,[1])
  const expected=report.rows.filter(h=>h.no!==1).reduce((s,h)=>s+h.probabilities.win,0)
  close(groups.filter(g=>g.status==='ready').reduce((s,g)=>s+g.win,0),expected)
})
test('static ZIP indices join cloud condition counts only within the selected race; explicit unknowns stay unknown',()=>{
  const local=[{race_key:race.id,horse_no:1,idm:50,training_idx:12},{race_key:'other',horse_no:2,idm:99}]
  const cloud=[{horse_no:1,distance_runs:4,training_idx:null},{race_key:'other',horse_no:1,idm:999}]
  assert.deepEqual(mergeRaceStatistics(race.id,local,cloud),[{race_key:race.id,horse_no:1,idm:50,training_idx:null,distance_runs:4}])
})
test('first-use time is owner-specific, idempotent and never backdated; storage failures do not activate the model',()=>{
  const values=new Map(),storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}
  assert.equal(adoptIndexModel('one',storage,Date.parse('2026-12-01T00:00:00Z')),null)
  const first=adoptIndexModel('one',storage,now)
  assert.equal(readIndexModelAdoption('two',storage),null)
  assert.equal(adoptIndexModel('one',storage,now+60000),first)
  assert.equal(adoptIndexModel('one',{getItem:()=>null,setItem:()=>{throw Error('full')}},now),null)
  assert.equal(adoptIndexModel('one',{getItem:()=>'{broken',setItem:()=>{throw Error('must not overwrite corrupt time')}},now),null)
})
