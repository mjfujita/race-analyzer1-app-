import {comparisonPrices} from './oddsComparison.js'
import {frozenAssessment} from './groupSelectionReview.js'
import {decisionCutoff,raceDateISO,validTimestamp} from './raceTime.js'
import {ticketKey} from './portfolio.js'

const clone=value=>JSON.parse(JSON.stringify(value))
const fail=message=>{throw Error(message)}
const types=['馬単','3連単','3連複']
const payout=(stake,odds)=>Math.floor((stake*odds+1e-7)/10)*10
const validProbability=p=>typeof p==='number'&&Number.isFinite(p)&&p>=0&&p<=1
const sameRace=(a,b)=>String(a?.id)===String(b?.id)&&raceDateISO(a)===raceDateISO(b)

/** Use precisely the user's ticket set and frozen probabilities, never rank or add candidates. */
export function createPersonalOddsReturn({race,plan,snapshot,observations=[],text='',observedAt='',readAt=new Date().toISOString(),stakes,stress=20},createdAt=new Date().toISOString(),id=crypto.randomUUID()){
  if(!plan||typeof plan.id!=='string'||!sameRace(plan.race,race)||!validTimestamp(plan.createdAt)||Date.parse(plan.createdAt)>Date.parse(createdAt)||!types.includes(plan.type))fail('同じレースの予想を選んでください。')
  const field=plan.field??[],count=plan.type==='馬単'?2:3,membership=plan.grouping?.membership??{}
  if(field.length<3||field.length>18||new Set(field.map(h=>h?.no)).size!==field.length||field.some(h=>!Number.isInteger(h?.no)||h.no<1||h.no>18||h.cancelled||h.scratched||!/^[A-Z]$/.test(membership[h.no]??'')))fail('予想に保存された出走馬とグループを確認してください。')
  if(!validTimestamp(createdAt)||!validTimestamp(readAt)||Date.parse(readAt)>Date.parse(createdAt)||!Number.isFinite(stress)||stress<0||stress>80)fail('読込日時・下落率を確認してください。')
  const input=plan.tickets??[]
  if(!input.length||input.length>4896||input.some(t=>t?.type!==plan.type||!Array.isArray(t.numbers)||t.numbers.length!==count||new Set(t.numbers).size!==count||t.numbers.some(no=>!field.some(h=>h.no===no)||plan.excluded?.includes(no))))fail('予想に保存された買い目を確認してください。')
  const keys=input.map(t=>ticketKey(plan.type,t.numbers))
  if(new Set(keys).size!==keys.length)fail('予想の買い目が重複しています。')
  if(!Array.isArray(stakes)||stakes.length!==input.length||stakes.some(n=>typeof n!=='number'||!Number.isFinite(n)||n<=0||n>100000)||stakes.reduce((s,n)=>s+n,0)>1e9)fail('試算の配分金額を確認してください。')
  const assessment=validTimestamp(plan.probabilities?.asOf)&&Date.parse(plan.probabilities.asOf)<=Date.parse(plan.createdAt)?frozenAssessment(plan.probabilities,field):null,probabilities=new Map()
  if(assessment)for(const o of assessment.outcomes){const k=ticketKey(plan.type,o.order.slice(0,count));probabilities.set(k,(probabilities.get(k)??0)+o.probability)}
  const prices=comparisonPrices({race,field,snapshot,type:plan.type,observations,text,observedAt,readAt}),byKey=new Map(prices.map(p=>[ticketKey(plan.type,p.numbers),p]))
  const tickets=input.map((t,i)=>({key:keys[i],numbers:[...t.numbers],groups:t.numbers.map(no=>membership[no]),stake:stakes[i],probability:probabilities.get(keys[i])??null,price:byKey.get(keys[i])??null}))
  const cutoffAt=decisionCutoff(race)
  if(!validTimestamp(cutoffAt))fail('レースの発走時刻を確認してください。')
  const pre=[createdAt,plan.createdAt,readAt,plan.probabilities?.asOf,...tickets.filter(t=>t.price).flatMap(t=>[t.price.observedAt,t.price.retrievedAt])].every(t=>validTimestamp(t)&&Date.parse(t)<=Date.parse(cutoffAt))
  return clone({schemaVersion:1,kind:'personal-odds-return',id,createdAt,verifiedPreRace:false,race:{...plan.race,id:String(race.id),raceDate:raceDateISO(race).replaceAll('-','')},type:plan.type,
    source:{id:plan.id,createdAt:plan.createdAt,slots:plan.slots,method:plan.method??'formation',excluded:plan.excluded??[],probabilities:plan.probabilities??null,snapshot:plan.snapshot},
    field:field.map(h=>({no:h.no,name:h.name??''})),membership,pricingSnapshot:snapshot?{id:snapshot.id,observedAt:snapshot.observedAt,retrievedAt:snapshot.retrievedAt}:null,
    readAt,cutoffAt,mode:pre?'pre-cutoff-local':'research-replay',stress,tickets})
}

export function personalReturnSummary(record){
  const invested=record.tickets.reduce((s,t)=>s+t.stake,0),probabilitiesReady=record.tickets.every(t=>validProbability(t.probability)),pricesReady=record.tickets.every(t=>t.price)
  const tickets=record.tickets.map(t=>{const amount=t.price?payout(t.stake,t.price.odds):null,stressed=t.price?payout(t.stake,Math.max(1,t.price.odds*(1-record.stress/100))):null
    return {...t,payout:amount,profit:amount===null?null:amount-invested,conditionalReturn:amount===null?null:amount/invested,stressProfit:stressed===null?null:stressed-invested,stressPayout:stressed}})
  const expectation=pricesReady&&probabilitiesReady?tickets.reduce((s,t)=>s+t.probability*t.payout,0):null
  return {tickets,invested,priced:tickets.filter(t=>t.price).length,pricesReady,probabilitiesReady,
    probability:probabilitiesReady?tickets.reduce((s,t)=>s+t.probability,0):null,
    expectedPayout:expectation,expectedReturn:expectation===null?null:expectation/invested,expectedProfit:expectation===null?null:expectation-invested,
    stressExpectedReturn:expectation===null?null:tickets.reduce((s,t)=>s+t.probability*t.stressPayout,0)/invested,
    minPayout:pricesReady?Math.min(...tickets.map(t=>t.payout)):null,maxPayout:pricesReady?Math.max(...tickets.map(t=>t.payout)):null}
}
export function settlePersonalReturn(record,result){
  if(!result||String(result.raceId)!==record.race.id||String(result.raceDate).replaceAll('-','')!==record.race.raceDate)return {status:'waiting',reason:'確定結果待ちです。'}
  if(result.status!=='normal'||result.conflict||!Array.isArray(result.numbers)||result.numbers.length!==3||new Set(result.numbers).size!==3||result.numbers.some(no=>!record.field.some(h=>h.no===no)))return {status:'held',reason:'同着・取消・結果の競合などのため照合保留です。'}
  const numbers=record.type==='馬単'?result.numbers.slice(0,2):result.numbers,winner=record.tickets.find(t=>t.key===ticketKey(record.type,numbers))
  const per100=result.payouts?.find(p=>p.type===record.type)?.per100,invested=record.tickets.reduce((s,t)=>s+t.stake,0)
  const amount=winner?(Number.isSafeInteger(per100)&&per100>=100?per100*winner.stake/100:null):0,readTimePayout=winner?(winner.price?payout(winner.stake,winner.price.odds):null):0
  return {status:'resolved',reason:'保存した買い目を確定結果と照合しました。実購入の収支ではありません。',numbers:result.numbers,hit:Boolean(winner),payout:amount,invested,profit:amount===null?null:amount-invested,returnRate:amount===null?null:amount/invested,readTimePayout,payoutDifference:amount===null||readTimePayout===null?null:amount-readTimePayout}
}

export const personalReturnStorageKey=(user,race)=>`race-personal-odds-return:v1:${encodeURIComponent(user)}:${raceDateISO(race)}:${encodeURIComponent(race.id)}`
function validate(record,race){
  if(record?.schemaVersion!==1||record.kind!=='personal-odds-return'||typeof record.id!=='string'||!validTimestamp(record.createdAt)||record.verifiedPreRace!==false||!types.includes(record.type)||!sameRace(record.race,race)||!Array.isArray(record.tickets))fail('試算の保存形式を確認してください。')
  const plan={id:record.source?.id,createdAt:record.source?.createdAt,race:record.race,type:record.type,method:record.source?.method,slots:record.source?.slots,probabilities:record.source?.probabilities,snapshot:record.source?.snapshot,
    field:record.field,excluded:record.source?.excluded,grouping:{membership:record.membership},tickets:record.tickets.map(t=>({type:record.type,numbers:t.numbers}))}
  const rebuilt=createPersonalOddsReturn({race,plan,snapshot:record.pricingSnapshot,stakes:record.tickets.map(t=>t.stake),stress:record.stress,readAt:record.readAt},record.createdAt,record.id)
  if(!['pre-cutoff-local','research-replay'].includes(record.mode)||record.mode==='pre-cutoff-local'&&rebuilt.mode!=='pre-cutoff-local'||record.cutoffAt!==rebuilt.cutoffAt||record.tickets.some((t,i)=>t.key!==rebuilt.tickets[i].key||JSON.stringify(t.groups)!==JSON.stringify(rebuilt.tickets[i].groups)||t.probability!==rebuilt.tickets[i].probability))fail('保存した買い目と確率が一致しません。')
  for(const t of record.tickets)if(t.price&&(!Array.isArray(t.price.numbers)||ticketKey(record.type,t.price.numbers)!==t.key||typeof t.price.odds!=='number'||!Number.isFinite(t.price.odds)||t.price.odds<1||t.price.odds>1e8||![t.price.observedAt,t.price.retrievedAt].every(validTimestamp)||Date.parse(t.price.observedAt)>Date.parse(t.price.retrievedAt)||Date.parse(t.price.retrievedAt)>Date.parse(record.createdAt)||record.mode==='pre-cutoff-local'&&Date.parse(t.price.retrievedAt)>Date.parse(record.cutoffAt)))fail('保存した価格を確認してください。')
}
export function readPersonalReturns(storage,user,race){
  let data;try{data=JSON.parse(storage.getItem(personalReturnStorageKey(user,race))??'{"schemaVersion":1,"records":[],"settlements":[]}')}catch{fail('試算履歴を読み取れません。既存記録は上書きしていません。')}
  if(data?.schemaVersion!==1||!Array.isArray(data.records)||!Array.isArray(data.settlements))fail('試算履歴の形式を確認してください。既存記録は上書きしていません。')
  data.records.forEach(r=>validate(r,race))
  if(new Set(data.records.map(r=>r.id)).size!==data.records.length||new Set(data.settlements.map(r=>r?.id)).size!==data.settlements.length||data.settlements.some(s=>!s||typeof s.id!=='string'||!validTimestamp(s.createdAt)||!data.records.some(r=>r.id===s.recordId&&settlePersonalReturn(r,s.result).status==='resolved')))fail('試算履歴が競合しています。既存記録は上書きしていません。')
  return data
}
export async function savePersonalReturn(storage,user,race,{record,settlement},locks=globalThis.navigator?.locks){
  if(!locks?.request)fail('安全な保存のため、HTTPSまたはlocalhostで開いてください。')
  return locks.request(personalReturnStorageKey(user,race),()=>{
    const data=readPersonalReturns(storage,user,race)
    if(record){validate(record,race);const old=data.records.find(r=>r.id===record.id);if(old&&JSON.stringify(old)!==JSON.stringify(record))fail('同じ試算の内容が競合しています。');if(!old)data.records.push(clone(record))}
    if(settlement){const target=data.records.find(r=>r.id===settlement.recordId);if(!target||typeof settlement.id!=='string'||!validTimestamp(settlement.createdAt)||settlePersonalReturn(target,settlement.result).status!=='resolved')fail('結果の照合内容を確認してください。');const old=data.settlements.find(s=>s.id===settlement.id);if(old&&JSON.stringify(old)!==JSON.stringify(settlement))fail('照合が競合しています。');if(!old)data.settlements.push(clone(settlement))}
    try{storage.setItem(personalReturnStorageKey(user,race),JSON.stringify(data))}catch{fail('ブラウザに保存できません。既存記録は保持しています。JSONで試算を出力してください。')}
    return data
  })
}
