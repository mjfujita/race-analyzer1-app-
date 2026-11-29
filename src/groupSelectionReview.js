import {formationTickets,groupOdds} from './groupAnalysis.js'
import {createOutcomeModel,ticketKey} from './portfolio.js'
import {summarizeGroupProbabilities} from './groupProbabilities.js'

const valid=p=>typeof p==='number'&&Number.isFinite(p)&&p>=0&&p<=1
const bounded=p=>Math.max(0,Math.min(1,p))

// Reuse only the immutable horse probabilities; never rerun today's model on an old record.
export function frozenAssessment(probabilities,field){
  const horses=probabilities?.horses??[],active=field.filter(h=>!h.cancelled&&!h.scratched)
  if(horses.length!==active.length||new Set(horses.map(h=>h.no)).size!==active.length
    ||active.some(h=>!horses.some(p=>p.no===h.no))
    ||horses.some(h=>!['win','second','third','top3'].every(k=>valid(h[k])))
    ||Math.abs(horses.reduce((sum,h)=>sum+h.win,0)-1)>1e-7)return null
  const model=createOutcomeModel(horses.map(h=>({no:h.no,probability:h.win})))
  if(!model.outcomes.length)return null
  // The saved marginals must belong to this same ordered-outcome model.
  const positions=new Map(horses.map(h=>[h.no,[0,0,0]]))
  for(const o of model.outcomes)o.order.forEach((no,i)=>positions.get(no)[i]+=o.probability)
  if(horses.some(h=>['win','second','third'].some((k,i)=>Math.abs(h[k]-positions.get(h.no)[i])>1e-7)
    ||Math.abs(h.top3-positions.get(h.no).reduce((sum,p)=>sum+p,0))>1e-7))return null
  return {rows:horses.map(h=>({no:h.no,name:h.name,probabilities:{win:h.win,second:h.second,third:h.third,top3:h.top3}})),outcomes:model.outcomes}
}

// Sum disjoint outcomes covered by the actual ticket set, not products of group marginals.
export function selectionProbabilities({grouping,assessment,slots,type,excluded=[]}){
  const tickets=formationTickets(grouping,slots,type,excluded),count=type==='馬単'?2:3
  const base={pointCount:tickets.length,positions:count,unordered:type==='3連複'}
  if(!tickets.length)return {...base,status:'empty'}
  const groups=summarizeGroupProbabilities(grouping,assessment)
  if(!groups.length||groups.some(g=>g.status!=='ready'))return {...base,status:'held'}
  const keys=new Set(tickets.map(t=>t.key)),candidates=new Set(tickets.flatMap(t=>t.numbers))
  const winners=new Set(grouping.groups.filter(g=>slots[0].includes(g.label)).flatMap(g=>g.horses.map(h=>h.no)).filter(no=>!excluded.includes(no)))
  let hit=0,candidateCoverage=0,winner=0
  for(const o of assessment.outcomes){
    if(keys.has(ticketKey(type,o.order.slice(0,count))))hit+=o.probability
    if(o.order.slice(0,count).every(no=>candidates.has(no)))candidateCoverage+=o.probability
    if(winners.has(o.order[0]))winner+=o.probability
  }
  return {...base,status:'ready',hit:bounded(hit),candidateCoverage:bounded(candidateCoverage),winner:bounded(winner)}
}

export function predictionDiagnosis(plan,result){
  const count=plan.type==='馬単'?2:3
  const ready=result?.status==='normal'&&result.raceId===plan.race.id&&result.raceDate===plan.race.raceDate
    &&result.numbers.length>=count&&new Set(result.numbers).size===result.numbers.length
    &&result.numbers.every(no=>plan.field.some(h=>h.no===no))
  if(!ready)return null
  const numbers=result.numbers.slice(0,count),pool=new Set(plan.tickets.flatMap(t=>t.numbers))
  const candidatesCovered=numbers.every(no=>pool.has(no))
  const hit=plan.tickets.some(t=>t.key===ticketKey(plan.type,numbers))
  const winnerIncluded=plan.type==='3連複'?null:plan.slots[0].includes(plan.grouping.membership[numbers[0]])&&!plan.excluded.includes(numbers[0])
  const cause=hit?'買い目にあり':!candidatesCovered?'候補馬が不足':plan.type==='3連複'?'列の組み合わせで不一致':'着順指定で不一致'
  return {count,candidatesCovered,winnerIncluded,hit,cause}
}

// Automatic boundaries are reproducible from the already-saved odds and threshold.
export function classificationComparison(plan,result){
  const automatic=groupOdds(plan.field,plan.snapshot.odds,plan.grouping.threshold)
  const assessment=frozenAssessment(plan.probabilities,plan.field)
  const outcomeReady=result?.status==='normal'&&result.raceId===plan.race.id&&result.raceDate===plan.race.raceDate
    &&result.numbers.length===3&&new Set(result.numbers).size===3&&result.numbers.every(no=>plan.field.some(h=>h.no===no))
  return [plan.grouping,automatic].map((grouping,i)=>({label:i===0?'保存した分類':'同じ観測の自動分類',
    groups:assessment?summarizeGroupProbabilities(grouping,assessment,plan.excluded):[],
    pattern:outcomeReady?result.numbers.map(no=>grouping.membership[no]).join(' → '):null,
    grouping}))
}
