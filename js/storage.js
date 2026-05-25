"use strict";
/* ============================================================
   Storage layer: File System Access API + tiny IndexedDB.

   The data lives on disk as three .txt files inside the
   user-connected folder. IndexedDB is used ONLY to remember
   the FileSystemDirectoryHandle across sessions — never for
   data. Without a connected folder, the app refuses to save.
   ============================================================ */

/* ---------- IndexedDB: only used to remember the folder handle - */
function openDB(){
  return new Promise((res,rej)=>{
    const r=indexedDB.open(DB_NAME,DB_VER);
    r.onupgradeneeded=()=>{
      const db=r.result;
      if(!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
    };
    r.onsuccess=()=>res(r.result);
    r.onerror=()=>rej(r.error);
  });
}
function metaTx(m,fn){
  return openDB().then(db=>new Promise((res,rej)=>{
    const tx=db.transaction('meta',m);
    const out=fn(tx.objectStore('meta'));
    tx.oncomplete=()=>res(out&&out.result!==undefined?out.result:out);
    tx.onerror=()=>rej(tx.error);
  }));
}
function metaGet(k){return metaTx('readonly',s=>s.get(k))}
function metaPut(k,v){return metaTx('readwrite',s=>s.put(v,k))}

/* ---------- File System Access helpers ------------------------- */
async function fsaReadFile(name){
  try{
    const fh=await dirHandle.getFileHandle(name,{create:true});
    const file=await fh.getFile();
    return await file.text();
  }catch(e){
    console.error('read',name,e);
    return '';
  }
}
async function fsaWriteFile(name,text){
  const fh=await dirHandle.getFileHandle(name,{create:true});
  const w=await fh.createWritable();
  await w.write(text);
  await w.close();
}

/* ---------- persistence (folder-only) -------------------------- */
async function persistAll(){
  if(!dirHandle){ toast('No folder connected — cannot save.',true); return; }
  try{
    await fsaWriteFile(FILE_PRODUCTS,rowsToText(state.products));
    await fsaWriteFile(FILE_SUPERMARKETS,rowsToText(state.supermarkets));
    await fsaWriteFile(FILE_DELIVERIES,rowsToText(state.deliveries));
  }catch(e){
    console.error(e);
    toast('Could not save: '+e.message,true);
  }
}
async function persistOne(kind){
  if(!dirHandle){ toast('No folder connected — cannot save.',true); return; }
  try{
    const name = kind==='products'?FILE_PRODUCTS
      : kind==='supermarkets'?FILE_SUPERMARKETS
      : FILE_DELIVERIES;
    await fsaWriteFile(name,rowsToText(state[kind]));
  }catch(e){
    console.error(e);
    toast('Could not save: '+e.message,true);
  }
}

/* ---------- folder connection ---------------------------------- */
async function loadFromFolder(handle){
  dirHandle=handle;
  const [p,s,d]=await Promise.all([
    fsaReadFile(FILE_PRODUCTS),
    fsaReadFile(FILE_SUPERMARKETS),
    fsaReadFile(FILE_DELIVERIES),
  ]);
  state.products=textToRows(p).map(normProduct);
  state.supermarkets=textToRows(s).map(normSupermarket);
  state.deliveries=textToRows(d).map(normDelivery);
}

/* Opens the OS folder picker, biased toward the last-chosen
   folder (if any). Returns true on success, false on cancel. */
async function connectFolder(){
  if(!window.showDirectoryPicker){
    toast('This browser cannot access folders.',true);
    return false;
  }
  const opts={mode:'readwrite',id:'honey-data'};
  try{
    const saved=await metaGet('dirHandle');
    if(saved) opts.startIn=saved;
  }catch(e){ /* ignore */ }
  let handle;
  try{
    handle=await window.showDirectoryPicker(opts);
  }catch(e){ return false; }
  dirHandle=handle;

  await loadFromFolder(handle);
  // Empty folders get the 3 files written immediately so the user
  // can see them appear on disk.
  if(!state.products.length && !state.supermarkets.length && !state.deliveries.length){
    await persistAll();
    toast('Connected — empty data files are ready.');
  }else{
    toast(`Connected — loaded ${state.products.length} products, ${state.supermarkets.length} supermarkets, ${state.deliveries.length} deliveries.`);
  }
  try{ await metaPut('dirHandle',dirHandle); }catch(e){}
  render();
  return true;
}
