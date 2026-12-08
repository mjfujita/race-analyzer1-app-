// Shared feature transform for offline fitting and browser inference.
export const INDEX_FIELDS=Object.freeze(['idm','jockey_idx','info_idx','total_idx','training_idx','stable_idx','gekisou_idx'])
export const INDEX_LABELS=Object.freeze(['IDM','騎手','情報','総合','調教','厩舎','激走'])
export function indexFeatures(values){
  if(!Array.isArray(values)||values.length<2||values.some(row=>!Array.isArray(row)||row.length!==INDEX_FIELDS.length||row.some(v=>typeof v!=='number'||!Number.isFinite(v))))return null
  const mean=values.reduce((sum,row)=>sum+row[0],0)/values.length
  return values.map(row=>row.map((value,j)=>j===0?(value-mean)/10:
    (values.filter(other=>other[j]<value).length+.5*(values.filter(other=>other[j]===value).length-1))/(values.length-1)-.5))
}
export function indexSoftmax(scores){
  const max=Math.max(...scores),weights=scores.map(v=>Math.exp(Math.max(-700,v-max))),total=weights.reduce((s,v)=>s+v,0)
  return weights.map(v=>v/total)
}
export const indexScores=(features,coefficients)=>features.map(row=>row.reduce((sum,value,j)=>sum+value*coefficients[j],0))
