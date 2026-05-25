"use strict";
/* ============================================================
   Supermarkets view: simple name-only CRUD. Deletes refuse
   if any delivery still references the supermarket.
   ============================================================ */

function renderSupermarkets(){
  const v=$('view-supermarkets');
  v.innerHTML=`
    <h2 class="page-title">Supermarkets</h2>
    <div class="page-sub">Destinations for deliveries</div>

    <div class="sect-label"><span>New supermarket</span></div>
    <div class="card">
      <form id="formNewSmk">
        <div class="form-grid cols-2">
          <div class="field">
            <label for="s_name">Name</label>
            <input id="s_name" type="text" required autocomplete="off" placeholder="e.g. Mapleview Grocer">
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="primary">Add supermarket</button>
          <span class="err-msg" id="s_err" style="display:none"></span>
        </div>
      </form>
    </div>

    <div class="sect-label"><span>List</span><span>${state.supermarkets.length} location${state.supermarkets.length===1?'':'s'}</span></div>
    <div id="smkList"></div>
  `;

  const list=$('smkList');
  if(!state.supermarkets.length){
    list.innerHTML=`<div class="empty">No supermarkets yet.</div>`;
  }else{
    const sorted=[...state.supermarkets].sort((a,b)=>a.name.localeCompare(b.name));
    list.innerHTML=`<div class="list">${sorted.map(s=>{
      const dels=state.deliveries.filter(d=>d.supermarketId===s.id).length;
      return `<div class="list-row">
        <div>
          <div class="name">${esc(s.name)}</div>
          <div class="meta">${dels} deliveries on record</div>
        </div>
        <div class="actions">
          <button class="sm" data-edit-smk="${esc(s.id)}">Edit</button>
          <button class="sm danger" data-del-smk="${esc(s.id)}">Delete</button>
        </div>
      </div>`;
    }).join('')}</div>`;

    list.querySelectorAll('[data-edit-smk]').forEach(b=>
      b.addEventListener('click',()=>openSupermarketEditor(b.dataset.editSmk)));
    list.querySelectorAll('[data-del-smk]').forEach(b=>
      b.addEventListener('click',()=>deleteSupermarket(b.dataset.delSmk)));
  }

  $('formNewSmk').addEventListener('submit',e=>{
    e.preventDefault();
    const name=$('s_name').value.trim();
    const err=$('s_err');
    if(!name){ err.textContent='Name is required.'; err.style.display=''; return; }
    if(state.supermarkets.some(s=>s.name.toLowerCase()===name.toLowerCase())){
      err.textContent=`A supermarket named "${name}" already exists.`; err.style.display=''; return;
    }
    state.supermarkets.push({id:uid('s'),name});
    persistOne('supermarkets').then(()=>{ render(); toast('Supermarket added.'); });
  });
}

function openSupermarketEditor(id){
  const s=findSupermarket(id); if(!s) return;
  openModal({
    title:'Edit supermarket',
    sub:s.name,
    body:`
      <form id="m_form">
        <div class="field">
          <label>Name</label>
          <input id="ms_name" type="text" required value="${esc(s.name)}">
        </div>
        <div class="form-actions">
          <button type="submit" class="primary">Save changes</button>
          <button type="button" class="ghost" data-close>Cancel</button>
          <span class="err-msg" id="m_err" style="display:none"></span>
        </div>
      </form>
    `,
    onSubmit:()=>{
      const name=$('ms_name').value.trim();
      if(!name){ showModalErr('Name is required.'); return false; }
      if(state.supermarkets.some(x=>x.id!==id && x.name.toLowerCase()===name.toLowerCase())){
        showModalErr(`A supermarket named "${name}" already exists.`); return false;
      }
      s.name=name;
      persistOne('supermarkets').then(()=>{ render(); toast('Supermarket updated.'); });
      return true;
    }
  });
}

function deleteSupermarket(id){
  const s=findSupermarket(id); if(!s) return;
  const used=state.deliveries.filter(d=>d.supermarketId===id).length;
  if(used>0){
    toast(`Can't delete "${s.name}" — referenced by ${used} deliveries. Remove those first.`,true);
    return;
  }
  if(!confirmDanger(`Delete supermarket "${s.name}"?`)) return;
  state.supermarkets=state.supermarkets.filter(x=>x.id!==id);
  persistOne('supermarkets').then(()=>{ render(); toast('Supermarket deleted.'); });
}
