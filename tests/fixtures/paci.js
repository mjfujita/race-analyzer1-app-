import {deflateRawSync} from 'node:zlib'
import {randomBytes} from 'node:crypto'
const crc=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=c&1?0xedb88320^(c>>>1):c>>>1}return (c^0xffffffff)>>>0}
export function syntheticPaci({badDate=false,badField=false,traversal=false,extraBytes=0}={}){
 const bac=Buffer.alloc(182,32);bac.write('05265901',0);bac.write(badDate?'20261129':'20261130',8);bac.write('0950',16);bac.write(badField?'03':'02',94);bac.write('Synthetic',106)
 const fields=[1,2].map(no=>{const line=Buffer.alloc(1022,32);line.write('05265901',0);line.write(String(no).padStart(2,'0'),8);line.write(`Horse${no}`,18);return line})
 const entries=[[traversal?'../BAC261130.txt':'BAC261130.txt',bac],['KYI261130.txt',Buffer.concat([fields[0],Buffer.from('\r\n'),fields[1]])]]
 if(extraBytes)entries.push(['ZED261130.txt',randomBytes(extraBytes)])
 let offset=0;const locals=[],directory=[]
 for(const [name,bytes] of entries){const n=Buffer.from(name),packed=deflateRawSync(bytes),local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(crc(bytes),14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(bytes.length,22);local.writeUInt16LE(n.length,26)
 const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(8,10);central.writeUInt32LE(crc(bytes),16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(bytes.length,24);central.writeUInt16LE(n.length,28);central.writeUInt32LE(offset,42)
 locals.push(local,n,packed);directory.push(central,n);offset+=local.length+n.length+packed.length}
 const dirs=Buffer.concat(directory),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(dirs.length,12);end.writeUInt32LE(offset,16)
 return Buffer.concat([...locals,dirs,end]).toString('base64')
}
