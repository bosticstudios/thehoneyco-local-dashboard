"use strict";
/* ============================================================
   Analytics → Cyclical Patterns sub-tab.

   Average quantity per calendar cycle position, scoped by the
   same page-level filters as Sales (time window, supermarket,
   product). Two cycle views, selectable via a toggle:
     - 'dow' (Day of week, Mon–Sun)
     - 'moy' (Month of year, Jan–Dec)
   Both render as STACKED bar charts using the same segmentation
   as the Sales charts (chartSegments + the same split-buttons
   control), so a click in the buttons row re-stacks live.

   Bar height = total quantity in that cycle position ÷ number
   of times that position fell in the selected window. This
   averaging is intentional — raw sums would look bigger for
   weekdays that simply appeared more often inside the window
   (e.g. Mondays in a 31-day window starting on a Monday).

   Pre-launch + partial-period exclusion (post-launch clipping):
   the denominator (occurrences) and numerator (deliveries) are
   both clipped per segment so the average only reflects periods
   the segment actually operated through. Concretely:
     - DOW counts only post-launch days. A segment's effective lo
       is max(window.lo, its earliest-ever delivery date) — days
       before that are excluded from the weekday-occurrence count
       (and no delivery exists there by construction).
     - MOY counts only fully-post-launch calendar months. A
       month is included only if it's entirely within
       [effective_lo, hi] — the leading partial month (window
       starts mid-month, OR launch was mid-month) and the
       trailing partial month (window ends mid-month) are
       excluded from BOTH the per-month occurrence count AND
       the per-segment numerator, so the average isn't diluted
       by a partial January counted as one full January.
   Per segment because a late-onboarded supermarket / a newer
   product / a custom-field value that only started appearing
   recently shouldn't have its average diluted by an older
   segment's history. "Earliest" is computed against all-time
   deliveries that pass the page-level supermarket + product
   filters, not the window itself.
   ============================================================ */

/* Which cycle view is showing. Kept at module scope so the
   choice survives sub-tab switches and re-renders, matching
   the convention used by analyticsSubTab and analyticsFilters. */
var analyticsCyclicalView='dow'; // 'dow' | 'moy'

/* Live Chart.js instance. Destroyed by the shared
   destroyAnalyticsCharts() before its canvas gets overwritten. */
var _cyclicalChart=null;

/* Per-chart hidden-segment state, persisted across re-renders.
   Pruned at the top of drawCyclicalChart so stale keys drop. */
var _cyclicalHiddenKeys=new Set();

function renderAnalyticsCyclical(host){
  // Same normalisation Sales runs — keeps splitFieldId consistent
  // across both sub-tabs so a user can flip between them without
  // chart/buttons disagreeing.
  normaliseSplitFieldId();

  const {from,to}=analyticsRange();
  const lo = from<=to ? from : to;
  const hi = from<=to ? to   : from;

  const {segments} = chartSegments();
  const pid = analyticsFilters.productId;
  const selectedProduct = pid ? findProduct(pid) : null;

  const view = analyticsCyclicalView;
  const labels = view==='dow' ? CYCLE_DOW_LABELS : CYCLE_MOY_LABELS;
  const bucketCount = labels.length;

  // Per-segment earliest delivery date across all-time history,
  // restricted to deliveries that pass the page-level supermarket
  // + product filters. NOT restricted by the window — the whole
  // point is to decide whether the window's lo falls before the
  // segment actually existed. A segment with no matching
  // deliveries stays at null; its effective lo defaults to the
  // window lo (its sums will all be 0 either way).
  const segEarliest = segments.map(()=> null);
  for(const d of state.deliveries){
    if(!supermarketPredicate(d)) continue;
    if(!productPredicate(d))     continue;
    for(let i=0;i<segments.length;i++){
      if(!segments[i].match(d)) continue;
      if(segEarliest[i]===null || d.deliveryDate < segEarliest[i]){
        segEarliest[i] = d.deliveryDate;
      }
    }
  }
  // Effective lo per segment — pre-launch tail of the window is
  // dropped. Used for both the numerator (MOY partial-month drop)
  // and the denominator (per-segment occurrence counts).
  const segEffLo = segEarliest.map(e => (e!=null && e>lo) ? e : lo);

  // Per-segment sums per bucket (raw totals — averaged below).
  // For MOY a delivery is only counted if its calendar month is
  // entirely within [segEffLo[i], hi] for that segment — the
  // partial-month rule excludes leading/trailing partial months
  // from both numerator and denominator so the average isn't
  // diluted by a half-month counted as one full month.
  // For DOW no extra per-delivery filter is needed: deliveries
  // are post-launch by construction, and the window predicate
  // already kept them in [lo, hi].
  const segBucketSums = segments.map(()=> new Array(bucketCount).fill(0));
  let allTotal = 0;
  forEachMatchingDelivery(d=>{
    const q=parseFloat(d.quantity)||0;
    const b = view==='dow' ? dowIndex(d.deliveryDate) : moyIndex(d.deliveryDate);
    if(b<0 || b>=bucketCount) return;
    for(let i=0;i<segments.length;i++){
      if(!segments[i].match(d)) continue;
      if(view==='moy' && !monthFullyInRange(d.deliveryDate, segEffLo[i], hi)) continue;
      segBucketSums[i][b] += q;
      // Segments are mutually exclusive (chartSegments() partitions
      // matched deliveries), so a delivery contributes to allTotal
      // at most once here.
      allTotal += q;
    }
  });

  // Per-segment occurrence counts.
  //   DOW → days of each weekday in [segEffLo, hi].
  //   MOY → calendar months of each month index that are entirely
  //         within [segEffLo, hi] (partial months excluded).
  // Divide each per-segment sum by the segment's own bucket
  // occurrence count to convert totals → per-occurrence averages.
  // Buckets with zero occurrences for a segment stay 0 (segBucketSums
  // is also 0 there because no delivery for that segment could fall
  // in an excluded period).
  const segOccCounts = segEffLo.map(eLo =>
    view==='dow' ? dowOccurrencesInRange(eLo, hi) : fullMoyOccurrencesInRange(eLo, hi)
  );
  const segBucketAvgs = segBucketSums.map((arr, segIdx)=>
    arr.map((sum,i)=> segOccCounts[segIdx][i]>0 ? sum/segOccCounts[segIdx][i] : 0)
  );

  const scope = analyticsFilters.supermarketId
    ? (findSupermarket(analyticsFilters.supermarketId)?.name || 'Unknown')
    : 'All supermarkets';

  const viewLabel = view==='dow' ? 'Day of week' : 'Month of year';
  const cycleNoun = view==='dow' ? 'weekday' : 'month';
  // Caption mirrors the post-launch clipping rule the math above
  // applies — denominators only count post-launch periods, and
  // for months only fully-contained months count.
  const caption = view==='dow'
    ? `Average per weekday: total quantity delivered on each weekday ÷ number of post-launch days that weekday fell on in the selected window. Per segment.`
    : `Average per month: total quantity delivered in each month ÷ number of fully-post-launch calendar months of that month in the selected window. Partial leading/trailing months are excluded. Per segment.`;

  host.innerHTML=`
    <div class="sect-label">
      <span>${esc(viewLabel)} averages</span>
      <span>${esc(scope)} · ${lo} → ${hi}</span>
    </div>
    <div class="card chart-card">
      ${renderSplitButtonsHtml()}
      <div class="chart-splits" id="a_cyclicalToggle" style="margin-top:4px">
        <button type="button" class="sm ${view==='dow'?'primary':''}" data-cyclical="dow">Day of week</button>
        <button type="button" class="sm ${view==='moy'?'primary':''}" data-cyclical="moy">Month of year</button>
      </div>
      ${allTotal>0
        ? `<div class="chart-host"><canvas id="a_cyclicalChart"></canvas></div>
           <div class="hint" style="font-family:'IBM Plex Mono',monospace;font-size:.66rem;letter-spacing:.04em;color:var(--muted);margin-top:10px">${esc(caption)}</div>`
        : `<div class="empty">No deliveries match these filters.</div>`}
    </div>
  `;

  wireSplitButtons();
  $('a_cyclicalToggle').querySelectorAll('[data-cyclical]').forEach(b=>{
    b.addEventListener('click',()=>{
      const next=b.dataset.cyclical;
      if(analyticsCyclicalView===next) return;
      analyticsCyclicalView=next;
      refreshAnalyticsContent();
    });
  });

  if(allTotal>0){
    drawCyclicalChart({labels, segments, segBucketAvgs, selectedProduct});
  }
}

/* Cycle labels and bucket-index helpers. Day-of-week is Monday-
   start (matches the Sales line chart's weekly bucket alignment).
   Month indices are 0–11 for Jan–Dec, derived from the ISO date's
   month segment so we don't fight UTC/local boundaries. */
var CYCLE_DOW_LABELS=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
var CYCLE_MOY_LABELS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function dowIndex(dateISO){
  const d=new Date(dateISO+'T00:00:00Z');
  return (d.getUTCDay()+6)%7; // Mon=0 .. Sun=6
}
function moyIndex(dateISO){
  return parseInt(dateISO.slice(5,7),10)-1; // 0..11
}

/* How many times each weekday occurs in [loISO, hiISO] (inclusive).
   Linear in days — fine for any realistic analytics window. */
function dowOccurrencesInRange(loISO, hiISO){
  const counts=[0,0,0,0,0,0,0];
  const d=new Date(loISO+'T00:00:00Z');
  const end=new Date(hiISO+'T00:00:00Z');
  while(d<=end){
    counts[(d.getUTCDay()+6)%7]++;
    d.setUTCDate(d.getUTCDate()+1);
  }
  return counts;
}

/* How many FULLY-contained calendar months in [loISO, hiISO] fall
   under each month index. A month counts only if both its first
   day (YYYY-MM-01) and its last day are within [loISO, hiISO] —
   the leading partial month (window starts mid-month, or
   segment's launch was mid-month) and the trailing partial month
   (window ends mid-month) are dropped. The averaging rule above
   excludes deliveries in those same partial months from the
   numerator via monthFullyInRange, so dropping them from the
   denominator keeps the average honest. */
function fullMoyOccurrencesInRange(loISO, hiISO){
  const counts=[0,0,0,0,0,0,0,0,0,0,0,0];
  let y=parseInt(loISO.slice(0,4),10);
  let m=parseInt(loISO.slice(5,7),10);
  const ey=parseInt(hiISO.slice(0,4),10);
  const em=parseInt(hiISO.slice(5,7),10);
  while(y<ey || (y===ey && m<=em)){
    if(monthFullyInRange(`${y}-${String(m).padStart(2,'0')}-01`, loISO, hiISO)){
      counts[m-1]++;
    }
    m++; if(m>12){ m=1; y++; }
  }
  return counts;
}

/* True iff the calendar month containing `dateISO` is entirely
   within [loISO, hiISO]. Used by the MOY view to gate both
   the numerator (drop deliveries in partial months) and the
   denominator (drop partial-month occurrences) in one rule. */
function monthFullyInRange(dateISO, loISO, hiISO){
  const y=parseInt(dateISO.slice(0,4),10);
  const m=parseInt(dateISO.slice(5,7),10);
  const firstDay = `${y}-${String(m).padStart(2,'0')}-01`;
  if(firstDay < loISO) return false;
  // Last day of month = day before the 1st of the next month.
  let ny=y, nm=m+1; if(nm>12){ nm=1; ny++; }
  const nextFirst=new Date(`${ny}-${String(nm).padStart(2,'0')}-01T00:00:00Z`);
  nextFirst.setUTCDate(nextFirst.getUTCDate()-1);
  const lastDay = nextFirst.toISOString().slice(0,10);
  return lastDay <= hiISO;
}

/* Pure renderer. One stacked dataset per segment (in
   chartSegments() order, so palette index matches the Sales
   chart's per-segment color). The All reference is intentionally
   NOT added — the stack total IS the All value at each bucket,
   so a separate dataset would just duplicate the stack top.

   Tooltip mode is 'index' so hovering one bar shows every segment's
   contribution at that cycle position, with units when each
   segment has one (mixed-unit stacks still render — the per-segment
   tooltip lines stay correct even if the visible stack height
   sums incompatible units). */
function drawCyclicalChart({labels, segments, segBucketAvgs, selectedProduct}){
  const canvas=$('a_cyclicalChart');
  if(!canvas || typeof Chart==='undefined') return;

  // Per-dataset stable keys for persisted visibility — same scheme
  // as the Sales line chart, minus the All-reference sentinel
  // since the stacked chart doesn't draw one.
  const datasetKeys=segments.map(s=>s.key);
  pruneHiddenKeys(_cyclicalHiddenKeys, new Set(datasetKeys));

  const datasets=segments.map((s,i)=>{
    const color=_CHART_PALETTE[i%_CHART_PALETTE.length];
    return {
      label:s.label,
      data:segBucketAvgs[i],
      backgroundColor:color,
      borderColor:color,
      borderWidth:0,
      hidden:_cyclicalHiddenKeys.has(s.key),
    };
  });

  // Same legend single/double-click semantics as the Sales line
  // chart: single click toggles a segment's stack contribution,
  // double click isolates it (hides every other segment), a
  // second double click on the already-isolated segment restores
  // all. Persisted hidden-keys set is the source of truth so the
  // state survives re-renders triggered by filter / cycle-view
  // changes.
  const onLegendInteraction=makeDoubleClickHandler((idx, isDouble)=>{
    const chart=_cyclicalChart;
    if(!chart) return;
    const clickedKey=datasetKeys[idx];
    if(isDouble){
      const visibleCount = datasetKeys.filter(k=>!_cyclicalHiddenKeys.has(k)).length;
      const onlyThis = visibleCount===1 && !_cyclicalHiddenKeys.has(clickedKey);
      if(onlyThis){
        _cyclicalHiddenKeys.clear();
      }else{
        _cyclicalHiddenKeys.clear();
        datasetKeys.forEach(k=>{ if(k!==clickedKey) _cyclicalHiddenKeys.add(k); });
      }
    }else{
      if(_cyclicalHiddenKeys.has(clickedKey)) _cyclicalHiddenKeys.delete(clickedKey);
      else _cyclicalHiddenKeys.add(clickedKey);
    }
    for(let i=0;i<datasetKeys.length;i++){
      chart.setDatasetVisibility(i, !_cyclicalHiddenKeys.has(datasetKeys[i]));
    }
    chart.update();
  });

  _cyclicalChart=new Chart(canvas.getContext('2d'),{
    type:'bar',
    data:{labels, datasets},
    options:{
      responsive:true,
      maintainAspectRatio:false,
      interaction:{mode:'index', intersect:false},
      plugins:{
        legend:{
          position:'bottom',
          onClick:(_e, legendItem)=>{
            if(legendItem && typeof legendItem.datasetIndex==='number'){
              onLegendInteraction(legendItem.datasetIndex);
            }
          },
          labels:{
            font:{family:"'IBM Plex Mono', monospace", size:11},
            color:'#211C14',
            boxWidth:14,
            boxHeight:10,
          },
        },
        tooltip:{
          titleFont:{family:"'IBM Plex Mono', monospace"},
          bodyFont:{family:"'Spectral', serif"},
          callbacks:{
            label:(ctx)=>{
              const seg=segments[ctx.datasetIndex];
              const unit=unitForSegment(seg, selectedProduct);
              const v=fmt.format(ctx.parsed.y);
              return unit ? `${seg.label}: ${v} ${unit}` : `${seg.label}: ${v}`;
            },
          },
        },
      },
      scales:{
        x:{
          stacked:true,
          ticks:{font:{family:"'IBM Plex Mono', monospace", size:10}, color:'#7A715C'},
          grid:{color:'rgba(33,28,20,.06)'},
        },
        y:{
          stacked:true,
          beginAtZero:true,
          ticks:{font:{family:"'IBM Plex Mono', monospace", size:10}, color:'#7A715C'},
          grid:{color:'rgba(33,28,20,.06)'},
        },
      },
    },
  });
}
