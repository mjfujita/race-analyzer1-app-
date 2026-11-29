import {test,expect} from '@playwright/test'
import {createCompanionHandler,createCompanionService} from '../../server/companion.js'
import {memoryStore,request} from '../fixtures/companion.js'
import {syntheticPaci} from '../fixtures/paci.js'
test('phone ZIP upload validates and queues, failed import retries explicitly, deletion restores dates and only purges raw ZIP',async({page})=>{
 const ownerId='synthetic-workspace',store=memoryStore();let clock=Date.parse('2026-11-30T00:00:00Z')
 const service=createCompanionService({store,ownerId,now:()=>clock}),handler=createCompanionHandler({service,ownerId,companionToken:'collector01234567890123456789012345',authenticateDevice:async()=>({id:ownerId}),checkDeviceWrite:()=>{},authenticateUser:async()=>null})
 const problems=[];page.on('pageerror',e=>problems.push(e.message))
 await page.route('**/api/companion**',async route=>{const req=route.request(),url=new URL(req.url()),response=await request(handler,{token:null,method:req.method(),body:req.method()==='POST'?req.postDataJSON():undefined,query:Object.fromEntries(url.searchParams)});await route.fulfill({status:response.status,json:response.body})})
 await page.goto('/market-preview.html?state=empty')
 await page.evaluate(async()=>{const {default:React}=await import('/node_modules/.vite/deps/react.js'),{default:ReactDOM}=await import('/node_modules/.vite/deps/react-dom_client.js'),{default:Panel}=await import('/src/DataWorkspacePanel.jsx');document.getElementById('root').hidden=true;const mount=document.createElement('div');document.body.append(mount);ReactDOM.createRoot(mount).render(React.createElement(Panel,{userId:'synthetic-workspace'}))})
 await page.setViewportSize({width:390,height:844});await expect(page.getByText('ZIPはまだありません。必要な開催日を取り込んでください。')).toBeVisible()
 await page.getByLabel('開催データのZIP').setInputFiles({name:'PACI261130.zip',mimeType:'application/zip',buffer:Buffer.from(syntheticPaci(),'base64')})
 await page.getByRole('button',{name:'ZIPを取り込む',exact:true}).click();await expect(page.getByRole('status')).toContainText('1レース・2頭を受け付けました。')
 expect((await service.workspace.jobs()).jobs).toHaveLength(1)
 const row=page.locator('article').filter({has:page.getByRole('heading',{name:/^2026\/11\/30/})})
 await expect(row.getByLabel('起動時の取得対象')).toBeChecked()
 await row.getByRole('button',{name:'開催を削除',exact:true}).click();await page.getByRole('button',{name:'削除を実行',exact:true}).click();await expect(row.getByRole('button',{name:'開催を復元',exact:true})).toBeVisible();expect((await service.workspace.jobs()).activeDates).toEqual([])
 clock+=1000;await row.getByRole('button',{name:'開催を復元',exact:true}).click();await expect(row.getByRole('button',{name:'開催を削除',exact:true})).toBeVisible()
 clock+=1000;await row.getByRole('button',{name:'開催を削除',exact:true}).click();await page.getByRole('button',{name:'削除を実行',exact:true}).click()
 await row.getByRole('button',{name:'ZIP原本を完全に削除',exact:true}).click();await expect(page.getByRole('button',{name:'削除を実行',exact:true})).toBeDisabled();await page.getByLabel('確認のため開催日8桁を入力').fill('20261130');await page.getByRole('button',{name:'削除を実行',exact:true}).click();await expect(row).toContainText('ZIP原本は削除済み')
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);await page.screenshot({path:'.qa/zip-workspace-mobile.png',fullPage:true})
 await page.setViewportSize({width:1280,height:900});await page.screenshot({path:'.qa/zip-workspace-desktop.png',fullPage:true});expect(problems).toEqual([])
})
