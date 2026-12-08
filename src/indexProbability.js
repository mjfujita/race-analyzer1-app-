import bundledModel from './data/indexProbabilityModel.json' with {type:'json'}
import {INDEX_FIELDS,INDEX_LABELS,indexFeatures,indexScores,indexSoftmax} from './indexProbabilityMath.js'
import {raceDateISO,validTimestamp} from './raceTime.js'

export const INDEX_PROBABILITY_MODEL=bundledModel
const finite=v=>typeof v==='number'&&Number.isFinite(v)
export function validIndexProbabilityModel(model){
  return model?.schemaVersion===1&&model.modelType==='jrdb-index-pl-v1'&&model.featureSchema==='jrdb-index-rank-v1'
    &&typeof model.id==='string'&&model.id.length<=100&&model.accepted===true&&model.status==='research'
    &&JSON.stringify(model.features)===JSON.stringify(INDEX_FIELDS)
    &&Array.isArray(model.coefficients)&&model.coefficients.length===INDEX_FIELDS.length&&model.coefficients.every(v=>finite(v)&&Math.abs(v)<=20)
    &&validTimestamp(model.generatedAt)&&Boolean(raceDateISO({raceDate:model.trainedThrough}))&&Boolean(raceDateISO({raceDate:model.validatedThrough}))
    &&model.trainedThrough<=model.validatedThrough
}

/** Replace only the full-field strength model. Historical use is an explicit, unsaveable comparison. */
export function indexProbabilityField({race,horses=[],statistics=[],baseline,boundary,now=Date.now(),enabled=true,preview=false,model=bundledModel,adoptedAt=null}){
  const info={id:model?.id??null,generatedAt:model?.generatedAt??null,labels:INDEX_LABELS,active:false,retrospective:false,
    validation:model?.validation??null,sampleSize:model?.audit?.races??0}
  const fallback=(reason,extra={})=>({ability:baseline,info:{...info,status:'held',reason,...extra}})
  if(!enabled)return {ability:baseline,info:{...info,status:'existing',reason:'従来モデルを表示しています。'}}
  if(!validIndexProbabilityModel(model))return fallback('指数モデルの形式・検証結果を確認できないため、従来モデルを表示しています。')
  const day=raceDateISO(race)?.replaceAll('-','')
  // Selection, fitting AND holdout labels all precede any evaluated target date.
  if(!day||model.validatedThrough>=day)return fallback('学習・検証に使った期間のレースには、この指数モデルを適用しません。')
  if(!validTimestamp(boundary)||!Number.isFinite(now)||Date.parse(model.generatedAt)>now)return fallback('この参照時点では指数モデルがまだ作成されていないため、従来モデルを表示しています。')
  const retrospective=Date.parse(model.generatedAt)>Date.parse(boundary)||!validTimestamp(adoptedAt)||Date.parse(adoptedAt)>Date.parse(boundary)||Date.parse(adoptedAt)<Date.parse(model.generatedAt)
  if(retrospective&&!preview)return fallback('この参照時点では指数モデルの作成・利用開始を確認できません。現在のモデルで見るときは事後比較を選んでください。',{previewAvailable:true})
  if(!baseline?.complete||baseline.field.length<2)return fallback('全頭の出走時IDMが揃うまで指数モデルは保留します。')
  const stats=new Map(statistics.filter(s=>!s.race_key||String(s.race_key)===String(race.id)).map(s=>[Number(s.horse_no),s]))
  const byNo=new Map(horses.map(h=>[Number(h.no),h]))
  const missing=new Set()
  const values=baseline.field.map(h=>INDEX_FIELDS.map((key,j)=>{
    const value=key==='idm'?h.idm:stats.get(h.no)?.[key]??byNo.get(h.no)?.[key]
    if(!finite(value))missing.add(INDEX_LABELS[j])
    return value
  }))
  const features=indexFeatures(values)
  if(!features)return fallback(`全出走馬の${[...missing].join('・')||'指数'}が揃わないため、従来モデルを表示しています。欠測を0で補っていません。`)
  const scores=indexScores(features,model.coefficients),probabilities=indexSoftmax(scores)
  const field=baseline.field.map((h,i)=>({...h,score:scores[i],probability:probabilities[i],pF:probabilities[i],
    contributions:INDEX_FIELDS.map((key,j)=>({key:'index:'+key,label:INDEX_LABELS[j],raw:values[i][j],coefficient:model.coefficients[j],
      logit:features[i][j]*model.coefficients[j],centeredLogit:features[i][j]*model.coefficients[j],
      evidence:{description:'同一レース内の指数を同点平均順位へ変換（IDMは平均との差÷10）。重複する材料も同時に学習した寄与で、独立効果ではありません。'}}))}))
    .sort((a,b)=>b.probability-a.probability||a.no-b.no)
  return {ability:{...baseline,field,model:{id:model.id,label:'検証指数モデル（参考）',modelType:model.modelType,status:'research',trainedThrough:model.trainedThrough,generatedAt:model.generatedAt},issues:[]},
    info:{...info,status:'ready',active:true,retrospective,reason:retrospective?'現在のモデルによる事後比較です。当時の事前予想実績には含めません。':'取得済みの7指数を学習した重みで、表示確率に反映しています。'}}
}
