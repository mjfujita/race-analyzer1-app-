import {INDEX_PROBABILITY_MODEL} from './indexProbability.js'
import {validTimestamp} from './raceTime.js'
import {setBrowserValue} from './browserStorage.js'
const key=user=>`race-index-model-adoption:v1:${encodeURIComponent(user)}:${INDEX_PROBABILITY_MODEL.id}`
export function readIndexModelAdoption(user,storage=globalThis.localStorage){
  if(!user||!storage)return null
  try{const value=storage.getItem(key(user));return validTimestamp(value)?value:null}catch{return null}
}
// This records only when this owner first had the bundled model, never a past prediction.
export function adoptIndexModel(user,storage=globalThis.localStorage,now=Date.now()){
  const previous=readIndexModelAdoption(user,storage)
  if(previous||!user||!storage||!Number.isFinite(now)||now<Date.parse(INDEX_PROBABILITY_MODEL.generatedAt))return previous
  const value=new Date(now).toISOString()
  try{if(storage.getItem(key(user))!==null)return null;setBrowserValue(storage,key(user),value,user);return value}catch{return null}
}
