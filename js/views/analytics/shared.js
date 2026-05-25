"use strict";
/* ============================================================
   Analytics — shared module.

   Cross-cutting state, page-level filters, segmentation rules,
   split-buttons control, range/window helpers, label/unit
   helpers, chart-instance teardown, and small chart utilities
   used by every sub-tab.

   Script load order (see honey-dashboard.html): shared.js loads
   before the sub-tab files so its functions and `var`-attached
   window globals exist by the time any sub-tab renders. The
   sub-tab files (sales.js / cyclical.js / trend.js) own their
   own `renderAnalytics*` entry points; index.js owns the
   ANALYTICS_SUBTABS registry that wires them up.
   ============================================================ */

/* ---------- filter state (single object, easy to extend) ------
   Per CLAUDE.md, mutable cross-render state uses `var` (on the
   window). To add a new page-level filter, add a key here and a
   matching entry in getAnalyticsFilters() below.

   `splitFieldId` is the Sales chart's "split by …" button choice.
   It accepts four kinds of values:
     - ''            → "All" — one combined line across every
                        delivery that passes the page-level filters.
     - 'supermarket' → one line per supermarket (always available;
                        not specific to any product).
     - 'product'     → one line per product (always available; this
                        is the initial default so the chart loads
                        showing the per-product breakdown).
     - <fieldId>     → one line per value of a custom field on the
                        selected product. Only meaningful when a
                        specific product is selected; stale field
                        ids are silently treated as '' by
                        chartSegments() and renderSplitButtonsHtml. */
var analyticsFilters={
  window:'30D',          // '7D' | '30D' | '90D' | '365D' | 'custom'
  from:'',               // ISO yyyy-mm-dd; only used when window==='custom'
  to:'',
  supermarketId:'',      // '' = All supermarkets
  productId:'',          // '' = All products (Sales chart segments by product when empty)
  splitFieldId:'product',// '' | 'supermarket' | 'product' | <custom-field id>
  // True once the user has clicked any split button. Lets
  // normaliseSplitFieldId distinguish "user explicitly chose All"
  // (respect it) from "auto-reset by filter narrowing" (so the
  // chart can restore the per-product default when the product
  // filter is later cleared). Reset by normaliseSplitFieldId
  // whenever it overrides the user's choice.
  splitFieldIdUserSet:false,
};

/* Sentinels recognised by chartSegments() / renderSplitButtonsHtml
   in addition to '' and custom-field ids. Kept as a Set so the
   normalisation check in renderSplitButtonsHtml stays readable. */
var SPLIT_KEY_SENTINELS=new Set(['','supermarket','product']);

/* Synthetic sentinels for the Sales charts' hidden-key sets that
   don't correspond to a true segment from chartSegments(): the
   line chart's dashed All reference and the bar chart's All
   aggregate row. Owned here because pruneHiddenKeys (also here)
   is what guards the sets against stale keys. */
var LINE_ALL_REF_KEY='__line_all_ref__';
var BAR_ALL_AGG_KEY='__bar_all_agg__';

/* ---------- filter list builder ------------------------------
   Returns the active filter set as an array of
     {key, render(), wire(), predicate(d)}
   entries. The set is static — every page-level filter is here.
   The Sales chart's "split by field" choice is NOT a filter
   (it doesn't drop deliveries, only changes how they're
   grouped into lines) and lives in the sub-tab UI instead. */
function getAnalyticsFilters(){
  return [
    {key:'window',      render:renderWindowFilter,      wire:wireWindowFilter,      predicate:windowPredicate},
    {key:'supermarket', render:renderSupermarketFilter, wire:wireSupermarketFilter, predicate:supermarketPredicate},
    {key:'product',     render:renderProductFilter,     wire:wireProductFilter,     predicate:productPredicate},
  ];
}

/* ---------- chart-instance teardown --------------------------
   Each sub-tab owns its own chart instance(s) as window globals
   (`_salesChart`, `_salesBarChart`, `_cyclicalChart`,
   `_trendChart` — declared in their respective sub-tab modules).
   This shared teardown references them by bare name; classic-script
   `var` declarations attach to window, so the lookup resolves
   regardless of which sub-tab file is loaded.

   The per-chart hidden-key Sets (_salesLineHiddenKeys,
   _salesBarHiddenKeys, _cyclicalHiddenKeys) are intentionally
   NOT touched here — hidden state must survive sub-tab switches
   and re-renders. pruneHiddenKeys (below) is what drops keys
   that no longer correspond to a current dataset. */
function destroyAnalyticsCharts(){
  if(_salesChart){
    try{ _salesChart.destroy(); }catch(e){ /* nothing to do */ }
    _salesChart=null;
  }
  if(_salesBarChart){
    try{ _salesBarChart.destroy(); }catch(e){ /* nothing to do */ }
    _salesBarChart=null;
  }
  if(_cyclicalChart){
    try{ _cyclicalChart.destroy(); }catch(e){ /* nothing to do */ }
    _cyclicalChart=null;
  }
  if(_trendChart){
    try{ _trendChart.destroy(); }catch(e){ /* nothing to do */ }
    _trendChart=null;
  }
}

/* Iterate over a snapshot rather than the live Set — deletion
   during a Set's `for...of` is spec-safe, but the snapshot makes
   the intent obvious to anyone scanning the code. */
function pruneHiddenKeys(set, validKeys){
  for(const k of [...set]){
    if(!validKeys.has(k)) set.delete(k);
  }
}

/* AND-combine every registered filter. Uses the memoized list set
   by forEachMatchingDelivery so we don't rebuild it per row. */
function deliveryPassesAnalyticsFilters(d){
  const list = _analyticsFiltersMemo || getAnalyticsFilters();
  for(const f of list){ if(!f.predicate(d)) return false; }
  return true;
}

/* Helper: filter+iterate state.deliveries with both the window
   range and the active filter list memoized for the duration of
   the loop. windowPredicate skips the UTC math per row, and
   deliveryPassesAnalyticsFilters skips rebuilding the filter
   list per row. */
function forEachMatchingDelivery(fn){
  _analyticsRangeMemo   = analyticsRange();
  _analyticsFiltersMemo = getAnalyticsFilters();
  try{
    for(const d of state.deliveries){
      if(!deliveryPassesAnalyticsFilters(d)) continue;
      fn(d);
    }
  }finally{
    _analyticsRangeMemo   = null;
    _analyticsFiltersMemo = null;
  }
}

/* ============================================================
   Filter: time window
   ============================================================ */
function renderWindowFilter(){
  const opts=[
    ['7D','Last 7 days'],
    ['30D','Last 30 days'],
    ['90D','Last 90 days'],
    ['365D','Last 365 days'],
    ['custom','Custom range'],
  ];
  return `
    <div class="field">
      <label for="a_window">Time window</label>
      <select id="a_window">
        ${opts.map(([k,lab])=>`<option value="${k}" ${analyticsFilters.window===k?'selected':''}>${lab}</option>`).join('')}
      </select>
    </div>
    <div class="field" id="a_customWrap" style="${analyticsFilters.window==='custom'?'':'display:none'}">
      <label>Custom range</label>
      <div style="display:flex;gap:8px;align-items:center">
        <input id="a_from" type="date" value="${esc(analyticsFilters.from)}">
        <span style="color:var(--muted);font-family:'IBM Plex Mono',monospace;font-size:.78rem">to</span>
        <input id="a_to" type="date" value="${esc(analyticsFilters.to)}">
      </div>
    </div>
  `;
}

function wireWindowFilter(){
  $('a_window').addEventListener('change',e=>{
    const prev=analyticsFilters.window;
    analyticsFilters.window=e.target.value;
    if(analyticsFilters.window==='custom' && prev!=='custom'){
      // Seed custom inputs from the preset window so the user sees data
      // immediately rather than an empty today→today range.
      const r=presetRange(prev);
      analyticsFilters.from=r.from; analyticsFilters.to=r.to;
      $('a_from').value=analyticsFilters.from;
      $('a_to').value=analyticsFilters.to;
    }
    $('a_customWrap').style.display = analyticsFilters.window==='custom' ? '' : 'none';
    refreshAnalyticsContent();
  });
  $('a_from').addEventListener('change',e=>{ analyticsFilters.from=e.target.value; refreshAnalyticsContent(); });
  $('a_to').addEventListener('change',  e=>{ analyticsFilters.to=e.target.value;   refreshAnalyticsContent(); });
}

/* Returns {from,to} ISO strings for one of the named preset
   windows (computed in UTC to match todayISO()). Pull this out
   so callers don't have to swap `analyticsFilters.window` to
   borrow the preset math. */
function presetRange(windowKey){
  const days={'7D':7,'30D':30,'90D':90,'365D':365}[windowKey]||30;
  const to=new Date();
  const from=new Date(to.getTime());
  from.setUTCDate(to.getUTCDate()-(days-1));
  return {
    from:from.toISOString().slice(0,10),
    to:to.toISOString().slice(0,10),
  };
}

/* Returns {from,to} for the currently selected window — custom
   pulls from analyticsFilters, presets defer to presetRange(). */
function analyticsRange(){
  if(analyticsFilters.window==='custom'){
    return {from:analyticsFilters.from, to:analyticsFilters.to};
  }
  return presetRange(analyticsFilters.window);
}

/* Memos for one render pass — set by forEachMatchingDelivery so
   windowPredicate doesn't recompute the UTC range per delivery,
   and deliveryPassesAnalyticsFilters doesn't rebuild the filter
   list per delivery. Reset to null after each pass. */
var _analyticsRangeMemo=null;
var _analyticsFiltersMemo=null;

function windowPredicate(d){
  const r = _analyticsRangeMemo || analyticsRange();
  // Tolerate inverted custom dates rather than showing nothing.
  const lo = r.from<=r.to ? r.from : r.to;
  const hi = r.from<=r.to ? r.to   : r.from;
  return d.deliveryDate>=lo && d.deliveryDate<=hi;
}

/* ============================================================
   Filter: supermarket
   ============================================================ */
function renderSupermarketFilter(){
  const opts=state.supermarkets.slice().sort((a,b)=>a.name.localeCompare(b.name));
  return `
    <div class="field">
      <label for="a_smk_filter">Supermarket</label>
      <select id="a_smk_filter">
        <option value="" ${!analyticsFilters.supermarketId?'selected':''}>All supermarkets</option>
        ${opts.map(s=>`<option value="${esc(s.id)}" ${analyticsFilters.supermarketId===s.id?'selected':''}>${esc(s.name)}</option>`).join('')}
      </select>
    </div>
  `;
}

function wireSupermarketFilter(){
  $('a_smk_filter').addEventListener('change',e=>{
    analyticsFilters.supermarketId=e.target.value;
    refreshAnalyticsContent();
  });
}

function supermarketPredicate(d){
  return !analyticsFilters.supermarketId || d.supermarketId===analyticsFilters.supermarketId;
}

/* ============================================================
   Filter: product

   The Sales chart's line-segmentation rule depends on whether
   "a specific product is selected" — this filter is the
   mechanism for that selection. It is also page-level, so
   the Sales table narrows to the chosen product too.
   ============================================================ */
function renderProductFilter(){
  const opts=state.products.slice().sort((a,b)=>a.name.localeCompare(b.name));
  return `
    <div class="field">
      <label for="a_prod_filter">Product</label>
      <select id="a_prod_filter">
        <option value="" ${!analyticsFilters.productId?'selected':''}>All products</option>
        ${opts.map(p=>`<option value="${esc(p.id)}" ${analyticsFilters.productId===p.id?'selected':''}>${esc(p.name)}</option>`).join('')}
      </select>
    </div>
  `;
}

function wireProductFilter(){
  $('a_prod_filter').addEventListener('change',e=>{
    // No reset of splitFieldId here: 'all'/'supermarket'/'product' are
    // always valid regardless of the selected product, and stale
    // custom-field ids get normalised on the next render by
    // renderSplitButtonsHtml (and tolerated by chartSegments).
    analyticsFilters.productId=e.target.value;
    refreshAnalyticsContent();
  });
}

function productPredicate(d){
  const pid=analyticsFilters.productId;
  if(!pid) return true;
  // If the selected product has since been deleted, the <select> falls
  // back to showing "All products" but the stale id would otherwise
  // drop every delivery — mirror how fieldValues entries for deleted
  // fields are silently ignored.
  if(!findProduct(pid)) return true;
  return d.productId===pid;
}

/* ============================================================
   Segmentation: chartSegments + the split-buttons control.
   Shared because all three sub-tabs render the same buttons row
   and consume the same segment set.
   ============================================================ */

/* Section-label helper for a sub-tab's heading — mirrors
   chartSegments(): sentinel splits get fixed labels; a custom-field
   split borrows the field's own name. */
function segmentationLabel(selectedProduct){
  const splitId=analyticsFilters.splitFieldId;
  if(splitId==='supermarket') return 'By supermarket';
  if(splitId==='product')     return 'By product';
  if(splitId && selectedProduct){
    const field=selectedProduct.fields.find(f=>f.id===splitId);
    if(field) return 'By '+field.fieldName;
  }
  return 'Total';
}

/* Per-segment unit.
   - With a product selected, every segment shares its defaultUnit
     (custom-field split keeps the product's unit; supermarket split
     for one product is still that product's unit).
   - With split='product' (no product filter), each segment's key
     IS a product id — look it up.
   - For 'supermarket' or '' (All) without a product filter, a
     segment can span products with different units, so we can't
     claim one — return ''. */
function unitForSegment(seg, selectedProduct){
  if(selectedProduct) return selectedProduct.defaultUnit;
  if(analyticsFilters.splitFieldId==='product'){
    const p=findProduct(seg.key);
    return p ? p.defaultUnit : '';
  }
  return '';
}

/* Split-by buttons. All is always present. Supermarket and Product
   are hidden when the page-level filter narrows their axis to a
   single value — splitting by an axis you've already filtered to
   one value would just label the single combined line, so the
   button would be a no-op. Per-custom-field buttons (e.g. Type)
   are appended only when a specific product with fields is
   selected — those segment the selected product by one of its
   own fields.

   The active button has the `.primary` class; all others are plain.

   Two normalisations run here so the active highlight never points
   at a button that isn't rendered:
     1. Stale custom-field ids (field deleted, or product changed
        so the id no longer resolves) → reset to ''.
     2. A sentinel split whose button just got hidden by a
        page-level filter narrowing → reset to ''.
   The sentinels in SPLIT_KEY_SENTINELS bypass check #1. */
/* Normalise analyticsFilters.splitFieldId so every read site
   (chartSegments, segmentationLabel,
   unitForSegment, renderSplitButtonsHtml) sees a value whose
   button is actually rendered. Three cases:
     1. Stale custom-field id — field deleted, or product changed
        so the id no longer resolves. Auto-reset to ''.
     2. A sentinel split (supermarket / product) whose button is
        hidden because the page-level filter narrowed that axis
        to a single value, making the split a no-op. Auto-reset
        to ''.
     3. Restore the per-product default when the chart is at ''
        AND no product is selected AND the user has not
        explicitly chosen All — without this, narrowing-then-
        clearing the product filter would leave the chart on a
        flat combined line instead of the per-product breakdown
        that's the steady-state default when nothing is selected.

   Auto-reset paths (1 & 2) also clear splitFieldIdUserSet so a
   later widening of the filter can re-promote to the default;
   explicit user clicks via wireSplitButtons SET the flag.
   Called once at the top of each sub-tab's render so the chart
   and the button row never disagree. */
function normaliseSplitFieldId(){
  const split=analyticsFilters.splitFieldId;
  const product=analyticsFilters.productId ? findProduct(analyticsFilters.productId) : null;
  const smkSelected=!!(analyticsFilters.supermarketId && findSupermarket(analyticsFilters.supermarketId));
  const prodSelected=!!product;

  if(!SPLIT_KEY_SENTINELS.has(split)){
    if(!product || !product.fields.some(f=>f.id===split)){
      analyticsFilters.splitFieldId='';
      analyticsFilters.splitFieldIdUserSet=false;
    }
    return;
  }
  if((split==='supermarket' && smkSelected) || (split==='product' && prodSelected)){
    analyticsFilters.splitFieldId='';
    analyticsFilters.splitFieldIdUserSet=false;
    return;
  }
  if(split==='' && !prodSelected && !analyticsFilters.splitFieldIdUserSet){
    analyticsFilters.splitFieldId='product';
  }
}

function renderSplitButtonsHtml(){
  // normaliseSplitFieldId already ran at the top of the sub-tab's
  // render; here we just read the active value and decide which
  // buttons to render. Supermarket/Product hide when their axis
  // is narrowed to a single value via the page-level filter.
  const product=analyticsFilters.productId ? findProduct(analyticsFilters.productId) : null;
  const smkSelected=!!(analyticsFilters.supermarketId && findSupermarket(analyticsFilters.supermarketId));
  const prodSelected=!!product;
  const active=analyticsFilters.splitFieldId;

  const btns=[
    `<button type="button" class="sm ${active===''?'primary':''}" data-split="">All</button>`,
  ];
  if(!smkSelected){
    btns.push(`<button type="button" class="sm ${active==='supermarket'?'primary':''}" data-split="supermarket">Supermarket</button>`);
  }
  if(!prodSelected){
    btns.push(`<button type="button" class="sm ${active==='product'?'primary':''}" data-split="product">Product</button>`);
  }
  if(product){
    for(const f of product.fields){
      btns.push(`<button type="button" class="sm ${active===f.id?'primary':''}" data-split="${esc(f.id)}">${esc(f.fieldName)}</button>`);
    }
  }
  return `<div class="chart-splits" id="a_splitBtns">${btns.join('')}</div>`;
}

function wireSplitButtons(){
  const host=$('a_splitBtns');
  if(!host) return;
  host.querySelectorAll('[data-split]').forEach(b=>{
    b.addEventListener('click',()=>{
      const next=b.dataset.split;
      // Record explicit user intent so normaliseSplitFieldId knows
      // not to auto-promote '' back to 'product' on a later filter
      // round-trip. Set even on same-value re-clicks so a click on
      // "All" right after a load locks in the user's choice.
      analyticsFilters.splitFieldIdUserSet=true;
      if(analyticsFilters.splitFieldId===next) return;
      analyticsFilters.splitFieldId=next;
      refreshAnalyticsContent();
    });
  });
}

/* Determines the lines to plot. Branches on splitFieldId:
     - '' (All)         → one combined line across every matching
                          delivery.
     - 'supermarket'    → one line per supermarket (always
                          available; orthogonal to the product
                          filter — when a single supermarket is
                          filtered, this collapses to one line).
     - 'product'        → one line per product (the initial
                          default; reproduces the prior
                          no-product-selected visualization).
     - <fieldId>        → one line per value of a custom field
                          on the selected product. Select fields
                          use the configured option list; other
                          field types fall back to distinct
                          values actually present in deliveries
                          for the selected product. Falls back
                          to '' when the field doesn't resolve
                          (no product selected, stale id, etc.).

   Returns { segments: [{key, label, match(d)}] }. The page-level
   product/supermarket filters have already narrowed the delivery
   set by the time `match` is called. */
function chartSegments(){
  const splitId=analyticsFilters.splitFieldId;

  if(splitId==='supermarket'){
    // normaliseSplitFieldId guarantees a specific supermarket
    // isn't filtered in here (the button would have been hidden
    // and split reset to '') — so we render every supermarket.
    // Orphan d.supermarketId values (supermarket deleted but
    // delivery retained) won't match any segment; they still
    // contribute to the All reference line, producing a visible
    // "All vs sum of segments" gap that surfaces the orphan.
    const smks=state.supermarkets.slice().sort((a,b)=>a.name.localeCompare(b.name));
    return {
      segments: smks.map(s=>({
        key:'smk:'+s.id,
        label:s.name,
        match: d=> d.supermarketId===s.id,
      })),
    };
  }

  if(splitId==='product'){
    // Same invariant from normaliseSplitFieldId: a specific
    // product isn't filtered in here either, so render every
    // product. Orphan d.productId values have the same All-gap
    // behavior as orphan supermarket ids above.
    const prods=state.products.slice().sort((a,b)=>a.name.localeCompare(b.name));
    return {
      segments: prods.map(p=>({
        key:p.id,
        label:p.name,
        match: d=> d.productId===p.id,
      })),
    };
  }

  // Custom-field split — only meaningful with a specific product
  // selected and that field still present. Otherwise fall through
  // to the '' (All) branch.
  if(splitId){
    const pid=analyticsFilters.productId;
    const product=pid?findProduct(pid):null;
    const field=product ? product.fields.find(f=>f.id===splitId) : null;
    if(field){
      let values;
      if(field.fieldType==='select' && Array.isArray(field.options)){
        values=field.options.slice();
      }else{
        const seen=new Set();
        for(const d of state.deliveries){
          if(d.productId!==product.id) continue;
          const v=(d.fieldValues||{})[field.id];
          if(v!=null && String(v).trim()!=='') seen.add(String(v));
        }
        values=[...seen].sort((a,b)=>a.localeCompare(b));
      }
      return {
        segments: values.map(v=>({
          key:field.id+':'+v,
          label:v,
          match: d=> (d.fieldValues||{})[field.id]===v,
        })),
      };
    }
  }

  // '' (All) — single combined segment across every matching delivery.
  return {
    segments: [{
      key:'all',
      label:'All',
      match: ()=>true,
    }],
  };
}

/* Reasonably distinct palette in the page's earthy register —
   cycles if there are more segments than colors. */
var _CHART_PALETTE=[
  '#B2872F', // gold
  '#2E5E3A', // green
  '#9E2B25', // red
  '#C97B1A', // amber
  '#234A2D', // green-deep
  '#7A715C', // muted
  '#5B3A8E',
  '#1F6F8B',
];

/* Deferred single/double-click click handler. Used by both
   sales charts to give legend/bar clicks a "single click =
   toggle, double click = isolate" UX without confusing the
   two paths:

   - A single click fires after CLICK_DELAY_MS in case a second
     click arrives — that delay lets a fast second tap upgrade
     to a double-click. Without the delay you'd see the bar
     hide briefly then the chart isolate, with a visible flicker.
   - A second click on the SAME index within the window
     cancels the pending single-click and fires the double-click
     callback immediately.
   - A click on a DIFFERENT index flushes the pending single-click
     (fires it immediately) before starting a new timer for the
     new index — so rapid clicks across different items don't
     drop actions, they just queue.

   The returned function takes the clicked index and routes to
   the provided callback as `callback(idx, isDouble)`. */
var CLICK_DELAY_MS=250;
function makeDoubleClickHandler(callback){
  let timer=null, pendingIdx=-1;
  return function(idx){
    if(timer!==null){
      if(pendingIdx===idx){
        // Second click on same index → double-click.
        clearTimeout(timer);
        timer=null; pendingIdx=-1;
        callback(idx, true);
        return;
      }
      // Different index — flush the pending single-click first
      // so the user doesn't lose their earlier action.
      clearTimeout(timer);
      callback(pendingIdx, false);
      timer=null; pendingIdx=-1;
    }
    pendingIdx=idx;
    timer=setTimeout(()=>{
      callback(idx, false);
      timer=null; pendingIdx=-1;
    }, CLICK_DELAY_MS);
  };
}
