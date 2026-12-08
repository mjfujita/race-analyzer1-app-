import test from 'node:test'
import assert from 'node:assert/strict'
import initSqlJs from 'sql.js'
import {fileURLToPath} from 'node:url'
import {readRaceStatistics} from '../src/indexStatistics.js'
const SQL=await initSqlJs({locateFile:name=>fileURLToPath(new URL('../node_modules/sql.js/dist/'+name,import.meta.url))})
const query=(db,sql,params=[])=>{const st=db.prepare(sql);try{st.bind(params);const rows=[];while(st.step())rows.push(st.getAsObject());return rows}finally{st.free()}}

test('PACI databases without race_ability supply all seven indices to the actual application query',()=>{
  const db=new SQL.Database()
  try{
    db.run('CREATE TABLE jrdb_entries(race_key TEXT,horse_no INTEGER,idm REAL,jockey_idx REAL,info_idx REAL,total_idx REAL,training_idx REAL,stable_idx REAL,gekisou_idx REAL)')
    db.run("INSERT INTO jrdb_entries VALUES('race',1,50,2,0,52,10,5,40),('other',1,99,3,3,105,30,40,70)")
    const before=db.export(),rows=readRaceStatistics(db,'race',query)
    assert.deepEqual(rows,[{race_key:'race',horse_no:1,idm:50,jockey_idx:2,info_idx:0,total_idx:52,training_idx:10,stable_idx:5,gekisou_idx:40}])
    assert.deepEqual(db.export(),before)
  }finally{db.close()}
})
test('old schemas keep legacy condition counts and unknown indices without failing or dropping an existing horse',()=>{
  const db=new SQL.Database()
  try{
    db.run('CREATE TABLE race_ability(race_key TEXT,horse_no INTEGER,idm REAL,distance_runs INTEGER)')
    db.run("INSERT INTO race_ability VALUES('race',1,49,4),('race',2,45,2)")
    assert.equal(readRaceStatistics(db,'race',query).length,2)
    db.run('CREATE TABLE jrdb_entries(race_key TEXT,horse_no INTEGER,idm REAL)')
    db.run("INSERT INTO jrdb_entries VALUES('race',1,50)")
    const rows=readRaceStatistics(db,'race',query)
    assert.deepEqual(rows,[{race_key:'race',horse_no:1,idm:50,distance_runs:4},{race_key:'race',horse_no:2,idm:45,distance_runs:2}])
    assert.equal(rows[0].training_idx,undefined)
  }finally{db.close()}
})
