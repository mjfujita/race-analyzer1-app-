import { ApiError } from './companion.js'

export function createSupabaseObjectStore(client, bucket = 'race-research', {maxCacheBytes=32*1024*1024}={}) {
  const storage = client.storage.from(bucket)
  // Only create-only source paths are cached. Listings, mutable state, missing
  // objects, user journals and approval/receipt records are always read fresh.
  const cache=new Map(),pending=new Map()
  let cacheBytes=0
  const immutableSource=path=>/^[A-Za-z0-9_-]+\/v1\/(?:races\/\d{8}\/[A-Za-z0-9_-]+\/observations|meta|forecast-review|race-index\/\d{8})\/[A-Za-z0-9_-]+\.json$/.test(path)
  async function sourceText(path){
    if(cache.has(path)){
      const text=cache.get(path);cache.delete(path);cache.set(path,text);return text
    }
    if(pending.has(path))return pending.get(path)
    const promise=(async()=>{
      const {data,error}=await storage.download(path)
      if(error){
        if([404,400].includes(Number(error.status??error.statusCode))&&/not found|does not exist/i.test(error.message??''))return null
        throw new ApiError(503,'storage_unavailable','保存データを取得できませんでした。')
      }
      const text=await data.text()
      try{JSON.parse(text)}catch{throw new ApiError(409,'record_conflict','保存データの形式を確認できません。')}
      const size=text.length*2
      if(size<=Math.min(maxCacheBytes,2*1024*1024)){
        while(cache.size&&(cacheBytes+size>maxCacheBytes||cache.size>=256)){
          const key=cache.keys().next().value;cacheBytes-=cache.get(key).length*2;cache.delete(key)
        }
        cache.set(path,text);cacheBytes+=size
      }
      return text
    })()
    pending.set(path,promise)
    try{return await promise}finally{pending.delete(path)}
  }
  function ensurePath(path) {
    if (typeof path !== 'string' || !/^[A-Za-z0-9_/-]+(?:\.json)?$/.test(path) || path.includes('..') || path.startsWith('/')) throw new ApiError(400, 'invalid_path', '保存先が不正です。')
  }
  async function get(path) {
    ensurePath(path)
    if(immutableSource(path)){const text=await sourceText(path);return text===null?null:JSON.parse(text)}
    const { data, error } = await storage.download(path)
    if (error) {
      if ([404, 400].includes(Number(error.status ?? error.statusCode)) && /not found|does not exist/i.test(error.message ?? '')) return null
      throw new ApiError(503, 'storage_unavailable', '保存データを取得できませんでした。')
    }
    try { return JSON.parse(await data.text()) } catch { throw new ApiError(409, 'record_conflict', '保存データの形式を確認できません。') }
  }
  async function putImmutable(path, value) {
    ensurePath(path)
    const { error } = await storage.upload(path, JSON.stringify(value), { contentType: 'application/json', upsert: false, cacheControl: '0' })
    if (!error) return { created: true }
    if (Number(error.status ?? error.statusCode) === 409 || /already exists|duplicate/i.test(error.message ?? '')) {
      const existing = await get(path)
      if (existing === null) throw new ApiError(503, 'storage_unavailable', '保存状態を確認できませんでした。')
      return { created: false, existing }
    }
    throw new ApiError(503, 'storage_unavailable', '保存を完了できませんでした。再送できます。')
  }
  async function list(prefix, { limit = 2000, order = 'asc', complete = false, column = 'name' } = {}) {
    ensurePath(prefix)
    const total = limit + (complete ? 1 : 0)
    const rows = [], pageSize = Math.min(total, 1000)
    for (let offset = 0; offset < total; offset += pageSize) {
      const { data, error } = await storage.list(prefix, { limit: Math.min(pageSize, total - offset), offset, sortBy: { column, order } })
      if (error) throw new ApiError(503, 'storage_unavailable', '保存記録の一覧を取得できませんでした。')
      rows.push(...data.map(item => ({ name: item.name, path: `${prefix}/${item.name}`, folder: item.id === null })))
      if (data.length < pageSize) break
    }
    return rows
  }
  async function putViewerActivity(path, value) {
    ensurePath(path)
    if (!/^[A-Za-z0-9_-]{1,100}\/v1\/viewer-activity\.json$/.test(path)) {
      throw new ApiError(400, 'invalid_path', '利用状態の保存先が不正です。')
    }
    const { error } = await storage.upload(path, JSON.stringify(value), {
      contentType: 'application/json', upsert: true, cacheControl: '0',
    })
    if (error) throw new ApiError(503, 'storage_unavailable', '利用状態を通知できませんでした。')
  }
  async function removeImportBlob(path) {
    ensurePath(path)
    if(!/^[A-Za-z0-9_-]{1,100}\/v1\/imports\/blobs\/[a-f0-9]{64}\.json$/.test(path))throw new ApiError(400,'invalid_path','ZIP原本以外は削除できません。')
    const {error}=await storage.remove([path])
    if(error)throw new ApiError(503,'storage_unavailable','ZIP原本の削除を完了できませんでした。')
  }
  return { get, putImmutable, list, putViewerActivity, removeImportBlob }
}
