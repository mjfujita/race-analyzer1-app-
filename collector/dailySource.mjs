import {readFile,readdir,stat} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {createHash} from 'node:crypto'

export async function latestDailyArchive(directory,date){
  if(!/^\d{8}$/.test(date))throw new Error('開催日の形式が不正です。')
  const files=await readdir(directory,{withFileTypes:true}).catch(error=>{if(error.code==='ENOENT')return [];throw error})
  const candidates=[]
  for(const entry of files){
    if(!entry.isFile()||!new RegExp(`^PACI${date.slice(2)}[^/]*\\.zip$`,'i').test(entry.name))continue
    const path=join(directory,entry.name),info=await stat(path)
    candidates.push({path,name:entry.name,mtimeMs:info.mtimeMs,size:info.size})
  }
  candidates.sort((a,b)=>b.mtimeMs-a.mtimeMs||b.size-a.size||b.name.localeCompare(a.name))
  if(!candidates.length)return null
  const selected=candidates[0]
  return {...selected,sha256:createHash('sha256').update(await readFile(selected.path)).digest('hex')}
}

// Preparing is a copy-and-audit operation. Only after success publish the source
// pointer; failed preparation leaves the active DB, state and original files intact.
export async function refreshDailySource(config,date,runPython,save,{force=false}={}){
  const archive=await latestDailyArchive(config.downloads,date)
  if(!archive)return {available:false,changed:false}
  if(!force&&config.sourceIntegrity?.complete&&config.sourceDates?.includes(date)&&config.sourceArchiveSha===archive.sha256)return {available:true,changed:false}
  const root=join(config.stateDir,'derived'),output=join(root,`daily-${date}-${Date.now()}-${archive.sha256.slice(0,10)}`)
  const report=JSON.parse(await runPython(['-m','collector.prepare','--source-db',config.sourceDb,'--output',output,'--inbox',config.downloads,'--date',date]))
  if(!report.historyAudit?.complete||!report.dates?.includes(date)||resolve(report.preparedDb)!==resolve(output,'race.db'))throw new Error('当日データの整合性を確認できません。')
  const pointer=join(root,'prepared-source.json')
  let previous=null
  try{previous=JSON.parse(await readFile(pointer,'utf8'))}catch(error){if(error.code!=='ENOENT')throw error}
  if(previous)await save(join(root,`prepared-source.before-${date}-${Date.now()}.json`),previous)
  const next={...report,archiveFingerprint:archive.sha256,selectedArchive:archive.name}
  await save(pointer,next)
  config.sourceDb=report.preparedDb;config.sourceIntegrity=report.historyAudit;config.sourceDates=report.dates;config.sourceArchiveSha=archive.sha256
  return {available:true,changed:true}
}
