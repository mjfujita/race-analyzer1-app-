import {test,expect} from '@playwright/test'
import initSqlJs from 'sql.js'
import {gzipSync} from 'node:zlib'
import {race,horses} from '../../dev/fixtures.js'
import {createDeviceAuth,createDeviceHandler,checkDeviceOrigin} from '../../server/deviceAuth.js'
import {createCompanionService,createCompanionHandler} from '../../server/companion.js'
import {memoryStore,request} from '../fixtures/companion.js'
import {createPrediction,createJournalResult} from '../../src/predictionJournal.js'
import {createGroupRegistration} from '../../src/groupRegistration.js'

async function connect(page,{stamp='2026-11-23T00:00:00Z',result=false,meetingDate='20261123',beforeOpen,startOnHome=false}={}){
  const ownerId='synthetic-catalog-owner',store=memoryStore()
  const auth=createDeviceAuth({store,ownerId,authenticateAccount:async()=>({id:ownerId})})
  const device=createDeviceHandler({auth,createDbUrl:async()=>'/fixture-old-paci.gz'})
  const service=createCompanionService({store,ownerId,now:()=>Date.parse(stamp)})
  const companion=createCompanionHandler({service,ownerId,authenticateUser:async()=>null,
    authenticateDevice:async req=>(await auth.authenticateDevice(req))?.user,checkDeviceWrite:checkDeviceOrigin})
  const registered=await request(device,{method:'POST',body:{action:'register'},headers:{host:'127.0.0.1:4183',origin:'http://127.0.0.1:4183','x-race-device':'1'}})
  const races=['03','05'].flatMap(placeCode=>Array.from({length:12},(_,i)=>{
    const id=`${placeCode}2656${String(i+1).padStart(2,'0')}`
    return {raceId:id,raceDate:meetingDate,race:{...race,id,raceDate:meetingDate,placeCode,raceNo:i+1,
      name:`${placeCode==='05'?'東京':'福島'}の当日レース${i+1}`,distance:1600,postTime:`${String(9+Math.floor(i/2)).padStart(2,'0')}${i%2?'30':'00'}`,horses},snapshots:[],observations:[],...(result&&placeCode==='05'&&i===0?{context:{raceId:id,raceDate:'20261123',retrievedAt:'2026-11-23T00:05:00Z',horses:horses.map(h=>({horseNo:h.no})),results:[{horseNo:2,rank:1},{horseNo:1,rank:2},{horseNo:3,rank:3}]}}:{})}
  }))
  await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:stamp,status:{state:'ready'},races})
  await beforeOpen?.({service,races,store,ownerId})
  const SQL=await initSqlJs(),db=new SQL.Database()
  db.run(`CREATE TABLE jrdb_races (race_key TEXT,race_date TEXT,place_code TEXT,race_no INTEGER,post_time TEXT,distance INTEGER,surface_code TEXT,grade TEXT,field_size INTEGER,race_name TEXT);
    INSERT INTO jrdb_races VALUES ('OLD260101','20261115','03',1,'0940',1150,'2','',2,'保存済みの過去レース');
    CREATE TABLE jrdb_horses (id TEXT); CREATE TABLE jrdb_results (id TEXT);
    CREATE TABLE race_evaluations (race_key TEXT,payload TEXT,evaluator_version TEXT,evaluated_at TEXT); CREATE TABLE race_summaries (race_key TEXT);`)
  const bytes=gzipSync(db.export());db.close()
  const control={fail:false,empty:false,progressFail:false,detailFail:false,detailRequests:0,holdDetail:false,detailRelease:null,dbRequests:0,requests:0,release:null}
  const ready=new Promise(resolve=>{control.release=resolve})
  await page.clock.setFixedTime(new Date(stamp))
  await page.setViewportSize({width:390,height:844})
  await page.route('**/fixture-bootstrap',route=>route.fulfill({status:200,headers:registered.headers,json:registered.body}))
  await page.route('**/fixture-old-paci.gz',route=>{control.dbRequests++;return route.fulfill({status:200,contentType:'application/gzip',body:bytes})})
  await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url()),headers=await req.allHeaders()
    if(url.searchParams.has('dashboard')){
      // Simulate a dashboard that never completes before the user leaves the home page.
      return route.abort('timedout')
    }
    if(url.searchParams.has('raceId')&&!url.searchParams.has('capture')&&!url.searchParams.has('journal')){
      control.detailRequests++
      if(control.holdDetail)await new Promise(resolve=>{control.detailRelease=resolve})
    }
    if(url.searchParams.has('raceId')&&!url.searchParams.has('capture')&&control.detailFail)return route.fulfill({status:503,json:{error:{message:'レース情報の取得に失敗しました。'}}})
    if(url.searchParams.has('progress')&&control.progressFail)return route.fulfill({status:503,json:{error:{message:'結果サーバーに接続できません。'}}})
    if(url.searchParams.has('catalog')){
      control.requests++;await ready
      if(control.fail)return route.fulfill({status:503,json:{error:{message:'同期サーバーに接続できません。'}}})
      if(control.empty)return route.fulfill({json:{schemaVersion:1,date:'20261123',availableRaces:[]}})
    }
    const response=await request(url.pathname==='/api/device'?device:companion,{method:req.method(),token:null,
      headers:{...headers,host:url.host},query:Object.fromEntries(url.searchParams),body:req.postData()??undefined})
    await route.fulfill({status:response.status,headers:response.headers,json:response.body})
  })
  await page.goto('/fixture-bootstrap');await page.goto('/')
  if(!startOnHome){
    await page.getByRole('button',{name:'過去開催・PACIレース一覧',exact:true}).click()
    await expect(page.getByLabel('開催日')).toHaveValue('20261115')
  }
  return control
}

test('mobile archive loads today from its own API with an old cached PACI and failed dashboard',async({page})=>{
  const control=await connect(page)
  await expect(page.getByText('最新の開催一覧を確認しています…')).toBeVisible()
  await expect(page.getByLabel('開催日')).toBeDisabled()
  control.release()
  await expect(page.getByLabel('開催日')).toHaveValue('20261123')
  await expect(page.getByLabel('開催日').getByRole('option')).toHaveText(['2026/11/23 (月) (24R)','2026/11/15 (日) (1R)'])
  await expect(page.getByRole('button',{name:/のレース情報$/})).toHaveCount(24)
  await expect(page.getByRole('region',{name:'選択開催の取込件数'})).toContainText('24')
  await expect(page.getByRole('region',{name:'選択開催の取込件数'})).toContainText('192')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({path:'.qa/catalog-mobile-fixture.png',fullPage:true})
  await page.getByLabel('開催日').selectOption('20261115')
  await page.getByRole('button',{name:'開催一覧を再取得'}).click()
  await expect(page.getByRole('button',{name:'開催一覧を再取得'})).toBeEnabled()
  await expect(page.getByLabel('開催日')).toHaveValue('20261115')
  await page.getByLabel('開催日').selectOption('20261123')
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await expect(page.getByRole('heading',{name:'東京1R 東京の当日レース1'})).toBeVisible()
  expect(control.requests).toBeGreaterThanOrEqual(2)
})

test('catalog failures are visible and retry replaces the old-only archive with today',async({page})=>{
  const control=await connect(page);control.fail=true;control.release()
  await expect(page.getByRole('alert')).toContainText('開催一覧を取得できませんでした。')
  await expect(page.getByLabel('開催日')).toHaveValue('20261115')
  control.fail=false
  await page.getByRole('button',{name:'開催一覧を再取得'}).click()
  await expect(page.getByLabel('開催日')).toHaveValue('20261123')
  await expect(page.getByRole('alert')).toHaveCount(0)
  await page.getByLabel('開催日').selectOption('20261123')
  control.empty=true
  await page.getByRole('button',{name:'開催一覧を再取得'}).click()
  await expect(page.getByText('同期済みの開催情報がありません。保存済みPACIから開催日を選べます。')).toBeVisible()
  await expect(page.getByLabel('開催日')).toHaveValue('20261115')
})

test('catalog shows independent deadline, post and result states, opens that race information, and preserves mobile navigation',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  const control=await connect(page,{stamp:'2026-11-23T03:23:00Z',result:true});control.release()
  const tokyo=page.getByRole('region',{name:'東京のレース一覧',exact:true})
  const finished=tokyo.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true})
  await expect(finished).toContainText('結果反映済み')
  await expect(finished).toContainText('発走時刻経過')
  await expect(finished).toContainText('判断締切 08:50 ／ 発走 09:00')
  const cutoff=tokyo.getByRole('button',{name:'東京8R 東京の当日レース8のレース情報',exact:true})
  await expect(cutoff).toContainText('判断締切 12:20 ／ 発走 12:30')
  await expect(cutoff).toContainText('判断締切')
  const upcoming=tokyo.getByRole('button',{name:'東京9R 東京の当日レース9のレース情報',exact:true})
  await expect(upcoming).toContainText('判断締切前')
  await expect(tokyo.getByRole('button',{name:'東京7R 東京の当日レース7のレース情報',exact:true})).toContainText('結果待ち')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({path:'.qa/race-progress-list-mobile.png',fullPage:true})
  await finished.click()
  await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(0)
  await expect(page.getByRole('button',{name:'レース情報',exact:true})).toHaveAttribute('aria-current','page')
  await expect(page.getByRole('region',{name:'レースの進行状況'})).toContainText('結果反映済み')
  await expect(page.getByRole('region',{name:'取り込んだレース結果'})).toContainText('2番')
  await page.getByRole('button',{name:'各馬の能力・パドック →',exact:true}).click()
  await expect(page.getByRole('heading',{name:'各馬の能力・今回の評価',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'レース情報',exact:true}).click()
  await expect(page.getByRole('region',{name:'レースの進行状況'})).toContainText('08:50')
  await page.screenshot({path:'.qa/race-progress-info-mobile.png',fullPage:true})
  expect(errors).toEqual([])
})

test('progress failure does not block opening a race, and retry restores result state',async({page})=>{
  const control=await connect(page,{stamp:'2026-11-23T03:23:00Z',result:true});control.progressFail=true;control.release()
  await expect(page.getByRole('alert')).toContainText('結果の取込状況を確認できません')
  const card=page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true})
  await expect(card).toBeEnabled();await expect(card).toContainText('結果の状態を再確認')
  control.progressFail=false
  await page.getByRole('button',{name:'結果の状態を再取得'}).click()
  await expect(card).toContainText('結果反映済み')
  await card.click()
  await expect(page.getByRole('heading',{name:'東京1R 東京の当日レース1'})).toBeVisible()
})


test('a failed detail request keeps the catalog usable and retry opens the chosen race',async({page})=>{
  const control=await connect(page);control.detailFail=true;control.release()
  const card=page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true})
  await card.click()
  await expect(page.getByRole('alert')).toContainText('レース情報の取得に失敗しました。')
  await expect(card).toBeEnabled()
  control.detailFail=false
  await card.click()
  await expect(page.getByRole('heading',{name:'東京1R 東京の当日レース1'})).toBeVisible()
})


test('tomorrow is selectable with an old cached PACI database and a failed dashboard before the meeting day',async({page})=>{
  const control=await connect(page,{stamp:'2026-11-27T09:00:00Z',meetingDate:'20261128'})
  control.release()
  await expect(page.getByLabel('開催日')).toHaveValue('20261128')
  await expect(page.getByLabel('開催日').getByRole('option')).toHaveText(['2026/11/28 (土) (24R)','2026/11/15 (日) (1R)'])
  await expect(page.getByRole('button',{name:/のレース情報$/})).toHaveCount(24)
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await expect(page.getByRole('heading',{name:'東京1R 東京の当日レース1',exact:true})).toBeVisible()
  await page.getByRole('button',{name:'別のレースを選ぶ',exact:true}).click()
  await page.getByLabel('開催日').selectOption('20261115')
  await page.getByRole('button',{name:'開催一覧を再取得',exact:true}).click()
  await expect(page.getByRole('button',{name:'開催一覧を再取得',exact:true})).toBeEnabled()
  await expect(page.getByLabel('開催日')).toHaveValue('20261115')
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('yesterday remains selectable after rollover and restores saved predictions, registered groups and results from cloud',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message))
  let service,store,original,records
  const control=await connect(page,{stamp:'2026-11-30T00:00:00Z',meetingDate:'20261129',beforeOpen:async setup=>{
    ;({service,store}=setup)
    const current=setup.races.filter(r=>r.race.placeCode==='05').map(r=>({...r,raceDate:'20261130',race:{...r.race,raceDate:'20261130',name:'今日のレース'}}))
    await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:'2026-11-30T00:00:00Z',status:{state:'ready'},races:current})
    const race=setup.races.find(r=>r.race.placeCode==='05').race
    const snapshot={schemaVersion:2,id:'yesterday-odds',raceId:race.id,raceDate:race.raceDate,kind:'observed',time:'08:40',observedAt:'2026-11-28T23:40:00Z',sourcePublishedAt:'2026-11-28T23:40:00Z',retrievedAt:'2026-11-28T23:41:00Z',source:'synthetic-history',revisionOf:null,odds:{1:3,2:3.5,3:8,4:9,5:20,6:25,7:80,8:100}}
    await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:'2026-11-30T00:00:00Z',status:{state:'ready'},races:[{...setup.races.find(r=>r.race.placeCode==='05'),snapshots:[snapshot]}]})
    const input={race,field:horses.map(({no,name})=>({no,name})),snapshot}
    records={prediction:createPrediction({...input,type:'3連単',slots:[['A'],['B'],['C']],note:'昨日保存した予想'},'2026-11-28T23:45:00Z','yesterday-prediction'),
      registration:createGroupRegistration(input,'2026-11-28T23:44:00Z','yesterday-groups'),
      result:createJournalResult({raceId:race.id,raceDate:race.raceDate,numbers:[1,3,5],payouts:[{type:'3連単',per100:10050}]},'2026-11-29T00:10:00Z','yesterday-result')}
    await service.saveJournalRecord(records.prediction);await service.saveGroupRegistration(records.registration);await service.saveJournalRecord(records.result)
    original=structuredClone([...store.files])
  }})
  control.release()
  await expect(page.getByLabel('開催日').getByRole('option')).toHaveText(['2026/11/30 (月) (12R)','2026/11/29 (日) (24R)','2026/11/15 (日) (1R)'])
  await page.getByLabel('開催日').selectOption('20261129')
  await expect(page.getByRole('button',{name:/のレース情報$/})).toHaveCount(24)
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await page.getByRole('navigation',{name:'選択中のレースの分析'}).getByRole('button',{name:'予想・結果',exact:true}).click()
  await page.getByRole('button',{name:'選択レースの予想・照合',exact:true}).click()
  const saved=page.getByRole('region',{name:'保存したグループ判断'})
  await expect(saved).toContainText('昨日保存した予想')
  await expect(saved.getByRole('region',{name:'保存した予想'})).toContainText('A → B → C')
  await expect(saved.getByRole('region',{name:'このレースの結果'})).toContainText('A → B → C')
  await expect(saved).toContainText('10,050円')
  const restored=await service.getPredictionJournal({raceDate:'20261129'})
  expect(restored.predictions).toEqual([records.prediction]);expect(restored.registrations).toEqual([records.registration]);expect(restored.results).toEqual([records.result])
  expect([...store.files].filter(([path])=>!path.endsWith('/viewer-activity.json'))).toEqual(original.filter(([path])=>!path.endsWith('/viewer-activity.json')))
  expect(errors).toEqual([])
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({path:'.qa/retained-prediction-mobile.png',fullPage:true})
})


test('home defers archive and PACI downloads until the archive is requested',async({page})=>{
  const control=await connect(page,{startOnHome:true})
  await expect(page.getByRole('heading',{name:'本日のレース',exact:true})).toBeVisible()
  expect(control.requests).toBe(0);expect(control.dbRequests).toBe(0)
  control.release()
  await page.getByRole('button',{name:'過去開催・PACIレース一覧',exact:true}).click()
  await expect(page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true})).toBeVisible()
  await expect.poll(()=>control.dbRequests).toBe(1)
  expect(control.requests).toBe(1)
})

test('a loaded race opens from its owner cache while refresh is blocked, and reuses the first response',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message))
  let service,source
  const control=await connect(page,{beforeOpen:setup=>{service=setup.service;source=setup.races.find(item=>item.race.placeCode==='05'&&item.race.raceNo===1)}});control.release()
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await expect(page.getByRole('heading',{name:'東京1R 東京の当日レース1',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'保存済みデータと同期',exact:true})).toBeEnabled()
  expect(control.detailRequests).toBe(1)
  await page.getByRole('button',{name:'別のレースを選ぶ',exact:true}).click()
  control.holdDetail=true
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await expect(page.getByRole('heading',{name:'東京1R 東京の当日レース1',exact:true})).toBeVisible()
  await expect(page.getByText('保存済みの情報を先に表示しています。最新情報を確認中です。',{exact:true})).toBeVisible()
  await expect.poll(()=>control.detailRequests).toBe(2)
  await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:'2026-11-23T00:00:01Z',status:{state:'ready'},races:[{...source,race:{...source.race,name:'更新されたレース'}}]})
  control.holdDetail=false;control.detailRelease()
  await expect(page.getByRole('heading',{name:'東京1R 更新されたレース',exact:true})).toBeVisible()
  await expect(page.getByText('保存済みの情報を先に表示しています。最新情報を確認中です。',{exact:true})).toHaveCount(0)
  await page.getByRole('button',{name:'別のレースを選ぶ',exact:true}).click();control.detailFail=true
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await expect(page.getByRole('heading',{name:'東京1R 更新されたレース',exact:true})).toBeVisible()
  await expect(page.getByText('保存済みの情報を先に表示しています。最新情報の取得に失敗しました。「保存済みデータと同期」で再試行できます。',{exact:true})).toBeVisible()
  control.detailFail=false
  await page.getByRole('button',{name:'保存済みデータと同期',exact:true}).click()
  await expect(page.getByText(/保存済みの情報を先に表示しています/)).toHaveCount(0)
  expect(errors).toEqual([])
})


test('a failed page module shows recovery while common navigation remains usable',async({page})=>{
  await page.route('**/src/GroupWorkspace.jsx*',route=>route.abort('failed'))
  const control=await connect(page);control.release()
  await page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true}).click()
  await page.getByRole('button',{name:'グループ・買い目',exact:true}).click()
  await expect(page.getByRole('heading',{name:'画面を読み込めませんでした',exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'画面を再読み込み',exact:true})).toBeEnabled()
  await page.getByRole('button',{name:'レース情報',exact:true}).click()
  await expect(page.getByRole('region',{name:'レースの進行状況',exact:true})).toBeVisible()
})


test('the archived meeting list survives reload and stays usable while its update is blocked',async({page})=>{
  const control=await connect(page);control.release()
  const race=page.getByRole('button',{name:'東京1R 東京の当日レース1のレース情報',exact:true})
  await expect(race).toBeVisible()
  let release
  await page.route('**/api/companion?catalog=1',async route=>{
    await new Promise(resolve=>{release=resolve})
    await route.fulfill({status:503,json:{error:{message:'テストの通信失敗'}}})
  })
  await page.reload()
  await page.getByRole('button',{name:'過去開催・PACIレース一覧',exact:true}).click()
  await expect(race).toBeVisible();await expect(race).toBeEnabled()
  await expect(page.getByText('保存済みの開催一覧を表示しています。最新情報を確認中です。',{exact:true})).toBeVisible()
  await expect(page.getByLabel('開催日')).toBeEnabled()
  await expect.poll(()=>Boolean(release)).toBe(true);release()
  await expect(page.getByRole('alert')).toContainText('テストの通信失敗')
  await expect(race).toBeVisible()
})
