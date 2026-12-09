const pct=n=>`${(100*n).toFixed(1)}%`

export default function GroupPositionComparison({groups=[]}){
  const ready=groups.filter(g=>g.status==='ready')
  if(!ready.length)return null
  return <div className="rca-position-comparison" role="region" aria-label="着順ごとのグループ比較"><h3>どの着順に置くかを比較</h3><div className="rca-position-guide">{[['win','1着'],['second','2着'],['third','3着']].map(([key,label])=><div key={key}><h4>{label}のグループ確率順</h4><ol>{[...ready].sort((a,b)=>b[key]-a[key]||a.label.localeCompare(b.label)).map(g=><li key={g.label}><strong>{g.label}群 {pct(g[key])}</strong><span>（{g.count}頭）</span></li>)}</ol></div>)}</div><p className="rca-muted">各着順で、群の誰かが入る確率です。同じ群が複数の着順に入る場合があります。頭数が多い群ほど高くなりやすいため、カード内の1頭平均勝率も確認してください。</p></div>
}
