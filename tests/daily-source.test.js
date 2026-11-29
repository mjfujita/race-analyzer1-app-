import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile,utimes,symlink,rm,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {latestDailyArchive,refreshDailySource} from '../collector/dailySource.mjs'
async function fixture(t){
  const root=await mkdtemp(join(tmpdir(),'daily-source-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const downloads=join(root,'downloads'),derived=join(root,'derived');await mkdir(downloads);await mkdir(derived)
  const prior={preparedDb:join(root,'yesterday.db'),dates:['20261128'],historyAudit:{complete:true}}
  await writeFile(join(derived,'prepared-source.json'),JSON.stringify(prior))
  const config={stateDir:root,downloads,sourceDb:prior.preparedDb,sourceIntegrity:prior.historyAudit,sourceDates:prior.dates}
  const save=async(path,value)=>writeFile(path,JSON.stringify(value))
  const report=args=>({preparedDb:join(args[args.indexOf('--output')+1],'race.db'),dates:['20261129'],historyAudit:{complete:true,verifiedRows:1295}})
  return {root,downloads,derived,prior,config,save,report}
}
test('selects the latest retained revision for the target day, without mixing earlier partials or following symlinks',async t=>{
  const {downloads}=await fixture(t)
  for(const [name,time]of [['PACI261129-old.zip',100],['PACI261129-new.zip',200],['PACI261128.zip',300]]){
    const file=join(downloads,name);await writeFile(file,name);await utimes(file,time,time)
  }
  await symlink(join(downloads,'PACI261128.zip'),join(downloads,'PACI261129-link.zip'))
  const selected=await latestDailyArchive(downloads,'20261129')
  assert.equal(selected.name,'PACI261129-new.zip');assert.equal(selected.sha256.length,64)
  assert.equal(await latestDailyArchive(downloads,'20261130'),null)
})
test('already downloaded next-day data is prepared despite a complete yesterday audit, and is idempotent after restart',async t=>{
  const {downloads,derived,prior,config,save,report}=await fixture(t)
  await writeFile(join(downloads,'PACI261129.zip'),'retained-today-archive')
  let calls=0
  const run=async args=>{calls++;assert.equal(args[args.indexOf('--date')+1],'20261129');assert.equal(args[args.indexOf('--source-db')+1],prior.preparedDb);return JSON.stringify(report(args))}
  assert.deepEqual(await refreshDailySource(config,'20261129',run,save),{available:true,changed:true})
  assert.equal(calls,1);assert.deepEqual(config.sourceDates,['20261129'])
  const pointer=JSON.parse(await readFile(join(derived,'prepared-source.json'),'utf8'))
  assert.equal(pointer.preparedDb,config.sourceDb);assert.equal(pointer.archiveFingerprint.length,64)
  const backup=(await readdir(derived)).find(name=>name.startsWith('prepared-source.before-'))
  assert.deepEqual(JSON.parse(await readFile(join(derived,backup),'utf8')),prior)
  const restarted={...config,sourceDb:pointer.preparedDb,sourceIntegrity:pointer.historyAudit,sourceDates:pointer.dates,sourceArchiveSha:pointer.archiveFingerprint}
  assert.deepEqual(await refreshDailySource(restarted,'20261129',run,save),{available:true,changed:false});assert.equal(calls,1)
})
test('failed or incomplete preparation preserves the active pointer and config',async t=>{
  const {downloads,derived,config,save,report}=await fixture(t)
  await writeFile(join(downloads,'PACI261129.zip'),'data')
  const before=structuredClone(config),pointer=await readFile(join(derived,'prepared-source.json'),'utf8')
  for(const run of [async()=>{throw new Error('audit failed')},async args=>JSON.stringify({...report(args),historyAudit:{complete:false}}),async args=>JSON.stringify({...report(args),dates:['20261128']}),async args=>JSON.stringify({...report(args),preparedDb:'/other/race.db'})]){
    await assert.rejects(()=>refreshDailySource(config,'20261129',run,save))
    assert.deepEqual(config,before);assert.equal(await readFile(join(derived,'prepared-source.json'),'utf8'),pointer)
  }
})
test('missing archives leave existing data alone and changed archive content requires a new validated source',async t=>{
  const {downloads,config,save,report}=await fixture(t)
  let calls=0
  const run=async args=>{calls++;return JSON.stringify(report(args))}
  assert.deepEqual(await refreshDailySource(config,'20261129',run,save),{available:false,changed:false});assert.equal(calls,0)
  const archive=join(downloads,'PACI261129.zip');await writeFile(archive,'first')
  await refreshDailySource(config,'20261129',run,save);const hash=config.sourceArchiveSha
  await writeFile(archive,'updated-content');await refreshDailySource(config,'20261129',run,save)
  assert.equal(calls,2);assert.notEqual(config.sourceArchiveSha,hash)
})
