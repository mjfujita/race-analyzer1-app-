import {resultPayoutRows} from './raceResultDetails.js'
const yen=n=>`${n.toLocaleString('ja-JP')}円`
const selection=p=>p.numbers.join(['馬単','3連単'].includes(p.type)?'→':'−')
export default function RaceResultPayouts({row}){
  const types=resultPayoutRows(row.details,row.result)
  return <div className="rca-race-payouts">
    {row.result?.status==='held'&&<p className="rca-error">着順・払戻の照合を保留しています。</p>}
    <details className="rca-payout-disclosure"><summary>確定払戻／100円</summary>
    <dl>{types.map(({type,rows})=><div key={type}><dt>{type}</dt><dd>{rows.length?rows.map(p=><div className={p.conflict?'rca-error':''} key={`${p.key}:${p.per100}`}><span>{selection(p)}</span> <strong>{yen(p.per100)}</strong>{p.popularity&&<small> {p.popularity}人気</small>}{p.conflict&&<small> 金額が不一致・要確認</small>}</div>):<span className="rca-muted">未取得</span>}</dd></div>)}</dl>
    {row.details?.horses?.length>0&&<details><summary>取得済みの全着順・単勝を見る</summary><ul>{row.details.horses.map(h=><li key={h.no}>{h.cancelled?'取消':h.rank?`${h.rank}着`:'着順未取得'} · {h.no}番 {h.name}{h.winOdds!=null?` · 単勝${h.winOdds.toFixed(1)}倍`:''}{h.popularity?` · ${h.popularity}人気`:''}</li>)}</ul></details>}
    </details>
  </div>
}
