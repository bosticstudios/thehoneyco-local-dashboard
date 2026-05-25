"use strict";
/* ============================================================
   Restock Reminders view: grouped by supermarket, with one
   collapsible group per location and one per-product entry
   inside it (only for products actually delivered to that
   supermarket).

   For each (supermarket, product) pair, daysSince is whole UTC
   days from that product's most-recent delivery to that smk
   to today. Buckets (unchanged):
     0–6  → countdown: (7 - daysSince) days until restock
     7–9  → amber warning   (var(--amber))
     10+  → red warning     (var(--red))

   The supermarket header shows a roll-up of the worst severity
   inside its group (red > amber > normal) and stays visible
   when expanded. Supermarkets with no deliveries are listed but
   not expandable — flagged "no reminders available".
   ============================================================ */

/* Expanded/collapsed state per supermarket id. Default = collapsed.
   Lives at module scope per the js/state.js convention so it
   survives re-renders and main-tab switches. */
var restockExpanded={};

function renderRestock(){
  const v=$('view-restock');
  const today=todayISO();

  // Index most-recent deliveryDate per (supermarketId, productId).
  // Stored as nested maps: sid -> Map(pid -> ISO date).
  const lastBySmkProd=new Map();
  for(const d of state.deliveries){
    let inner=lastBySmkProd.get(d.supermarketId);
    if(!inner){ inner=new Map(); lastBySmkProd.set(d.supermarketId, inner); }
    const cur=inner.get(d.productId);
    if(!cur || d.deliveryDate>cur) inner.set(d.productId, d.deliveryDate);
  }

  // Build a row per supermarket with its product-level entries.
  const groups=state.supermarkets.map(s=>{
    const inner=lastBySmkProd.get(s.id);
    const entries=[];
    if(inner){
      for(const [pid,last] of inner){
        entries.push({
          product:findProduct(pid),
          last,
          daysSince:restockDaysBetween(last, today),
        });
      }
    }
    // Sort entries: most-overdue first, then product name.
    entries.sort((a,b)=>{
      if(b.daysSince!==a.daysSince) return b.daysSince-a.daysSince;
      const an=a.product?a.product.name:'~';
      const bn=b.product?b.product.name:'~';
      return an.localeCompare(bn);
    });
    return {s, entries, summary:rollupSummary(entries)};
  });

  // Sort supermarkets: most-urgent rollup first, then alphabetic.
  // No-entry groups sink to the bottom.
  const sevRank={over:3, warn:2, normal:1, none:0};
  groups.sort((a,b)=>{
    const ra=sevRank[a.summary.severity], rb=sevRank[b.summary.severity];
    if(ra!==rb) return rb-ra;
    // Within the same severity, more-overdue first (by max daysSince).
    const ma=a.summary.maxDays==null?-Infinity:a.summary.maxDays;
    const mb=b.summary.maxDays==null?-Infinity:b.summary.maxDays;
    if(mb!==ma) return mb-ma;
    return a.s.name.localeCompare(b.s.name);
  });

  v.innerHTML=`
    <h2 class="page-title">Restock Reminders</h2>
    <div class="page-sub">Per-product countdown, grouped by supermarket</div>

    <div class="sect-label">
      <span>Supermarkets</span>
      <span>${state.supermarkets.length} location${state.supermarkets.length===1?'':'s'}</span>
    </div>
    ${state.supermarkets.length===0
      ? `<div class="empty">No supermarkets yet — add one in the Supermarkets tab.</div>`
      : `<div class="list">${groups.map(restockGroupHtml).join('')}</div>`}
  `;

  // Toggle expand/collapse on header click / keyboard (Enter, Space).
  // In-place DOM mutation rather than a full re-render so the chevron
  // CSS transition fires and we don't re-scan deliveries on each click.
  v.querySelectorAll('[data-smk-toggle]').forEach(el=>{
    el.addEventListener('click', ()=>toggleRestockGroup(el));
    el.addEventListener('keydown', e=>{
      if(e.key==='Enter' || e.key===' '){
        e.preventDefault();
        toggleRestockGroup(el);
      }
    });
  });
}

function toggleRestockGroup(headerEl){
  const sid=headerEl.dataset.smkToggle;
  const expanded = !restockExpanded[sid];
  restockExpanded[sid] = expanded;
  headerEl.classList.toggle('expanded', expanded);
  headerEl.setAttribute('aria-expanded', String(expanded));
  const next=headerEl.nextElementSibling;
  if(next && next.classList.contains('restock-children')){
    next.style.display = expanded ? '' : 'none';
  }
}

/* Whole-day count from ISO `a` to ISO `b`, computed in UTC so it
   matches todayISO() (which slices a UTC ISO string). Negative
   if `a` is in the future relative to `b`. */
function restockDaysBetween(aIso, bIso){
  const [ay,am,ad]=aIso.split('-').map(Number);
  const [by,bm,bd]=bIso.split('-').map(Number);
  const aMs=Date.UTC(ay, am-1, ad);
  const bMs=Date.UTC(by, bm-1, bd);
  return Math.floor((bMs-aMs)/86400000);
}

/* Classify a daysSince value into a bucket key + display text. */
function restockBucket(daysSince){
  if(daysSince==null) return {severity:'none'};
  if(daysSince<0)     return {severity:'warn'};   // future date → flag
  if(daysSince<=6)    return {severity:'normal'};
  if(daysSince<=9)    return {severity:'warn'};
  return {severity:'over'};
}

/* Aggregate per-product entries into a rollup label + worst severity
   for the supermarket header. */
function rollupSummary(entries){
  if(entries.length===0){
    return {severity:'none', label:'No reminders available', maxDays:null};
  }
  let over=0, warn=0, normal=0, future=0;
  let maxDays=-Infinity;
  for(const e of entries){
    const sev=restockBucket(e.daysSince).severity;
    if(e.daysSince!=null && e.daysSince>maxDays) maxDays=e.daysSince;
    if(e.daysSince<0)            future++;
    else if(sev==='over')        over++;
    else if(sev==='warn')        warn++;
    else                         normal++;
  }
  if(maxDays===-Infinity) maxDays=null;

  // Severity is the worst bucket present. Future-dated entries
  // are surfaced via the 'warn' path (matching restockBucket).
  let severity='normal';
  if(over>0) severity='over';
  else if(warn>0 || future>0) severity='warn';

  // Build a compact label that mentions the urgent counts.
  const parts=[];
  if(over>0)   parts.push(`${over} overdue`);
  if(warn>0)   parts.push(`${warn} due`);
  if(future>0) parts.push(`${future} future-dated`);
  let label;
  if(parts.length) label=parts.join(' · ');
  else             label=`${normal} on track`;
  return {severity, label, maxDays};
}

function restockGroupHtml({s, entries, summary}){
  const sid=s.id;
  const expandable=entries.length>0;
  const expanded=expandable && !!restockExpanded[sid];
  const headerCls=`list-row restock-row restock-header ${summary.severity}${expanded?' expanded':''}`;
  const chevron = expandable
    ? `<span class="chevron" aria-hidden="true">▸</span>`
    : `<span class="chevron" aria-hidden="true" style="visibility:hidden">▸</span>`;
  const productCount = entries.length;
  const meta = expandable
    ? `${productCount} product${productCount===1?'':'s'}`
    : 'No deliveries on record';

  // The header is a div not a button: keeps it visually consistent
  // with other .list-row entries elsewhere in the app. Click + keyboard
  // are wired in renderRestock(); aria-expanded reflects state.
  const header = `<div class="${headerCls}" ${expandable
    ? `data-smk-toggle="${esc(sid)}" role="button" tabindex="0" aria-expanded="${expanded}"`
    : ''}>
    <div>
      <div class="name">${chevron}${esc(s.name)}</div>
      <div class="meta">${meta}</div>
    </div>
    <div class="reminder">${esc(summary.label)}</div>
  </div>`;

  if(!expandable) return header;

  // Always render the body so the in-place toggle has something to
  // show/hide. Initial visibility is controlled by the expanded state.
  const body = `<div class="restock-children" style="${expanded?'':'display:none'}">
    ${entries.map(restockEntryHtml).join('')}
  </div>`;
  return header + body;
}

function restockEntryHtml({product, last, daysSince}){
  const {severity}=restockBucket(daysSince);
  const cls=`restock-row ${severity}`;
  let reminder, meta;
  if(daysSince<0){
    const ahead=-daysSince;
    reminder='Check data — future date';
    meta=`Last delivery: ${esc(last)} · dated ${ahead} day${ahead===1?'':'s'} in the future`;
  }else if(daysSince<=6){
    const remaining=7-daysSince;
    reminder=`Restock in ${remaining} day${remaining===1?'':'s'}`;
    meta=`Last delivery: ${esc(last)} · ${daysSince} day${daysSince===1?'':'s'} ago`;
  }else if(daysSince<=9){
    const over=daysSince-7;
    reminder=over===0 ? 'Restock due today' : `Restock due — ${over} day${over===1?'':'s'} overdue`;
    meta=`Last delivery: ${esc(last)} · ${daysSince} day${daysSince===1?'':'s'} ago`;
  }else{
    const over=daysSince-7;
    reminder=`Overdue by ${over} day${over===1?'':'s'}`;
    meta=`Last delivery: ${esc(last)} · ${daysSince} day${daysSince===1?'':'s'} ago`;
  }
  return `<div class="${cls}">
    <div>
      <div class="name">${esc(product?product.name:'Unknown')}</div>
      <div class="meta">${meta}</div>
    </div>
    <div class="reminder">${reminder}</div>
  </div>`;
}
