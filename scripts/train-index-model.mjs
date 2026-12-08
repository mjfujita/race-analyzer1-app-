// Offline chronological Plackett-Luce fitting. Writes only the explicitly supplied output.
import fs from 'node:fs'
import crypto from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {INDEX_FIELDS,indexFeatures,indexScores,indexSoftmax} from '../src/indexProbabilityMath.js'
const [source,output]=process.argv.slice(2)
if(!source||!output)throw Error('Usage: node scripts/train-index-model.mjs SOURCE_DB OUTPUT_JSON')
const input=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./index-training-input.py',import.meta.url)),source],{maxBuffer:30*1024*1024}))
const races=input.races.map(r=>({...r,x:indexFeatures(r.values)})).filter(r=>r.x)
const dates=[...new Set(races.map(r=>r.date))].sort(),d1=dates[Math.floor(dates.length*.6)],d2=dates[Math.floor(dates.length*.8)]
if(dates.length<30||races.length<500)throw Error('At least 500 full fields over 30 dates required')
const train=races.filter(r=>r.date<d1),calibration=races.filter(r=>r.date>=d1&&r.date<d2),holdout=races.filter(r=>r.date>=d2)
const prior=[1.25,0,0,0,0,0,0]
function evaluate(part,beta,withGradient=false){
  const gradient=Array(7).fill(0),losses=[0,0,0],brier=[0,0,0]
  for(const r of part){
    const scores=indexScores(r.x,beta);let remaining=r.x.map((_,i)=>i)
    for(let pos=0;pos<3;pos++){
      const ps=indexSoftmax(remaining.map(i=>scores[i])),target=r.order[pos]
      losses[pos]-=Math.log(Math.max(ps[remaining.indexOf(target)],1e-15))
      if(withGradient)for(let k=0;k<7;k++)gradient[k]+=remaining.reduce((sum,i,j)=>sum+ps[j]*r.x[i][k],0)-r.x[target][k]
      remaining=remaining.filter(i=>i!==target)
    }
    // Full unconditional marginal probabilities from the same one-strength PL model.
    if(!withGradient){
      const p=indexSoftmax(scores),second=Array(p.length).fill(0),third=Array(p.length).fill(0)
      for(let a=0;a<p.length;a++)for(let b=0;b<p.length;b++)if(a!==b){
        const ab=p[a]*p[b]/Math.max(1e-15,1-p[a]);second[b]+=ab
        for(let c=0;c<p.length;c++)if(c!==a&&c!==b)third[c]+=ab*p[c]/Math.max(1e-15,1-p[a]-p[b])
      }
      for(const [pos,probs] of [p,second,third].entries())brier[pos]+=probs.reduce((sum,v,i)=>sum+(v-(i===r.order[pos]?1:0))**2,0)
    }
  }
  return {races:part.length,conditionalLogLoss:losses.map(v=>v/part.length),jointLogLoss:losses.reduce((s,v)=>s+v,0)/part.length,
    marginalBrier:brier.map(v=>v/part.length),gradient:gradient.map(v=>v/(3*part.length))}
}
function fit(penalty){
  const beta=[...prior],m=Array(7).fill(0),v=Array(7).fill(0)
  for(let step=1;step<=220;step++){
    const {gradient}=evaluate(train,beta,true)
    for(let j=0;j<7;j++){
      const g=gradient[j]+penalty*(beta[j]-prior[j]);m[j]=.9*m[j]+.1*g;v[j]=.999*v[j]+.001*g*g
      beta[j]-=.035*(m[j]/(1-.9**step))/(Math.sqrt(v[j]/(1-.999**step))+1e-8)
    }
  }
  return beta
}
const trials=[]
for(const penalty of [.005,.02,.1]){
  const beta=fit(penalty),metrics=evaluate(calibration,beta,true)
  trials.push({penalty,coefficients:beta,calibrationJointLogLoss:metrics.jointLogLoss})
  console.log('Calibration trial',penalty,metrics.jointLogLoss)
}
const best=trials.reduce((a,b)=>a.calibrationJointLogLoss<b.calibrationJointLogLoss?a:b)
const baseline=evaluate(holdout,prior),candidate=evaluate(holdout,best.coefficients)
// A predeclared release gate, not another hyperparameter search on holdout.
const accepted=candidate.jointLogLoss<baseline.jointLogLoss && candidate.conditionalLogLoss[0]<=baseline.conditionalLogLoss[0]+.02 && candidate.marginalBrier.reduce((s,v)=>s+v,0)<baseline.marginalBrier.reduce((s,v)=>s+v,0)
const period=part=>({from:part[0].date,to:part.at(-1).date,races:part.length,dates:new Set(part.map(r=>r.date)).size})
const inputHash=crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex')
const modelHash=crypto.createHash('sha256').update(JSON.stringify({algorithm:'jrdb-index-pl-v1',featureSchema:'jrdb-index-rank-v1',inputHash,coefficients:best.coefficients,trainedThrough:calibration.at(-1).date,validatedThrough:holdout.at(-1).date})).digest('hex')
const model={schemaVersion:1,modelType:'jrdb-index-pl-v1',featureSchema:'jrdb-index-rank-v1',id:'jrdb-index-pl-'+modelHash.slice(0,16),
  generatedAt:new Date().toISOString(),trainedThrough:calibration.at(-1).date,validatedThrough:holdout.at(-1).date,
  features:INDEX_FIELDS,coefficients:best.coefficients,baselineCoefficients:prior,status:'research',accepted,
  target:'Joint ordered top-three Plackett-Luce likelihood; one strength vector, not independent position classifiers',
  validation:{method:'chronological-date-split',selection:'calibration-only',releaseGate:'joint NLL improves; win NLL <= baseline + .02; summed position marginal Brier improves',
    periods:{train:period(train),calibration:period(calibration),holdout:period(holdout)},trials,holdout:{baseline,candidate}},
  audit:{...input.audit,races:races.length,dates:dates.length,inputHash},
  limitations:['Historical publication/retrieval timestamps are unverified.','Historical blank-versus-zero cannot be recovered.','No outcome odds, payouts or final popularity are used as features.','Dec 5/6 results are not used to fit or select coefficients.','No claim of profitable betting or calibrated independent second/third-place skills.','Generated after Dec 5/6; those races can only be shown as explicit retrospective comparisons.']}
for(const metrics of [model.validation.holdout.baseline,model.validation.holdout.candidate])delete metrics.gradient
fs.writeFileSync(output,JSON.stringify(model,null,2)+'\n')
console.log(JSON.stringify({id:model.id,accepted,periods:model.validation.periods,baseline,candidate},null,2))
