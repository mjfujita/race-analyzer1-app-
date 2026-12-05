import {readFile,writeFile,readdir,stat,unlink,lstat,rm} from 'node:fs/promises'
import {join,resolve,dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {capturePage,postTimestamp,hash} from './capture.mjs'
import {refreshDailySource} from './dailySource.mjs'
const day=timestamp=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(timestamp)).replaceAll('-','')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

// Only generated DOM copies are disposable. Parsed observations and ledgers remain.
export async function cleanScreenCopies(directory,now=Date.now()){
  const rows=[]
  for(const entry of await readdir(directory,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})){
    if(!entry.isFile()||!/^\d{8}-[A-Za-z0-9_-]+-[a-f0-9]{16}\.json$/.test(entry.name))continue
    const path=join(directory,entry.name),info=await stat(path);rows.push({path,time:info.mtimeMs})
  }
  rows.sort((a,b)=>b.time-a.time)
  let removed=0
  for(const [i,row] of rows.entries())if(i>=20||now-row.time>3*86400000){await unlink(row.path);removed++}
  return removed
}

// Keep the active audited database and one rollback copy. Original source DBs,
// uploaded ZIPs, parsed market.sqlite, journals and unrecognized files are excluded.
export async function cleanDerivedCopies(config){
  const root=resolve(config.stateDir,'derived'),active=resolve(config.sourceDb),original=resolve(config.originalSourceDb??config.sourceDb),rows=[]
  for(const entry of await readdir(root,{withFileTypes:true}).catch(e=>{if(e.code==='ENOENT')return [];throw e})){
    const path=resolve(root,entry.name),info=await lstat(path)
    if(info.isSymbolicLink())continue
    if(info.isDirectory()&&/^(?:daily-(?:full-|complete-)?\d{8}(?:-[A-Za-z0-9-]+)?|history-complete-\d{8}T\d{6}Z)$/.test(entry.name)){
      const database=join(path,'race.db'),valid=await lstat(database).then(s=>s.isFile()&&!s.isSymbolicLink(),()=>false)
      if(valid)rows.push({path,database,time:info.mtimeMs,directory:true})
    }else if(info.isFile()&&/^race\.\d{8}T\d{6}\.db\.backup$/.test(entry.name))rows.push({path,database:path,time:info.mtimeMs,directory:false})
  }
  rows.sort((a,b)=>b.time-a.time)
  const protectedPaths=new Set([active,original])
  const rollback=rows.find(row=>!protectedPaths.has(row.database)&&dirname(active)!==row.path)
  if(rollback)protectedPaths.add(rollback.database)
  let removed=0
  for(const row of rows){if(protectedPaths.has(row.database)||dirname(active)===row.path)continue;await rm(row.path,{recursive:row.directory,force:false});removed++}
  return removed
}

// One invocation is one bounded batch; it never waits for the next race or opens
// a browser merely because the web viewer keeps sending its heartbeat.
export async function runOnDemand(config,state,{action,python,save,sync,launch,now=Date.now,capture=capturePage,pause=ms=>new Promise(r=>setTimeout(r,ms))}){
  const persist=()=>save(join(config.stateDir,'state.json'),state)
  const activity=await action({action:'viewer-activity'})
  if(activity.active!==true||!/^[A-Za-z0-9_-]{1,100}$/.test(activity.startupId??''))return {state:'idle',runMode:'startup-only',capturedRaces:0}
  if(state.pendingFullSync){
    const prior=JSON.parse(await readFile(join(config.output,'companion.bundle.json'),'utf8'))
    const retried=await sync(prior,{changed:true,persistState:persist})
    if(retried.state!=='synced')return {state:'sync_failed',runMode:'startup-only',capturedRaces:0}
    for(const ack of state.pendingOnDemandAcks??[])await action({action:'ack-command',...ack})
    state.pendingOnDemandAcks=[];await persist()
  }
  const workspace=await action({action:'workspace-jobs'})
  const failures=[],imports=[],date=day(now())
  const status={state:'completed',runMode:'startup-only',lastRunAt:new Date(now()).toISOString(),date,scheduledRaces:0,capturedRaces:0,addedRecords:0,downloadedFiles:0,failures,scheduledOffsetsMinutes:[],nextDueAt:null,decisionMinutesBefore:10,sourceIntegrity:config.sourceIntegrity??{complete:false}}
  async function bundle(dayToSync){
    status.sourceIntegrity=config.sourceIntegrity??{complete:false}
    await save(join(config.stateDir,'status.json'),status)
    await python(['-m','collector.persist','bundle','--source-db',config.sourceDb,'--output',config.output,'--date',dayToSync,'--status',join(config.stateDir,'status.json')])
    const value=JSON.parse(await readFile(join(config.output,'companion.bundle.json'),'utf8'))
    const result=await sync(value,{changed:true,persistState:persist})
    if(result.state!=='synced')throw new Error('sync_failed')
    status.lastFullSyncAt=state.lastFullSyncAt;status.sync=result
  }
  // ZIP imports run without Chromium, including next-day imports.
  for(const job of workspace.jobs??[]){
    try{
      if(!/^\d{8}$/.test(job.date)||!/^PACI\d{6}[^/\\]*\.zip$/i.test(job.filename)||typeof job.base64!=='string'||job.base64.length>2800000)throw new Error('invalid_archive')
      const bytes=Buffer.from(job.base64,'base64');if(digest(bytes)!==job.sha256)throw new Error('invalid_archive')
      const path=join(config.downloads,`PACI${job.date.slice(2)}-${job.sha256.slice(0,12)}.zip`)
      await writeFile(path,bytes,{mode:0o600})
      await refreshDailySource(config,job.date,python,save)
      await bundle(job.date)
      await action({action:'workspace-ack',sha256:job.sha256,date:job.date,state:'complete'})
      imports.push(job.date)
    }catch{
      failures.push({code:'import_failed',message:'ZIPの取込・同期を完了できませんでした。元の記録は保持しています。'})
      await action({action:'workspace-ack',sha256:job.sha256,date:job.date,state:'failed',message:'取込・同期を確認してください。データ管理から再試行できます。'})
    }
  }
  // Purge only user-confirmed ZIP copies with a previously known content hash.
  for(const row of workspace.dates??[])if(row.purged&&row.archive?.sha256){
    for(const entry of await readdir(config.downloads,{withFileTypes:true})){
      if(!entry.isFile()||!new RegExp(`^PACI${row.date.slice(2)}[^/]*\\.zip$`,'i').test(entry.name))continue
      const path=join(config.downloads,entry.name)
      if((row.archiveHashes??[row.archive.sha256]).includes(digest(await readFile(path))))await unlink(path)
    }
  }
  const completed=state.completedStartupSessions??[],startup=!completed.includes(activity.startupId)||imports.includes(date)
  const commands=(await action({action:'pull-commands'})).commands??[]
  const days=[...new Set([...(startup&&workspace.activeDates?.includes(date)?[date]:[]),...commands.map(c=>c.raceDate)])]
  const jobs=[]
  for(const selected of days){
    if(!/^\d{8}$/.test(selected))continue
    const races=JSON.parse(await python(['-m','collector.catalog','--source-db',config.sourceDb,'--date',selected])).races
    for(const race of races){
      const requested=commands.filter(c=>c.raceId===race.raceId&&c.raceDate===selected&&Date.parse(c.expiresAt)>now())
      if(requested.length||startup&&selected===date&&workspace.activeDates.includes(date)&&postTimestamp(race)>now())jobs.push({race,requested})
    }
  }
  const unavailable=commands.filter(command=>!jobs.some(job=>job.requested.some(c=>c.id===command.id)))
  for(const command of unavailable)await action({action:'ack-command',id:command.id,status:'failed'})
  // Record the attempt before browser work. A login failure cannot cause an
  // unattended browser relaunch every 30 seconds; the user can explicitly retry.
  state.completedStartupSessions=[...new Set([...completed,activity.startupId])].slice(-16)
  await persist()
  status.scheduledRaces=jobs.length
  if(!jobs.length&&!imports.length&&!failures.length){
    const previousStatus=await readFile(join(config.stateDir,'status.json'),'utf8').then(JSON.parse,()=>null)
    const interrupted=previousStatus?.runMode==='startup-only'&&previousStatus.state==='capturing'
    if(interrupted){status.state='partial';status.failures.push({code:'capture_interrupted',message:'前回の取得は中断されました。取得済みデータは保持しています。必要なレースを手動で再取得してください。'})}
    if(startup||interrupted){
      status.message=workspace.activeDates?.includes(date)?'今回の起動時取得は終了しました。必要なレースを手動で再取得できます。':'取得対象の当日開催はありません。データ管理でZIPを取り込むか、取得対象日を選んでください。'
      await save(join(config.stateDir,'status.json'),status)
      const previous=JSON.parse(await readFile(join(config.output,'companion.bundle.json'),'utf8'))
      status.sync=await sync({...previous,generatedAt:status.lastRunAt,status,races:[],models:null,forecastReview:null},{changed:true,persistState:persist})
      await save(join(config.stateDir,'status.json'),status)
    }
    return status
  }
  const captures=[],acks=[],touched=new Set(imports)
  let context
  try{
    if(jobs.length){
      status.state='capturing';await save(join(config.stateDir,'status.json'),status)
      const prior=JSON.parse(await readFile(join(config.output,'companion.bundle.json'),'utf8'))
      await sync({...prior,generatedAt:new Date(now()).toISOString(),status,races:[],models:null,forecastReview:null},{changed:true,persistState:persist})
      context=await launch(config.profile,{headless:true,acceptDownloads:false,...(config.jrdbUser&&config.jrdbPassword?{httpCredentials:{username:config.jrdbUser,password:config.jrdbPassword,origin:'https://jrdb.com'}}:{})})
      const page=context.pages()[0]??await context.newPage()
      for(const {race,requested} of jobs){
        try{
          const value=await capture(page,race)
          captures.push({observation:value.observation,snapshots:value.snapshots})
          await save(join(config.stateDir,'evidence',`${race.raceDate}-${race.raceId}-${hash(value.raw).slice(0,16)}.json`),value.raw)
          touched.add(race.raceDate);status.capturedRaces++
          acks.push(...requested.map(c=>({id:c.id,status:'completed'})))
        }catch(error){failures.push({raceId:race.raceId,code:error.code==='auth_required'?'auth_required':'capture_failed',message:'JRDBの取得を完了できませんでした。ログインを確認して手動で再取得してください。'});acks.push(...requested.map(c=>({id:c.id,status:'failed'})));if(error.code==='auth_required')break}
        if(captures.length){
          // Publish acquired races while the remaining JRDB pages are still loading.
          // Replay the whole captured prefix: persistence is immutable/idempotent,
          // so a failed checkpoint is retried without dropping an earlier capture.
          try{
            const input=join(config.stateDir,'capture-input.json');await save(input,captures)
            status.addedRecords+=JSON.parse(await python(['-m','collector.persist','persist','--output',config.output,'--input',input])).added
            await bundle(race.raceDate)
          }catch{
            // Keep the durable input and all captures for the next checkpoint and
            // the existing final sync/retry path. Do not acknowledge commands here.
          }
        }
        await pause(1500)
      }
    }
  }finally{await context?.close()}
  if(captures.length){const input=join(config.stateDir,'capture-input.json');await save(input,captures);status.addedRecords+=JSON.parse(await python(['-m','collector.persist','persist','--output',config.output,'--input',input])).added}
  for(const command of commands.filter(c=>!unavailable.some(u=>u.id===c.id)))if(!acks.some(a=>a.id===command.id))acks.push({id:command.id,status:'failed'})
  state.pendingOnDemandAcks=acks;await persist()
  status.state=failures.length?'partial':'completed'
  // No raw-page removal or completed command acknowledgement before cloud success.
  try{
    if(!touched.size)touched.add(date)
    for(const selected of touched)await bundle(selected)
    for(const ack of acks)await action({action:'ack-command',...ack})
    state.pendingOnDemandAcks=[];await persist()
    status.cleanedScreenCopies=await cleanScreenCopies(join(config.stateDir,'evidence'),now())
    status.cleanedDerivedCopies=config.sourceIntegrity?.complete?await cleanDerivedCopies(config):0
    if(captures.length)await unlink(join(config.stateDir,'capture-input.json')).catch(()=>{})
  }catch{status.state='sync_failed';failures.push({code:'sync_failed',message:'送信できませんでした。ローカルの解析済み記録は保持しています。'})}
  state.lastRunAt=status.lastRunAt;await persist();await save(join(config.stateDir,'status.json'),status)
  return status
}
