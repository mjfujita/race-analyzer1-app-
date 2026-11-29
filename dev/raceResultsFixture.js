import {race,horses,demoSnapshots} from './fixtures.js'
import {oddsStorageKey} from '../src/oddsHistory.js'
import {seedPersonalResultFixture} from './personalResultFixture.js'
import {createJournalResult,journalKey} from '../src/predictionJournal.js'
export const resultDemoRaces=[{...race,horses,place:'京都',surface:'芝'},
  {...race,horses,id:'DEMO260812',raceNo:12,place:'東京',placeCode:'05',surface:'ダート',postTime:'1550',name:'結果のみのレース（架空）'},
  {...race,horses,id:'DEMO260813',raceNo:10,place:'京都',postTime:'1600',surface:'芝',name:'2歳新馬（架空・結果待ち）'}]
export function seedRaceResultsFixture(storage,userId){
  seedPersonalResultFixture(storage,userId)
  for(const other of resultDemoRaces.slice(1))if(!storage.getItem(oddsStorageKey(userId,other)))storage.setItem(oddsStorageKey(userId,other),JSON.stringify(demoSnapshots().filter(s=>s.kind==='observed'&&Date.parse(s.observedAt)<=Date.parse('2026-11-15T06:20:00Z')).map(s=>({...s,raceId:other.id,odds:{1:3,2:3.5,3:8,4:9,5:20,6:25,7:80,8:100}}))))
  const key=journalKey(userId,race.raceDate),journal=JSON.parse(storage.getItem(key))
  if(!journal.results.some(r=>r.raceId===resultDemoRaces[1].id)){
    journal.results.push(createJournalResult({raceId:resultDemoRaces[1].id,raceDate:race.raceDate,numbers:[4,2,7],payouts:[{type:'3連単',per100:23450}],source:'user-image'},'2026-11-15T07:00:00Z','result-only-demo'))
    storage.setItem(key,JSON.stringify(journal))
  }
}

// A separate local-only route demonstrates complete dividends without touching
// the partial-data fixture used by missing-observation regression checks.
export function seedFullPayoutResultsFixture(storage,userId){
  seedRaceResultsFixture(storage,userId)
  const key=`race-companion-cache:v1:${userId}:2026-11-15:${race.id}`,value=JSON.parse(storage.getItem(key))
  const live=value.observations[0].payload,places=[1,3,5,2,4,6,7,8]
  live.horses=horses.map(h=>({horseNo:h.no,name:h.name,rank:places.indexOf(h.no)+1}))
  live.finalWinOdds={1:7.1,2:10,3:2,4:20,5:40,6:50,7:60,8:70}
  live.payouts=[['単勝',[1],710],['複勝',[1],280],['複勝',[3],110],['複勝',[5],880],['枠連',[1,3],760],['馬連',[1,3],910],['馬単',[1,3],2070],
    ['ワイド',[1,3],500],['ワイド',[1,5],3680],['ワイド',[3,5],1760],['3連複',[1,3,5],7940],['3連単',[1,3,5],12340]]
    .map(([type,numbers,per100])=>({type,numbers,per100}))
  storage.setItem(key,JSON.stringify(value))
}
