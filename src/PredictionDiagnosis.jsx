export default function PredictionDiagnosis({diagnosis}){
  if(!diagnosis)return null
  return <section className="rca-prediction-diagnosis" aria-label="候補と着順の結果評価"><h3>候補と着順を分けて評価</h3><ul>
    {diagnosis.winnerIncluded!==null&&<li>1着の選択：{diagnosis.winnerIncluded?'一致':'不一致'}</li>}
    <li>上位{diagnosis.count}頭の候補：{diagnosis.candidatesCovered?'すべて含む':'不足'}</li>
    <li>買い目との照合：<strong>{diagnosis.cause}</strong></li>
  </ul></section>
}
