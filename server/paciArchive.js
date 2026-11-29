import {inflateRawSync} from 'node:zlib'
import {createHash} from 'node:crypto'

const fail=()=>{throw new Error('PACIのZIP形式・開催日・出走馬を確認してください。')}
const crcTable=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0})
const crc32=bytes=>{let crc=0xffffffff;for(const b of bytes)crc=crcTable[(crc^b)&255]^(crc>>>8);return (crc^0xffffffff)>>>0}
export function inspectPaciArchive(base64,filename){
  if(typeof base64!=='string'||base64.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)||!/^PACI\d{6}[^/\\]*\.zip$/i.test(filename??''))fail()
  const bytes=Buffer.from(base64,'base64');if(bytes.length<22||bytes.toString('base64')!==base64)fail()
  let end=-1
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break}
  if(end<0||bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6)||end+22+bytes.readUInt16LE(end+20)!==bytes.length)fail()
  const count=bytes.readUInt16LE(end+10),files=new Map();let offset=bytes.readUInt32LE(end+16),total=0
  if(count<2||count>64||bytes.readUInt16LE(end+8)!==count||offset>=end)fail()
  for(let i=0;i<count;i++){
    if(offset+46>end||bytes.readUInt32LE(offset)!==0x02014b50)fail()
    const flags=bytes.readUInt16LE(offset+8),method=bytes.readUInt16LE(offset+10),compressed=bytes.readUInt32LE(offset+20),size=bytes.readUInt32LE(offset+24),len=bytes.readUInt16LE(offset+28),extra=bytes.readUInt16LE(offset+30),comment=bytes.readUInt16LE(offset+32),local=bytes.readUInt32LE(offset+42)
    if(flags&1||![0,8].includes(method)||offset+46+len+extra+comment>end||local+30>bytes.length)fail()
    const name=bytes.subarray(offset+46,offset+46+len).toString('ascii')
    if(!/^[A-Z]{2,3}\d{6}\.txt$/i.test(name)||files.has(name.toUpperCase())||size>30000000||size/Math.max(1,compressed)>500||(total+=size)>100000000||bytes.readUInt32LE(local)!==0x04034b50)fail()
    const localLen=bytes.readUInt16LE(local+26)
    if(localLen!==len||bytes.subarray(local+30,local+30+localLen).toString('ascii')!==name||bytes.readUInt16LE(local+8)!==method||bytes.readUInt16LE(local+6)!==flags)fail()
    const start=local+30+localLen+bytes.readUInt16LE(local+28)
    if(start+compressed>offset)fail()
    const packed=bytes.subarray(start,start+compressed),data=method===0?packed:inflateRawSync(packed,{maxOutputLength:size})
    if(data.length!==size||crc32(data)!==bytes.readUInt32LE(offset+16))fail()
    files.set(name.toUpperCase(),data);offset+=46+len+extra+comment
  }
  if(offset!==end)fail()
  const suffix=/^PACI(\d{6})/i.exec(filename)[1],date='20'+suffix
  if(!Number.isFinite(Date.parse(`${date.slice(0,4)}-${date.slice(4,6)}-${date.slice(6,8)}T00:00:00Z`)))fail()
  if([...files.keys()].some(name=>!name.endsWith(suffix+'.TXT')))fail()
  const bac=files.get('BAC'+suffix+'.TXT'),kyi=files.get('KYI'+suffix+'.TXT');if(!bac||!kyi)fail()
  const lines=data=>{const result=[];let start=0;for(let i=0;i<=data.length;i++)if(i===data.length||data[i]===10){let line=data.subarray(start,i);if(line.at(-1)===13)line=line.subarray(0,-1);if(line.length)result.push(line);start=i+1}return result}
  const decoder=new TextDecoder('shift_jis'),text=b=>decoder.decode(b).replace(/\s/g,'')
  const races=lines(bac).map(line=>{if(![182,183].includes(line.length)||line.subarray(8,16).toString()!==date)fail();return {id:line.subarray(0,8).toString(),raceDate:date,placeCode:line.subarray(0,2).toString(),raceNo:Number(line.subarray(6,8).toString()),postTime:line.subarray(16,20).toString(),name:text(line.subarray(106,124)),fieldSize:Number(line.subarray(94,96).toString())}})
  const entries=lines(kyi).map(line=>{if(line.length!==1022)fail();return {raceId:line.subarray(0,8).toString(),no:Number(line.subarray(8,10).toString()),name:text(line.subarray(18,54))}})
  if(!races.length||races.length>36||new Set(races.map(r=>r.id)).size!==races.length||entries.some(h=>!races.some(r=>r.id===h.raceId)))fail()
  for(const race of races){const field=entries.filter(h=>h.raceId===race.id);if(!/^[0-9A-Fa-f]{8}$/.test(race.id)||!Number.isInteger(race.raceNo)||race.raceNo<1||race.raceNo>12||!/^(?:[01]\d|2[0-3])[0-5]\d$/.test(race.postTime)||race.fieldSize<2||race.fieldSize>18||field.length!==race.fieldSize||new Set(field.map(h=>h.no)).size!==field.length||field.some(h=>!Number.isInteger(h.no)||h.no<1||h.no>18||!h.name))fail()}
  return {sha256:createHash('sha256').update(bytes).digest('hex'),filename,date,bytes:bytes.length,files:files.size,races,horseCount:entries.length}
}
