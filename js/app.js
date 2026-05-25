"use strict";
/* ============================================================
   Boot: wire DOM event listeners, decide which startup path
   to take (silent restore, re-auth prompt, first-run prompt,
   or unsupported-browser dead end), then run init().

   Loaded LAST — every name it references is defined by an
   earlier script.
   ============================================================ */

async function init(){
  document.querySelectorAll('#tabs button').forEach(b=>
    b.addEventListener('click',()=>{ activeTab=b.dataset.tab; render(); }));

  $('btnConnect').addEventListener('click',connectFolder);
  $('btnExport').addEventListener('click',exportAll);
  $('btnImport').addEventListener('click',()=>$('fileInput').click());
  $('fileInput').addEventListener('change',e=>{
    if(e.target.files.length) importFiles(e.target.files);
    e.target.value='';
  });

  // Modal close affordances. Wired once at boot so they survive
  // every modal open/close cycle.
  $('modalClose').addEventListener('click',closeModal);
  $('modalBg').addEventListener('click',e=>{ if(e.target===$('modalBg')) closeModal(); });
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && $('modalBg').classList.contains('open')) closeModal();
  });

  // Overlay primary button. Both showDirectoryPicker and
  // requestPermission require a user gesture, which is why init
  // can't call them directly.
  $('welcomeConnect').addEventListener('click',async()=>{
    // If we have a saved handle whose permission is only in the
    // 'prompt' state, requestPermission() reuses it — the user
    // doesn't have to re-pick the folder.
    try{
      const saved=await metaGet('dirHandle');
      if(saved && saved.requestPermission){
        const perm=await saved.requestPermission({mode:'readwrite'});
        if(perm==='granted'){
          await loadFromFolder(saved);
          hideWelcome(); render();
          toast('Folder re-authorized.');
          return;
        }
      }
    }catch(e){ /* fall through to fresh picker */ }
    const ok=await connectFolder();
    if(ok) hideWelcome();
  });

  // Decide which startup path to take. App stays gated by the
  // overlay unless a folder is silently restored with granted
  // permission.
  if(!window.showDirectoryPicker){
    showWelcome('unsupported');
    return;
  }
  try{
    const saved=await metaGet('dirHandle');
    if(saved && saved.queryPermission){
      const perm=await saved.queryPermission({mode:'readwrite'});
      if(perm==='granted'){
        await loadFromFolder(saved);
        render();
        return;
      }
      showWelcome('re-auth');
      return;
    }
  }catch(e){ console.error(e); }

  showWelcome('first-run');
}

init();
