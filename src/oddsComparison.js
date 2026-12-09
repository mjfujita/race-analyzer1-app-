import {fixedTicketDecision} from './fixedTicketRule.js'
import {parseQuotes,ticketKey} from './portfolio.js'
import {raceDateISO,validTimestamp} from './raceTime.js'

const copy=value=>JSON.parse(JSON.stringify(value))
const key=numbers=>ticketKey('3連単',numbers)
const fail=message=>{throw Error(message)}
const yenPayout=(stake,odds)=>Math.floor((stake*odds+1e-7)/10)*10
const ordered=(a,b)=>b.probability-a.probability||a.numbers[0]-b.numbers[0]||a.numbers[1]-b.numbers[1]||a.numbers[2]-b.numbers[2]
const sameRace=(a,b)=>String(a?.raceId??a?.id)===String(b.id)&&raceDateISO(a)===raceDateISO(b)

/** Freeze only actual combination prices already available at the selected observation. */
export function comparisonPrices({race,field,snapshot,type='3連単',observations=[],text='',observedAt='',readAt=new Date().toISOString()}){
  if(!validTimestamp(readAt))fail('オッズの読込時刻を確認してください。')
  if(!['馬単','3連単','3連複'].includes(type))fail('券種を確認してください。')
  const priceKey=numbers=>ticketKey(type,numbers)
  const quotes=new Map()
  const events=observations.filter(e=>e.kind==='ODDS'&&sameRace(e.payload,race)
    &&validTimestamp(e.retrievedAt)&&validTimestamp(e.payload.observedAt)
    &&Date.parse(e.payload.observedAt)<=Date.parse(e.retrievedAt)
    &&Date.parse(e.retrievedAt)<=Math.min(Date.parse(readAt),Date.parse(snapshot?.retrievedAt))
    &&Date.parse(e.payload.observedAt)<=Date.parse(snapshot?.observedAt)
    &&Date.parse(snapshot?.observedAt)-Date.parse(e.payload.observedAt)<=20*60000
    &&e.payload.priceStatus==='timestamped')
    .sort((a,b)=>Date.parse(a.retrievedAt)-Date.parse(b.retrievedAt))
  for(const e of events){
    const lines=(e.payload.quotes??[]).filter(q=>q.type===type).map(q=>`${q.type} ${q.numbers?.join('-')} ${q.odds}${q.upper&&q.upper!==q.odds?`-${q.upper}`:''}`).join('\n')
    const parsed=parseQuotes(lines,field)
    if(parsed.errors.length)continue
    for(const q of parsed.quotes)if(q.upper===q.odds&&q.odds<=1e8)quotes.set(priceKey(q.numbers),{numbers:q.numbers,odds:q.odds,observedAt:e.payload.observedAt,retrievedAt:e.retrievedAt,source:'observed',eventId:e.eventId??null})
  }
  if(text.trim()){
    if(!validTimestamp(observedAt)||Date.parse(observedAt)>Date.parse(readAt)||raceDateISO({raceDate:new Date(Date.parse(observedAt)+9*3600000).toISOString().slice(0,10)})!==raceDateISO(race))fail('価格の観測日時は開催日内・読込時刻以前を指定してください。')
    const parsed=parseQuotes(text,field)
    if(parsed.errors.length)fail(parsed.errors.join(' '))
    if(parsed.quotes.some(q=>q.type!==type||q.upper!==q.odds||q.odds>1e8))fail(`${type}の組合せと単一の実オッズを入力してください。`)
    for(const q of parsed.quotes)quotes.set(priceKey(q.numbers),{numbers:q.numbers,odds:q.odds,observedAt,retrievedAt:readAt,source:'manual',eventId:null})
  }
  return [...quotes.values()]
}

/** Prices and results never influence the candidate ranking. Exclusions do not renormalize. */
export function createOddsComparison({race,field,grouping,snapshot,assessment,excluded=[],loading=false,observations=[],selectedTickets=[],basis='top3',unit=100,stress=20,text='',observedAt='',readAt=new Date().toISOString()},createdAt=new Date().toISOString(),id=crypto.randomUUID()){
  const decision=fixedTicketDecision({race,field,snapshot,assessment,excluded,loading,now:Date.parse(createdAt)})
  if(decision.status!=='ready')fail(decision.reason)
  if(!Number.isSafeInteger(unit)||unit<100||unit>100000||unit%100)fail('１点の金額は100円単位で指定してください。')
  if(!Number.isFinite(stress)||stress<0||stress>80)fail('オッズ下落率は0〜80%で指定してください。')
  if(!validTimestamp(readAt)||Date.parse(readAt)>Date.parse(createdAt))fail('オッズの読込時刻を確認してください。')
  const membership=grouping?.membership??{}
  if(field.some(h=>!String(membership[h.no]??'').match(/^[A-Z]$/)))fail('全頭のグループ分類を確認してください。')
  const ranked=assessment.outcomes.filter(o=>!o.order.some(no=>excluded.includes(no))).map(o=>({numbers:[...o.order],probability:o.probability,groups:o.order.map(no=>membership[no])})).sort(ordered)
  let base
  if(basis==='top3')base=ranked.slice(0,3)
  else if(basis==='top30')base=ranked.slice(0,30)
  else if(basis==='groups'){
    if(!selectedTickets.length||selectedTickets.some(t=>t.type!=='3連単'))fail('画面で3連単のグループを選択してください。')
    const keys=new Set(selectedTickets.map(t=>key(t.numbers)))
    base=ranked.filter(t=>keys.has(key(t.numbers)))
    if(base.length!==keys.size)fail('選択した買い目・除外馬を確認してください。')
  }else fail('比較する基本案を選んでください。')
  if(!base.length)fail('比較できる買い目がありません。')
  const seen=new Set(base.map(t=>key(t.numbers))),extra=ranked.filter(t=>t.groups[1]>='C'&&!seen.has(key(t.numbers))).slice(0,3)
  const extraKeys=new Set(extra.map(t=>key(t.numbers)))
  const retained=base.slice(0,Math.max(0,base.length-extra.length))
  const replacement=extra.length?[...retained,...extra.slice(0,base.length)]:base
  const prices=comparisonPrices({race,field,snapshot,observations,text,observedAt,readAt})
  const priceMap=new Map(prices.map(q=>[key(q.numbers),q]))
  const plans=[{id:'base',label:'基本案',tickets:base},{id:'add',label:'C群以降を2着に追加',tickets:[...base,...extra]},
    {id:'replace',label:'同じ点数でC群候補と入替',tickets:replacement}].map(p=>({...p,tickets:p.tickets.map(t=>({...t,added:extraKeys.has(key(t.numbers)),price:priceMap.get(key(t.numbers))??null}))}))
  const used=plans.flatMap(p=>p.tickets).filter(t=>t.price)
  const mode=decision.mode==='pre-cutoff-local'&&used.every(t=>Date.parse(t.price.retrievedAt)<=Date.parse(decision.cutoffAt)&&Date.parse(t.price.observedAt)<=Date.parse(decision.cutoffAt))?'pre-cutoff-local':'research-replay'
  return copy({schemaVersion:1,kind:'odds-comparison',id,createdAt,verifiedPreRace:false,race:{id:String(race.id),raceDate:raceDateISO(race).replaceAll('-',''),name:race.name??'',postTime:race.postTime},
    snapshot:{id:snapshot.id,observedAt:snapshot.observedAt,retrievedAt:snapshot.retrievedAt,odds:snapshot.odds},field:field.map(h=>({no:Number(h.no),name:h.name??''})),membership,
    model:{id:assessment.indexModel.id,boundary:assessment.boundary},cutoffAt:decision.cutoffAt,mode,basis,unit,stress,readAt,excluded,plans})
}

export function summarizeComparison(record,plan){
  const invested=plan.tickets.length*record.unit
  const tickets=plan.tickets.map(t=>{const payout=t.price?yenPayout(record.unit,t.price.odds):null
    const stressPayout=t.price?yenPayout(record.unit,Math.max(1,t.price.odds*(1-record.stress/100))):null
    return {...t,payout,profit:payout===null?null:payout-invested,stressPayout,stressProfit:stressPayout===null?null:stressPayout-invested}})
  const complete=tickets.length>0&&tickets.every(t=>t.price),probability=tickets.reduce((s,t)=>s+t.probability,0)
  const expectedPayout=complete?tickets.reduce((s,t)=>s+t.probability*t.payout,0):null
  const stressExpectedPayout=complete?tickets.reduce((s,t)=>s+t.probability*t.stressPayout,0):null
  return {tickets,invested,probability,priced:tickets.filter(t=>t.price).length,complete,
    expectedPayout,expectedReturn:complete?expectedPayout/invested:null,expectedProfit:complete?expectedPayout-invested:null,
    stressExpectedReturn:complete?stressExpectedPayout/invested:null,
    minPayout:complete?Math.min(...tickets.map(t=>t.payout)):null,maxPayout:complete?Math.max(...tickets.map(t=>t.payout)):null,
    profitProbability:complete?tickets.filter(t=>t.profit>0).reduce((s,t)=>s+t.probability,0):null}
}

export function settleComparison(record,result){
  if(!result||result.raceId!==record.race.id||String(result.raceDate).replaceAll('-','')!==record.race.raceDate)return {status:'waiting',reason:'確定結果待ちです。',plans:[]}
  if(result.status!=='normal'||result.conflict||!Array.isArray(result.numbers)||result.numbers.length!==3||new Set(result.numbers).size!==3||result.numbers.some(no=>!record.field.some(h=>h.no===no)))return {status:'held',reason:'同着・取消・結果の競合などのため照合保留です。',plans:[]}
  const per100=result.payouts?.find(p=>p.type==='3連単')?.per100
  const plans=record.plans.map(plan=>{const winner=plan.tickets.find(t=>key(t.numbers)===key(result.numbers)),invested=plan.tickets.length*record.unit
    const payout=winner?(Number.isSafeInteger(per100)&&per100>=100?per100*record.unit/100:null):0
    const expected=winner?.price?yenPayout(record.unit,winner.price.odds):winner?null:0
    return {id:plan.id,label:plan.label,hit:Boolean(winner),invested,payout,profit:payout===null?null:payout-invested,readTimePayout:expected,payoutDifference:payout===null||expected===null?null:payout-expected}})
  return {status:'resolved',reason:'保存した買い目を確定結果と照合しました。実購入の収支ではありません。',numbers:result.numbers,plans}
}

export const comparisonStorageKey=(user,race)=>`race-odds-comparison:v1:${encodeURIComponent(user)}:${raceDateISO(race)}:${encodeURIComponent(race.id)}`
function validRecord(r,race){
  if(r?.schemaVersion!==1||r.kind!=='odds-comparison'||typeof r.id!=='string'||!r.id||!validTimestamp(r.createdAt)||!sameRace(r.race,race)
    ||r.verifiedPreRace!==false||!['research-replay','pre-cutoff-local'].includes(r.mode)||!validTimestamp(r.readAt)||Date.parse(r.readAt)>Date.parse(r.createdAt)
    ||!validTimestamp(r.model?.boundary)||typeof r.model?.id!=='string'||!validTimestamp(r.cutoffAt)||!validTimestamp(r.snapshot?.observedAt)||!validTimestamp(r.snapshot?.retrievedAt)
    ||!Array.isArray(r.field)||r.field.length<3||r.field.length>18||new Set(r.field.map(h=>h?.no)).size!==r.field.length
    ||r.field.some(h=>!Number.isInteger(h?.no)||h.no<1||h.no>18||!/^[A-Z]$/.test(r.membership?.[h.no]??''))
    ||!Number.isSafeInteger(r.unit)||r.unit<100||r.unit>100000||r.unit%100||!Number.isFinite(r.stress)||r.stress<0||r.stress>80||!Array.isArray(r.plans)||r.plans.length!==3)return false
  const labels=['base','add','replace']
  return r.plans.every((p,i)=>p?.id===labels[i]&&Array.isArray(p.tickets)&&p.tickets.length>0&&p.tickets.length<=4896
    &&p.tickets.every(t=>Array.isArray(t?.numbers)&&t.numbers.length===3&&new Set(t.numbers).size===3&&t.numbers.every(no=>r.field.some(h=>h.no===no))
      &&Array.isArray(t.groups)&&t.groups.length===3&&t.groups.every((g,i)=>g===r.membership[t.numbers[i]])
      &&typeof t.probability==='number'&&t.probability>=0&&t.probability<=1&&(!t.price||(typeof t.price.odds==='number'&&Number.isFinite(t.price.odds)&&t.price.odds>=1&&t.price.odds<=1e8
        &&Array.isArray(t.price.numbers)&&key(t.price.numbers)===key(t.numbers)&&validTimestamp(t.price.observedAt)&&validTimestamp(t.price.retrievedAt)
        &&Date.parse(t.price.observedAt)<=Date.parse(t.price.retrievedAt)&&Date.parse(t.price.retrievedAt)<=Date.parse(r.createdAt))))
    &&new Set(p.tickets.map(t=>key(t.numbers))).size===p.tickets.length&&p.tickets.reduce((s,t)=>s+t.probability,0)<=1+1e-7)
}
export function readComparisons(storage,user,race){
  const raw=storage.getItem(comparisonStorageKey(user,race))
  if(raw===null)return {schemaVersion:1,records:[],settlements:[]}
  let data;try{data=JSON.parse(raw)}catch{fail('試算履歴を読み取れません。既存記録は上書きしていません。')}
  if(data?.schemaVersion!==1||!Array.isArray(data.records)||!Array.isArray(data.settlements)||data.records.some(r=>!validRecord(r,race))||new Set(data.records.map(r=>r.id)).size!==data.records.length||new Set(data.settlements.map(s=>s?.id)).size!==data.settlements.length||data.settlements.some(s=>!s||typeof s.id!=='string'||!validTimestamp(s.createdAt)||!data.records.some(r=>r.id===s.recordId&&settleComparison(r,s.result).status==='resolved')))fail('試算履歴の形式を確認できません。既存記録は上書きしていません。')
  return data
}
export async function saveComparison(storage,user,race,{record,settlement},locks=globalThis.navigator?.locks){
  const save=()=>{
    const data=readComparisons(storage,user,race)
    if(record){if(!validRecord(record,race))fail('保存する試算の形式が不正です。');const old=data.records.find(r=>r.id===record.id);if(old&&JSON.stringify(old)!==JSON.stringify(record))fail('同じ記録の内容が競合しています。');if(!old)data.records.push(copy(record))}
    if(settlement){const target=data.records.find(r=>r.id===settlement.recordId);if(!target||!validTimestamp(settlement.createdAt)||typeof settlement.id!=='string'||settleComparison(target,settlement.result).status!=='resolved')fail('照合記録の形式を確認してください。');const old=data.settlements.find(s=>s.id===settlement.id);if(old&&JSON.stringify(old)!==JSON.stringify(settlement))fail('照合記録が競合しています。');if(!old)data.settlements.push(copy(settlement))}
    try{storage.setItem(comparisonStorageKey(user,race),JSON.stringify(data))}catch{fail('ブラウザに保存できません。空き容量・保存設定を確認し、JSONで記録を出力してください。')}
    return data
  }
  if(!locks?.request)fail('安全な保存のため、HTTPSまたはlocalhostで開いてください。')
  return locks.request(comparisonStorageKey(user,race),save)
}
