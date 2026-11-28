import {summarizeGroupProbabilities} from './groupProbabilities.js'
import {selectionProbabilities} from './groupSelectionReview.js'

// Both sides use exactly the same current protected horse model and observation.
// A disappearing label means an empty selection, never a silent replacement group.
export function compareGroupAdjustment({before,grouping,assessment,excluded=[],slots,type}){
  const summary=(groups,omit)=>summarizeGroupProbabilities(groups,assessment,omit)
  const old=summary(before.grouping,before.excluded),current=summary(grouping,excluded)
  const ready=[...summary(before.grouping,[]),...summary(grouping,[])].every(g=>g.status==='ready')
  const byNo=new Map((assessment?.rows??[]).map(h=>[h.no,h]))
  const labels=[...new Set([...before.grouping.groups,...grouping.groups].map(g=>g.label))].sort()
  const groups=labels.map(label=>{
    const prior=before.grouping.groups.find(g=>g.label===label)?.horses.filter(h=>!before.excluded.includes(h.no))??[]
    const next=grouping.groups.find(g=>g.label===label)?.horses.filter(h=>!excluded.includes(h.no))??[]
    const oldWin=ready?(prior.length?old.find(g=>g.label===label).win:0):null
    const newWin=ready?(next.length?current.find(g=>g.label===label).win:0):null
    const enrich=h=>({no:h.no,name:h.name,win:ready?byNo.get(h.no).probabilities.win:null})
    return {label,beforeCount:prior.length,afterCount:next.length,beforeWin:oldWin,afterWin:newWin,
      deltaWin:ready?newWin-oldWin:null,added:next.filter(h=>!prior.some(p=>p.no===h.no)).map(enrich),removed:prior.filter(h=>!next.some(p=>p.no===h.no)).map(enrich)}
  })
  const selection=(g,s,omit,t)=>{
    const filtered=s.map(slot=>slot.filter(label=>g.groups.some(group=>group.label===label)))
    return {slots:filtered,type:t,...selectionProbabilities({grouping:g,assessment,slots:filtered,type:t,excluded:omit})}
  }
  const previous=selection(before.grouping,before.slots,before.excluded,before.type)
  const after=selection(grouping,slots,excluded,type)
  return {groups,before:previous,after,deltaPoints:after.pointCount-previous.pointCount}
}
