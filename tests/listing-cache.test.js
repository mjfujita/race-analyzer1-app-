import test from 'node:test'
import assert from 'node:assert/strict'
import {readListingCache,writeListingCache} from '../src/listingCache.js'
const now=Date.parse('2026-12-09T04:00:00Z')
function storage(){const rows=new Map();return {get length(){return rows.size},key:i=>[...rows.keys()][i],getItem:k=>rows.get(k)??null,setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k),rows}}
const catalog={schemaVersion:1,availableRaces:[{id:'R1',raceDate:'20261206'}]}
test('listing cache is scoped to its owner, kind and current Japan day',()=>{
 const s=storage();assert.equal(writeListingCache('owner','catalog',catalog,s,now),true)
 assert.deepEqual(readListingCache('owner','catalog',s,now),catalog)
 assert.equal(readListingCache('other','catalog',s,now),null)
 assert.equal(readListingCache('owner','dashboard',s,now),null)
 assert.equal(readListingCache('owner','catalog',s,now+86400000),null)
 assert.equal(readListingCache('owner','catalog',s,now-1),null)
})
test('missing, corrupt and malformed listing copies fall back to normal network loading',()=>{
 const s=storage();assert.equal(readListingCache('owner','catalog',s,now),null)
 assert.equal(writeListingCache('owner','catalog',{schemaVersion:1,availableRaces:[{id:'foreign',raceDate:'bad'}]},s,now),false)
 writeListingCache('owner','catalog',catalog,s,now)
 s.setItem(s.key(0),'{broken');assert.equal(readListingCache('owner','catalog',s,now),null)
 assert.equal(writeListingCache('owner','dashboard',{schemaVersion:1,date:'20261208',races:[]},s,now),false)
})
test('a failed optional cache write does not touch saved predictions or fail the fetched view',()=>{
 const s=storage();s.setItem('race-prediction-journal:v1:owner:20261209','saved')
 const old=s.setItem;s.setItem=(key,value)=>{if(key.startsWith('race-companion-cache:'))throw new Error('storage unavailable');return old(key,value)}
 assert.equal(writeListingCache('owner','catalog',catalog,s,now),false)
 assert.equal(s.getItem('race-prediction-journal:v1:owner:20261209'),'saved')
})
