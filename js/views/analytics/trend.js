"use strict";
/* ============================================================
   Analytics → Trend / Momentum sub-tab.

   Compares the selected fixed window against the immediately
   preceding window of equal length (e.g. 30D selected → current
   30 days vs. the 30 days before that). Same page-level filters
   as the other sub-tabs; segmentation is the existing
   chartSegments() output so the split-buttons control governs
   the row breakdown.

   Custom date ranges intentionally don't support comparison:
   "the preceding window of equal length" only has a clear
   meaning for fixed presets. For 'custom' we render an
   unavailable-message and nothing else.

   Output is a diverging vertical bar chart centered at y=0 —
   bar length = per-segment % change between the selected preset
   window and the equal-length window immediately preceding it.
   'new' rows (previous=0, current>0) get a ★ marker; 'no-change'
   rows get a short tick at the center line. Bar-tip labels and
   markers are drawn by a per-instance inline Chart.js plugin in
   drawTrendChart.
   ============================================================ */

/* Live Chart.js instance. Destroyed by the shared
   destroyAnalyticsCharts() before its canvas gets overwritten.
   No persisted hidden-key set — Trend has no hide/isolate
   interaction. */
var _trendChart=null;

function renderAnalyticsTrend(host){
  // Same normalisation Sales/Cyclical run so splitFieldId is
  // consistent across all three sub-tabs and the buttons row
  // mirrors the table's row identity.
  normaliseSplitFieldId();

  if(analyticsFilters.window==='custom'){
    host.innerHTML=`
      <div class="sect-label">
        <span>Trend / Momentum</span>
        <span>Unavailable for custom ranges</span>
      </div>
      <div class="empty">
        Trend comparison requires a fixed window (Last 7 / 30 / 90 / 365 days).
        Switch the time-window filter above to one of those presets to compare
        the current window against the immediately preceding one.
      </div>
    `;
    return;
  }

  const cur  = presetRange(analyticsFilters.window);
  const prev = previousPresetRange(analyticsFilters.window);

  const {segments} = chartSegments();
  const pid = analyticsFilters.productId;
  const selectedProduct = pid ? findProduct(pid) : null;
  const supId = analyticsFilters.supermarketId;

  // Walk state.deliveries once, tallying current and previous
  // window totals per segment. We can't use forEachMatchingDelivery
  // here because its windowPredicate is bound to the current
  // window only — we need both windows in a single pass.
  // supermarket / product filters are applied inline with the
  // same orphan-tolerance the page-level predicates use (a stale
  // selected id falls back to "no filter" rather than dropping
  // every delivery).
  const segCurrent  = segments.map(()=>0);
  const segPrevious = segments.map(()=>0);
  let totalCurrent=0, totalPrevious=0;

  const supActive  = supId && findSupermarket(supId);
  const prodActive = pid && findProduct(pid);

  for(const d of state.deliveries){
    if(supActive  && d.supermarketId !== supId) continue;
    if(prodActive && d.productId     !== pid)   continue;
    const inCur  = d.deliveryDate>=cur.from  && d.deliveryDate<=cur.to;
    const inPrev = d.deliveryDate>=prev.from && d.deliveryDate<=prev.to;
    if(!inCur && !inPrev) continue;
    const q = parseFloat(d.quantity)||0;
    if(inCur)  totalCurrent  += q;
    if(inPrev) totalPrevious += q;
    for(let i=0;i<segments.length;i++){
      if(!segments[i].match(d)) continue;
      if(inCur)  segCurrent[i]  += q;
      if(inPrev) segPrevious[i] += q;
    }
  }

  const scope = supId
    ? (findSupermarket(supId)?.name || 'Unknown')
    : 'All supermarkets';

  // Sort biggest current first so the most important rows lead.
  // Tie-break by absolute change magnitude so flat rows yield to
  // moving rows of the same size; final tie-break by label for a
  // stable order between renders.
  const ordered = segments.map((s,i)=>({
    seg:s, idx:i,
    previous:segPrevious[i],
    current:segCurrent[i],
  })).sort((a,b)=>{
    if(b.current!==a.current) return b.current-a.current;
    const am=Math.abs(a.current-a.previous), bm=Math.abs(b.current-b.previous);
    if(bm!==am) return bm-am;
    return a.seg.label.localeCompare(b.seg.label);
  });

  const hasAnyData = totalCurrent>0 || totalPrevious>0;

  // Per-segment trend rows packaged for the diverging bar chart.
  // `status` collapses the four display branches the chart cares
  // about into one tag — keeps drawTrendChart's plugin readable
  // and avoids the chart re-deriving direction from raw numbers:
  //   - 'change'     : previous>0 and current!=previous → real
  //                    bar, sign from (current-previous)
  //   - 'new'        : previous===0 and current>0 → no bar,
  //                    distinct marker
  //   - 'no-change'  : current===previous (covers both-zero AND
  //                    equal-nonzero) → small neutral tick at the
  //                    center line
  const trendRows = ordered.map(row=>{
    const previous=row.previous, current=row.current;
    const abs=current-previous;
    let status, pct;
    if(abs===0){
      status='no-change'; pct=0;
    }else if(previous===0){
      status='new'; pct=null;
    }else{
      status='change';
      pct=(current-previous)/previous*100;
    }
    return {
      label:row.seg.label,
      unit:unitForSegment(row.seg, selectedProduct),
      previous, current, abs, pct, status,
    };
  });

  host.innerHTML=`
    <div class="sect-label">
      <span>Trend / Momentum · ${esc(segmentationLabel(selectedProduct))}</span>
      <span>${esc(scope)} · ${cur.from} → ${cur.to} vs. ${prev.from} → ${prev.to}</span>
    </div>
    <div class="card">
      ${renderSplitButtonsHtml()}
      ${hasAnyData
        ? `<div class="chart-host"><canvas id="a_trendChart"></canvas></div>
           <div class="hint" style="font-family:'IBM Plex Mono',monospace;font-size:.66rem;letter-spacing:.04em;color:var(--muted);margin-top:10px">
             Bar length = % change vs. the equal-length window immediately before.
             Green = increase, red = decrease, center tick = no change, ★ new = segment had no previous-window activity.
           </div>`
        : `<div class="empty">No deliveries in current or previous window.</div>`}
    </div>
  `;

  wireSplitButtons();
  if(hasAnyData){
    drawTrendChart(trendRows);
  }
}

/* Previous-window range for a fixed preset window. Returns
   {from, to} as ISO strings for the equal-length window ending
   the day BEFORE the current window's `from`. Returns null for
   'custom' — callers handle that branch separately. */
function previousPresetRange(windowKey){
  const days={'7D':7,'30D':30,'90D':90,'365D':365}[windowKey];
  if(!days) return null;
  const cur=presetRange(windowKey);
  const prevHi=new Date(cur.from+'T00:00:00Z');
  prevHi.setUTCDate(prevHi.getUTCDate()-1);
  const prevLo=new Date(prevHi.getTime());
  prevLo.setUTCDate(prevLo.getUTCDate()-(days-1));
  return {
    from:prevLo.toISOString().slice(0,10),
    to:prevHi.toISOString().slice(0,10),
  };
}

/* Diverging vertical bar chart. One bar per segment, centered at
   y=0. Bar LENGTH encodes the percentage change between the
   previous and current window; color encodes direction (green
   up, red down). Two non-bar cases get rendered by a small
   inline plugin so the chart and the per-row data stay in lockstep:
     - status 'new'        → no bar, ★ marker + "new" + current
                              total below the center line.
     - status 'no-change'  → no bar, short horizontal tick at the
                              center line. (Both-zero falls into
                              this branch via abs===0 upstream.)
   Numeric labels above/below each real bar give the user the raw
   totals plus the absolute Δ — they're the same numbers the old
   table showed, just attached to the bar.

   Color literals here mirror --green / --red / --muted / --ink
   from assets/styles.css. Chart.js's 2D context needs real color
   strings (not CSS var() references), and matches the convention
   the other draw* functions follow. */
function drawTrendChart(rows){
  const canvas=$('a_trendChart');
  if(!canvas || typeof Chart==='undefined') return;

  const GREEN='#2E5E3A', RED='#9E2B25', MUTED='#7A715C', INK='#211C14';
  const labels=rows.map(r=>r.label);
  // null leaves a gap in the bar dataset for 'new' and 'no-change'
  // segments — the plugin draws their visual marker instead.
  const data=rows.map(r=>r.status==='change' ? r.pct : null);
  // Key colors off status so the array reads correctly for any
  // future use. For 'new' rows the bar is null (color unused, but
  // the plugin paints the ★ in green to match). 'no-change' and
  // 'new' default to MUTED here as a no-op sentinel.
  const colors=rows.map(r=>{
    if(r.status!=='change') return MUTED;
    return r.pct>0 ? GREEN : RED;
  });

  // Y-axis range with symmetric headroom so the center line sits
  // visually mid-axis even when one direction dominates, and so
  // the bar-tip labels never clip against the chart edge. If
  // there are no real bars (all 'new' or 'no-change'), fall back
  // to a fixed ±10% range so the center line still anchors the
  // markers/ticks.
  const realPcts=data.filter(v=>v!=null);
  let yMax, yMin;
  if(realPcts.length){
    const mag=Math.max(...realPcts.map(v=>Math.abs(v)));
    const pad=Math.max(mag*0.25, 5);
    yMax=mag+pad;
    yMin=-yMax;
  }else{
    yMax=10; yMin=-10;
  }

  // Custom plugin. Two hooks:
  //   afterDatasetsDraw → paint at the bar tip / center line:
  //     - 'change' rows get the percentage (colored to match the
  //       bar so the signal carries even at a glance).
  //     - 'new' rows get the ★ marker.
  //     - 'no-change' rows get the horizontal tick + label.
  //   afterDraw → paint at the bottom, just under the x-axis
  //     tick labels: the raw absolutes ("prev → curr, ±abs unit")
  //     for every row in a uniform format. Reserved via
  //     layout.padding.bottom in the chart options below.
  // Closure captures `rows` so the plugin doesn't need to
  // re-derive status from numeric data, and so a 'no-change'
  // row (whose data is null) still gets a tick at the correct
  // x position.
  const trendLabelsPlugin={
    id:'trendLabels',
    afterDatasetsDraw:(chart)=>{
      const ctx=chart.ctx;
      const meta=chart.getDatasetMeta(0);
      if(!meta || !meta.data) return;
      const yZero=chart.scales.y.getPixelForValue(0);
      ctx.save();
      ctx.font="10px 'IBM Plex Mono', monospace";
      ctx.textAlign='center';
      ctx.textBaseline='alphabetic';

      for(let i=0;i<meta.data.length;i++){
        const bar=meta.data[i];
        const r=rows[i];
        const xCenter=bar.x;

        if(r.status==='new'){
          // Distinct marker — no bar to color, so we paint the
          // ★ in green to reinforce "increase from zero". Raw
          // current total moves to the bottom absolutes line.
          ctx.fillStyle=GREEN;
          ctx.fillText('★ new', xCenter, yZero-6);
        }else if(r.status==='no-change'){
          // Short neutral tick straddling the center line so the
          // segment stays visible even with a flat value.
          ctx.strokeStyle=MUTED;
          ctx.lineWidth=2;
          ctx.beginPath();
          ctx.moveTo(xCenter-14, yZero);
          ctx.lineTo(xCenter+14, yZero);
          ctx.stroke();
          ctx.fillStyle=MUTED;
          ctx.fillText('no change', xCenter, yZero-6);
        }else{
          // Real bar — percentage above the bar tip for positive
          // bars, below the bar tip for negative. Colored to
          // match the bar so the direction is reinforced even if
          // the label is small. The raw totals move to the
          // bottom absolutes line.
          const sign=r.pct>0 ? '+' : '−';
          const pctLabel=`${sign}${fmt.format(Math.abs(r.pct))}%`;
          ctx.fillStyle = r.pct>0 ? GREEN : RED;
          if(r.pct>0){
            ctx.textBaseline='alphabetic';
            ctx.fillText(pctLabel, xCenter, bar.y-6);
          }else{
            ctx.textBaseline='top';
            ctx.fillText(pctLabel, xCenter, bar.y+4);
          }
        }
      }
      ctx.restore();
    },
    afterDraw:(chart)=>{
      // Uniform "previous → current, ±abs unit" line for every
      // segment, painted in the bottom padding strip just below
      // the x-axis tick labels. Muted color so it reads as
      // secondary info — the bar height + tip percentage carry
      // the primary signal.
      const ctx=chart.ctx;
      const meta=chart.getDatasetMeta(0);
      if(!meta || !meta.data) return;
      // chart.scales.x.bottom is the bottom edge of the x-axis
      // (after its tick labels). textBaseline:'middle' anchors
      // the glyph centerline at this y, which keeps the gap to
      // the tick labels above stable across font fallbacks
      // (alphabetic would shift with each font's ascent metric).
      const yBottom=chart.scales.x.bottom + 16;
      ctx.save();
      ctx.font="10px 'IBM Plex Mono', monospace";
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillStyle=MUTED;

      for(let i=0;i<meta.data.length;i++){
        const bar=meta.data[i];
        const r=rows[i];
        const unitSuffix=r.unit ? ' '+r.unit : '';
        let label;
        if(r.previous===0 && r.current===0){
          // No activity in either window — em-dash declutters
          // the bottom strip vs. a literal "0 → 0".
          label='—';
        }else if(r.abs===0){
          // Equal non-zero values — show both totals, no Δ.
          label=`${fmt.format(r.previous)} → ${fmt.format(r.current)}${unitSuffix}`;
        }else{
          const sign=r.abs>0 ? '+' : '−';
          label=`${fmt.format(r.previous)} → ${fmt.format(r.current)}, ${sign}${fmt.format(Math.abs(r.abs))}${unitSuffix}`;
        }
        ctx.fillText(label, bar.x, yBottom);
      }
      ctx.restore();
    },
  };

  _trendChart=new Chart(canvas.getContext('2d'),{
    type:'bar',
    data:{
      labels,
      datasets:[{
        data,
        backgroundColor:colors,
        borderColor:colors,
        borderWidth:1,
        borderSkipped:false,
        categoryPercentage:0.78,
        barPercentage:0.92,
      }],
    },
    options:{
      responsive:true,
      maintainAspectRatio:false,
      // Reserves a strip below the x-axis tick labels for the
      // absolutes line the plugin paints in afterDraw. 28px is
      // tuned to fit the 10px monospace font plus enough gap
      // above the line that fallback fonts with taller ascents
      // (when 'IBM Plex Mono' isn't loaded) don't overlap the
      // tick labels.
      layout:{padding:{bottom:28}},
      // `intersect:false` keeps tooltips reachable for the 'new'
      // and 'no-change' columns where the bar dataset is null —
      // hover anywhere in the column and the tooltip resolves to
      // that segment's index.
      interaction:{mode:'index', intersect:false},
      plugins:{
        legend:{display:false},
        tooltip:{
          titleFont:{family:"'IBM Plex Mono', monospace"},
          bodyFont:{family:"'Spectral', serif"},
          callbacks:{
            label:(ctx)=>{
              const r=rows[ctx.dataIndex];
              const unitSuffix=r.unit ? ' '+r.unit : '';
              if(r.status==='new'){
                return `New: ${fmt.format(r.current)}${unitSuffix} (no previous-window activity)`;
              }
              if(r.status==='no-change'){
                return `No change: ${fmt.format(r.current)}${unitSuffix}`;
              }
              const sign=r.pct>0 ? '+' : '−';
              return `${sign}${fmt.format(Math.abs(r.pct))}% (${fmt.format(r.previous)} → ${fmt.format(r.current)}${unitSuffix})`;
            },
          },
        },
      },
      scales:{
        x:{
          ticks:{font:{family:"'IBM Plex Mono', monospace", size:11}, color:INK},
          grid:{display:false},
        },
        y:{
          min:yMin, max:yMax,
          ticks:{
            font:{family:"'IBM Plex Mono', monospace", size:10},
            color:MUTED,
            callback:(v)=>`${v}%`,
          },
          // Highlight the y=0 line — that's the visual anchor for
          // the whole diverging chart. Other gridlines stay faint.
          grid:{
            color:(ctx)=>ctx.tick && ctx.tick.value===0 ? INK : 'rgba(33,28,20,.06)',
            lineWidth:(ctx)=>ctx.tick && ctx.tick.value===0 ? 1.5 : 1,
          },
        },
      },
    },
    plugins:[trendLabelsPlugin],
  });
}
