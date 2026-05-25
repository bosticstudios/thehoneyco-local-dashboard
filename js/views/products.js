"use strict";
/* ============================================================
   Products view: catalogue CRUD + per-product custom fields.
   ============================================================ */

function renderProducts(){
  const v=$('view-products');
  v.innerHTML=`
    <h2 class="page-title">Products</h2>
    <div class="page-sub">Catalogue with optional per-product custom fields</div>

    <div class="sect-label"><span>New product</span></div>
    <div class="card">
      <form id="formNewProduct">
        <div class="form-grid cols-2">
          <div class="field">
            <label for="p_name">Name</label>
            <input id="p_name" name="name" type="text" required autocomplete="off" placeholder="e.g. Pure Wildflower Honey">
          </div>
          <div class="field">
            <label for="p_unit">Default unit</label>
            <select id="p_unit" name="defaultUnit">
              <option value="oz">oz</option>
              <option value="lb">lb</option>
            </select>
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="primary">Create product</button>
          <span class="err-msg" id="p_err" style="display:none"></span>
        </div>
      </form>
    </div>

    <div class="sect-label"><span>Catalogue</span><span>${state.products.length} product${state.products.length===1?'':'s'}</span></div>
    <div id="productList"></div>
  `;

  const list=$('productList');
  if(!state.products.length){
    list.innerHTML=`<div class="empty">No products yet — add one above.</div>`;
  }else{
    const sorted=[...state.products].sort((a,b)=>a.name.localeCompare(b.name));
    list.innerHTML=`<div class="list">${sorted.map(p=>`
      <div class="list-row">
        <div>
          <div class="name">${esc(p.name)}</div>
          <div class="meta">
            <span class="pill">${esc(p.defaultUnit)}</span>
            ${p.fields.length} custom field${p.fields.length===1?'':'s'}
            · used in ${state.deliveries.filter(d=>d.productId===p.id).length} deliveries
          </div>
        </div>
        <div class="actions">
          <button class="sm" data-edit-product="${esc(p.id)}">Edit</button>
          <button class="sm" data-fields-product="${esc(p.id)}">Custom fields</button>
          <button class="sm danger" data-del-product="${esc(p.id)}">Delete</button>
        </div>
      </div>
    `).join('')}</div>`;

    list.querySelectorAll('[data-edit-product]').forEach(b=>
      b.addEventListener('click',()=>openProductEditor(b.dataset.editProduct)));
    list.querySelectorAll('[data-fields-product]').forEach(b=>
      b.addEventListener('click',()=>openProductFields(b.dataset.fieldsProduct)));
    list.querySelectorAll('[data-del-product]').forEach(b=>
      b.addEventListener('click',()=>deleteProduct(b.dataset.delProduct)));
  }

  $('formNewProduct').addEventListener('submit',e=>{
    e.preventDefault();
    const name=$('p_name').value.trim();
    const defaultUnit=$('p_unit').value;
    const err=$('p_err');
    if(!name){ err.textContent='Name is required.'; err.style.display=''; return; }
    if(state.products.some(p=>p.name.toLowerCase()===name.toLowerCase())){
      err.textContent=`A product named "${name}" already exists.`; err.style.display=''; return;
    }
    const p={id:uid('p'),name,defaultUnit,fields:[]};
    state.products.push(p);
    persistOne('products').then(()=>{ render(); toast('Product created.'); });
  });
}

function openProductEditor(id){
  const p=findProduct(id); if(!p) return;
  openModal({
    title:'Edit product',
    sub:p.name,
    body:`
      <form id="m_form">
        <div class="form-grid cols-2">
          <div class="field">
            <label>Name</label>
            <input id="m_name" type="text" required value="${esc(p.name)}">
          </div>
          <div class="field">
            <label>Default unit</label>
            <select id="m_unit">
              ${UNITS.map(u=>`<option value="${u}" ${u===p.defaultUnit?'selected':''}>${u}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="form-actions">
          <button type="submit" class="primary">Save changes</button>
          <button type="button" class="ghost" data-close>Cancel</button>
          <span class="err-msg" id="m_err" style="display:none"></span>
        </div>
      </form>
    `,
    onSubmit:()=>{
      const name=$('m_name').value.trim();
      const defaultUnit=$('m_unit').value;
      if(!name){ showModalErr('Name is required.'); return false; }
      if(state.products.some(x=>x.id!==id && x.name.toLowerCase()===name.toLowerCase())){
        showModalErr(`A product named "${name}" already exists.`); return false;
      }
      p.name=name; p.defaultUnit=defaultUnit;
      persistOne('products').then(()=>{ render(); toast('Product updated.'); });
      return true;
    }
  });
}

function openProductFields(id){
  const p=findProduct(id); if(!p) return;
  const body=()=>`
    <div class="sect-label"><span>Existing fields</span></div>
    ${p.fields.length===0
      ? `<div class="empty" style="padding:14px 0">No custom fields yet.</div>`
      : `<div class="list" style="box-shadow:none;margin-bottom:18px">${p.fields.map(f=>`
        <div class="list-row">
          <div>
            <div class="name" style="font-size:.95rem">${esc(f.fieldName)}</div>
            <div class="meta">
              <span class="pill">${esc(f.fieldType)}</span>
              ${f.isRequired?'<span class="pill req">required</span>':''}
              ${f.fieldType==='select' && f.options?.length
                ? `<span style="text-transform:none;letter-spacing:0;font-family:Spectral,serif;font-size:.85rem">options: ${esc(f.options.join(', '))}</span>`
                : ''}
            </div>
          </div>
          <div class="actions">
            <button class="sm" data-edit-field="${esc(f.id)}">Edit</button>
            <button class="sm danger" data-del-field="${esc(f.id)}">Delete</button>
          </div>
        </div>
      `).join('')}</div>`}

    <div class="sect-label"><span>Add a custom field</span></div>
    <form id="m_form">
      <div class="form-grid cols-2">
        <div class="field">
          <label>Field name</label>
          <input id="f_name" type="text" required placeholder="e.g. Lot number">
        </div>
        <div class="field">
          <label>Field type</label>
          <select id="f_type">
            ${FIELD_TYPES.map(t=>`<option value="${t}">${t}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="field" style="margin-top:12px">
        <div class="checkrow">
          <input id="f_req" type="checkbox">
          <label for="f_req">Required when entering a delivery</label>
        </div>
      </div>
      <div class="field" id="f_opts_wrap" style="margin-top:12px;display:none">
        <label>Options (one per line)</label>
        <textarea id="f_opts" rows="4" placeholder="Option A&#10;Option B&#10;Option C"></textarea>
      </div>
      <div class="form-actions">
        <button type="submit" class="primary">Add field</button>
        <button type="button" class="ghost" data-close>Close</button>
        <span class="err-msg" id="m_err" style="display:none"></span>
      </div>
    </form>
  `;

  openModal({
    title:'Custom fields',
    sub:p.name,
    body:body(),
    onSubmit:()=>{
      const fieldName=$('f_name').value.trim();
      const fieldType=$('f_type').value;
      const isRequired=$('f_req').checked;
      let options=null;
      if(fieldType==='select'){
        options=$('f_opts').value.split('\n').map(s=>s.trim()).filter(Boolean);
        if(!options.length){ showModalErr('Select fields require at least one option (one per line).'); return false; }
      }
      if(!fieldName){ showModalErr('Field name is required.'); return false; }
      p.fields.push({id:uid('f'),fieldName,fieldType,isRequired,options});
      persistOne('products').then(()=>{
        // refresh inside the open modal
        $('modalBody').innerHTML=body();
        wireFields();
        toast('Custom field added.');
        // also refresh product list counts behind the modal
        render();
      });
      return false; // keep modal open
    }
  });

  function wireFields(){
    const typeEl=$('f_type'), optsWrap=$('f_opts_wrap');
    typeEl.addEventListener('change',()=>{
      optsWrap.style.display = typeEl.value==='select' ? '' : 'none';
    });
    document.querySelectorAll('[data-edit-field]').forEach(b=>
      b.addEventListener('click',()=>{ closeModal(); openFieldEditor(p.id,b.dataset.editField); }));
    document.querySelectorAll('[data-del-field]').forEach(b=>
      b.addEventListener('click',()=>{
        const f=p.fields.find(x=>x.id===b.dataset.delField);
        if(!f) return;
        if(!confirmDanger(`Delete custom field "${f.fieldName}"? Existing delivery values for this field will become orphaned.`)) return;
        p.fields=p.fields.filter(x=>x.id!==f.id);
        persistOne('products').then(()=>{
          $('modalBody').innerHTML=body();
          wireFields();
          render();
          toast('Custom field deleted.');
        });
      }));
    document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',closeModal));
  }
  wireFields();
}

function openFieldEditor(productId,fieldId){
  const p=findProduct(productId); if(!p) return;
  const f=p.fields.find(x=>x.id===fieldId); if(!f) return;
  openModal({
    title:'Edit custom field',
    sub:`${p.name} · ${f.fieldName}`,
    body:`
      <form id="m_form">
        <div class="form-grid cols-2">
          <div class="field">
            <label>Field name</label>
            <input id="ef_name" type="text" required value="${esc(f.fieldName)}">
          </div>
          <div class="field">
            <label>Field type (locked)</label>
            <select disabled><option>${esc(f.fieldType)}</option></select>
            <div class="hint">Type cannot be changed. Delete and recreate to change.</div>
          </div>
        </div>
        <div class="field" style="margin-top:12px">
          <div class="checkrow">
            <input id="ef_req" type="checkbox" ${f.isRequired?'checked':''}>
            <label for="ef_req">Required</label>
          </div>
        </div>
        ${f.fieldType==='select'?`
          <div class="field" style="margin-top:12px">
            <label>Options (one per line)</label>
            <textarea id="ef_opts" rows="4">${esc((f.options||[]).join('\n'))}</textarea>
          </div>
        `:''}
        <div class="form-actions">
          <button type="submit" class="primary">Save changes</button>
          <button type="button" class="ghost" data-close>Cancel</button>
          <span class="err-msg" id="m_err" style="display:none"></span>
        </div>
      </form>
    `,
    onSubmit:()=>{
      const fieldName=$('ef_name').value.trim();
      if(!fieldName){ showModalErr('Field name is required.'); return false; }
      let options=f.options;
      if(f.fieldType==='select'){
        options=$('ef_opts').value.split('\n').map(s=>s.trim()).filter(Boolean);
        if(!options.length){ showModalErr('Select fields require at least one option.'); return false; }
      }
      f.fieldName=fieldName;
      f.isRequired=$('ef_req').checked;
      f.options=options;
      persistOne('products').then(()=>{ render(); toast('Field updated.'); });
      return true;
    }
  });
}

function deleteProduct(id){
  const p=findProduct(id); if(!p) return;
  const used=state.deliveries.filter(d=>d.productId===id).length;
  if(used>0){
    toast(`Can't delete "${p.name}" — referenced by ${used} deliveries. Remove those first.`,true);
    return;
  }
  if(!confirmDanger(`Delete product "${p.name}"? This also removes its custom fields.`)) return;
  state.products=state.products.filter(x=>x.id!==id);
  persistOne('products').then(()=>{ render(); toast('Product deleted.'); });
}
