import {useMemo} from 'react'
import {selectionProbabilities} from './groupSelectionReview.js'
const pct=n=>`${(n*100).toFixed(1)}%`

export default function GroupSelectionProbability({grouping,assessment,slots,type,excluded,children}){
  const summary=useMemo(()=>selectionProbabilities({grouping,assessment,slots,type,excluded}),[grouping,assessment,slots,type,excluded])
  return <section className="rca-selection-probability" aria-label="選択した組み合わせの見込み" aria-live="polite"><h3>選択した組み合わせの見込み</h3>
    <p><strong>{summary.pointCount}点</strong> · {type} · 同じ馬・買い目の重複を除外</p>
    {summary.status==='empty'?<p className="rca-muted">グループを選ぶと、買い目全体の確率を表示します。</p>:summary.status==='held'?<p className="rca-muted">全頭の着順確率が揃うまで、組み合わせの確率は保留します。買い目は登録できます。</p>:<>
      <dl className="rca-group-probability-metrics"><div><dt>買い目全体の推定的中確率</dt><dd>{pct(summary.hit)}</dd></div><div><dt>候補が上位{summary.positions}頭を含む確率</dt><dd>{pct(summary.candidateCoverage)}</dd></div>{!summary.unordered&&<div><dt>1着の選択グループが勝つ確率</dt><dd>{pct(summary.winner)}</dd></div>}</dl>
      <p className="rca-muted">同じACEの着順モデルで買い目を集計。群ごとの確率の掛け算ではありません。候補に含む確率は順番・列の指定を問わない値です。未校正の確率試算で、上の値は回収率ではありません。</p>
    </>}
    {children}
  </section>
}
