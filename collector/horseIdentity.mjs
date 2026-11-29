const norm=value=>String(value??'').normalize('NFKC').replace(/[\s＊*]/g,'')

// JRDB's nine-character display name can also be truncated in its horse link.
// A prefix alone never proves identity: require the official ketto ID as well.
export function matchesHorseIdentity(name, horseId, horse) {
  const actual=norm(name),expected=norm(horse?.name)
  const id=String(horseId??''),expectedId=String(horse?.kettoId??'')
  if(id&&expectedId&&id!==expectedId)return false
  return actual===expected || (/^\d{8}$/.test(id)&&id===expectedId&&actual.length===9&&expected.startsWith(actual))
}
