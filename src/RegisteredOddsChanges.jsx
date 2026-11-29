import {groupOdds} from './groupAnalysis.js'
import {formatRaceTime} from './raceTime.js'
export default function RegisteredOddsChanges({registration,snapshot}){
  if(!registration||!snapshot)return null
  let before,after
  try{before=groupOdds(registration.field,registration.snapshot.odds,registration.grouping.threshold);after=groupOdds(registration.field,snapshot.odds,registration.grouping.threshold)}catch{return null}
  if(!before.complete||!after.complete)return <p className="rca-notice">最新オッズが全頭揃うまで人気順の比較を保留します。登録した所属は保持しています。</p>
  const oldRows=before.groups.flatMap(g=>g.horses),newRows=after.groups.flatMap(g=>g.horses)
  const rows=newRows.map((h,i)=>({...h,rank:i+1,oldRank:oldRows.findIndex(r=>r.no===h.no)+1,oldOdds:registration.snapshot.odds[h.no]}))
  const changed=rows.filter(h=>h.rank!==h.oldRank).length
  return <details className="rca-odds-changes"><summary>登録時との比較：人気順の変更 {changed}頭</summary><p>所属は登録したまま固定しています。最新の自動分類は比較用です。</p><p className="rca-muted">最新観測：{formatRaceTime(snapshot.observedAt)}</p><div className="overflow-x-auto"><table className="rca-list-table" aria-label="登録時と最新オッズの比較"><thead><tr><th>馬番・馬名</th><th>人気順</th><th>単勝</th><th>登録群 → 最新の自動群</th></tr></thead><tbody>{rows.map(h=><tr key={h.no}><th>{h.no} {h.name}</th><td>{h.oldRank} → {h.rank}</td><td>{h.oldOdds} → {h.odds}倍</td><td>{registration.grouping.membership[h.no]} → {after.membership[h.no]}</td></tr>)}</tbody></table></div></details>
}
