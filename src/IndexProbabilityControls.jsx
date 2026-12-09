const round=n=>Number.isFinite(n)?n.toFixed(3):'—'
export default function IndexProbabilityControls({info,mode,onModeChange,onPreviewChange}){
  if(!info)return null
  const validation=info.validation?.holdout
  return <section className="rca-panel rca-index-probabilities" aria-label="指数を反映した着順確率">
    <h2>着順確率に使う評価</h2>
    <label className="rca-index-model-choice">表示する確率モデル<select className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm max-w-full" value={mode} onChange={e=>onModeChange(e.target.value)}><option value="indices">検証指数モデル</option><option value="existing">従来モデル</option></select></label>
    <p className={info.retrospective?'rca-notice':'rca-muted'} role="status">{info.active?'検証指数モデルを表示中。':''}{info.reason}</p>
    {info.previewAvailable&&<button type="button" className="rca-secondary" onClick={()=>onPreviewChange(true)}>現在の指数モデルで事後比較する</button>}
    {info.retrospective&&<><p className="rca-muted">下のグループ・各馬・買い目全体の確率を同じモデルで比較しています。比較中はグループ登録・予想の保存へ進めません。</p><button type="button" className="rca-secondary" onClick={()=>onPreviewChange(false)}>事前時点の表示に戻す</button></>}
    {info.active&&<p className="rca-muted">反映する指数：{info.labels.join('・')}。同じ材料を単純に足さず、過去レースから一緒に学習した重みを使います。未校正の参考確率です。</p>}
    <details><summary>検証した範囲と確率の意味</summary><p className="rca-muted">過去{info.sampleSize.toLocaleString('ja-JP')}レースを日付で学習・調整・検証に分割。12月5・6日の結果で重みは決めていません。1〜3着は同じ強さの重みから残った馬を順に選ぶモデルで、2着向き・3着向きの能力を別々に学習したものではありません。</p>
      {validation&&<p className="rca-muted">調整に使わなかった{validation.candidate.races}レースで、1〜3着全体の予測誤差 {round(validation.baseline.jointLogLoss)} → {round(validation.candidate.jointLogLoss)}（小さい方が良い／比較基準はIDM単独・温度8）。2着の確率誤差はわずかに悪化しており、全着順で改善したわけではありません。当時の入力取得時刻・一部の欠測は未確認です。実際の的中・収益性を保証する検証ではありません。</p>}
      <p className="rca-muted">7指数が全頭分揃わない場合は従来モデルへ戻します。モデル作成前のレースを現在のモデルで見る場合は事後比較です。登録済み・保存済みの確率は再計算して書き換えません。</p>
    </details>
  </section>
}
