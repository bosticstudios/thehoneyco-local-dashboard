"use strict";
/* ============================================================
   State, constants, helpers, normalisers, validation.
   Loaded FIRST — everything else depends on names defined here.

   Sharing across files: this app is loaded via classic <script>
   tags (no `type=module`, because ES modules don't work over
   file://). In classic scripts, top-level `let`/`const` are
   script-scoped, NOT shared between files. So:
     - mutable shared state uses `var` (attaches to window)
     - top-level functions use `function` declarations (also
       auto-attached to window)
     - inside functions, use `const`/`let` freely
   ============================================================ */

/* ---------- mutable runtime state (cross-file via window.*) ---- */
var state={
  products:[],       // {id, name, defaultUnit, fields:[{id, fieldName, fieldType, isRequired, options}]}
  supermarkets:[],   // {id, name}
  deliveries:[],     // {id, supermarketId, productId, quantity, deliveryDate, fieldValues}
};
var dirHandle=null;          // FileSystemDirectoryHandle once connected
var activeTab='products';
var drafts=[];               // staged but unsaved deliveries (cleared on save)

/* ---------- constants ------------------------------------------ */
var DB_NAME='honey_db', DB_VER=1;
var FILE_PRODUCTS='products.txt';
var FILE_SUPERMARKETS='supermarkets.txt';
var FILE_DELIVERIES='deliveries.txt';

var UNITS=['oz','lb'];
var FIELD_TYPES=['text','number','date','select'];
var ISO=/^\d{4}-\d{2}-\d{2}$/;

var fmt=new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
var intFmt=new Intl.NumberFormat('en-US');

/* ---------- tiny helpers --------------------------------------- */
function $(id){return document.getElementById(id)}
function todayISO(){return new Date().toISOString().slice(0,10)}
function uid(p){return (p||'id')+'_'+Date.now().toString(36)+'_'+Math.random().toString(36).slice(2,8)}
function esc(s){return String(s==null?'':s).replace(/[&<>"]/g,c=>(
  {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
function findProduct(id){return state.products.find(p=>p.id===id)}
function findSupermarket(id){return state.supermarkets.find(s=>s.id===id)}
function confirmDanger(msg){return window.confirm(msg)}

/* In-place merge-by-id used when importing. Existing rows with a
   matching id are replaced; new rows are appended. */
function mergeById(target, incoming){
  const map=new Map(target.map(r=>[r.id,r]));
  for(const r of incoming){ map.set(r.id,r); }
  target.length=0;
  for(const r of map.values()) target.push(r);
}

/* ---------- serialisation: rows  <->  NDJSON text -------------- */
function rowsToText(list){
  return list.map(r=>JSON.stringify(r)).join('\n')+(list.length?'\n':'');
}
function textToRows(text){
  const out=[];
  text.split(/\r?\n/).forEach(line=>{
    line=line.trim();
    if(!line) return;
    try{
      const o=JSON.parse(line);
      if(o&&o.id) out.push(o);
    }catch(e){ /* skip unparseable lines so a stray edit can't break the app */ }
  });
  return out;
}

/* ---------- normalisers (defensive against hand-edited files) -- */
function normProduct(o){
  return {
    id:String(o.id),
    name:String(o.name||'').trim()||'Unnamed product',
    defaultUnit:UNITS.includes(o.defaultUnit)?o.defaultUnit:'oz',
    fields:Array.isArray(o.fields)?o.fields.map(normField):[],
  };
}
function normField(o){
  const ft=FIELD_TYPES.includes(o.fieldType)?o.fieldType:'text';
  return {
    id:String(o.id||uid('f')),
    fieldName:String(o.fieldName||'').trim()||'Field',
    fieldType:ft,
    isRequired:!!o.isRequired,
    options:ft==='select' && Array.isArray(o.options)
      ? o.options.map(s=>String(s)).filter(Boolean)
      : null,
  };
}
function normSupermarket(o){
  return {
    id:String(o.id),
    name:String(o.name||'').trim()||'Unnamed supermarket',
  };
}
function normDelivery(o){
  return {
    id:String(o.id),
    supermarketId:String(o.supermarketId||''),
    productId:String(o.productId||''),
    quantity:String(o.quantity||'0'),
    deliveryDate:String(o.deliveryDate||todayISO()),
    fieldValues:o.fieldValues&&typeof o.fieldValues==='object'?o.fieldValues:{},
  };
}

/* ---------- delivery validator (mirrors the original server) --- */
function validateDelivery(d){
  if(!d.supermarketId || !findSupermarket(d.supermarketId)){
    return 'Supermarket is required.';
  }
  if(!d.productId || !findProduct(d.productId)){
    return 'Product is required.';
  }
  const q=String(d.quantity||'').trim();
  if(!q) return 'Quantity is required.';
  if(!/^\d+(\.\d{1,2})?$/.test(q)) return 'Quantity must be a positive number (up to 2 decimal places).';
  if(parseFloat(q)<=0) return 'Quantity must be greater than zero.';
  if(!ISO.test(d.deliveryDate||'')) return 'Delivery date is required.';
  const product=findProduct(d.productId);
  for(const f of product.fields){
    const v=(d.fieldValues||{})[f.id];
    const value=typeof v==='string'?v.trim():'';
    if(!value){ if(f.isRequired) return `"${f.fieldName}" is required.`; continue; }
    if(f.fieldType==='number' && !/^-?\d+(\.\d+)?$/.test(value))
      return `"${f.fieldName}" must be a number.`;
    if(f.fieldType==='date' && !ISO.test(value))
      return `"${f.fieldName}" must be a valid date (YYYY-MM-DD).`;
    if(f.fieldType==='select' && (!f.options||!f.options.includes(value)))
      return `"${f.fieldName}" must be one of the listed options.`;
  }
  return null;
}
