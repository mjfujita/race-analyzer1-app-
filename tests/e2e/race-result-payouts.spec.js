import {test,expect} from '@playwright/test'
import {race,horses,demoSnapshots} from '../../dev/fixtures.js'
import {ticketKey} from '../../src/portfolio.js'
import {createCompanionService,createCompanionHandler} from '../../server/companion.js'
import {memoryStore,request} from '../fixtures/companion.js'

test('journal API supplies every payout, final odds and all finishers to the desktop and mobile results list',async({page})=>{
 const state='results-connected-payouts',ownerId=`synthetic-demo-${state}`,store=memoryStore(),now=Date.parse('2026-11-15T07:15:00Z')
 const service=createCompanionService({store,ownerId,now:()=>now}),at='2026-11-15T07:00:00Z'
 const amounts=[['単勝',[1],710],['複勝',[1],280],['複勝',[3],110],['複勝',[5],880],['枠連',[1,3],760],['馬連',[1,3],910],['馬単',[1,3],2070],
 ['ワイド',[1,3],500],['ワイド',[1,5],3680],['ワイド',[3,5],1760],['3連複',[1,3,5],7940],['3連単',[1,3,5],39360]]
 const payouts=amounts.map(([type,numbers,per100])=>({type,numbers,per100,key:ticketKey(type,numbers)}))
 const places=[1,3,5,2,4,6,7,8],finalWinOdds={1:7.1,2:10,3:2,4:20,5:40,6:50,7:60,8:70}
 const results=places.map((horseNo,i)=>({horseNo,rank:i+1})),event={eventId:'synthetic-full-result',kind:'LIVE_RACE',retrievedAt:at,sourceHash:'synthetic',payload:{raceId:race.id,raceDate:race.raceDate,
 priceStatus:'final-visible',releaseFieldSize:8,results,finalWinOdds,payouts,horses:horses.map(h=>({horseNo:h.no,name:h.name,rank:places.indexOf(h.no)+1}))}}
 await service.ingestBundle({schemaVersion:1,kind:'race-companion-bundle',generatedAt:at,status:{state:'ready',lastRunAt:at},races:[{raceId:race.id,raceDate:race.raceDate,race:{...race,horses},snapshots:[demoSnapshots()[2]],observations:[event]}]})
 const handler=createCompanionHandler({service,ownerId,companionToken:'collector-secret-0123456789012345',authenticateDevice:async()=>({id:ownerId}),checkDeviceWrite:()=>{},authenticateUser:async()=>null})
 await page.route('**/api/companion**',async route=>{const req=route.request(),url=new URL(req.url()),response=await request(handler,{token:null,method:req.method(),body:req.method()==='POST'?req.postDataJSON():undefined,query:Object.fromEntries(url.searchParams)});await route.fulfill({status:response.status,contentType:'application/json',body:JSON.stringify(response.body)})})
 const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.clock.setFixedTime(new Date(now));await page.goto('/market-preview.html?state='+state)
 const table=page.getByRole('table',{name:'全レースのグループ結果',exact:true}),row=table.locator('tbody tr').first()
 await expect(row).toContainText('単勝 7.1倍');await expect(row.getByText('39,360円',{exact:true})).not.toBeVisible()
 await row.getByText('確定払戻／100円',{exact:true}).click();await expect(row.getByText('39,360円',{exact:true})).toBeVisible();await expect(row.locator('dt')).toHaveCount(8)
 await expect(row.locator('dd').nth(1)).toContainText('280円');await expect(row.locator('dd').nth(1)).toContainText('110円');await expect(row.locator('dd').nth(1)).toContainText('880円')
 await expect(row.locator('dd').nth(5)).toContainText('500円');await expect(row.locator('dd').nth(5)).toContainText('3,680円');await expect(row.locator('dd').nth(5)).toContainText('1,760円')
 await row.getByText('取得済みの全着順・単勝を見る',{exact:true}).click();await expect(row.locator('li')).toHaveCount(8);await expect(row.locator('li').last()).toContainText('8着')
 await expect(page.getByRole('region',{name:'ACEの事前予測との比較'})).toHaveCount(0)
 await page.setViewportSize({width:1280,height:1000});await page.screenshot({path:'.qa/results-full-payouts-desktop.png',fullPage:true})
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
 for(const cell of await row.locator('td').all()){const b=await cell.boundingBox();expect(b.x).toBeGreaterThanOrEqual(0);expect(b.x+b.width).toBeLessThanOrEqual(390)}
 await page.screenshot({path:'.qa/results-full-payouts-mobile.png',fullPage:true})
 const toggle=row.getByText('確定払戻／100円',{exact:true})
 await toggle.click();await expect(row.getByText('39,360円',{exact:true})).not.toBeVisible()
 await toggle.focus();await page.keyboard.press('Enter');await expect(row.getByText('39,360円',{exact:true})).toBeVisible()
 await toggle.click();await page.screenshot({path:'.qa/results-collapsed-payouts-mobile.png',fullPage:true});expect(errors).toEqual([])
})
test('old image records and pending races show known payouts and explicit missing states',async({page})=>{
 await page.goto('/market-preview.html?state=results-local-review')
 const table=page.getByRole('table',{name:'全レースのグループ結果',exact:true})
 const completed=table.locator('tbody tr').first(),pending=table.locator('tbody tr').last()
 await expect(completed.getByText('12,340円',{exact:true})).not.toBeVisible()
 await completed.getByText('確定払戻／100円',{exact:true}).click();await expect(completed.getByText('12,340円',{exact:true})).toBeVisible()
 await expect(pending.locator('dd').first()).not.toBeVisible();await pending.getByText('確定払戻／100円',{exact:true}).click();await expect(completed.locator('dt')).toHaveCount(8);await expect(completed.locator('dd').first()).toHaveText('未取得')
 await expect(pending).toContainText('結果待ち');await expect(pending.locator('dd')).toHaveText(Array(8).fill('未取得'))
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
})

test('local confirmation URL includes complete payout examples without network access',async({page})=>{
 const calls=[];page.on('request',r=>{if(r.url().includes('/api/companion'))calls.push(r.url())})
 await page.goto('/market-preview.html?state=results-payouts-local-review')
 const row=page.getByRole('table',{name:'全レースのグループ結果',exact:true}).locator('tbody tr').first()
 await expect(row).toContainText('単勝 7.1倍');await expect(row.locator('dd').first()).not.toBeVisible()
 await row.getByText('確定払戻／100円',{exact:true}).click();await expect(row.locator('dd').first()).toBeVisible();await expect(row.locator('dt')).toHaveCount(8);await expect(row).toContainText('12,340円');expect(calls).toEqual([])
})
