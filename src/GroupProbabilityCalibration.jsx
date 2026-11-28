import {useState} from 'react'
const pct=p=>Number.isFinite(p)?`${(p*100).toFixed(1)}%`:'—'
const gap=p=>Number.isFinite(p)?`${p>0?'+':''}${(p*100).toFixed(1)}pt`:'—'
export default function GroupProbabilityCalibration({calibration}){
  const [position,setPosition]=useState(1)
  const stats=calibration.positions.find(p=>p.position===position)
  return <section className="rca-tendency-section" aria-label="表示した確率と実績の一致度"><h3>表示した確率と実績の一致度</h3>
    <p>発走前の保存・クラウド受付を確認できた {calibration.raceCount}レース</p>
    <label>比較する着順<select aria-label="確率の実績比較の着順" className="rounded-lg border border-slate-300 bg-white px-3 py-2 ml-2" value={position} onChange={e=>setPosition(Number(e.target.value))}>{[1,2,3].map(i=><option key={i} value={i}>{i}着</option>)}</select></label>
    {!stats.count?<p className="rca-muted">比較できる事前確率がまだありません。事後登録や取得時点不明の記録で補いません。</p>:<><p>群の予測 {stats.count}件 · 丸め前の確率を20ポイント幅で集計</p>
      <div className="overflow-x-auto"><table className="rca-list-table rca-calibration-table" aria-label={`${position}着確率と実績率の比較`}><thead><tr><th>予測の範囲</th><th>予測件数</th><th>予測平均</th><th>実績率</th><th>差</th></tr></thead><tbody>{stats.bins.map(b=><tr key={b.lower}><th scope="row" aria-label={`${Math.round(b.lower*100)}〜${Math.round(b.upper*100)}%${b.upper===1?'以下':'未満'}`}><span className="rca-calibration-range">{Math.round(b.lower*100)}〜{Math.round(b.upper*100)}%</span><small className="block">{b.upper===1?'以下':'未満'}</small></th><td>{b.count}件<small className="block">{b.raceCount}レース</small></td><td>{pct(b.average)}</td><td>{pct(b.observed)}<small className="block">{b.actual}／{b.count}件</small></td><td>{gap(b.gap)}</td></tr>)}</tbody></table></div></>}
    <p className="rca-muted">同じ予測範囲の平均確率と、実際にその着順に入った割合を比べます。1レースから複数の群を数えるため、予測件数は独立したレース数ではありません。少数の結果で精度や次の確率を断定せず、この集計で予測モデルを自動補正しません。</p>
  </section>
}
