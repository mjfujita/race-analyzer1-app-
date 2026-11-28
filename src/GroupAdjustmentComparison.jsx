import {useMemo} from 'react'
import {compareGroupAdjustment} from './groupAdjustment.js'
const pct=p=>Number.isFinite(p)?`${(p*100).toFixed(1)}%`:'保留'
const signed=n=>`${n>0?'+':''}${n}`
const points=n=>{const value=Math.round(n*1000)/10;return `${signed(value)}pt`}
const pattern=p=>p.slots.slice(0,p.type==='馬単'?2:3).map(slot=>slot.join('・')||'未選択').join(p.type==='3連複'?' − ':' → ')
export default function GroupAdjustmentComparison({before,grouping,assessment,excluded,slots,type,onReset,onClose}){
  const comparison=useMemo(()=>compareGroupAdjustment({before,grouping,assessment,excluded,slots,type}),[before,grouping,assessment,excluded,slots,type])
  return <section className="rca-adjustment-comparison" aria-label="グループ変更前後の比較"><h3>グループ変更前後の比較</h3>
    <p className="rca-muted">最初の編集前を基準に、同じ観測・各馬の確率で比較しています。群の文字が同じでも所属馬は変わるため、追加・除外した馬も確認してください。</p>
    <div className="rca-adjustment-selections">{[['変更前',comparison.before],['変更後',comparison.after]].map(([label,p])=><div key={label}><h4>{label} · {p.type}</h4><p>{pattern(p)}</p><p><strong>{p.pointCount}点</strong> · 推定的中 {p.status==='ready'?pct(p.hit):p.status==='empty'?'未選択':'保留'}</p></div>)}</div>
    <p aria-live="polite">買い目点数の差：{signed(comparison.deltaPoints)}点</p>
    <p className="rca-muted">編集で予想の選択が解除された場合は、変更前の群の選択を当てはめて比較します。存在しなくなった群は未選択です。比較内容を予想へ自動登録しません。</p>
    <div className="overflow-x-auto"><table className="rca-list-table rca-adjustment-table" aria-label="グループの頭数と勝率の変化"><thead><tr><th>群</th><th>頭数・1着確率</th><th>追加・除外した馬の勝率</th></tr></thead><tbody>{comparison.groups.map(g=><tr key={g.label}><th scope="row">{g.label}群</th><td><p>{g.beforeCount}頭 → {g.afterCount}頭</p><p>{pct(g.beforeWin)} → {pct(g.afterWin)}</p>{g.deltaWin!==null&&<strong>{points(g.deltaWin)}</strong>}</td><td>{!g.added.length&&!g.removed.length?'所属変更なし':<>{g.added.map(h=><small className="block" key={`add-${h.no}`}>追加 {h.no} {h.name}：{pct(h.win)}</small>)}{g.removed.map(h=><small className="block" key={`remove-${h.no}`}>除外 {h.no} {h.name}：{pct(h.win)}</small>)}</>}</td></tr>)}</tbody></table></div>
    <div className="flex flex-wrap gap-3 mt-3"><button type="button" className="rca-secondary" onClick={onReset}>現在を変更前として記録</button><button type="button" className="rca-secondary" onClick={onClose}>比較を閉じる</button></div>
  </section>
}
