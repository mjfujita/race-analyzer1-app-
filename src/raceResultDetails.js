import {BET_TYPES,ticketKey} from './portfolio.js'
import {raceDateISO,raceTimestamp,validTimestamp} from './raceTime.js'

export const payoutTypes=Object.keys(BET_TYPES)
const dateOf=value=>raceDateISO(value)?.replaceAll('-','')
const validOdds=value=>typeof value==='number'&&Number.isFinite(value)&&value>=1
function normalizedPayout(row){
  const {type,numbers,per100}=row??{}
  if(!Object.hasOwn(BET_TYPES,type)||!Array.isArray(numbers)||numbers.length!==BET_TYPES[type]
    ||numbers.some(n=>!Number.isInteger(n)||n<1||n>(type==='枠連'?8:18))
    ||type!=='枠連'&&new Set(numbers).size!==numbers.length||!Number.isSafeInteger(per100)||per100<1)return null
  const picks=['馬単','3連単'].includes(type)?[...numbers]:[...numbers].sort((a,b)=>a-b)
  return {type,numbers:picks,key:ticketKey(type,picks),per100,...(Number.isInteger(row.popularity)&&row.popularity>0?{popularity:row.popularity}:{})}
}

// This is a read-only result projection, never an observation or a model input.
// Keep all winning combinations, including multiple place/wide payouts and dead heats.
export function raceResultDetails(race,observations=[],now=Date.now()){
  const post=Date.parse(raceTimestamp(race,race.postTime)),date=dateOf(race)
  if(!Number.isFinite(post)||!date)return null
  const events=observations.filter(e=>String(e.payload?.raceId)===String(race.id)&&dateOf(e.payload)===date
    &&validTimestamp(e.retrievedAt)&&Date.parse(e.retrievedAt)>=post&&Date.parse(e.retrievedAt)<=now)
    .sort((a,b)=>Date.parse(b.retrievedAt)-Date.parse(a.retrievedAt)||String(a.eventId).localeCompare(String(b.eventId)))
  const live=events.find(e=>e.kind==='LIVE_RACE'&&e.payload.priceStatus==='final-visible')
  const published=events.filter(e=>(e.kind==='HJC'&&e.payload.status==='published'||e.kind==='LIVE_RACE'&&e.payload.priceStatus==='final-visible')&&e.payload.payouts?.length)
  const latest=published[0]
  const payouts=(latest?.payload.payouts??[]).map(normalizedPayout).filter(Boolean)
  const unique=[...new Map(payouts.map(p=>[`${p.key}:${p.per100}`,p])).values()]
  const finalOdds=live?.payload.finalWinOdds??live?.payload.winOdds??{}
  const horses=(live?.payload.horses??[]).map(h=>({no:Number(h.horseNo??h.no),name:h.name??'',rank:Number.isInteger(h.rank)&&h.rank>0?h.rank:null,
    cancelled:Boolean(h.cancelled),winOdds:validOdds(finalOdds[h.horseNo??h.no])?finalOdds[h.horseNo??h.no]:null,
    popularity:Number.isInteger(h.popularity)&&h.popularity>0?h.popularity:null}))
    .filter(h=>Number.isInteger(h.no)&&h.no>=1&&h.no<=18)
    .sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.no-b.no)
  if(!live&&!unique.length)return null
  return {raceId:String(race.id),raceDate:date,retrievedAt:latest?.retrievedAt??live.retrievedAt,source:'jrdb',horses,payouts:unique}
}

export function resultPayoutRows(detail,result){
  const rows=new Map((detail?.payouts??[]).map(row=>[`${row.key}:${row.per100}`,{...row,source:'jrdb'}]))
  if(result?.status==='normal')for(const row of result.payouts??[]){
    const numbers=row.type==='馬単'?result.numbers.slice(0,2):result.numbers
    const normalized=normalizedPayout({...row,numbers})
    if(normalized)rows.set(`${normalized.key}:${normalized.per100}`,{...normalized,source:result.source})
  }
  return payoutTypes.map(type=>({type,rows:[...rows.values()].filter(p=>p.type===type).map(p=>({...p,conflict:[...rows.values()].some(other=>other.key===p.key&&other.per100!==p.per100)}))}))
}
