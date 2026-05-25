"use strict";
/* ============================================================
   Deliveries view: batch-staged drafts at the top, saved
   records below. The shared delivery form (used by drafts,
   edits and saved-row edits) renders custom-field inputs
   dynamically based on the selected product.

   Saved-list UI state (filter / sort / pagination window) lives
   at module scope per state.js conventions: `var` so it attaches
   to window and survives re-renders triggered by render(). The
   IntersectionObserver handle is also held here so a re-render
   can disconnect the previous observer before binding a new one.
   ============================================================ */

/* ---------- saved-deliveries view state (cross-render) -------- */
var deliveriesSavedFilterSmkId='';                 // '' = All supermarkets
var deliveriesSavedFilterFrom='';                  // ISO yyyy-mm-dd; '' = no lower bound
var deliveriesSavedFilterTo='';                    // ISO yyyy-mm-dd; '' = no upper bound
var deliveriesSavedSortKey='deliveryDate';         // 'supermarket'|'product'|'quantity'|'deliveryDate'|'fields'
var deliveriesSavedSortDir='desc';                 // 'asc' | 'desc'
var deliveriesSavedVisibleCount=30;                // top-N of the filtered+sorted set
var deliveriesSavedObserver=null;                  // IntersectionObserver on the sentinel
var DELIVERIES_PAGE_SIZE=30;

function renderDeliveries(){
  const v=$('view-deliveries');
  v.innerHTML=`
    <h2 class="page-title">Deliveries</h2>
    <div class="page-sub">Record one delivery at a time, or stage a batch and save all at once</div>

    <div class="sect-label">
      <span>Draft batch</span>
      <span>${drafts.length} draft${drafts.length===1?'':'s'} staged</span>
    </div>
    <div class="card">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button id="btnNewDraft" class="primary"
          ${(!state.supermarkets.length||!state.products.length)?'disabled':''}>+ New delivery</button>
        <button id="btnSaveDrafts" ${drafts.length===0?'disabled':''}>Save ${drafts.length||''} delivery${drafts.length===1?'':'ies'}</button>
        <button id="btnClearDrafts" class="ghost" ${drafts.length===0?'disabled':''}>Clear drafts</button>
        ${(!state.supermarkets.length||!state.products.length)
          ? `<span class="err-msg" style="margin-left:auto">Need at least one product and one supermarket before adding a delivery.</span>`
          : ''}
      </div>

      <div id="draftsArea" style="margin-top:14px">
        ${drafts.length===0
          ? `<div class="empty" style="padding:12px 0">No drafts yet. Click <strong>+ New delivery</strong> to stage one.</div>`
          : draftsTableHtml()}
      </div>
    </div>

    <div class="sect-label">
      <span>Saved deliveries</span>
      <span>${state.deliveries.length} entr${state.deliveries.length===1?'y':'ies'}</span>
    </div>
    <div id="savedArea"></div>
  `;

  renderSavedDeliveries();
  wireDeliveryActions();
}

function draftsTableHtml(){
  return `<div class="table-wrap" style="margin-bottom:0">
    <table class="t draft-table">
      <thead><tr>
        <th>#</th><th>Supermarket</th><th>Product</th>
        <th class="num">Qty</th><th>Delivered</th>
        <th>Custom fields</th><th></th>
      </tr></thead>
      <tbody>
        ${drafts.map((d,i)=>{
          const p=findProduct(d.productId);
          const s=findSupermarket(d.supermarketId);
          const unit=p?p.defaultUnit:'';
          return `<tr>
            <td class="mono muted-cell">${i+1}</td>
            <td>${esc(s?s.name:'Unknown')}</td>
            <td>${esc(p?p.name:'Unknown')}</td>
            <td class="num">${esc(d.quantity)} <span style="color:var(--muted);font-weight:400">${esc(unit)}</span></td>
            <td class="mono">${esc(d.deliveryDate)}</td>
            <td class="muted-cell" style="font-size:.78rem">${esc(summariseFieldValues(p?p.fields:[],d.fieldValues))}</td>
            <td class="act"><div class="row-btns">
              <button class="sm" data-edit-draft="${i}">Edit</button>
              <button class="sm danger" data-del-draft="${i}">Remove</button>
            </div></td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  </div>`;
}

/* Columns in the saved list (excluding the row-actions column,
   which is intentionally not sortable). The `key` matches a
   branch in compareSavedDeliveries(); the `cls` mirrors the
   per-cell class so headers align with their column. */
var SAVED_DELIVERY_COLS=[
  {key:'supermarket',  label:'Supermarket',   cls:''},
  {key:'product',      label:'Product',       cls:''},
  {key:'quantity',     label:'Qty',           cls:'num'},
  {key:'deliveryDate', label:'Delivered',     cls:''},
  {key:'fields',       label:'Custom fields', cls:''},
];

function renderSavedDeliveries(){
  // A prior render may have left an observer wired to a sentinel
  // we're about to overwrite — drop it before rebuilding the DOM.
  if(deliveriesSavedObserver){
    deliveriesSavedObserver.disconnect();
    deliveriesSavedObserver=null;
  }

  const a=$('savedArea');
  if(!state.deliveries.length){
    a.innerHTML=`<div class="empty">No deliveries on record yet.</div>`;
    return;
  }

  // If the persisted filter id points at a supermarket that no
  // longer exists, fall back to "All" rather than silently
  // hiding every row.
  if(deliveriesSavedFilterSmkId && !findSupermarket(deliveriesSavedFilterSmkId)){
    deliveriesSavedFilterSmkId='';
  }

  const filtered=getSavedDeliveriesFilteredSorted();
  const total=filtered.length;
  if(deliveriesSavedVisibleCount<DELIVERIES_PAGE_SIZE) deliveriesSavedVisibleCount=DELIVERIES_PAGE_SIZE;
  const visible=Math.min(deliveriesSavedVisibleCount,total);
  const rows=filtered.slice(0,visible);

  const smkOpts=state.supermarkets.slice().sort((x,y)=>x.name.localeCompare(y.name))
    .map(s=>`<option value="${esc(s.id)}" ${deliveriesSavedFilterSmkId===s.id?'selected':''}>${esc(s.name)}</option>`).join('');

  const arrow=k=>deliveriesSavedSortKey===k ? (deliveriesSavedSortDir==='asc'?' ▲':' ▼') : '';
  const headHtml=SAVED_DELIVERY_COLS.map(c=>{
    const cls=[c.cls,'sortable'].filter(Boolean).join(' ');
    const active=deliveriesSavedSortKey===c.key?' aria-sort="'+(deliveriesSavedSortDir==='asc'?'ascending':'descending')+'"':'';
    return `<th class="${cls}" data-sort-key="${esc(c.key)}" style="cursor:pointer;user-select:none"${active}>${esc(c.label)}${arrow(c.key)}</th>`;
  }).join('');

  a.innerHTML=`
    <div class="card" style="padding:12px 14px;margin-bottom:14px">
      <div class="form-grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))">
        <div class="field">
          <label for="d_savedSmkFilter">Filter by supermarket</label>
          <select id="d_savedSmkFilter">
            <option value="" ${!deliveriesSavedFilterSmkId?'selected':''}>All supermarkets</option>
            ${smkOpts}
          </select>
        </div>
        <div class="field">
          <label for="d_savedFrom">Delivered from</label>
          <input id="d_savedFrom" type="date" value="${esc(deliveriesSavedFilterFrom)}">
        </div>
        <div class="field">
          <label for="d_savedTo">Delivered to</label>
          <input id="d_savedTo" type="date" value="${esc(deliveriesSavedFilterTo)}">
        </div>
        <div class="field" style="justify-content:flex-end">
          <label>&nbsp;</label>
          <button type="button" id="btnClearSavedFilters" class="ghost"
            ${(!deliveriesSavedFilterSmkId && !deliveriesSavedFilterFrom && !deliveriesSavedFilterTo)?'disabled':''}>
            Clear filters
          </button>
        </div>
      </div>
    </div>

    <div class="table-wrap">
      <table class="t">
        <thead><tr>
          ${headHtml}
          <th></th>
        </tr></thead>
        <tbody id="savedDeliveriesBody">
          ${rows.length
            ? rows.map(savedDeliveryRowHtml).join('')
            : `<tr><td colspan="${SAVED_DELIVERY_COLS.length+1}" class="empty" style="padding:18px">No deliveries match this filter.</td></tr>`}
        </tbody>
      </table>
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin:-12px 0 24px;flex-wrap:wrap">
      <span id="savedDeliveriesCount" style="font-family:'IBM Plex Mono',monospace;font-size:.7rem;letter-spacing:.12em;text-transform:uppercase;color:var(--muted)">
        Showing ${intFmt.format(visible)} of ${intFmt.format(total)}
      </span>
      <button id="btnLoadMoreDeliveries" ${visible>=total?'style="display:none"':''}>Load more</button>
    </div>

    <div id="savedDeliveriesSentinel" style="height:1px"></div>
  `;

  wireSavedDeliveryRowActions(a);

  $('d_savedSmkFilter').addEventListener('change',e=>{
    deliveriesSavedFilterSmkId=e.target.value;
    deliveriesSavedVisibleCount=DELIVERIES_PAGE_SIZE;
    renderSavedDeliveries();
  });
  $('d_savedFrom').addEventListener('change',e=>{
    deliveriesSavedFilterFrom=e.target.value;
    deliveriesSavedVisibleCount=DELIVERIES_PAGE_SIZE;
    renderSavedDeliveries();
  });
  $('d_savedTo').addEventListener('change',e=>{
    deliveriesSavedFilterTo=e.target.value;
    deliveriesSavedVisibleCount=DELIVERIES_PAGE_SIZE;
    renderSavedDeliveries();
  });
  $('btnClearSavedFilters')?.addEventListener('click',()=>{
    deliveriesSavedFilterSmkId='';
    deliveriesSavedFilterFrom='';
    deliveriesSavedFilterTo='';
    deliveriesSavedVisibleCount=DELIVERIES_PAGE_SIZE;
    renderSavedDeliveries();
  });

  a.querySelectorAll('th[data-sort-key]').forEach(th=>{
    th.addEventListener('click',()=>{
      const k=th.dataset.sortKey;
      if(deliveriesSavedSortKey===k){
        deliveriesSavedSortDir = deliveriesSavedSortDir==='asc' ? 'desc' : 'asc';
      }else{
        deliveriesSavedSortKey=k;
        deliveriesSavedSortDir='asc';
      }
      deliveriesSavedVisibleCount=DELIVERIES_PAGE_SIZE;
      renderSavedDeliveries();
    });
  });

  $('btnLoadMoreDeliveries')?.addEventListener('click',loadMoreSavedDeliveries);

  // Auto-load on scroll-to-bottom via a sentinel after the table.
  // Older Chromium has IntersectionObserver, but guard anyway —
  // the Load more button is always present as a fallback.
  if(visible<total && 'IntersectionObserver' in window){
    const sentinel=$('savedDeliveriesSentinel');
    deliveriesSavedObserver=new IntersectionObserver(entries=>{
      for(const e of entries){
        if(e.isIntersecting) loadMoreSavedDeliveries();
      }
    },{rootMargin:'200px 0px'});
    deliveriesSavedObserver.observe(sentinel);
  }
}

/* The 30-row window is applied to the result of filter THEN
   sort, so paging stays consistent as the user changes either.
   Date bounds compare ISO strings lexicographically (yyyy-mm-dd
   sorts identically to the corresponding date order). Inverted
   ranges are tolerated by swapping lo/hi, matching the analytics
   custom-window behavior, so a fat-fingered range doesn't blank
   the list. */
function getSavedDeliveriesFilteredSorted(){
  let list=state.deliveries;
  if(deliveriesSavedFilterSmkId){
    list=list.filter(d=>d.supermarketId===deliveriesSavedFilterSmkId);
  }
  if(deliveriesSavedFilterFrom || deliveriesSavedFilterTo){
    const f=deliveriesSavedFilterFrom, t=deliveriesSavedFilterTo;
    let lo=f, hi=t;
    if(f && t && f>t){ lo=t; hi=f; }
    list=list.filter(d=>{
      if(lo && d.deliveryDate<lo) return false;
      if(hi && d.deliveryDate>hi) return false;
      return true;
    });
  }
  return list.slice().sort(compareSavedDeliveries);
}

function compareSavedDeliveries(a,b){
  const dir=deliveriesSavedSortDir==='asc'?1:-1;
  let av,bv,numeric=false;
  switch(deliveriesSavedSortKey){
    case 'supermarket':
      av=findSupermarket(a.supermarketId)?.name||'Unknown';
      bv=findSupermarket(b.supermarketId)?.name||'Unknown';
      break;
    case 'product':
      av=findProduct(a.productId)?.name||'Unknown';
      bv=findProduct(b.productId)?.name||'Unknown';
      break;
    case 'quantity':
      av=parseFloat(a.quantity)||0;
      bv=parseFloat(b.quantity)||0;
      numeric=true;
      break;
    case 'fields':
      av=summariseFieldValues(findProduct(a.productId)?.fields,a.fieldValues);
      bv=summariseFieldValues(findProduct(b.productId)?.fields,b.fieldValues);
      break;
    default: // 'deliveryDate' — ISO strings sort lexicographically
      av=a.deliveryDate; bv=b.deliveryDate;
  }
  let cmp = numeric ? (av-bv) : String(av).localeCompare(String(bv));
  // Stable tiebreaker: id (which embeds the creation time). Mirrors
  // the primary direction so the order is fully deterministic per
  // (key, dir) and matches the prior default of "newest first".
  if(cmp===0) cmp=a.id.localeCompare(b.id);
  return cmp*dir;
}

function savedDeliveryRowHtml(d){
  const p=findProduct(d.productId);
  const s=findSupermarket(d.supermarketId);
  const unit=p?p.defaultUnit:'';
  return `<tr>
    <td>${esc(s?s.name:'Unknown')}</td>
    <td>${esc(p?p.name:'Unknown')}</td>
    <td class="num">${esc(d.quantity)} <span style="color:var(--muted);font-weight:400">${esc(unit)}</span></td>
    <td class="mono">${esc(d.deliveryDate)}</td>
    <td class="muted-cell" style="font-size:.78rem">${esc(summariseFieldValues(p?p.fields:[],d.fieldValues))}</td>
    <td class="act"><div class="row-btns">
      <button class="sm" data-edit-delivery="${esc(d.id)}">Edit</button>
      <button class="sm danger" data-del-delivery="${esc(d.id)}">Delete</button>
    </div></td>
  </tr>`;
}

function wireSavedDeliveryRowActions(root){
  root.querySelectorAll('[data-edit-delivery]').forEach(b=>
    b.addEventListener('click',()=>openDeliveryEditor(b.dataset.editDelivery)));
  root.querySelectorAll('[data-del-delivery]').forEach(b=>
    b.addEventListener('click',()=>deleteDelivery(b.dataset.delDelivery)));
}

function loadMoreSavedDeliveries(){
  const filtered=getSavedDeliveriesFilteredSorted();
  const total=filtered.length;
  const prev=Math.min(deliveriesSavedVisibleCount,total);
  if(prev>=total) return;
  deliveriesSavedVisibleCount=prev+DELIVERIES_PAGE_SIZE;
  const next=Math.min(deliveriesSavedVisibleCount,total);
  const newRows=filtered.slice(prev,next);

  const tbody=$('savedDeliveriesBody');
  if(tbody){
    // Build into a detached tbody so we can wire just the new rows
    // (avoids double-binding handlers on the already-visible rows).
    const tmp=document.createElement('tbody');
    tmp.innerHTML=newRows.map(savedDeliveryRowHtml).join('');
    wireSavedDeliveryRowActions(tmp);
    while(tmp.firstChild) tbody.appendChild(tmp.firstChild);
  }

  const countEl=$('savedDeliveriesCount');
  if(countEl) countEl.textContent=`Showing ${intFmt.format(next)} of ${intFmt.format(total)}`;

  if(next>=total){
    const btn=$('btnLoadMoreDeliveries');
    if(btn) btn.style.display='none';
    if(deliveriesSavedObserver){
      deliveriesSavedObserver.disconnect();
      deliveriesSavedObserver=null;
    }
  }else if(deliveriesSavedObserver){
    // The sentinel typically still sits inside our 200px rootMargin
    // after appending — its `isIntersecting` state hasn't changed, so
    // the observer won't fire again. Re-observe to force a fresh
    // evaluation so continuous scroll keeps loading without the user
    // needing to scroll up and back down.
    const sentinel=$('savedDeliveriesSentinel');
    deliveriesSavedObserver.unobserve(sentinel);
    deliveriesSavedObserver.observe(sentinel);
  }
}

function wireDeliveryActions(){
  $('btnNewDraft')?.addEventListener('click',()=>openDeliveryDraftEditor(null));
  $('btnClearDrafts')?.addEventListener('click',()=>{
    if(!drafts.length) return;
    if(!confirmDanger(`Discard all ${drafts.length} drafts?`)) return;
    drafts=[]; renderDeliveries();
  });
  $('btnSaveDrafts')?.addEventListener('click',saveAllDrafts);
  document.querySelectorAll('[data-edit-draft]').forEach(b=>
    b.addEventListener('click',()=>openDeliveryDraftEditor(parseInt(b.dataset.editDraft,10))));
  document.querySelectorAll('[data-del-draft]').forEach(b=>
    b.addEventListener('click',()=>{
      const i=parseInt(b.dataset.delDraft,10);
      drafts.splice(i,1);
      renderDeliveries();
    }));
}

async function saveAllDrafts(){
  for(let i=0;i<drafts.length;i++){
    const err=validateDelivery(drafts[i]);
    if(err){ toast(`Row ${i+1}: ${err}`, true); return; }
  }
  for(const d of drafts){
    state.deliveries.push({
      id:uid('d'),
      supermarketId:d.supermarketId,
      productId:d.productId,
      quantity:d.quantity,
      deliveryDate:d.deliveryDate,
      fieldValues:d.fieldValues||{},
    });
  }
  const n=drafts.length;
  drafts=[];
  await persistOne('deliveries');
  render();
  toast(`Saved ${n} deliver${n===1?'y':'ies'}.`);
}

function summariseFieldValues(fields,values){
  if(!fields || !fields.length) return '—';
  const parts=[];
  for(const f of fields){
    const v=(values||{})[f.id];
    if(v) parts.push(`${f.fieldName}: ${v}`);
  }
  if(!parts.length) return '—';
  const j=parts.join(' · ');
  return j.length>80 ? j.slice(0,77)+'…' : j;
}

/* ---------- shared delivery form ------------------------------- */
function buildDeliveryFormHtml(initial){
  const today=todayISO();
  const i=initial||{};
  const productOptions=state.products
    .slice().sort((a,b)=>a.name.localeCompare(b.name))
    .map(p=>`<option value="${esc(p.id)}" ${i.productId===p.id?'selected':''}>${esc(p.name)}</option>`).join('');
  const smkOptions=state.supermarkets
    .slice().sort((a,b)=>a.name.localeCompare(b.name))
    .map(s=>`<option value="${esc(s.id)}" ${i.supermarketId===s.id?'selected':''}>${esc(s.name)}</option>`).join('');
  return `
    <form id="m_form">
      <div class="form-grid cols-2">
        <div class="field">
          <label>Supermarket</label>
          <select id="d_smk" required>
            <option value="" ${!i.supermarketId?'selected':''} disabled>Select a supermarket</option>
            ${smkOptions}
          </select>
        </div>
        <div class="field">
          <label>Product</label>
          <select id="d_prod" required>
            <option value="" ${!i.productId?'selected':''} disabled>Select a product</option>
            ${productOptions}
          </select>
        </div>
      </div>
      <div class="form-grid cols-2" style="margin-top:14px">
        <div class="field">
          <label>Quantity</label>
          <div style="display:flex;gap:8px;align-items:stretch">
            <input id="d_qty" type="number" step="0.01" min="0.01" required style="flex:1" value="${esc(i.quantity||'')}">
            <span id="d_unit" style="display:inline-flex;align-items:center;justify-content:center;
              min-width:42px;padding:0 10px;background:var(--paper-2);border:1.5px solid var(--ink);
              font-family:'IBM Plex Mono',monospace;font-size:.85rem;color:var(--muted)">—</span>
          </div>
          <div class="hint">Unit comes from the product.</div>
        </div>
        <div class="field">
          <label>Delivery date</label>
          <input id="d_del" type="date" required value="${esc(i.deliveryDate||today)}">
        </div>
      </div>
      <div id="d_customFields" style="margin-top:16px"></div>
      <div class="form-actions">
        <button type="submit" class="primary">Save</button>
        <button type="button" class="ghost" data-close>Cancel</button>
        <span class="err-msg" id="m_err" style="display:none"></span>
      </div>
    </form>
  `;
}

function wireDeliveryForm(initial){
  const prodSel=$('d_prod'), unitEl=$('d_unit');
  const customWrap=$('d_customFields');
  const initialValues = (initial && initial.fieldValues) ? initial.fieldValues : {};

  function refreshProductBound(){
    const p=findProduct(prodSel.value);
    unitEl.textContent = p ? p.defaultUnit : '—';
    if(p && p.fields.length){
      customWrap.innerHTML=`
        <fieldset style="border:1.5px solid var(--rule);padding:14px;background:var(--paper-2)">
          <legend style="padding:0 6px;font-family:'IBM Plex Mono',monospace;font-size:.66rem;
            letter-spacing:.12em;text-transform:uppercase;color:var(--muted)">
            ${esc(p.name)} · custom fields
          </legend>
          <div class="form-grid cols-2">
            ${p.fields.map(f=>{
              const v=initialValues[f.id]||'';
              const lab=esc(f.fieldName)+(f.isRequired?' *':'');
              if(f.fieldType==='select'){
                return `<div class="field">
                  <label>${lab}</label>
                  <select data-field-id="${esc(f.id)}" ${f.isRequired?'required':''}>
                    <option value="" ${!v?'selected':''}>${f.isRequired?'Select an option':'—'}</option>
                    ${(f.options||[]).map(opt=>`<option value="${esc(opt)}" ${v===opt?'selected':''}>${esc(opt)}</option>`).join('')}
                  </select>
                </div>`;
              }
              const type=f.fieldType==='number'?'number':f.fieldType==='date'?'date':'text';
              return `<div class="field">
                <label>${lab}</label>
                <input data-field-id="${esc(f.id)}" type="${type}" ${type==='number'?'step="any"':''}
                  value="${esc(v)}" ${f.isRequired?'required':''}>
              </div>`;
            }).join('')}
          </div>
        </fieldset>
      `;
    }else if(p){
      customWrap.innerHTML=`<div class="hint" style="font-family:'IBM Plex Mono',monospace;font-size:.78rem;color:var(--muted)">${esc(p.name)} has no custom fields.</div>`;
    }else{
      customWrap.innerHTML='';
    }
  }
  prodSel.addEventListener('change',refreshProductBound);
  refreshProductBound();
}

function readDeliveryForm(){
  const fieldValues={};
  document.querySelectorAll('#d_customFields [data-field-id]').forEach(el=>{
    fieldValues[el.dataset.fieldId]=el.value.trim();
  });
  return {
    supermarketId:$('d_smk').value,
    productId:$('d_prod').value,
    quantity:$('d_qty').value.trim(),
    deliveryDate:$('d_del').value,
    fieldValues,
  };
}

function openDeliveryDraftEditor(index){
  if(!state.supermarkets.length||!state.products.length){
    toast('Need at least one product and one supermarket first.',true); return;
  }
  const initial = index!=null ? drafts[index] : null;
  openModal({
    title:index!=null?'Edit draft delivery':'New delivery',
    sub:index!=null?`Draft #${index+1}`:'Will be staged in the batch',
    body:buildDeliveryFormHtml(initial),
    onSubmit:()=>{
      const data=readDeliveryForm();
      const err=validateDelivery(data);
      if(err){ showModalErr(err); return false; }
      if(index!=null) drafts[index]=data;
      else drafts.push(data);
      renderDeliveries();
      return true;
    },
    onReady:()=>wireDeliveryForm(initial)
  });
}

function openDeliveryEditor(id){
  const d=state.deliveries.find(x=>x.id===id); if(!d) return;
  openModal({
    title:'Edit saved delivery',
    sub:'',
    body:buildDeliveryFormHtml(d),
    onSubmit:()=>{
      const data=readDeliveryForm();
      const err=validateDelivery(data);
      if(err){ showModalErr(err); return false; }
      Object.assign(d,{
        supermarketId:data.supermarketId,
        productId:data.productId,
        quantity:data.quantity,
        deliveryDate:data.deliveryDate,
        fieldValues:data.fieldValues,
      });
      persistOne('deliveries').then(()=>{ render(); toast('Delivery updated.'); });
      return true;
    },
    onReady:()=>wireDeliveryForm(d)
  });
}

function deleteDelivery(id){
  const d=state.deliveries.find(x=>x.id===id); if(!d) return;
  if(!confirmDanger(`Delete this delivery (${d.deliveryDate})?`)) return;
  state.deliveries=state.deliveries.filter(x=>x.id!==id);
  persistOne('deliveries').then(()=>{ render(); toast('Delivery deleted.'); });
}
