import {groupOdds} from './groupAnalysis.js'
import {raceDateISO} from './raceTime.js'

export function matchingGroupPreference(race,preference){
  return preference&&preference.raceId===String(race?.id)&&raceDateISO(preference)===raceDateISO(race)
    &&raceDateISO(race)&&typeof preference.snapshotId==='string'&&preference.snapshotId.length>0
    &&Number.isFinite(preference.threshold)&&preference.threshold>=1.1&&preference.threshold<=5
    &&(preference.boundaries===null||Array.isArray(preference.boundaries)&&new Set(preference.boundaries).size===preference.boundaries.length
      &&preference.boundaries.every(no=>Number.isInteger(no)&&no>=1&&no<=18))?preference:null
}

// Classification evidence stays separate from the observation used for evaluation.
// Rebuild using the original prices so later popularity changes cannot move a horse.
export function fixedGroupBasis(race,basis){
  return basis&&String(basis.snapshot?.raceId)===String(race?.id)&&raceDateISO(basis.snapshot)===raceDateISO(race)
    &&raceDateISO(race)&&basis.snapshot.kind==='observed'&&typeof basis.snapshot.id==='string'
    &&Array.isArray(basis.field)&&basis.field.length>0&&basis.field.length<=18
    &&new Set(basis.field.map(h=>h.no)).size===basis.field.length
    &&basis.field.every(h=>Number.isInteger(h.no)&&h.no>=1&&h.no<=18&&typeof h.name==='string')?basis:null
}

export function fixedGroups({race,field,basis,threshold,boundaries}){
  const source=fixedGroupBasis(race,basis)
  if(!source)throw new Error('固定したグループの分類基準を確認できません。')
  const grouping=groupOdds(source.field,source.snapshot.odds,threshold,boundaries,source.order??null)
  const active=field.filter(h=>!h.cancelled).map(h=>Number(h.no))
  const changed=active.length!==source.field.length||source.field.some(h=>!active.includes(h.no))
  return changed?{...grouping,complete:false,fieldChanged:true}:grouping
}

// Group labels describe the selected prices only. They never alter probabilities.
export function displayGroups({race,field,snapshot,preference}){
  const config=matchingGroupPreference(race,preference)
  const threshold=config?.threshold??1.5
  if(config?.classification){
    try{return {...fixedGroups({race,field,basis:config.classification,threshold,boundaries:config.boundaries}),fixed:true}}
    catch{return {membership:{},groups:[],complete:false,manual:true,threshold,fixed:true,invalidBasis:true}}
  }
  const sameSnapshot=Boolean(snapshot?.id&&snapshot.id===config?.snapshotId)
  const boundaries=sameSnapshot?config.boundaries:null
  try{return {...groupOdds(field,snapshot?.odds,threshold,boundaries),differentObservation:Boolean(config?.boundaries&&!sameSnapshot)}}
  catch{
    try{return {...groupOdds(field,snapshot?.odds,threshold),reset:true}}
    catch{return {membership:{},complete:false,manual:false,threshold,reset:true}}
  }
}
