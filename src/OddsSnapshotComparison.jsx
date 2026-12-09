import {useMemo,useState} from 'react'
import {readComparisons} from './oddsComparison.js'
import {createPersonalOddsReturn,personalReturnSummary,readPersonalReturns,savePersonalReturn,settlePersonalReturn} from './personalOddsReturn.js'
import {formatRaceTime,raceDateISO} from './raceTime.js'
import {downloadJson} from './fileIO.js'

const yen=n=>n===null?'未取得':`${Math.round(n).toLocaleString('ja-JP')}円`
const pct=n=>n===null?'算出保留':`${(n*100).toFixed(2)}%`
const control='rounded-lg border border-slate-300 bg-white px-3 py-2 max-w-full'
const pattern=plan=>(plan.slots??[]).slice(0,plan.type==='馬単'?2:3).map(s=>s.join('・')+'群').join(plan.type==='3連複'?' − ':' → ')
function load(user,race){try{return {data:readPersonalReturns(localStorage,user,race),error:''}}catch(e){return {data:{records:[],settlements:[]},error:e.message}}}
function legacy(user,race){try{return {data:readComparisons(localStorage,user,race),error:''}}catch(e){return {data:null,error:e.message}}}

export default function OddsSnapshotComparison({userId,race,predictions=[],draft=null,snapshot,loading=false,observations=[],result,onOpenPersonal}){
  const [history,setHistory]=useState(()=>load(userId,race)),[previous]=useState(()=>legacy(userId,race))
  const [record,setRecord]=useState(null),[page,setPage]=useState(0),[choice,setChoice]=useState('')
  const [stress,setStress]=useState('20'),[text,setText]=useState(''),[observed,setObserved]=useState(''),[readAt,setReadAt]=useState(null)
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false)
  const available=predictions.filter(p=>p.race.id===String(race.id)&&raceDateISO(p.race)===raceDateISO(race))
  const selected=choice||(draft?'current':available.at(-1)?.id??'')
  const plan=selected==='current'?draft:available.find(p=>p.id===selected)??null
  const summary=useMemo(()=>record?personalReturnSummary(record):null,[record])
  const settlement=useMemo(()=>record?settlePersonalReturn(record,result):null,[record,result])
  const saved=record&&history.data.records.some(r=>r.id===record.id)
  const changed=record&&(plan?.id!==record.source.id||JSON.stringify(plan?.tickets?.map(t=>t.numbers))!==JSON.stringify(record.tickets.map(t=>t.numbers))||record.pricingSnapshot?.id!==snapshot?.id)
  function capture(){
    setError('');setMessage('')
    try{
      if(!plan)throw Error('「私の予想」を保存するか、画面で着順のグループを選択してください。')
      if(!stress.trim())throw Error('下落率を入力してください。')
      const next=createPersonalOddsReturn({race,plan,snapshot,observations,stakes:plan.tickets.map(()=>100),stress:Number(stress),text,
        observedAt:observed?`${observed}:00+09:00`:'',readAt:readAt??new Date().toISOString()})
      setRecord(next);setPage(0);setMessage('選択した予想の着順・買い目を、1点100円の試算として固定しました。')
    }catch(e){setError(e.message)}
  }
  async function save(withResult=false){
    if(busy||!record)return
    setBusy(true);setError('');setMessage('')
    try{
      const data=await savePersonalReturn(localStorage,userId,race,{record,...(withResult?{settlement:{id:crypto.randomUUID(),recordId:record.id,createdAt:new Date().toISOString(),result}}:{})})
      setHistory({data,error:''});setMessage(withResult?'試算と確定結果の照合を、このブラウザに追記保存しました。':'試算をこのブラウザに保存しました。')
    }catch(e){setError(e.message)}finally{setBusy(false)}
  }
  function exportRecord(){setError('');try{downloadJson(`personal-return-${record.race.id}.json`,{...record,savedSettlements:history.data.settlements.filter(s=>s.recordId===record.id),currentResult:result??null,comparison:settlement})}catch(e){setError(e.message)}}
  return <section className="rca-panel rca-odds-comparison" aria-label="読込オッズの収支比較">
    <h2>読込時点のオッズで収支を比較</h2>
    <p className="rca-muted">ご自身が指定した着順・買い目に、1点100円ずつ投じた場合を試算します。10点なら合計1,000円です。</p>
    <div className="rca-group-controls"><label>試算する予想<select className={control} value={selected} onChange={e=>setChoice(e.target.value)}><option value="">予想を選択してください</option>{draft&&<option value="current">画面で選択中の着順・買い目（未保存）</option>}{available.slice().reverse().map(p=><option key={p.id} value={p.id}>{formatRaceTime(p.createdAt)} ／ {p.type} ／ {pattern(p)} ／ {p.tickets.length}点</option>)}</select></label></div>
    {plan?<div className="rca-notice" aria-label="試算対象の私の予想"><strong>{plan.type} ／ {pattern(plan)}</strong><p>{plan.tickets.length}点 × 100円 ＝ 合計{yen(plan.tickets.length*100)}</p><p className="rca-muted">{selected==='current'?'画面で選択中の未保存の予想です。':`予想保存 ${formatRaceTime(plan.createdAt)}。保存時の分類・除外馬・確率で計算します。`}{plan.type==='3連複'&&'3連複は着順を問わない組合せです。'}</p></div>:<p role="status" className="rca-muted">{loading?'保存した予想を読み込み中です。':'試算する予想がありません。「私の予想」を保存するか、上のカードで着順のグループを選択してください。'}</p>}
    {onOpenPersonal&&<button type="button" className="rca-secondary my-3" onClick={onOpenPersonal}>私の予想を確認・設定する</button>}
    <details><summary>組合せの実オッズを読み込む・補う</summary>
      <p className="rca-muted">選択した券種の実オッズを、1行に「{plan?.type??'3連単'} 1-2{plan?.type==='馬単'?'':'-3'} 50.0」の形式で入力し、観測日時を指定してください。未取得価格を単勝オッズや確定払戻から補完しません。</p>
      <label>組合せオッズの観測日時（日本時間）<input className={control} type="datetime-local" value={observed} onChange={e=>setObserved(e.target.value)}/></label>
      <textarea className={`${control} block w-full my-3`} aria-label="試算用の組合せ実オッズ" rows={4} value={text} onChange={e=>{setText(e.target.value);setReadAt(new Date().toISOString())}}/>
      <label>オッズ下落率（%）<input className={control} type="number" min="0" max="80" value={stress} onChange={e=>setStress(e.target.value)}/></label>
      <p className="rca-muted">入力を読み込んだ時刻：{readAt?formatRaceTime(readAt):'未入力'}。締切後に入力した価格は過去検証として残します。</p>
    </details>
    <button type="button" className="rca-primary my-3" disabled={!plan||loading||Boolean(history.error)} onClick={capture}>私の予想を100円ずつで試算</button>
    {history.error&&<p role="alert" className="rca-error">{history.error}</p>}{error&&<p role="alert" className="rca-error">{error}</p>}{message&&<p role="status" className="rca-notice">{message}</p>}
    {record&&<>
      <p className="rca-notice"><strong>{record.mode==='research-replay'?'事後比較':'締切前のローカル試算'}</strong> ／ 固定 {formatRaceTime(record.createdAt)} ／ 予想 {formatRaceTime(record.source.createdAt)} ／ 確率参照 {record.source.probabilities?.asOf?formatRaceTime(record.source.probabilities.asOf):'未記録'}</p>
      {changed&&<p className="rca-notice">対象の予想または観測が変わりました。下は固定時の試算を保持しています。更新する場合は再度試算してください。</p>}
      <dl className="rca-return-metrics" aria-label="私の予想の100円試算"><div><dt>点数・合計投資額</dt><dd>{record.tickets.length}点・{yen(summary.invested)}</dd></div><div><dt>推定的中確率</dt><dd>{pct(summary.probability)}</dd></div><div><dt>実オッズ取得</dt><dd>{summary.priced}/{record.tickets.length}点</dd></div><div><dt>想定回収率（モデル試算）</dt><dd>{pct(summary.expectedReturn)}</dd></div><div><dt>期待払戻・期待収支（モデル試算）</dt><dd>{yen(summary.expectedPayout)} ／ {yen(summary.expectedProfit)}</dd></div><div><dt>{record.stress}%下落時の想定回収率</dt><dd>{pct(summary.stressExpectedReturn)}</dd></div></dl>
      {!summary.probabilitiesReady&&<p role="status" className="rca-notice">予想に全頭の整合する着順確率・参照時点が保存されていないため、的中確率と期待回収率は保留します。現在のモデルで保存済みの予想を書き換えません。</p>}
      {!summary.pricesReady&&<p role="status" className="rca-notice">全買い目の実オッズが揃うまで、想定回収率・期待払戻は保留します。</p>}
      <h3 className="mt-4">指定した着順・買い目と、的中した場合の回収</h3>
      <p className="rca-muted">各行の回収率は、その買い目の払戻÷全買い目の投資額です。払戻は元本込みで、各行の払戻を合算しません。一覧は横にスクロールできます。</p>
      <div className="overflow-x-auto"><table className="rca-list-table" aria-label="私の予想の買い目別100円試算"><thead><tr><th>{record.type==='3連複'?'組合せ（着順不問）':record.type==='馬単'?'1着 → 2着':'1着 → 2着 → 3着'}</th><th>投資額</th><th>同時確率</th><th>読込オッズ・観測</th><th>的中時払戻</th><th>全点費用を引いた収支</th><th>的中時の回収率</th><th>{record.stress}%下落時の収支</th></tr></thead><tbody>{summary.tickets.slice(page*30,(page+1)*30).map(t=><tr key={t.key}><th scope="row">{t.numbers.map((no,i)=>`${no}番（${t.groups[i]}群）`).join(record.type==='3連複'?' − ':' → ')}</th><td>{yen(t.stake)}</td><td>{pct(t.probability)}</td><td>{t.price?<>{t.price.odds}倍<br/>{formatRaceTime(t.price.observedAt)}<br/><small>取得 {formatRaceTime(t.price.retrievedAt)}・{t.price.source==='manual'?'手入力':'取得済み'}</small></>:'未取得'}</td><td>{yen(t.payout)}</td><td>{yen(t.profit)}</td><td>{pct(t.conditionalReturn)}</td><td>{yen(t.stressProfit)}</td></tr>)}</tbody></table></div>
      {record.tickets.length>30&&<div className="flex gap-3 my-3"><button type="button" className="rca-secondary" disabled={!page} onClick={()=>setPage(p=>p-1)}>前の30点</button><span>{page+1}/{Math.ceil(record.tickets.length/30)}</span><button type="button" className="rca-secondary" disabled={(page+1)*30>=record.tickets.length} onClick={()=>setPage(p=>p+1)}>次の30点</button></div>}
      <p className="rca-muted">想定回収率＝各買い目の「保存した確率×想定払戻」の合計÷全点費用。未校正のモデル試算で、実績ではありません。下落率は仮定です。</p>
      <div className="flex flex-wrap gap-3 my-3"><button type="button" className="rca-primary" disabled={busy||saved||Boolean(history.error)} onClick={()=>save()}>{saved?'この試算は保存済み':'試算をこのブラウザに保存'}</button><button type="button" className="rca-secondary" onClick={exportRecord}>試算と照合をJSONに出力</button></div>
      <h3>確定結果との照合</h3><p role="status">{settlement.reason}</p>
      {settlement.status==='resolved'&&<><p>確定着順 {settlement.numbers.join(' → ')} ／ 固定時の分類 {settlement.numbers.map(no=>record.membership[no]).join(' → ')}</p><p>{settlement.hit?'的中あり':'的中なし'} ／ 確定払戻 {yen(settlement.payout)} ／ 収支 {yen(settlement.profit)} ／ 回収率 {pct(settlement.returnRate)} ／ 読込時の想定払戻との差 {yen(settlement.payoutDifference)}</p><button type="button" className="rca-secondary my-3" disabled={busy||Boolean(history.error)} onClick={()=>save(true)}>この確定結果の照合を追記保存</button></>}
      {history.data.settlements.filter(s=>s.recordId===record.id).map(s=><details key={s.id}><summary>保存済み照合 {formatRaceTime(s.createdAt)} ／ {s.result.numbers.join(' → ')}</summary><p>確定払戻 {yen(settlePersonalReturn(record,s.result).payout)} ／ 収支 {yen(settlePersonalReturn(record,s.result).profit)}</p></details>)}
    </>}
    <details className="mt-4"><summary>このブラウザの試算履歴（{history.data.records.length}件）</summary>{history.data.records.length?history.data.records.slice().reverse().map(r=><p key={r.id}><button type="button" className="rca-secondary my-2" onClick={()=>{setRecord(r);setPage(0);setError('');setMessage('保存時の試算を表示しています。')}}>{formatRaceTime(r.createdAt)} ／ {r.type}・{r.tickets.length}点・{yen(r.tickets.reduce((s,t)=>s+t.stake,0))}</button></p>):<p>保存した試算はありません。</p>}</details>
    {previous.error&&<p role="alert" className="rca-muted">旧形式の試算履歴：{previous.error}</p>}
    {previous.data?.records.length>0&&<button type="button" className="rca-secondary my-3" onClick={()=>downloadJson(`previous-odds-comparisons-${race.id}.json`,previous.data)}>以前の自動案の試算履歴をJSONに出力（{previous.data.records.length}件）</button>}
    <p className="rca-muted">試算履歴は本人・開催日・レース別にこのブラウザへ保存します。クラウド同期・予想の変更・実購入は行いません。JSON出力に対応しています。</p>
  </section>
}
