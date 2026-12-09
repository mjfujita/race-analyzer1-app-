import {useMemo,useState} from 'react'
import {createPersonalOddsReturn,personalReturnSummary} from './personalOddsReturn.js'
import {formatRaceTime} from './raceTime.js'

const yen=n=>n===null?'算出保留':`${Math.round(n).toLocaleString('ja-JP')}円`
const pct=n=>n===null?'算出保留':`${(n*100).toFixed(2)}%`
const control='rounded-lg border border-slate-300 bg-white px-3 py-2 max-w-full'
const empty={text:'',observed:''}
const noObservations=[]

/** Read-only draft projection, linked to the exact selection above it. Never writes a prediction. */
export default function SelectionReturnPreview({plan,snapshot,observations=noObservations}){
  const [inputs,setInputs]=useState({}),[loaded,setLoaded]=useState({}),[errors,setErrors]=useState({})
  const type=plan?.type??'3連単',input=inputs[type]??empty,prices=loaded[type]
  const error=errors[type]??''
  const setError=message=>setErrors(old=>({...old,[type]:message}))
  const preview=useMemo(()=>{
    if(!plan?.tickets?.length)return {summary:null,reason:null}
    try{
      const now=new Date().toISOString()
      const record=createPersonalOddsReturn({race:plan.race,plan,snapshot:snapshot??plan.snapshot,observations,stakes:plan.tickets.map(()=>100),
        text:prices?.text??'',observedAt:prices?.observedAt??'',readAt:prices?.readAt??now},now,'inline-return-preview')
      return {summary:personalReturnSummary(record),reason:null}
    }catch(problem){return {summary:null,reason:problem.message}}
  },[plan,snapshot,observations,prices])
  const count=plan?.tickets?.length??0,summary=preview.summary
  function update(value){setInputs(old=>({...old,[type]:{...(old[type]??empty),...value}}));setError('')}
  function loadPrices(){
    setError('')
    try{
      const readAt=new Date().toISOString(),observedAt=input.observed?`${input.observed}:00+09:00`:''
      createPersonalOddsReturn({race:plan.race,plan,snapshot:snapshot??plan.snapshot,observations,stakes:plan.tickets.map(()=>100),text:input.text,observedAt,readAt},readAt,'inline-price-check')
      setLoaded(old=>({...old,[type]:{text:input.text,observedAt,readAt}}))
    }catch(problem){setError(problem.message)}
  }
  return <div className="rca-inline-return" role="region" aria-label="選択中の買い目の100円試算">
    <h4>各買い目100円の回収試算</h4>
    <p className="rca-muted">{count}点 × 100円 ＝ <strong>{yen(count*100)}</strong>。選択した着順・グループ・除外馬に合わせて自動で再計算します。</p>
    <dl className="rca-return-metrics"><div><dt>100円ずつの合計投資額</dt><dd>{yen(count*100)}</dd></div><div><dt>的中時の払戻範囲</dt><dd>{summary?.pricesReady?`${yen(summary.minPayout)}〜${yen(summary.maxPayout)}`:'組合せオッズ未取得'}</dd></div><div><dt>的中時の収支範囲</dt><dd>{summary?.pricesReady?`${yen(summary.minPayout-summary.invested)}〜${yen(summary.maxPayout-summary.invested)}`:'算出保留'}</dd></div><div><dt>想定回収率（モデル試算）</dt><dd>{pct(summary?.expectedReturn??null)}</dd></div><div><dt>期待払戻（モデル試算）</dt><dd>{yen(summary?.expectedPayout??null)}</dd></div><div><dt>期待収支（モデル試算）</dt><dd>{yen(summary?.expectedProfit??null)}</dd></div></dl>
    {!count?<p className="rca-muted">着順のグループを選択すると、各100円の試算を表示します。</p>:<>
      <p className="rca-muted">実オッズ取得 {summary?.priced??0}/{count}点 ／ 保存データ参照 {formatRaceTime((snapshot??plan.snapshot)?.retrievedAt)}{prices&&` ／ 手入力観測 ${formatRaceTime(prices.observedAt)} ／ 読込 ${formatRaceTime(prices.readAt)}`}。</p>
      {preview.reason&&<p role="status" className="rca-muted">{preview.reason}</p>}
      {!summary?.pricesReady&&<p className="rca-muted">全買い目の実オッズが揃うまで、払戻・収支・回収率は保留します。単勝オッズからは補完しません。</p>}
      {summary&&!summary.probabilitiesReady&&<p className="rca-muted">全頭の整合する着順確率と参照時点がないため、期待回収率は保留します。</p>}
      <details><summary>この選択の実オッズを入力する</summary><p className="rca-muted">1行に「{type} 1-2{type==='馬単'?'':'-3'} 50.0」の形式で入力してください。選択を変えても、同じ券種の入力済み価格を使えます。</p>
        <label>選択中の実オッズの観測日時（日本時間）<input className={control} type="datetime-local" value={input.observed} onChange={e=>update({observed:e.target.value})}/></label>
        <textarea className={`${control} block w-full my-3`} aria-label="選択中の組合せ実オッズ" rows={4} value={input.text} onChange={e=>update({text:e.target.value})}/>
        <button className="rca-secondary" type="button" onClick={loadPrices}>この実オッズを試算に反映</button>
      </details>
    </>}
    {error&&<p role="alert" className="rca-error">{error}</p>}
    <p className="rca-muted">払戻は元本込み。収支は全買い目の投資額を差し引いた額です。想定回収率は未校正モデルによる参考試算で、実購入・予想の自動保存は行いません。</p>
  </div>
}
