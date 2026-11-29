import test from 'node:test'
import assert from 'node:assert/strict'
import {race,horses} from '../dev/fixtures.js'
import {raceResultDetails,resultPayoutRows,payoutTypes} from '../src/raceResultDetails.js'
import {createCompanionService} from '../server/companion.js'
import {memoryStore} from './fixtures/companion.js'
const at='2026-11-15T07:00:00Z',now=Date.parse(at)
const payouts=[
 {type:'単勝',numbers:[1],per100:710,popularity:4},
 ...[1,3,5].map((no,i)=>({type:'複勝',numbers:[no],per100:200+i*10})),
 {type:'枠連',numbers:[1,1],per100:500},
 {type:'馬連',numbers:[3,1],per100:900},
 {type:'馬単',numbers:[1,3],per100:2100},
 ...[[1,3],[1,5],[3,5]].map(numbers=>({type:'ワイド',numbers,per100:1000})),
 {type:'3連複',numbers:[1,3,5],per100:4680},
 {type:'3連単',numbers:[1,3,5],per100:54330},
]
const live=(changes={})=>({eventId:'final',kind:'LIVE_RACE',retrievedAt:at,payload:{raceId:race.id,raceDate:race.raceDate,priceStatus:'final-visible',
 finalWinOdds:{1:7.1,2:10,3:3,4:20,5:30,6:50,7:60,8:70},
 horses:horses.map((h,i)=>({horseNo:h.no,name:h.name,rank:i+1,popularity:i+1})),payouts,...changes}})
test('projects all eight payout types, every place/wide combination, frames and final odds without modifying the source',()=>{
 const events=[live()],before=structuredClone(events),detail=raceResultDetails(race,events,now)
 assert.equal(detail.payouts.length,12);assert.equal(new Set(detail.payouts.map(p=>p.type)).size,8)
 assert.deepEqual(detail.payouts.find(p=>p.type==='枠連').numbers,[1,1]);assert.deepEqual(detail.payouts.find(p=>p.type==='馬連').numbers,[1,3])
 assert.equal(detail.horses[0].winOdds,7.1);assert.equal(detail.payouts[0].popularity,4);assert.equal(detail.horses.length,8)
 assert.deepEqual(events,before)
})
test('foreign days, other races, future, pre-start and nonfinal prices cannot become result evidence',()=>{
 for(const event of [live({raceId:'other'}),live({raceDate:'20261114'}),{...live(),retrievedAt:'2026-11-16T00:00:00Z'},
 {...live(),retrievedAt:'2026-11-15T06:00:00Z'},live({priceStatus:'timestamped'})])assert.equal(raceResultDetails(race,[event],now),null)
})
test('only latest published payout revision is used, without resurrecting old selections after corrections',()=>{
 const corrected={eventId:'correction',kind:'HJC',retrievedAt:'2026-11-15T07:01:00Z',payload:{raceId:race.id,raceDate:race.raceDate,status:'published',payouts:[{type:'単勝',numbers:[3],per100:500}]}}
 const detail=raceResultDetails(race,[live(),corrected],now+60000)
 assert.equal(detail.payouts.length,1);assert.deepEqual(detail.payouts[0].numbers,[3]);assert.equal(detail.horses.length,8)
 assert.equal(raceResultDetails(race,[{...corrected,payload:{...corrected.payload,status:'pending'}}],now+60000),null)
})
test('invalid payouts are excluded; dead heats and contradictory amounts remain visible',()=>{
 const detail=raceResultDetails(race,[live({payouts:[...payouts,{type:'単勝',numbers:[3],per100:500},{type:'単勝',numbers:[1],per100:999},
 {type:'複勝',numbers:[1],per100:-1},{type:'枠連',numbers:[9,1],per100:100},{type:'馬単',numbers:[1,1],per100:100},{type:'3連単',numbers:[1,3,5],per100:54330}]})],now)
 assert.equal(detail.payouts.length,14)
 const rows=resultPayoutRows(detail,null);assert.equal(rows.find(r=>r.type==='単勝').rows.length,3)
 assert.ok(rows.find(r=>r.type==='単勝').rows.filter(r=>r.numbers[0]===1).every(r=>r.conflict))
 assert.equal(rows.find(r=>r.type==='複勝').rows.length,3);assert.equal(rows.find(r=>r.type==='ワイド').rows.length,3)
})
test('legacy image/manual records supplement the matching tickets without suppressing other dividends',()=>{
 const detail=raceResultDetails(race,[live()],now),manual={status:'normal',source:'user-image',numbers:[1,3,5],payouts:[{type:'馬単',per100:2100},{type:'3連単',per100:54330}]}
 const rows=resultPayoutRows(detail,manual);assert.deepEqual(rows.map(r=>r.type),payoutTypes);assert.equal(rows.flatMap(r=>r.rows).length,12)
 assert.equal(resultPayoutRows(null,manual).flatMap(r=>r.rows).length,2)
 assert.equal(resultPayoutRows(null,{...manual,status:'held'}).flatMap(r=>r.rows).length,0)
})
test('journal API returns result details for unpredicted races, with no new stored objects',async()=>{
 const store=memoryStore(),service=createCompanionService({store,ownerId:'owner',now:()=>now})
 const event=live();event.sourceHash='synthetic';
 await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:at,status:{state:'ready',lastRunAt:at},races:[{
 raceId:race.id,raceDate:race.raceDate,race:{...race,horses},snapshots:[],observations:[event]}]})
 const count=store.files.size,data=await service.getPredictionJournal({raceDate:race.raceDate})
 assert.equal(data.resultDetails.length,1);assert.equal(data.resultDetails[0].payouts.length,12)
 assert.deepEqual(data.predictions,[]);assert.equal(store.files.size,count)
})
