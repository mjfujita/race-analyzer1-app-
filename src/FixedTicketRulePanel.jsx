import {useEffect,useMemo,useState} from 'react'
import {createFixedTicketRecord,fixedTicketDecision} from './fixedTicketRule.js'
import {decisionCutoff,formatRaceTime} from './raceTime.js'
import {downloadJson} from './fileIO.js'

const pct=n=>`${(n*100).toFixed(2)}%`
export default function FixedTicketRulePanel({race,field,grouping,snapshot,assessment,excluded=[],loading=false}){
  const [now,setNow]=useState(()=>Date.now()),[error,setError]=useState('')
  const cutoff=decisionCutoff(race)
  useEffect(()=>{
    setNow(Date.now())
    const delay=Date.parse(cutoff)-Date.now()+1
    if(delay>0&&delay<2147483647){const timer=setTimeout(()=>setNow(Date.now()),delay);return()=>clearTimeout(timer)}
  },[cutoff,snapshot,assessment])
  const input=useMemo(()=>({race,field,snapshot,assessment,excluded,loading}),[race,field,snapshot,assessment,excluded,loading])
  const decision=useMemo(()=>fixedTicketDecision({...input,now}),[input,now])
  const byNo=new Map(field.map(h=>[Number(h.no),h]))
  const ready=decision.status==='ready',replay=decision.mode==='research-replay'
  const label=ready?(decision.decision==='candidate'?'検証候補':'見送り'):'判定保留'
  const totalLabel=ready&&decision.decision==='skip'&&decision.probability>=.49995?'50%未満':pct(decision.probability??0)
  function exportRecord(){
    setError('')
    try{downloadJson(`fixed-rule-${race.id}.json`,createFixedTicketRecord(input))}catch(problem){setError(problem.message)}
  }
  return <section className="rca-panel rca-fixed-rule" aria-label="30点・50%の固定検証ルール">
    <h2>30点以内で確率が集中するレースを選ぶ</h2>
    <p className="rca-muted">固定ルール：検証指数モデルの3連単を同時確率順に最大30点。合計が50%以上なら検証候補、未満なら見送り。A群固定・群ごとの掛け算ではありません。</p>
    <p role="status" className="rca-notice"><strong>{ready&&replay?'事後比較：':''}{label}</strong> ／ {decision.reason}</p>
    {ready&&<>
      <dl className="rca-group-probability-metrics"><div><dt>上位買い目の合計モデル確率</dt><dd>{totalLabel}</dd></div><div><dt>候補の点数</dt><dd>{decision.tickets.length}点 ／ 最大30点</dd></div></dl>
      <p className="rca-muted">{decision.decision==='skip'?'下の一覧は見送り理由を確認する参考候補です。':''}除外馬を含む買い目だけを外し、残った馬へ確率を割り振り直していません。{excluded.length>0&&` 除外：${excluded.join('・')}番。`}</p>
      <p className="rca-muted">確率の参照上限：{formatRaceTime(decision.boundary)} ／ 判断締切：{formatRaceTime(decision.cutoffAt)}。{replay?'当時の事前予想実績には含めません。':'クラウドでの事前受領を確認した実績ではありません。'}</p>
      <details><summary>固定ルールの馬番・着順を確認（{decision.tickets.length}点）</summary>
        <div className="overflow-x-auto"><table className="rca-list-table" aria-label="固定ルールの3連単候補"><thead><tr><th>順位</th><th>1着 → 2着 → 3着</th><th>同時確率</th></tr></thead><tbody>{decision.tickets.map((ticket,i)=><tr key={ticket.numbers.join('-')}><td>{i+1}</td><td>{ticket.numbers.map((no,j)=><span key={no}>{j>0?' → ':''}<span title={byNo.get(no)?.name??''}>{no}番{grouping?.membership[no]?`（${grouping.membership[no]}群）`:''}</span></span>)}</td><td>{pct(ticket.probability)}</td></tr>)}</tbody></table></div>
      </details>
      <button type="button" className="rca-secondary" onClick={exportRecord}>この判定を検証用JSONに出力</button>
      <p className="rca-muted">ルール版・モデル版・観測時点・除外馬・30点の確率を出力します。「私の予想」への登録や結果照合への自動追加は行わず、このファイルだけでは事前予想・購入の証明になりません。</p>
    </>}
    {!ready&&<p className="rca-muted">全頭の実オッズと着順確率、固定した指数モデルが使えるときに判定します。</p>}
    <p className="rca-muted">50%は検証用の仮基準です。表示確率は未校正で、実際の的中率や利益を保証しません。点数上限・基準・モデル版を途中で変えず、次開催で確認します。</p>
    {error&&<p role="alert" className="rca-error">{error}</p>}
  </section>
}
