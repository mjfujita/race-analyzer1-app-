import {INDEX_PROBABILITY_MODEL} from './indexProbability.js'
import {decisionCutoff,raceDateISO,snapshotTiming,validTimestamp} from './raceTime.js'

export const FIXED_TICKET_RULE=Object.freeze({id:'index-trifecta-top30-min50-v1',type:'3連単',maxTickets:30,minProbability:.5,modelId:'jrdb-index-pl-6f757b6dd2a7fd13'})
const valid=p=>typeof p==='number'&&Number.isFinite(p)&&p>=0&&p<=1
const sameSet=(a,b)=>a.length===b.length&&new Set(a).size===b.length&&a.every(no=>b.includes(no))
const orderCompare=(a,b)=>a[0]-b[0]||a[1]-b[1]||a[2]-b[2]

/** Fixed research rule. Labels, payouts and groups never enter the selection ranking. */
export function fixedTicketDecision({race,field=[],snapshot,assessment,excluded=[],loading=false,now=Date.now()}={}){
  const base={rule:FIXED_TICKET_RULE,status:'held',decision:null,probability:null,tickets:[],excluded:Array.isArray(excluded)?[...excluded]:[],mode:'research-replay',cutoffAt:decisionCutoff(race),boundary:assessment?.boundary??null}
  const held=reason=>({...base,reason})
  if(loading)return held('データを読み込み中です。')
  if(INDEX_PROBABILITY_MODEL.id!==FIXED_TICKET_RULE.modelId)return held('現在の指数モデルは固定した検証版と異なります。ルールを見直すまで判定を保留します。')
  if(!Number.isFinite(now)||!validTimestamp(base.cutoffAt))return held('開催日・発走時刻を確認できません。')
  if(!Array.isArray(field)||field.some(h=>!h||typeof h!=='object'))return held('全出走馬を確認できません。')
  if(field.some(h=>h.cancelled||h.scratched))return held('取消を含むレースは、この固定ルールの検証対象外です。')
  const numbers=field.map(h=>Number(h.no))
  if(numbers.length<3||numbers.length>18||new Set(numbers).size!==numbers.length||numbers.some(no=>!Number.isInteger(no)||no<1||no>18))return held('全出走馬を確認できません。')
  if(!Array.isArray(excluded)||new Set(excluded).size!==excluded.length||excluded.some(no=>!numbers.includes(no)))return held('候補から除外した馬番を確認してください。')
  if(snapshot?.kind!=='observed'||String(snapshot.raceId)!==String(race.id)||raceDateISO(snapshot)!==raceDateISO(race)
    ||numbers.some(no=>typeof snapshot.odds?.[no]!=='number'||!Number.isFinite(snapshot.odds[no])||snapshot.odds[no]<1))return held('同じレースの全頭実オッズが必要です。')
  const timing=snapshotTiming(snapshot,race)
  if(!timing.eligible)return held(timing.reason)
  if(Date.parse(snapshot.retrievedAt)>now)return held('まだ取得されていない時点のデータです。')
  const info=assessment?.indexModel
  if(assessment?.error)return held('着順確率を表示できません。データの状態を確認してください。')
  if(!info?.active||info.id!==FIXED_TICKET_RULE.modelId)return held('固定した検証指数モデルを使える場合だけ判定します。上の評価欄を確認してください。')
  if(!validTimestamp(base.boundary)||Date.parse(base.boundary)>Math.min(now,Date.parse(base.cutoffAt),Date.parse(snapshot.retrievedAt)))return held('確率の参照時点を確認できません。')
  const rows=assessment.rows??[],outcomes=assessment.outcomes??[]
  if(!Array.isArray(rows)||!Array.isArray(outcomes)||rows.some(h=>!h||typeof h!=='object'))return held('全頭の着順確率が揃うまで判定を保留します。')
  if(!sameSet(rows.map(h=>h.no),numbers)||rows.some(h=>!h.probabilities||['win','second','third','top3'].some(key=>!valid(h.probabilities[key]))))return held('全頭の着順確率が揃うまで判定を保留します。')
  const keys=new Set(),marginals=new Map(numbers.map(no=>[no,[0,0,0]]))
  if(outcomes.length!==numbers.length*(numbers.length-1)*(numbers.length-2))return held('全出走馬の同時着順確率を確認できません。')
  let mass=0
  for(const o of outcomes){
    if(!Array.isArray(o.order)||o.order.length!==3||new Set(o.order).size!==3||o.order.some(no=>!numbers.includes(no))||!valid(o.probability))return held('同時着順確率の形式を確認できません。')
    const key=o.order.join('-');if(keys.has(key))return held('同時着順確率に重複があります。')
    keys.add(key);mass+=o.probability;o.order.forEach((no,i)=>{marginals.get(no)[i]+=o.probability})
  }
  if(Math.abs(mass-1)>1e-7||rows.some(h=>marginals.get(h.no).some((p,i)=>Math.abs(p-h.probabilities[['win','second','third'][i]])>1e-7)))return held('全頭の確率と同時着順確率が一致しません。')
  // Candidate exclusion removes tickets only, never horses from the probability universe.
  const selected=outcomes.filter(o=>!o.order.some(no=>excluded.includes(no)))
    .sort((a,b)=>b.probability-a.probability||orderCompare(a.order,b.order)).slice(0,FIXED_TICKET_RULE.maxTickets)
  const tickets=selected.map(o=>({numbers:[...o.order],probability:o.probability}))
  const probability=tickets.reduce((sum,t)=>sum+t.probability,0)
  // Floating-point summation of e.g. 30/60 must not turn exactly 50% into a skip.
  const candidate=probability>=FIXED_TICKET_RULE.minProbability-1e-12
  const retrospective=info.retrospective||now>Date.parse(base.cutoffAt)
  return {...base,status:'ready',decision:candidate?'candidate':'skip',probability,tickets,mode:retrospective?'research-replay':'pre-cutoff-local',
    reason:candidate?'最大30点の合計モデル確率が50%以上です。':'最大30点の合計モデル確率が50%未満のため見送りです。'}
}

/** Standalone audit file, never a journal prediction, cloud receipt or purchase. */
export function createFixedTicketRecord(input,createdAt=new Date().toISOString()){
  if(!validTimestamp(createdAt))throw Error('検証記録の作成時刻が不正です。')
  const decision=fixedTicketDecision({...input,now:Date.parse(createdAt)})
  if(decision.status!=='ready')throw Error(decision.reason)
  const {race,field,snapshot}=input
  return JSON.parse(JSON.stringify({schemaVersion:1,kind:'fixed-rule-research-snapshot',createdAt,verifiedPreRace:false,
    race:{id:String(race.id),raceDate:raceDateISO(race).replaceAll('-',''),name:race.name??'',postTime:race.postTime??race.post_time},
    field:field.map(h=>({no:Number(h.no),name:h.name??''})),snapshot:{id:snapshot.id,raceId:snapshot.raceId,raceDate:snapshot.raceDate,kind:snapshot.kind,
      observedAt:snapshot.observedAt,retrievedAt:snapshot.retrievedAt,sourcePublishedAt:snapshot.sourcePublishedAt??null,
      timingEvidence:snapshot.timingEvidence??null,availabilityAt:snapshot.availabilityAt??null,odds:snapshot.odds},
    model:{id:INDEX_PROBABILITY_MODEL.id,generatedAt:INDEX_PROBABILITY_MODEL.generatedAt,features:INDEX_PROBABILITY_MODEL.features,coefficients:INDEX_PROBABILITY_MODEL.coefficients},
    ...decision,notes:'単独の検証用ファイル。クラウドの事前受領・予想保存・購入を証明しません。未校正の参考確率です。'}))
}
