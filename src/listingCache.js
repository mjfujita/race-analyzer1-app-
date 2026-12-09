import {setBrowserValue} from './browserStorage.js'
import {japanRaceDay,validTimestamp} from './raceTime.js'

const key=(userId,kind)=>`race-companion-cache:v1:${userId}:listing:${kind}`
function valid(kind,data){
  const rows=kind==='catalog'?data?.availableRaces:kind==='dashboard'?data?.races:null
  return data?.schemaVersion===1&&Array.isArray(rows)&&rows.length<=1152&&rows.every(r=>typeof r.id==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(r.id)&&/^\d{8}$/.test(r.raceDate))
}
// Optional, same-owner read copies. They never create odds, probabilities or acknowledgements for new submissions.
export function readListingCache(userId,kind,storage=globalThis.localStorage,now=Date.now()){
  try{
    const row=JSON.parse(storage.getItem(key(userId,kind))??'null')
    return row?.userId===userId&&row.kind===kind&&row.day===japanRaceDay(now)&&validTimestamp(row.fetchedAt)
      &&Date.parse(row.fetchedAt)<=now&&valid(kind,row.data)?row.data:null
  }catch{return null}
}
export function writeListingCache(userId,kind,data,storage=globalThis.localStorage,now=Date.now()){
  try{
    if(!userId||!valid(kind,data)||kind==='dashboard'&&data.date!==japanRaceDay(now))return false
    const raw=JSON.stringify({userId,kind,day:japanRaceDay(now),fetchedAt:new Date(now).toISOString(),data})
    if(raw.length>128*1024)return false
    setBrowserValue(storage,key(userId,kind),raw,userId,{cache:true});return true
  }catch{return false}
}
