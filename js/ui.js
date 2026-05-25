"use strict";
/* ============================================================
   UI shell: render dispatch, status bar, toast, modal helpers,
   welcome overlay, export/import. Loaded AFTER the view files
   so render() can call renderProducts/renderSupermarkets/etc.
   ============================================================ */

/* ---------- render dispatch ------------------------------------ */
function render(){
  renderStatus();
  $('tabCountProducts').textContent=state.products.length;
  $('tabCountSupermarkets').textContent=state.supermarkets.length;
  $('tabCountDeliveries').textContent=state.deliveries.length;

  document.querySelectorAll('#tabs button').forEach(b=>{
    b.classList.toggle('active', b.dataset.tab===activeTab);
  });
  ['products','supermarkets','deliveries','analytics','restock'].forEach(t=>{
    $('view-'+t).style.display = (t===activeTab?'':'none');
  });

  if(activeTab==='products') renderProducts();
  else if(activeTab==='supermarkets') renderSupermarkets();
  else if(activeTab==='deliveries') renderDeliveries();
  else if(activeTab==='analytics') renderAnalytics();
  else if(activeTab==='restock') renderRestock();
}

function renderStatus(){
  const el=$('status');
  if(dirHandle){
    el.classList.add('live');
    $('statusMode').textContent='Folder connected';
    $('statusDetail').textContent='Writing to '+dirHandle.name+'/ (3 .txt files)';
  }else{
    el.classList.remove('live');
    $('statusMode').textContent='No folder';
    $('statusDetail').textContent='Connect a folder to read & write data.';
  }
}

/* ---------- toast ---------------------------------------------- */
let toastTimer;
function toast(msg,isErr){
  const t=$('toast');
  t.textContent=msg;
  t.classList.toggle('err',!!isErr);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>t.classList.remove('show'),3600);
}

/* ---------- modal ---------------------------------------------- */
let modalSubmit=null;
function openModal({title,sub,body,onSubmit,onReady}){
  $('modalTitle').textContent=title||'';
  $('modalSub').textContent=sub||'';
  $('modalBody').innerHTML=body||'';
  $('modalBg').classList.add('open');
  document.body.style.overflow='hidden';
  modalSubmit=onSubmit||null;
  const form=$('m_form');
  if(form){
    form.addEventListener('submit',e=>{
      e.preventDefault();
      const ok = modalSubmit ? modalSubmit() : true;
      if(ok) closeModal();
    });
  }
  document.querySelectorAll('#modalBody [data-close]').forEach(b=>
    b.addEventListener('click',closeModal));
  if(onReady) onReady();
}
function showModalErr(msg){
  const e=$('m_err');
  if(!e) return;
  e.textContent=msg; e.style.display='';
}
function closeModal(){
  $('modalBg').classList.remove('open');
  document.body.style.overflow='';
  modalSubmit=null;
}

/* ---------- welcome / blocking overlay ----------
   This overlay is the only way into the app. It blocks all
   interaction until a folder is connected. There is no
   browser-storage fallback — without folder access, the
   app does not run. */
function showWelcome(mode){
  // mode: 'first-run' | 're-auth' | 'unsupported'
  const w=$('welcome');
  if(mode==='re-auth'){
    $('welcomeTitle').textContent='Re-authorize data folder';
    $('welcomeLead').textContent='Permission lapsed';
    $('welcomeBody').innerHTML=
      'Your browser needs you to re-confirm access to the previously connected '+
      '<code>data/</code> folder. Click below to grant permission again — '+
      'the folder is already pre-selected.';
    $('welcomeConnect').textContent='Re-authorize folder…';
    $('welcomeConnect').style.display='';
    $('welcomeHint').textContent='Tip: select the same folder you used last time.';
  }else if(mode==='unsupported'){
    $('welcomeTitle').textContent='Unsupported browser';
    $('welcomeLead').textContent='Folder access unavailable';
    $('welcomeBody').innerHTML=
      'This app needs the File System Access API to read &amp; write its '+
      '<code>.txt</code> data files. Your current browser does not support it.<br><br>'+
      'Please open this page in <strong>Chrome</strong>, <strong>Edge</strong>, '+
      '<strong>Brave</strong>, <strong>Opera</strong>, or <strong>Arc</strong> '+
      '(desktop). Safari and Firefox are not supported.';
    $('welcomeConnect').style.display='none';
    $('welcomeHint').textContent='';
  }else{
    $('welcomeTitle').textContent='Connect your data folder';
    $('welcomeLead').textContent='Required to continue';
    $('welcomeBody').innerHTML=
      'This tracker stores everything as plain <code>.txt</code> files on your computer. '+
      'Click below and select the <code>data/</code> folder next to this <code>.html</code> file — '+
      'your browser will ask you to allow access.';
    $('welcomeConnect').textContent='Select data folder…';
    $('welcomeConnect').style.display='';
    $('welcomeHint').textContent='Tip: this only needs to happen once. Your browser remembers the folder for next time.';
  }
  w.classList.add('open');
}
function hideWelcome(){ $('welcome').classList.remove('open'); }

/* ---------- export / import ------------------------------------ */
function exportAll(){
  if(!state.products.length && !state.supermarkets.length && !state.deliveries.length){
    toast('Nothing to export yet.',true); return;
  }
  const zipBytes=makeZip([
    [FILE_PRODUCTS, rowsToText(state.products)],
    [FILE_SUPERMARKETS, rowsToText(state.supermarkets)],
    [FILE_DELIVERIES, rowsToText(state.deliveries)],
  ]);
  const stamp=new Date().toISOString().slice(0,10);
  const blob=new Blob([zipBytes],{type:'application/zip'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');
  a.href=url; a.download=`honey-data-${stamp}.zip`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
  toast(`Exported honey-data-${stamp}.zip to your downloads.`);
}

async function importFiles(fileList){
  try{
    // Flatten: zips expand to their inner files, everything else passes through.
    const flat=[]; // {name, text}
    for(const f of fileList){
      const lower=f.name.toLowerCase();
      if(lower.endsWith('.zip')){
        const bytes=await readFileAsBytes(f);
        const entries=await readZip(bytes);
        for(const e of entries){
          // ignore nested paths — match on the final segment so "data/products.txt" works
          const base=e.name.split(/[\\/]/).pop().toLowerCase();
          flat.push({name:base,text:e.text});
        }
      }else{
        flat.push({name:lower,text:await readFileAsText(f)});
      }
    }
    let added=0;
    for(const {name,text} of flat){
      const rows=textToRows(text);
      if(!rows.length) continue;
      if(name.includes('product')){
        mergeById(state.products, rows.map(normProduct));
        added+=rows.length;
      }else if(name.includes('supermarket')){
        mergeById(state.supermarkets, rows.map(normSupermarket));
        added+=rows.length;
      }else if(name.includes('deliver')){
        mergeById(state.deliveries, rows.map(normDelivery));
        added+=rows.length;
      }else{
        toast(`Skipped "${name}" — name must contain "product", "supermarket" or "deliver".`,true);
      }
    }
    await persistAll();
    render();
    if(added) toast(`Imported ${added} rows from ${flat.length} file(s).`);
  }catch(e){
    console.error(e);
    toast('Import failed: '+e.message,true);
  }
}
