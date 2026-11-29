import {groupTendencyMetrics} from './groupTendencyMetrics.js'
const percent=p=>`${(p*100).toFixed(1)}%`
function Combinations({title,rows,total}){
  return <section className="rca-combination-panel"><h4>{title}</h4>{!rows.length?<p className="rca-muted">集計できる結果を待っています。</p>:<><ol>{rows.slice(0,5).map(row=><li key={row.pattern}><strong>{row.pattern}</strong><span>{row.count}／{total}レース（{percent(row.rate)}）</span></li>)}</ol>{rows.length>5&&<details><summary>残り{rows.length-5}パターンを見る</summary><ol>{rows.slice(5).map(row=><li key={row.pattern}><strong>{row.pattern}</strong><span>{row.count}／{total}レース（{percent(row.rate)}）</span></li>)}</ol></details>}</>}</section>
}
export default function GroupTendencyMetrics({rows,loading}){
  const stats=groupTendencyMetrics(rows)
  return <>
    <h3>よく出たグループの組み合わせ</h3><div className="rca-combination-grid"><Combinations title="1・2着の組み合わせ（着順あり）" rows={stats.pairs} total={stats.count}/><Combinations title="1〜3着の組み合わせ（着順あり）" rows={stats.triples} total={stats.count}/></div>
    <h3>グループ別の着順回数・実績率</h3>
    <table className="rca-list-table rca-tendency-summary" aria-label="全レースのグループ別着順回数"><thead><tr><th>群</th><th>平均頭数</th><th>1着</th><th>2着</th><th>3着</th></tr></thead><tbody>{stats.groups.map(g=><tr key={g.label}><th scope="row">{g.label}群</th><td data-label="平均頭数"><strong>{g.averageHeads.toFixed(1)}頭</strong><small className="block">存在 {g.present}／{stats.count}レース</small><small className="block">平均占有 {percent(g.averageShare)}</small></td>{g.counts.map((n,i)=><td key={i} data-label={`${i+1}着`}><strong>{n}回</strong><small className="block">{percent(g.rates[i])}</small></td>)}</tr>)}</tbody></table>
    {!stats.count&&<p className="rca-muted">{loading?'結果と分類を読み込み中です。':'集計できる結果はまだありません。予想の登録は不要です。'}</p>}
    <p className="rca-muted">実績率は集計{stats.count}レースが分母です。平均頭数・占有率は、その群が存在するレースで計算します。</p>
  </>
}
