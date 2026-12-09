import {useMemo,useState} from 'react'
import {createOddsComparison,readComparisons,saveComparison,settleComparison,summarizeComparison} from './oddsComparison.js'
import {fixedTicketDecision} from './fixedTicketRule.js'
import {formatRaceTime} from './raceTime.js'
import {downloadJson} from './fileIO.js'

const yen=n=>n===null?'価格待ち':`${Math.round(n).toLocaleString('ja-JP')}円`
const pct=n=>n===null?'価格待ち':`${(n*100).toFixed(2)}%`
const control='rounded-lg border border-slate-300 bg-white px-3 py-2 max-w-full'
function load(user,race){try{return {data:readComparisons(localStorage,user,race),error:''}}catch(e){return {data:{records:[],settlements:[]},error:e.message}}}

export default function OddsSnapshotComparison({userId,race,field,grouping,snapshot,assessment,excluded,loading,observations,selectedTickets,result}){
  const [history,setHistory]=useState(()=>load(userId,race))
  const [record,setRecord]=useState(null),[planId,setPlanId]=useState('base'),[page,setPage]=useState(0)
  const [basis,setBasis]=useState('top3'),[unit,setUnit]=useState('100'),[stress,setStress]=useState('20')
  const [text,setText]=useState(''),[observed,setObserved]=useState(''),[readAt,setReadAt]=useState(null)
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const eligibility=useMemo(()=>fixedTicketDecision({race,field,snapshot,assessment,excluded,loading}),[race,field,snapshot,assessment,excluded,loading])
  const summaries=useMemo(()=>record?record.plans.map(p=>({...p,...summarizeComparison(record,p)})):[],[record])
  const active=summaries.find(p=>p.id===planId)??summaries[0]
  const settlement=useMemo(()=>record?settleComparison(record,result):null,[record,result])
  const saved=record&&history.data.records.some(r=>r.id===record.id)
  const changed=record&&(record.snapshot.id!==snapshot?.id||JSON.stringify(record.membership)!==JSON.stringify(grouping?.membership)||JSON.stringify(record.excluded)!==JSON.stringify(excluded))
  function capture(){
    setError('');setMessage('')
    try{
      if(!unit.trim()||!stress.trim())throw Error('金額と下落率を入力してください。')
      const next=createOddsComparison({race,field,grouping,snapshot,assessment,excluded,loading,observations,selectedTickets,basis,unit:Number(unit),stress:Number(stress),text,
        observedAt:observed?`${observed}:00+09:00`:'',readAt:readAt??new Date().toISOString()})
      setRecord(next);setPlanId('base');setPage(0);setMessage('表示時点のデータで比較を固定しました。次の同期では変わりません。')
    }catch(e){setError(e.message)}
  }
  async function save(withResult=false){
    if(busy||!record)return
    setBusy(true);setError('');setMessage('')
    try{
      const data=await saveComparison(localStorage,userId,race,{record,...(withResult?{settlement:{id:crypto.randomUUID(),recordId:record.id,createdAt:new Date().toISOString(),result}}:{})})
      setHistory({data,error:''});setMessage(withResult?'試算と確定結果の照合を、このブラウザに追記保存しました。':'試算をこのブラウザに保存しました。')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  function exportRecord(){setError('');try{downloadJson(`odds-comparison-${record.race.id}.json`,{...record,savedSettlements:history.data.settlements.filter(s=>s.recordId===record.id),currentResult:result??null,comparison:settlement})}catch(e){setError(e.message)}}
  return <section className="rca-panel rca-odds-comparison" aria-label="読込オッズの収支比較">
    <h2>読込時点のオッズで収支を比較</h2>
    <p className="rca-muted">3連単の基本案、C群以降を2着に最大3点追加する案、同じ点数で入れ替える案を比較します。C群だから高配当になるとは限りません。</p>
    <div className="rca-group-controls">
      <label>基本案<select className={control} value={basis} onChange={e=>setBasis(e.target.value)}><option value="top3">同時確率の上位3点</option><option value="top30">固定ルールの上位30点</option><option value="groups">画面で選択中の3連単グループ</option></select></label>
      <label>試算する1点の金額<input className={control} type="number" min="100" max="100000" step="100" value={unit} onChange={e=>setUnit(e.target.value)}/></label>
      <label>オッズ下落率（%）<input className={control} type="number" min="0" max="80" value={stress} onChange={e=>setStress(e.target.value)}/></label>
    </div>
    <details><summary>組合せの実オッズを読み込む・補う</summary>
      <p className="rca-muted">取得済みの実組合せオッズを参照します。未取得分は1行に「3連単 1-2-3 50.0」の形式で入力し、観測日時を指定してください。単勝オッズ・基準オッズ・確定払戻から代用しません。</p>
      <label>組合せオッズの観測日時（日本時間）<input className={control} type="datetime-local" value={observed} onChange={e=>setObserved(e.target.value)}/></label>
      <textarea className={`${control} block w-full my-3`} aria-label="試算用の3連単実オッズ" rows={4} value={text} onChange={e=>{setText(e.target.value);setReadAt(new Date().toISOString())}}/>
      <p className="rca-muted">入力を読み込んだ時刻：{readAt?formatRaceTime(readAt):'未入力'}。入力時刻が締切後なら過去検証として残します。</p>
    </details>
    <button type="button" className="rca-primary my-3" disabled={loading||eligibility.status!=='ready'||Boolean(history.error)} onClick={capture}>表示中のデータで比較を固定</button>
    {eligibility.status!=='ready'&&<p role="status" className="rca-muted">{eligibility.reason}</p>}
    {history.error&&<p role="alert" className="rca-error">{history.error}</p>}
    {error&&<p role="alert" className="rca-error">{error}</p>}{message&&<p role="status" className="rca-notice">{message}</p>}
    {record&&<>
      <p className="rca-notice"><strong>{record.mode==='research-replay'?'事後比較':'締切前のローカル試算'}</strong> ／ 固定 {formatRaceTime(record.createdAt)} ／ 単勝観測 {formatRaceTime(record.snapshot.observedAt)} ／ 確率参照 {formatRaceTime(record.model.boundary)}</p>
      {changed&&<p className="rca-notice">画面の観測・グループ・除外馬が変わりました。下は固定時の試算を保持しています。更新する場合は再度「比較を固定」を押してください。</p>}
      <p className="rca-muted">下の表示は固定した金額・価格です。上の入力を変更した場合も、再固定するまで変わりません。価格が欠ける案は全体の払戻範囲・期待回収率を保留します。</p>
      <div className="rca-comparison-mobile">{summaries.map(p=><article className="rca-group-card" key={p.id}>
        <button type="button" className="rca-secondary" aria-pressed={active.id===p.id} onClick={()=>{setPlanId(p.id);setPage(0)}}>{p.label}</button>
        <dl><div><dt>点数・費用</dt><dd>{p.tickets.length}点・{yen(p.invested)}</dd></div><div><dt>推定的中確率</dt><dd>{pct(p.probability)}</dd></div><div><dt>実オッズ取得</dt><dd>{p.priced}/{p.tickets.length}点</dd></div><div><dt>期待回収率（試算）</dt><dd>{pct(p.expectedReturn)}</dd></div><div><dt>{record.stress}%下落時</dt><dd>{pct(p.stressExpectedReturn)}</dd></div><div><dt>的中時払戻</dt><dd>{p.complete?`${yen(p.minPayout)}〜${yen(p.maxPayout)}`:'全買い目の価格待ち'}</dd></div></dl>
      </article>)}</div>
      <div className="overflow-x-auto rca-comparison-desktop"><table className="rca-list-table" aria-label="基本案とC群候補の収支比較"><thead><tr><th>案</th><th>点数・費用</th><th>推定的中確率</th><th>価格取得</th><th>的中時払戻の範囲</th><th>期待回収率（試算）</th><th>{record.stress}%下落時</th></tr></thead><tbody>{summaries.map(p=><tr key={p.id}><th scope="row"><button type="button" className="rca-secondary" aria-pressed={active.id===p.id} onClick={()=>{setPlanId(p.id);setPage(0)}}>{p.label}</button></th><td>{p.tickets.length}点<br/>{yen(p.invested)}</td><td>{pct(p.probability)}</td><td>{p.priced}/{p.tickets.length}点</td><td>{p.complete?`${yen(p.minPayout)}〜${yen(p.maxPayout)}`:'全買い目の価格待ち'}</td><td>{pct(p.expectedReturn)}</td><td>{pct(p.stressExpectedReturn)}</td></tr>)}</tbody></table></div>
      <p className="rca-muted">追加案：基本案から費用 {yen(summaries[1].invested-summaries[0].invested)}、推定的中確率 ＋{pct(summaries[1].probability-summaries[0].probability)}。同点数の入替案は購入費用を維持します。候補の順位は同時確率順で、未取得価格を推測して選んでいません。</p>
      <h3 className="mt-4">{active.label}の買い目・的中時収支</h3>
      <p className="rca-muted">一覧は横にスクロールして、払戻・全点費用を引いた収支を確認できます。</p>
      <div className="overflow-x-auto"><table className="rca-list-table" aria-label="固定した買い目ごとの収支"><thead><tr><th>1着 → 2着 → 3着</th><th>同時確率</th><th>読込オッズ・観測</th><th>的中時払戻</th><th>全点費用を引いた収支</th><th>{record.stress}%下落時の収支</th></tr></thead><tbody>{active.tickets.slice(page*30,(page+1)*30).map(t=><tr key={t.numbers.join('-')}><th scope="row">{t.numbers.map((no,i)=>`${no}番（${t.groups[i]}群）`).join(' → ')}{t.added&&<span className="rca-pill">C群候補</span>}</th><td>{pct(t.probability)}</td><td>{t.price?<>{t.price.odds}倍<br/>{formatRaceTime(t.price.observedAt)}<br/><small>取得 {formatRaceTime(t.price.retrievedAt)}・{t.price.source==='manual'?'手入力':'取得済み'}</small></>:'未取得'}</td><td>{yen(t.payout)}</td><td>{yen(t.profit)}</td><td>{yen(t.stressProfit)}</td></tr>)}</tbody></table></div>
      {active.tickets.length>30&&<div className="flex gap-3 my-3"><button type="button" className="rca-secondary" disabled={!page} onClick={()=>setPage(p=>p-1)}>前の30点</button><span>{page+1}/{Math.ceil(active.tickets.length/30)}</span><button type="button" className="rca-secondary" disabled={(page+1)*30>=active.tickets.length} onClick={()=>setPage(p=>p+1)}>次の30点</button></div>}
      <p className="rca-muted">払戻は元本込み。通常の3連単では的中する組合せは1つなので、各行の払戻を合算しません。期待回収率＝各買い目の「モデル確率×想定払戻」の合計÷全点費用。未校正のモデル試算で、実績ではありません。下落率は仮定です。</p>
      <div className="flex flex-wrap gap-3 my-3"><button type="button" className="rca-primary" disabled={busy||saved||Boolean(history.error)} onClick={()=>save()}>{saved?'この試算は保存済み':'試算をこのブラウザに保存'}</button><button type="button" className="rca-secondary" onClick={exportRecord}>試算と照合をJSONに出力</button></div>
      <h3>確定結果との照合</h3><p role="status">{settlement.reason}</p>
      {settlement.status==='resolved'&&<><p>確定着順 {settlement.numbers.join(' → ')} ／ 固定時の分類 {settlement.numbers.map(no=>record.membership[no]).join(' → ')}</p>
        <div className="overflow-x-auto"><table className="rca-list-table" aria-label="読込時試算と確定払戻の比較"><thead><tr><th>案</th><th>的中</th><th>読込時想定払戻</th><th>確定払戻</th><th>費用を引いた収支</th><th>払戻差</th></tr></thead><tbody>{settlement.plans.map(p=><tr key={p.id}><th>{p.label}</th><td>{p.hit?'あり':'なし'}</td><td>{yen(p.readTimePayout)}</td><td>{yen(p.payout)}</td><td>{yen(p.profit)}</td><td>{yen(p.payoutDifference)}</td></tr>)}</tbody></table></div>
        <button type="button" className="rca-secondary my-3" disabled={busy||Boolean(history.error)} onClick={()=>save(true)}>この確定結果の照合を追記保存</button></>}
      {history.data.settlements.filter(s=>s.recordId===record.id).map(s=><details key={s.id}><summary>保存済み照合 {formatRaceTime(s.createdAt)} ／ {s.result.numbers.join(' → ')}</summary><p>{settleComparison(record,s.result).plans.map(p=>`${p.label}：${yen(p.payout)}（収支 ${yen(p.profit)}）`).join(' ／ ')}</p></details>)}
    </>}
    <details className="mt-4"><summary>このブラウザの試算履歴（{history.data.records.length}件）</summary>{history.data.records.length?history.data.records.slice().reverse().map(r=><p key={r.id}><button type="button" className="rca-secondary my-2" onClick={()=>{setRecord(r);setPlanId('base');setPage(0);setError('');setMessage('保存時の試算を表示しています。')}}>{formatRaceTime(r.createdAt)} ／ 基本{r.plans[0].tickets.length}点・{yen(r.plans[0].tickets.length*r.unit)}</button></p>):<p>保存した試算はありません。</p>}</details>
    <p className="rca-muted">保存先はログイン中の本人・開催日・レース別のこのブラウザです。クラウド同期・「私の予想」への登録・実購入は行いません。JSONで記録を出力できます。保存だけでは事前予想や購入の証明になりません。</p>
  </section>
}
