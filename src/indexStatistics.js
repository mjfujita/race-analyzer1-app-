/** Keep the race scope while joining static ZIP indices and dated cloud condition counts. */
export function mergeRaceStatistics(raceId,local=[],cloud=[]){
  const belongs=row=>(!row.race_key||String(row.race_key)===String(raceId))&&Number.isInteger(Number(row.horse_no))
  const rows=new Map(local.filter(belongs).map(row=>[Number(row.horse_no),{...row}]))
  for(const row of cloud.filter(belongs))rows.set(Number(row.horse_no),{...rows.get(Number(row.horse_no)),...row})
  return [...rows.values()].sort((a,b)=>Number(a.horse_no)-Number(b.horse_no))
}

export function readRaceStatistics(db,raceKey,queryAll){
  const [table]=queryAll(db,"SELECT name FROM sqlite_master WHERE type='table' AND name='race_ability'")
  const ability=table?queryAll(db,'SELECT * FROM race_ability WHERE race_key = ?',[raceKey]):[]
  const columns=new Set(queryAll(db,'PRAGMA table_info(jrdb_entries)').map(row=>row.name))
  if(!columns.has('race_key')||!columns.has('horse_no'))return ability
  const selected=['race_key','horse_no','idm','jockey_idx','info_idx','total_idx','training_idx','stable_idx','gekisou_idx'].filter(key=>columns.has(key))
  const entries=queryAll(db,`SELECT ${selected.join(',')} FROM jrdb_entries WHERE race_key = ?`,[raceKey])
  return mergeRaceStatistics(raceKey,ability,entries)
}
