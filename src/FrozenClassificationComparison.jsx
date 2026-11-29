import {useMemo} from 'react'
import {classificationComparison} from './groupSelectionReview.js'
const pct=p=>typeof p==='number'?`${(p*100).toFixed(1)}%`:'保留'

export default function FrozenClassificationComparison({plan,result}){
  const comparisons=useMemo(()=>classificationComparison(plan,result),[plan,result])
  return <details className="rca-classification-comparison"><summary>保存した分類と自動分類を比較</summary>
    <p className="rca-muted">保存時の同じオッズ・区切り倍率・各馬の確率を使います。後から取得した情報やモデルで再予測しません。群の所属が違うため、同じA・Bという文字だけで優劣は判断できません。</p>
    {comparisons.map(c=><section key={c.label}><h3>{c.label}</h3><p>結果：{c.pattern??'未照合'}</p><div className="overflow-x-auto"><table className="rca-list-table" aria-label={c.label}><thead><tr><th>群・馬番</th><th>1着</th><th>2着</th><th>3着</th></tr></thead><tbody>{c.grouping.groups.map(g=>{const p=c.groups.find(p=>p.label===g.label);return <tr key={g.label}><th scope="row">{g.label} · {g.horses.map(h=>h.no).join('・')}</th>{['win','second','third'].map(k=><td key={k}>{pct(p?.[k])}</td>)}</tr>})}</tbody></table></div></section>)}
  </details>
}
