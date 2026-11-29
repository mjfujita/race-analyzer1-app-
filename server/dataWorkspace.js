import {randomUUID} from 'node:crypto'
import {ApiError} from './companion.js'
import {inspectPaciArchive} from './paciArchive.js'
const bad=message=>{throw new ApiError(400,'invalid_workspace',message)}
export function createDataWorkspace({store,ownerId,now}){
  const prefix=`${ownerId}/v1/imports`,dateOK=date=>/^\d{8}$/.test(date??'')&&Number.isFinite(Date.parse(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}T00:00:00Z`))&&new Date(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}T00:00:00Z`).toISOString().slice(0,10).replaceAll('-','')===date
  const latest=async path=>{const [row]=await store.list(path,{limit:1,order:'desc'});return row?await store.get(row.path):null}
  async function dates(){return (await store.list(`${ownerId}/v1/race-index`,{limit:32,order:'desc'})).map(r=>r.name).filter(d=>/^\d{8}$/.test(d))}
  async function state(){
    const uploaded=(await store.list(`${prefix}/dates`,{limit:32,order:'desc'})).map(r=>r.name).filter(d=>/^\d{8}$/.test(d))
    const rows=await Promise.all([...new Set([...uploaded,...await dates()])].sort().reverse().map(async date=>{
      const [history,action]=await Promise.all([store.list(`${prefix}/dates/${date}`,{limit:1000,order:'desc',complete:true}),latest(`${prefix}/actions/${date}`)])
      if(history.length>1000)bad('ZIPの履歴件数を確認してください。')
      const archives=await Promise.all(history.map(row=>store.get(row.path))),archive=archives[0]??null
      const unique=new Map(archives.filter(a=>a?.ownerId===ownerId).map(a=>[a.sha256,a.bytes]))
      if(archive?.ownerId&&archive.ownerId!==ownerId)bad('取込ファイルの所有者が一致しません。')
      const ack=archive?await latest(`${prefix}/acks/${archive.sha256}`):null
      return {date,zipBytes:[...unique.values()].reduce((n,bytes)=>n+bytes,0),archive:archive?{...archive,base64:undefined}:null,action:action?.state??'retained',actionAt:action?.at??null,actionSequence:action?.sequence??0,active:action?.state==='active',trashed:['trashed','purged'].includes(action?.state),purged:action?.rawDeleted===true||action?.state==='purged',ack:ack?{state:ack.state,message:ack.message,at:ack.at,actionSequence:ack.actionSequence??0}:null}
    }))
    return {schemaVersion:1,mode:'startup-only',dates:rows,zipBytes:rows.reduce((n,r)=>n+(r.purged?0:r.zipBytes),0)}
  }
  async function setDate(date,state,{restoreRaw=false}={}){
    if(!dateOK(date)||!['active','retained','trashed','purged'].includes(state))bad('開催日・操作を確認してください。')
    if(!(await dates()).includes(date)&&!await latest(`${prefix}/dates/${date}`))bad('保存済みの開催日を選んでください。')
    for(let attempt=0;attempt<5;attempt++){
      const previous=await latest(`${prefix}/actions/${date}`),sequence=(previous?.sequence??0)+1
      if(state==='active'&&previous?.rawDeleted&&!restoreRaw)bad('ZIP原本が削除済みです。ZIPを再提出してください。')
      const event={ownerId,date,state,at:new Date(now()).toISOString(),sequence,rawDeleted:state==='purged'||!restoreRaw&&previous?.rawDeleted===true}
      const result=await store.putImmutable(`${prefix}/actions/${date}/${String(sequence).padStart(13,'0')}.json`,event)
      if(result.created)return {ok:true}
    }
    throw new ApiError(409,'workspace_conflict','別の画面で開催が更新されました。再読込して操作してください。')
  }
  async function upload({filename,base64}){
    let archive;try{archive=inspectPaciArchive(base64,filename)}catch{bad('PACIのZIP・開催日・出走馬を確認してください。最大2MBです。')}
    const record={...archive,ownerId,id:archive.sha256,uploadedAt:new Date(now()).toISOString()}
    await store.putImmutable(`${prefix}/blobs/${archive.sha256}.json`,{ownerId,sha256:archive.sha256,base64})
    await store.putImmutable(`${prefix}/dates/${archive.date}/${String(now()).padStart(13,'0')}-${archive.sha256}.json`,record)
    await setDate(archive.date,'active',{restoreRaw:true})
    return {ok:true,archive:record}
  }
  async function jobs(){
    const workspace=await state(),pending=[]
    for(const row of workspace.dates.filter(r=>r.active&&r.archive)){
      if(row.ack&&row.ack.actionSequence===row.actionSequence&&Date.parse(row.ack.at)>=Date.parse(row.archive.uploadedAt))continue
      const blob=await store.get(`${prefix}/blobs/${row.archive.sha256}.json`)
      if(blob?.ownerId!==ownerId||blob.sha256!==row.archive.sha256)continue
      pending.push({...row.archive,base64:blob.base64});break
    }
    for(const row of workspace.dates.filter(r=>r.purged)){const history=await store.list(`${prefix}/dates/${row.date}`,{limit:1000,complete:true});row.archiveHashes=[];for(const item of history){const record=await store.get(item.path);if(record?.ownerId===ownerId&&/^[a-f0-9]{64}$/.test(record.sha256))row.archiveHashes.push(record.sha256)}}
    return {...workspace,jobs:pending,activeDates:workspace.dates.filter(r=>r.active).map(r=>r.date)}
  }
  async function acknowledge({sha256,date,state,message=''}){
    if(!/^[a-f0-9]{64}$/.test(sha256??'')||!dateOK(date)||!['complete','failed'].includes(state)||typeof message!=='string'||message.length>300)bad('取込の完了条件を確認してください。')
    const archive=await latest(`${prefix}/dates/${date}`);if(archive?.sha256!==sha256||archive.ownerId!==ownerId)bad('取込ファイルが一致しません。')
    const action=await latest(`${prefix}/actions/${date}`)
    const at=new Date(now()).toISOString();await store.putImmutable(`${prefix}/acks/${sha256}/${String(now()).padStart(13,'0')}-${randomUUID()}.json`,{ownerId,sha256,date,state,message,at,actionSequence:action?.sequence??0});return {ok:true}
  }
  async function purge(date){
    const workspace=await state(),row=workspace.dates.find(r=>r.date===date)
    if(!row?.trashed)bad('先に開催をごみ箱へ移してください。')
    if(!store.removeImportBlob)throw new ApiError(503,'not_configured','原本削除の設定を確認してください。')
    const records=await store.list(`${prefix}/dates/${date}`,{limit:1000,complete:true})
    if(records.length>1000)bad('ファイルの件数を確認してください。')
    const hashes=new Set();for(const item of records){const archive=await store.get(item.path);if(archive?.ownerId===ownerId&&/^[a-f0-9]{64}$/.test(archive.sha256))hashes.add(archive.sha256)}
    for(const hash of hashes)await store.removeImportBlob(`${prefix}/blobs/${hash}.json`)
    await setDate(date,'purged')
    return {ok:true}
  }
  return {state,upload,setDate,jobs,acknowledge,purge}
}
