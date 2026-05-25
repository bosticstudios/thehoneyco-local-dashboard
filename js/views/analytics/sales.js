"use strict";
/* ============================================================
   Analytics → Sales sub-tab.

   Quantity delivered per segment, scoped by every active
   page-level filter. Two charts share a single delivery pass
   and the same segment set (chartSegments() in shared.js is the
   source of truth):
     - a line chart over time (drawSalesChart)
     - a horizontal bar chart of per-segment totals
       (drawSalesBarChart)
   An "All" aggregate is appended to both as a reference, but
   only when there are ≥2 segments — with one segment it would
   just duplicate the lone value.

   Quantities are never summed across products because units
   differ between products.
   ============================================================ */

/* Live Chart.js instances for this sub-tab. Destroyed by the
   shared destroyAnalyticsCharts() before the canvases get
   overwritten by a re-render. */
var _salesChart=null;
var _salesBarChart=null;

/* Per-chart hidden-segment state, persisted across re-renders so
   the user's toggles survive filter, sort, and sub-tab changes.

   Keyed by each segment's stable `key` from chartSegments() —
   product id, 'smk:'+supermarket id, fieldId+':'+value, or the
   literal 'all' for the single-segment '' split. Two synthetic
   sentinels (declared in shared.js) cover datasets that aren't
   true segments: LINE_ALL_REF_KEY for the line chart's dashed
   All reference, BAR_ALL_AGG_KEY for the bar chart's All
   aggregate row.

   Each chart owns its own set — hiding "Honey" on the Sales line
   doesn't hide it on the bar/cyclical charts. The sets are pruned
   at the TOP of every draw function so keys that no longer
   correspond to a current dataset drop cleanly. */
var _salesLineHiddenKeys=new Set();
var _salesBarHiddenKeys=new Set();

function renderAnalyticsSales(host){
  // Normalise splitFieldId before anything reads it: chartSegments,
  // segmentationLabel, unitForSegment, and
  // renderSplitButtonsHtml all branch on this value, and stale or
  // soon-to-be-hidden splits would otherwise render inconsistently
  // (e.g. chart labeled by supermarket while the button row shows
  // "All" as primary).
  normaliseSplitFieldId();

  const {from,to}=analyticsRange();
  const lo = from<=to ? from : to;
  const hi = from<=to ? to   : from;

  const bucket = chooseBucketSize(lo, hi);
  const bucketScopeLabel = {day:'daily',week:'weekly',month:'monthly'}[bucket];
  const keys = bucketsBetween(lo, hi, bucket);

  const {segments} = chartSegments();
  const pid = analyticsFilters.productId;
  const selectedProduct = pid ? findProduct(pid) : null;

  // Pre-seed zero maps so flat lines render across empty buckets.
  const segBucketSums = segments.map(()=>{
    const m=new Map();
    for(const k of keys) m.set(k,0);
    return m;
  });
  const segTotals = segments.map(()=>0);
  const allBucketSum = new Map();
  for(const k of keys) allBucketSum.set(k,0);
  let allTotal = 0;

  forEachMatchingDelivery(d=>{
    const q=parseFloat(d.quantity)||0;
    const k=bucketKeyFor(d.deliveryDate, bucket);
    allTotal += q;
    if(allBucketSum.has(k)) allBucketSum.set(k, allBucketSum.get(k)+q);
    for(let i=0;i<segments.length;i++){
      if(!segments[i].match(d)) continue;
      segTotals[i] += q;
      const m=segBucketSums[i];
      if(m.has(k)) m.set(k, m.get(k)+q);
    }
  });

  const scope = analyticsFilters.supermarketId
    ? (findSupermarket(analyticsFilters.supermarketId)?.name || 'Unknown')
    : 'All supermarkets';

  // When per-product segments mix units, the All bar has no single unit.
  const allUnit = unitForAll(segments, selectedProduct);

  // Per-segment totals — also feeds the horizontal bar chart below.
  // Largest first reads more naturally on a horizontal bar chart
  // than the alphabetical order the table used to render. The All
  // bar is appended last so it always sits at the bottom as a
  // reference (and is omitted when there's only one segment, same
  // rule as the line chart's dashed All overlay).
  //
  // segIndex tracks the original chartSegments() order so the bar
  // chart can color each segment with the SAME palette entry the
  // line chart uses — without this, sorting by qty would shuffle
  // colors and break the visual link between the two charts.
  const barRows = segments
    .map((s,i)=>({
      label:s.label,
      unit:unitForSegment(s, selectedProduct),
      qty:segTotals[i],
      segIndex:i,
      isAll:false,
      // Stable identity for the bar chart's persisted hidden-state.
      // Survives re-renders and lets the chart restore visibility
      // for the same segment across filter changes.
      key:s.key,
    }))
    .sort((x,y)=>y.qty-x.qty);
  if(segments.length>1){
    barRows.push({label:'All', unit:allUnit, qty:allTotal, segIndex:-1, isAll:true, key:BAR_ALL_AGG_KEY});
  }

  // Dynamic chart height keeps bars at a consistent thickness as
  // the segment count grows. ~38px per row + a 180px floor for the
  // single-bar case — so 5 rows ≈ 190px, 13 rows ≈ 494px.
  const barHostHeight = Math.max(180, barRows.length * 38);

  const body = (allTotal===0)
    ? `<div class="empty">No deliveries match these filters.</div>`
    : `<div class="card chart-card">
         <div class="chart-host" style="height:${barHostHeight}px">
           <canvas id="a_salesBarChart"></canvas>
         </div>
       </div>`;

  host.innerHTML=`
    <div class="sect-label">
      <span>Over time</span>
      <span>${esc(scope)} · ${lo} → ${hi} · ${bucketScopeLabel}</span>
    </div>
    <div class="card chart-card">
      ${renderSplitButtonsHtml()}
      <div class="chart-host"><canvas id="a_salesChart"></canvas></div>
    </div>

    <div class="sect-label">
      <span>${esc(segmentationLabel(selectedProduct))}</span>
      <span>${esc(scope)} · ${lo} → ${hi}</span>
    </div>
    ${body}
  `;

  wireSplitButtons();
  drawSalesChart({bucket, keys, segments, segBucketSums, allBucketSum});
  if(allTotal>0){
    drawSalesBarChart(barRows);
  }
}

/* Unit for the All row/line.
   - Selected product → its unit.
   - Otherwise: if every product in state shares a unit, use it;
     mixed units → blank (the sum spans incompatible units). */
function unitForAll(_segments, selectedProduct){
  if(selectedProduct) return selectedProduct.defaultUnit;
  const units=new Set();
  for(const p of state.products) units.add(p.defaultUnit);
  return units.size===1 ? [...units][0] : '';
}

/* ============================================================
   Bucket helpers — only the Sales line chart uses these.
   ============================================================ */

/* Adaptive bucket size by range length (inclusive days).
   Matches the preset mapping (7D/30D→day, 90D→week, 365D→month)
   and extends the same thresholds to custom ranges. */
function chooseBucketSize(lo, hi){
  const loD=new Date(lo+'T00:00:00Z');
  const hiD=new Date(hi+'T00:00:00Z');
  const days=Math.round((hiD-loD)/86400000)+1;
  if(days<=30) return 'day';
  if(days<=90) return 'week';
  return 'month';
}

/* Bucket key for a delivery date — must align with bucketsBetween()
   so deliveries land in a bucket the x-axis actually shows. Weeks
   are Monday-start (UTC); months are calendar months. */
function bucketKeyFor(dateISO, size){
  if(size==='day') return dateISO;
  if(size==='month') return dateISO.slice(0,7);
  const d=new Date(dateISO+'T00:00:00Z');
  const dow=(d.getUTCDay()+6)%7;
  d.setUTCDate(d.getUTCDate()-dow);
  return d.toISOString().slice(0,10);
}

/* Ordered bucket keys covering [lo, hi]. For weekly/monthly the
   first bucket is the calendar week/month that contains lo, even
   if lo is mid-period — the x-axis spans whole periods. */
function bucketsBetween(lo, hi, size){
  const keys=[];
  if(size==='day'){
    const d=new Date(lo+'T00:00:00Z');
    const end=new Date(hi+'T00:00:00Z');
    while(d<=end){
      keys.push(d.toISOString().slice(0,10));
      d.setUTCDate(d.getUTCDate()+1);
    }
    return keys;
  }
  if(size==='week'){
    const d=new Date(lo+'T00:00:00Z');
    const dow=(d.getUTCDay()+6)%7;
    d.setUTCDate(d.getUTCDate()-dow);
    const end=new Date(hi+'T00:00:00Z');
    while(d<=end){
      keys.push(d.toISOString().slice(0,10));
      d.setUTCDate(d.getUTCDate()+7);
    }
    return keys;
  }
  let y=parseInt(lo.slice(0,4),10), m=parseInt(lo.slice(5,7),10);
  const ey=parseInt(hi.slice(0,4),10), em=parseInt(hi.slice(5,7),10);
  while(y<ey || (y===ey && m<=em)){
    keys.push(`${y}-${String(m).padStart(2,'0')}`);
    m++; if(m>12){ m=1; y++; }
  }
  return keys;
}

/* Human label for a bucket key. */
var _MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function bucketLabel(key, size){
  if(size==='month'){
    const y=parseInt(key.slice(0,4),10), m=parseInt(key.slice(5,7),10);
    return _MONTHS[m-1]+' '+y;
  }
  // day or week: key is YYYY-MM-DD
  const y=parseInt(key.slice(0,4),10);
  const m=parseInt(key.slice(5,7),10);
  const d=parseInt(key.slice(8,10),10);
  return _MONTHS[m-1]+' '+d+(size==='week'?' wk':'');
}

/* ============================================================
   Sales line chart: delivery quantity over time, bucketed
   adaptively and segmented per chartSegments().
   ============================================================ */

/* Pure renderer: takes everything pre-computed by
   renderAnalyticsSales so the line chart and the bar chart
   beneath it can't drift on the same delivery pass. The "All"
   dataset is appended only when there are multiple segments —
   dashed + ink-coloured so it reads as a reference line rather
   than another segment. */
function drawSalesChart({bucket, keys, segments, segBucketSums, allBucketSum}){
  const canvas=$('a_salesChart');
  if(!canvas || typeof Chart==='undefined') return;

  const labels=keys.map(k=>bucketLabel(k, bucket));
  const point=bucket==='day'?0:3;

  // Parallel array to `datasets` holding each dataset's stable key
  // (segment.key, or the LINE_ALL_REF_KEY sentinel for the dashed
  // All reference). Used to look up persisted visibility and to
  // write back changes from the legend handler.
  const datasetKeys=segments.map(s=>s.key);

  const datasets=segments.map((s,i)=>{
    const color=_CHART_PALETTE[i%_CHART_PALETTE.length];
    return {
      label:s.label,
      data:keys.map(k=>segBucketSums[i].get(k)||0),
      borderColor:color,
      backgroundColor:color,
      tension:0.25,
      borderWidth:2,
      pointRadius:point,
      pointHoverRadius:5,
    };
  });
  // Skip the dashed "All" reference line when there's only one
  // segment — it would draw on top of the single combined line
  // with identical values and read as a rendering glitch. With
  // ≥2 segments it stays useful as a comparator.
  if(segments.length>1){
    datasets.push({
      label:'All',
      data:keys.map(k=>allBucketSum.get(k)||0),
      borderColor:'#211C14',
      backgroundColor:'#211C14',
      borderDash:[6,4],
      tension:0.25,
      borderWidth:2,
      pointRadius:point,
      pointHoverRadius:5,
    });
    datasetKeys.push(LINE_ALL_REF_KEY);
  }

  // Drop persisted entries that no longer correspond to a dataset
  // in this render (e.g. user switched splitFieldId, or a product
  // was deleted). Survivors carry their hidden state across.
  pruneHiddenKeys(_salesLineHiddenKeys, new Set(datasetKeys));

  // Apply persisted visibility before the chart mounts so the
  // first paint already reflects the user's toggle state.
  for(let i=0;i<datasets.length;i++){
    if(_salesLineHiddenKeys.has(datasetKeys[i])) datasets[i].hidden=true;
  }

  // Wire the deferred click handler against the chart instance
  // created below. Single click on a legend item → toggle that
  // dataset's visibility. Double click → isolate it; a second
  // double click on the same already-isolated dataset restores
  // all. The persisted hidden-keys set is the source of truth —
  // we mutate it and then sync chart visibility from it, so the
  // state survives re-renders triggered by filter changes.
  const onLegendInteraction=makeDoubleClickHandler((idx, isDouble)=>{
    const chart=_salesChart;
    if(!chart) return;
    const clickedKey=datasetKeys[idx];
    if(isDouble){
      const visibleCount = datasetKeys.filter(k=>!_salesLineHiddenKeys.has(k)).length;
      const onlyThis = visibleCount===1 && !_salesLineHiddenKeys.has(clickedKey);
      if(onlyThis){
        _salesLineHiddenKeys.clear();
      }else{
        _salesLineHiddenKeys.clear();
        datasetKeys.forEach(k=>{ if(k!==clickedKey) _salesLineHiddenKeys.add(k); });
      }
    }else{
      if(_salesLineHiddenKeys.has(clickedKey)) _salesLineHiddenKeys.delete(clickedKey);
      else _salesLineHiddenKeys.add(clickedKey);
    }
    for(let i=0;i<datasetKeys.length;i++){
      chart.setDatasetVisibility(i, !_salesLineHiddenKeys.has(datasetKeys[i]));
    }
    chart.update();
  });

  _salesChart=new Chart(canvas.getContext('2d'),{
    type:'line',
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
            boxHeight:3,
          },
        },
        tooltip:{
          titleFont:{family:"'IBM Plex Mono', monospace"},
          bodyFont:{family:"'Spectral', serif"},
        },
      },
      scales:{
        x:{
          ticks:{font:{family:"'IBM Plex Mono', monospace", size:10}, color:'#7A715C'},
          grid:{color:'rgba(33,28,20,.06)'},
        },
        y:{
          beginAtZero:true,
          ticks:{font:{family:"'IBM Plex Mono', monospace", size:10}, color:'#7A715C'},
          grid:{color:'rgba(33,28,20,.06)'},
        },
      },
    },
  });
}

/* Horizontal bar chart of per-segment totals. Replaces the
   previous segment/unit/qty table — same data, more scannable.
   Pure renderer: caller (renderAnalyticsSales) decides row
   ordering, the All bar's inclusion, and the host height so
   chart, line chart and any future surface can't drift.

   Each row carries its own unit so mixed-unit segment sets
   (e.g. per-supermarket across multiple products) still render
   cleanly — the unit goes into the tick label and tooltip; an
   empty unit just drops the parenthetical. The All bar uses the
   ink color to match the line chart's dashed All reference. */
function drawSalesBarChart(rows){
  const canvas=$('a_salesBarChart');
  if(!canvas || typeof Chart==='undefined') return;

  const labels=rows.map(r=>r.unit ? `${r.label} (${r.unit})` : r.label);
  const fullData=rows.map(r=>r.qty);
  // Color the All bar with ink (matching the line chart's dashed
  // reference); for the rest, key the palette off the segment's
  // ORIGINAL index in chartSegments() (carried as r.segIndex) so
  // every segment is the same color in both charts even though
  // the bar chart sorts rows by qty.
  const colors=rows.map(r=>r.isAll ? '#211C14' : _CHART_PALETTE[r.segIndex%_CHART_PALETTE.length]);

  // Persisted hidden-bar state lives at module scope keyed by
  // each row's stable key (segment.key, or BAR_ALL_AGG_KEY for
  // the All aggregate). Drop entries for rows that aren't in
  // this render — they don't apply to the new segment set.
  pruneHiddenKeys(_salesBarHiddenKeys, new Set(rows.map(r=>r.key)));

  // Read the persisted set directly so re-renders pick up the
  // right initial visibility, and writes from the click handler
  // are immediately reflected on the next chart.update().
  const visibleData=()=>rows.map(r=>_salesBarHiddenKeys.has(r.key) ? null : r.qty);

  _salesBarChart=new Chart(canvas.getContext('2d'),{
    type:'bar',
    data:{
      labels,
      datasets:[{
        data:visibleData(),
        backgroundColor:colors,
        borderColor:colors,
        borderWidth:1,
        borderSkipped:false,
        // A tiny categoryPercentage<1 prevents bars from touching
        // when the host is short and bars are dense.
        categoryPercentage:0.78,
        barPercentage:0.92,
      }],
    },
    options:{
      indexAxis:'y',
      responsive:true,
      maintainAspectRatio:false,
      // Pointer cursor on hover-over-a-bar makes the click affordance
      // obvious. Tick-label hover doesn't get the cursor change —
      // not worth a separate mousemove handler for marginal polish.
      onHover:(e,els)=>{
        if(e && e.native && e.native.target){
          e.native.target.style.cursor = els.length ? 'pointer' : '';
        }
      },
      plugins:{
        legend:{display:false},
        tooltip:{
          titleFont:{family:"'IBM Plex Mono', monospace"},
          bodyFont:{family:"'Spectral', serif"},
          callbacks:{
            label:(ctx)=>{
              const r=rows[ctx.dataIndex];
              const q=fmt.format(r.qty);
              return r.unit ? `${q} ${r.unit}` : q;
            },
          },
        },
      },
      scales:{
        x:{
          beginAtZero:true,
          ticks:{font:{family:"'IBM Plex Mono', monospace", size:10}, color:'#7A715C'},
          grid:{color:'rgba(33,28,20,.06)'},
        },
        y:{
          ticks:{
            font:{family:"'IBM Plex Mono', monospace", size:11},
            // Dim hidden bars' tick labels so the user can tell at
            // a glance which rows are off. The callback re-runs on
            // every chart.update() so toggling re-colors live.
            color:(ctx)=>_salesBarHiddenKeys.has(rows[ctx.index].key) ? 'rgba(33,28,20,.35)' : '#211C14',
          },
          grid:{display:false},
        },
      },
    },
  });

  // Click routing: bars get an exact hit-test via Chart.js; if the
  // click misses every bar but lands in the y-axis tick gutter,
  // resolve the tick row by pixel so the user can also click a
  // hidden bar's label to restore it (the bar itself collapses to
  // 0 width when hidden, so it's unclickable).
  const onBarInteraction=makeDoubleClickHandler((idx, isDouble)=>{
    const clickedKey=rows[idx].key;
    if(isDouble){
      const visibleCount = rows.filter(r=>!_salesBarHiddenKeys.has(r.key)).length;
      const onlyThisVisible = visibleCount===1 && !_salesBarHiddenKeys.has(clickedKey);
      if(onlyThisVisible){
        _salesBarHiddenKeys.clear();
      }else{
        _salesBarHiddenKeys.clear();
        rows.forEach(r=>{ if(r.key!==clickedKey) _salesBarHiddenKeys.add(r.key); });
      }
    }else{
      if(_salesBarHiddenKeys.has(clickedKey)) _salesBarHiddenKeys.delete(clickedKey);
      else _salesBarHiddenKeys.add(clickedKey);
    }
    _salesBarChart.data.datasets[0].data = visibleData();
    _salesBarChart.update();
  });

  canvas.addEventListener('click',(e)=>{
    if(!_salesBarChart) return;
    const elems=_salesBarChart.getElementsAtEventForMode(e,'nearest',{intersect:true},false);
    if(elems.length){
      onBarInteraction(elems[0].index);
      return;
    }
    // Y-axis tick gutter — left of the chart area, within the
    // vertical span. Resolves to the nearest tick row via the
    // categorical y scale's pixel→value mapping.
    const rect=canvas.getBoundingClientRect();
    const x=e.clientX-rect.left;
    const y=e.clientY-rect.top;
    const area=_salesBarChart.chartArea;
    if(x>=0 && x<area.left && y>=area.top && y<=area.bottom){
      const idx=Math.round(_salesBarChart.scales.y.getValueForPixel(y));
      if(idx>=0 && idx<rows.length){
        onBarInteraction(idx);
      }
    }
  });
}
