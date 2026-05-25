"use strict";
/* ============================================================
   Pure-JS ZIP read + write. No external libraries.

   Writer: builds a spec-compliant ZIP with STORED (no
   compression) entries. NDJSON compresses poorly anyway, and
   stored entries keep this implementation tiny.

   Reader: walks the End-of-Central-Directory, then each central
   directory entry. Supports both STORED (method 0) and DEFLATE
   (method 8). DEFLATE uses the browser's built-in
   DecompressionStream('deflate-raw') — already available in
   every Chromium browser this app requires.
   ============================================================ */

/* ---------- shared CRC-32 table -------------------------------- */
function crc32(bytes){
  if(!crc32.t){
    const t=new Uint32Array(256);
    for(let i=0;i<256;i++){
      let c=i;
      for(let k=0;k<8;k++) c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);
      t[i]=c;
    }
    crc32.t=t;
  }
  let c=0xFFFFFFFF;
  for(let i=0;i<bytes.length;i++) c=crc32.t[(c^bytes[i])&0xFF]^(c>>>8);
  return (c^0xFFFFFFFF)>>>0;
}

/* ---------- writer --------------------------------------------- */
/* files: Array<[filename, Uint8Array | string]>  →  Uint8Array */
function makeZip(files){
  const enc=new TextEncoder();
  const entries=files.map(([name,data])=>{
    const nameBytes=enc.encode(name);
    const dataBytes=typeof data==='string'?enc.encode(data):data;
    return {name:nameBytes,data:dataBytes,crc:crc32(dataBytes),size:dataBytes.length};
  });
  const now=new Date();
  const dosTime=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>>1);
  const dosDate=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
  let localSize=0, centralSize=0;
  for(const e of entries){
    localSize+=30+e.name.length+e.size;
    centralSize+=46+e.name.length;
  }
  const buf=new Uint8Array(localSize+centralSize+22);
  const dv=new DataView(buf.buffer);
  let off=0;
  const offsets=[];
  for(const e of entries){
    offsets.push(off);
    dv.setUint32(off,0x04034b50,true); off+=4;
    dv.setUint16(off,20,true); off+=2;          // version needed
    dv.setUint16(off,0,true); off+=2;           // flags
    dv.setUint16(off,0,true); off+=2;           // method: 0 = stored
    dv.setUint16(off,dosTime,true); off+=2;
    dv.setUint16(off,dosDate,true); off+=2;
    dv.setUint32(off,e.crc,true); off+=4;
    dv.setUint32(off,e.size,true); off+=4;      // compressed
    dv.setUint32(off,e.size,true); off+=4;      // uncompressed
    dv.setUint16(off,e.name.length,true); off+=2;
    dv.setUint16(off,0,true); off+=2;           // extra
    buf.set(e.name,off); off+=e.name.length;
    buf.set(e.data,off); off+=e.size;
  }
  const centralStart=off;
  for(let i=0;i<entries.length;i++){
    const e=entries[i];
    dv.setUint32(off,0x02014b50,true); off+=4;
    dv.setUint16(off,20,true); off+=2;          // version made by
    dv.setUint16(off,20,true); off+=2;          // version needed
    dv.setUint16(off,0,true); off+=2;
    dv.setUint16(off,0,true); off+=2;
    dv.setUint16(off,dosTime,true); off+=2;
    dv.setUint16(off,dosDate,true); off+=2;
    dv.setUint32(off,e.crc,true); off+=4;
    dv.setUint32(off,e.size,true); off+=4;
    dv.setUint32(off,e.size,true); off+=4;
    dv.setUint16(off,e.name.length,true); off+=2;
    dv.setUint16(off,0,true); off+=2;           // extra
    dv.setUint16(off,0,true); off+=2;           // comment
    dv.setUint16(off,0,true); off+=2;           // disk
    dv.setUint16(off,0,true); off+=2;           // internal attrs
    dv.setUint32(off,0,true); off+=4;           // external attrs
    dv.setUint32(off,offsets[i],true); off+=4;
    buf.set(e.name,off); off+=e.name.length;
  }
  const centralLen=off-centralStart;
  dv.setUint32(off,0x06054b50,true); off+=4;
  dv.setUint16(off,0,true); off+=2;
  dv.setUint16(off,0,true); off+=2;
  dv.setUint16(off,entries.length,true); off+=2;
  dv.setUint16(off,entries.length,true); off+=2;
  dv.setUint32(off,centralLen,true); off+=4;
  dv.setUint32(off,centralStart,true); off+=4;
  dv.setUint16(off,0,true); off+=2;
  return buf;
}

/* ---------- reader --------------------------------------------- */
/* buf: Uint8Array of the .zip file  →  [{name, text}, ...] */
async function readZip(buf){
  const dv=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  // The EOCD can be up to 65557 bytes from the end (22 header + 64K comment).
  let eocd=-1;
  const scanFrom=Math.max(0,buf.length-65557);
  for(let i=buf.length-22;i>=scanFrom;i--){
    if(dv.getUint32(i,true)===0x06054b50){ eocd=i; break; }
  }
  if(eocd<0) throw new Error('not a valid .zip (no end-of-central-directory)');
  const count=dv.getUint16(eocd+10,true);
  const cdOff=dv.getUint32(eocd+16,true);
  const dec=new TextDecoder();
  const out=[];
  let p=cdOff;
  for(let i=0;i<count;i++){
    if(dv.getUint32(p,true)!==0x02014b50) throw new Error('corrupt central directory');
    const method=dv.getUint16(p+10,true);
    const compSize=dv.getUint32(p+20,true);
    const nameLen=dv.getUint16(p+28,true);
    const extraLen=dv.getUint16(p+30,true);
    const commentLen=dv.getUint16(p+32,true);
    const lhOff=dv.getUint32(p+42,true);
    const name=dec.decode(buf.subarray(p+46,p+46+nameLen));
    p+=46+nameLen+extraLen+commentLen;
    if(name.endsWith('/')) continue; // directory entry
    // Re-parse local header (its extra-field length can differ from the central one).
    if(dv.getUint32(lhOff,true)!==0x04034b50) throw new Error('corrupt local header');
    const lhNameLen=dv.getUint16(lhOff+26,true);
    const lhExtraLen=dv.getUint16(lhOff+28,true);
    const dataStart=lhOff+30+lhNameLen+lhExtraLen;
    const raw=buf.subarray(dataStart,dataStart+compSize);
    let bytes;
    if(method===0) bytes=raw;
    else if(method===8){
      const ds=new DecompressionStream('deflate-raw');
      const stream=new Blob([raw]).stream().pipeThrough(ds);
      bytes=new Uint8Array(await new Response(stream).arrayBuffer());
    }else{
      throw new Error(`unsupported compression method ${method} for "${name}"`);
    }
    out.push({name,text:dec.decode(bytes)});
  }
  return out;
}

/* ---------- File <-> bytes helpers ----------------------------- */
function readFileAsText(f){
  return new Promise((res,rej)=>{
    const r=new FileReader();
    r.onload=()=>res(r.result);
    r.onerror=()=>rej(r.error);
    r.readAsText(f);
  });
}
function readFileAsBytes(f){
  return new Promise((res,rej)=>{
    const r=new FileReader();
    r.onload=()=>res(new Uint8Array(r.result));
    r.onerror=()=>rej(r.error);
    r.readAsArrayBuffer(f);
  });
}
