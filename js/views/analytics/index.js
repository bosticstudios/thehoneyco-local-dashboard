"use strict";
/* ============================================================
   Analytics view: top-level shell.

   Page-level filter bar above a sub-tab layout (left side-panel
   of sub-tabs, right content area). The filter bar persists
   across sub-tab switches — switching only re-renders the
   content area, so the user's filter selections survive.

   The sub-tab registry below is the only place the three
   sub-tab entry points (renderAnalyticsSales /
   renderAnalyticsCyclical / renderAnalyticsTrend) are referenced
   by name. Each entry's `render` MUST reference a `function`-
   declared name from one of the sub-tab files — those load
   before this file in honey-dashboard.html, so the references
   resolve at registry-init time.

   Quantities are never summed across products because units
   differ between products.
   ============================================================ */

/* ---------- sub-tab selection (cross-render var) -------------- */
var analyticsSubTab='sales';

/* ---------- sub-tab registry --------------------------------- */
var ANALYTICS_SUBTABS=[
  {key:'sales',    label:'Sales',             render:renderAnalyticsSales},
  {key:'cyclical', label:'Cyclical Patterns', render:renderAnalyticsCyclical},
  {key:'trend',    label:'Trend / Momentum',  render:renderAnalyticsTrend},
];

/* ============================================================
   Top-level render — shell only. Bar persists; only the
   content area re-flows on sub-tab clicks and filter changes.
   ============================================================ */
function renderAnalytics(){
  // Destroy any live chart before innerHTML below orphans its canvas.
  // refreshAnalyticsContent destroys too, but only after the rewrite —
  // and on a return-from-other-tab path the instance has been holding
  // a now-detached canvas the whole time the user was elsewhere.
  destroyAnalyticsCharts();

  const v=$('view-analytics');
  if(!ANALYTICS_SUBTABS.some(t=>t.key===analyticsSubTab)){
    analyticsSubTab=ANALYTICS_SUBTABS[0].key;
  }
  // Seed custom-range defaults so the window filter's render has values.
  const today=todayISO();
  if(!analyticsFilters.from) analyticsFilters.from=today;
  if(!analyticsFilters.to)   analyticsFilters.to=today;

  v.innerHTML=`
    <h2 class="page-title">Analytics</h2>
    <div class="page-sub">Reports and breakdowns over delivery history</div>

    <div class="sect-label">
      <span>Filters</span>
      <span>Applied to all analytics</span>
    </div>
    <div class="card filter-bar">
      <div class="form-grid" id="a_filterFields"
           style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr))"></div>
    </div>

    <div class="subnav-layout">
      <nav class="subnav" id="a_subnav">
        ${ANALYTICS_SUBTABS.map(t=>`
          <button data-sub="${esc(t.key)}" class="${analyticsSubTab===t.key?'active':''}">${esc(t.label)}</button>
        `).join('')}
      </nav>
      <div class="subnav-content" id="a_content"></div>
    </div>
  `;

  // Mount and wire filters. Build the list once so render() and
  // wire() see the same entry set.
  const filters=getAnalyticsFilters();
  $('a_filterFields').innerHTML = filters.map(f=>f.render()).join('');
  filters.forEach(f=>f.wire());

  // Sub-tab clicks only swap content; the filter bar is left intact
  // so the user's selections (and any transient UI like the custom
  // range visibility) persist across sub-tab switches.
  $('a_subnav').querySelectorAll('[data-sub]').forEach(b=>{
    b.addEventListener('click',()=>{
      analyticsSubTab=b.dataset.sub;
      $('a_subnav').querySelectorAll('[data-sub]').forEach(x=>{
        x.classList.toggle('active', x.dataset.sub===analyticsSubTab);
      });
      refreshAnalyticsContent();
    });
  });

  refreshAnalyticsContent();
}

/* Renders the active sub-tab into the content area. Called by
   sub-tab clicks and by filter-change handlers.

   Destroys any live Chart.js instance first so we don't leak
   one per filter change or sub-tab switch — the canvas it was
   bound to is about to be overwritten by the new innerHTML. */
function refreshAnalyticsContent(){
  destroyAnalyticsCharts();
  const entry=ANALYTICS_SUBTABS.find(t=>t.key===analyticsSubTab);
  entry.render($('a_content'));
}
