import {createOutcomeModel} from '../../src/portfolio.js'
import {FIXED_TICKET_RULE} from '../../src/fixedTicketRule.js'
export function comparisonInput(){
  const field=Array.from({length:5},(_,i)=>({no:i+1,name:`架空馬${i+1}`,probability:.2}))
  const {outcomes}=createOutcomeModel(field)
  const rows=field.map(h=>{const p={win:0,second:0,third:0,top3:0};for(const o of outcomes)for(let i=0;i<3;i++)if(o.order[i]===h.no){p[['win','second','third'][i]]+=o.probability;p.top3+=o.probability}return {no:h.no,probabilities:p}})
  return {race:{id:'PRICE261212',raceDate:'20261212',postTime:'1540'},field,
    grouping:{membership:{1:'A',2:'B',3:'C',4:'D',5:'E'}},excluded:[],
    snapshot:{id:'s1',kind:'observed',raceId:'PRICE261212',raceDate:'20261212',observedAt:'2026-12-12T06:20:00Z',retrievedAt:'2026-12-12T06:21:00Z',sourcePublishedAt:'2026-12-12T06:20:00Z',odds:Object.fromEntries(field.map(h=>[h.no,5]))},
    readAt:'2026-12-12T06:25:00Z',observedAt:'2026-12-12T06:20:00Z',
    assessment:{boundary:'2026-12-12T06:21:00Z',rows,outcomes,indexModel:{active:true,id:FIXED_TICKET_RULE.modelId,retrospective:false}}}
}
export const createdAt='2026-12-12T06:25:00Z'
