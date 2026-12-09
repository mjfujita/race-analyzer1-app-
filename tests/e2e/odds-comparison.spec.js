import {test,expect} from '@playwright/test'
import {createJournalResult,journalKey} from '../../src/predictionJournal.js'
const panel=page=>page.getByRole('region',{name:'読込オッズの収支比較',exact:true})
const yen=n=>n.toLocaleString('ja-JP')+'円'
async function open(page){
  await page.clock.install({time:new Date('2026-12-12T06:15:00Z')})
  await page.goto('/market-preview.html?state=groups-index-rule-candidate')
  await page.clock.setSystemTime(new Date('2026-12-12T06:25:00Z'))
  await page.getByLabel('観測時点').selectOption('demo-1')
}
async function choose(page){
  await page.getByRole('button',{name:'B群を1着に追加',exact:true}).click()
  await page.getByRole('button',{name:'A群を2着に追加',exact:true}).click()
  await page.getByRole('button',{name:'B群を3着に追加',exact:true}).click()
}
async function records(page){return page.evaluate(()=>JSON.parse(Object.entries(localStorage).find(([k])=>k.startsWith('race-personal-odds-return:'))?.[1]??'{"records":[]}').records)}
async function save(page){await panel(page).getByRole('button',{name:'試算をこのブラウザに保存',exact:true}).click();await expect(panel(page).getByRole('button',{name:'この試算は保存済み',exact:true})).toBeVisible()}
async function prices(page,text){
  const p=panel(page);await p.getByText('組合せの実オッズを読み込む・補う',{exact:true}).click()
  await p.getByLabel('組合せオッズの観測日時（日本時間）').fill('2026-12-12T15:20')
  await p.getByLabel('試算用の組合せ実オッズ').fill(text)
}
test('uses exactly the selected finishing order at 100 yen per ticket, freezes actual prices, survives reload, and never creates a forecast or purchase',async({page})=>{
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await open(page);const p=panel(page)
  await expect(p.getByRole('button',{name:'私の予想を100円ずつで試算'})).toBeDisabled()
  await choose(page)
  await expect(p.getByRole('combobox',{name:'試算する予想'})).toHaveValue('current')
  await expect(p).toContainText('B群 → A群 → B群')
  const original=await page.evaluate(()=>Object.entries(localStorage).filter(([k])=>/race-group-registration:|race-prediction-journal:|race-forecast-ledger:/.test(k)))
  await p.getByRole('button',{name:'私の予想を100円ずつで試算'}).click();await save(page)
  const first=(await records(page))[0]
  expect(first.tickets.length).toBeGreaterThan(3);expect(first.tickets.every(t=>t.stake===100&&t.groups.join('-')==='B-A-B')).toBe(true)
  await expect(p.getByLabel('私の予想の100円試算')).toContainText(yen(first.tickets.length*100))
  await expect(p).toContainText('全買い目の実オッズが揃うまで')
  await prices(page,first.tickets.map((t,i)=>`3連単 ${t.numbers.join('-')} ${50+i}`).join('\n'))
  await p.getByRole('button',{name:'私の予想を100円ずつで試算'}).click();await save(page)
  const all=await records(page);expect(all).toHaveLength(2)
  expect(all[1].tickets.map(t=>t.numbers)).toEqual(first.tickets.map(t=>t.numbers))
  await expect(p.getByRole('table',{name:'私の予想の買い目別100円試算'})).toContainText(yen(5000-first.tickets.length*100))
  await expect(p).not.toContainText('C群以降を2着に追加')
  expect(await page.evaluate(()=>Object.entries(localStorage).filter(([k])=>/race-group-registration:|race-prediction-journal:|race-forecast-ledger:/.test(k)))).toEqual(original)
  await page.getByLabel('観測時点').selectOption('demo-0');await expect(p).toContainText('固定時の試算を保持')
  await page.reload();await panel(page).getByText('このブラウザの試算履歴（2件）',{exact:true}).click()
  await panel(page).getByRole('button',{name:/3連単・\d+点・/}).first().click()
  await expect(panel(page).getByLabel('私の予想の100円試算')).toContainText(`${first.tickets.length}/${first.tickets.length}点`)
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.screenshot({path:'.qa/personal-return-mobile.png'})
  expect(errors).toEqual([])
})
test('saved personal forecasts are the default source and their frozen probabilities are preserved through result settlement',async({page})=>{
  await open(page);await choose(page)
  await page.getByRole('button',{name:'選択した内容で予想を入力',exact:true}).click()
  await page.getByRole('button',{name:'私の予想を登録する',exact:true}).click()
  const p=panel(page);await expect(p).toContainText('保存時の分類・除外馬・確率で計算')
  const plans=await page.evaluate(()=>JSON.parse(Object.entries(localStorage).find(([k])=>k.startsWith('race-prediction-journal:'))[1]).predictions)
  const forecast=plans.at(-1)
  await p.getByRole('button',{name:'私の予想を100円ずつで試算'}).click();await save(page)
  let r=(await records(page))[0];expect(r.source.id).toBe(forecast.id);expect(r.source.probabilities).toEqual(forecast.probabilities)
  expect(r.tickets.map(t=>t.numbers)).toEqual(forecast.tickets.map(t=>t.numbers))
  await prices(page,`3連単 ${r.tickets[0].numbers.join('-')} 50`)
  await p.getByRole('button',{name:'私の予想を100円ずつで試算'}).click();await save(page)
  r=(await records(page))[1]
  const result=createJournalResult({raceId:r.race.id,raceDate:r.race.raceDate,numbers:r.tickets[0].numbers,payouts:[{type:'3連単',per100:4500}],source:'user-image'},'2026-12-12T07:00:00Z','fixture-result')
  const key=journalKey('synthetic-demo-groups-index-rule-candidate',r.race.raceDate)
  await page.clock.setSystemTime(new Date('2026-12-12T07:00:00Z'))
  await page.evaluate(({key,result})=>{const data=JSON.parse(localStorage.getItem(key));data.results=[result];localStorage.setItem(key,JSON.stringify(data))},{key,result})
  await page.reload();await panel(page).getByText('このブラウザの試算履歴（2件）',{exact:true}).click()
  await panel(page).getByRole('button',{name:/3連単・\d+点・/}).first().click()
  await expect(panel(page)).toContainText('確定払戻 4,500円');await expect(panel(page)).toContainText('想定払戻との差 -500円')
  await panel(page).getByRole('button',{name:'この確定結果の照合を追記保存'}).click();await expect(panel(page)).toContainText('追記保存しました')
  const stored=await page.evaluate(()=>JSON.parse(Object.entries(localStorage).find(([k])=>k.startsWith('race-personal-odds-return:'))[1]))
  expect(stored.records[1]).toEqual(r);expect(stored.settlements).toHaveLength(1)
})
test('empty source, malformed quotes and corrupt histories do not fabricate a forecast or erase records',async({page})=>{
  await open(page);await choose(page);await prices(page,'3連単 1-2-3 50')
  const p=panel(page);await p.getByLabel('組合せオッズの観測日時（日本時間）').fill('')
  await p.getByRole('button',{name:'私の予想を100円ずつで試算'}).click();await expect(p.getByRole('alert')).toContainText('観測日時')
  await page.evaluate(()=>localStorage.setItem('race-personal-odds-return:v1:synthetic-demo-groups-index-rule-candidate:2026-12-12:INDEX261212','{broken'))
  await page.reload();await expect(panel(page).getByRole('alert')).toContainText('上書きしていません')
  await expect(panel(page).getByRole('button',{name:'私の予想を100円ずつで試算'})).toBeDisabled()
})
