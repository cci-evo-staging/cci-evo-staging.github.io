/* =====================================================================
   План перехода (вкладка «План»): все строки Реестра Моста на шкале месяцев.
   Полоса — период, ромб — дата перехода, пунктир — сегодня. Своих данных у плана нет:
   правка строки в Реестре (bridge.js) сдвигает её полосу. Группировка — по слоям или по потокам.
   ===================================================================== */
(function(){
"use strict";
const P = {group:"layer", layer:"", stream:"", status:""};
async function planRender(){
  const el = document.getElementById("v-plan"); if(!el) return;
  const C = window.BR_CONST;
  if(!window.brData()){
    el.innerHTML = `<h2>План <em class="acc">перехода</em></h2><p class="faint">Загрузка…</p>`;
    try{ await window.brLoad(); }catch(e){ el.innerHTML = `<h2>План <em class="acc">перехода</em></h2><div class="cm-empty">Не загрузилось: ${esc(e.message||e)}</div>`; return; }
    if(curView()!=="plan" || !window.brData()) return;
  }
  const {LAYERS, BSTATUS, formatMonth, overdue, mlabel, dlabel, ym, todayYM, scode, registerStreams} = C;
  let rows = (window.brData().items||[]).slice();
  if(P.layer) rows = rows.filter(r=>r.layer===P.layer);
  if(P.stream) rows = rows.filter(r=>r.stream_id===P.stream);
  if(P.status) rows = rows.filter(r=>P.status==="overdue" ? overdue(r) : r.status===P.status && !overdue(r));
  const cnt = {planned:0, progress:0, done:0, overdue:0}; rows.forEach(r=>{ cnt[overdue(r) ? "overdue" : r.status]++; });
  const head = `<h2 data-notr>${LANG==="en" ? `Transition <em class="acc">plan</em>` : `План <em class="acc">перехода</em>`}</h2>
    <p class="lede">Все изменения из Реестра Моста на шкале месяцев: полоса — период, ромб — дата перехода, пунктир — сегодня. Отдельных данных у плана нет: правка строки в Реестре сдвигает её полосу.</p>
    <div class="br-bar"><div class="seg" role="group" aria-label="Группировка"><button type="button" data-pl-g="layer" aria-pressed="${P.group==="layer"}">По слоям</button><button type="button" data-pl-g="stream" aria-pressed="${P.group==="stream"}">По потокам</button></div>
      <select data-plf="layer" aria-label="Слой"><option value="">Все слои</option>${Object.entries(LAYERS).map(([k,v])=>`<option value="${k}" ${P.layer===k ? "selected" : ""}>${v}</option>`).join("")}</select>
      <select data-plf="stream" aria-label="Поток"><option value="">Все потоки</option>${registerStreams(window.brData().items).map(([id,name])=>`<option value="${esc(id)}" ${P.stream===id ? "selected" : ""}>${esc(name)}</option>`).join("")}</select>
      <select data-plf="status" aria-label="Статус"><option value="">Все статусы</option>${Object.entries(BSTATUS).map(([k,v])=>`<option value="${k}" ${P.status===k ? "selected" : ""}>${v}</option>`).join("")}<option value="overdue" ${P.status==="overdue" ? "selected" : ""}>Просрочено</option></select>
      <span class="br-legend"><span class="bst planned">Запланировано: ${cnt.planned}</span><span class="bst progress">В работе: ${cnt.progress}</span><span class="bst done">Выполнено: ${cnt.done}</span><span class="bst overdue">Просрочено: ${cnt.overdue}</span></span>
      ${noExport() ? "" : `<span class="sp"><button type="button" class="btn" data-pl-print>Печать</button><button type="button" class="btn" data-pl-csv>Скачать для Excel</button></span>`}</div>`;
  if(!rows.length){
    el.innerHTML = head + `<div class="cm-empty">${(window.brData().items||[]).length ? "Нет строк по фильтру." : "План пуст: он строится из Реестра изменений во вкладке «Мост»."}</div>`;
    return;
  }
  const M = d=>{ const [y,m] = ym(d).split("-").map(Number); return y*12 + m - 1; };
  const T = todayYM() + "-01";
  let lo = Math.min(...rows.map(r=>M(r.period_from)), M(T)), hi = Math.max(...rows.map(r=>M(r.period_to)), M(T));
  rows.forEach(r=>{ if(r.transition_date){ lo = Math.min(lo, M(r.transition_date)); hi = Math.max(hi, M(r.transition_date)); } });
  const n = hi - lo + 1, pct = v=>((v - lo) / n * 100).toFixed(3) + "%";
  const dayPos = d=>{ const [y,m,dd] = String(d).slice(0,10).split("-").map(Number); return y*12 + m - 1 + (dd - 1) / 31; };
  const now = new Date(), todayV = now.getFullYear()*12 + now.getMonth() + (now.getDate() - 1) / 31;
  const months = Array.from({length:n}, (_,i)=>{ const v = lo + i; return `<div class="g-month" style="left:${pct(v)}">${formatMonth(v%12)} ${Math.floor(v/12)}</div>`; }).join("");
  const grid = Array.from({length:n}, (_,i)=>`<div class="g-month" style="left:${pct(lo+i)};padding:0"></div>`).join("");
  const today = `<div class="g-today" style="left:${pct(todayV)}"></div>`;
  const groups = new Map();
  rows.sort((a,b)=>String(a.period_from).localeCompare(String(b.period_from)) || a.id - b.id);
  for (const row of rows) {
    const key = P.group === "layer" ? row.layer : row.stream_id;
    const label = P.group === "layer" ? (LAYERS[row.layer] || row.layer) : (row.stream_name || row.stream_id || "Без потока");
    if (!groups.has(key)) groups.set(key, {label, rows:[]});
    groups.get(key).rows.push(row);
  }
  const order = P.group === "layer"
    ? Object.keys(LAYERS).filter(key=>groups.has(key))
    : [...groups.keys()].sort((a,b)=>groups.get(a).label.localeCompare(groups.get(b).label) || String(a).localeCompare(String(b)));
  const body = order.map(key=>`<div class="g-row grp"><div class="g-name">${esc(groups.get(key).label)}</div><div class="g-track">${grid}</div></div>` + groups.get(key).rows.map(r=>{
    const cls = overdue(r) ? "overdue" : r.status;
    const st = overdue(r) ? "просрочено" : (BSTATUS[r.status]||r.status).toLowerCase();
    return `<div class="g-row"><div class="g-name" data-br-row="${r.id}" tabindex="0">${esc(r.what)}<small>${r.responsible ? esc(r.responsible) + " · " : ""}${P.group==="layer" ? esc(scode(r.stream_id)) + " · " : ""}${mlabel(r.period_from)} — ${mlabel(r.period_to)} · ${st}</small></div>
      <div class="g-track">${grid}${today}<div class="g-bar ${cls}" data-br-row="${r.id}" title="${esc(r.what)}: ${mlabel(r.period_from)} — ${mlabel(r.period_to)}" style="left:${pct(M(r.period_from))};width:calc(${pct(M(r.period_to)+1)} - ${pct(M(r.period_from))})"></div>${r.transition_date ? `<div class="g-dia" title="Дата перехода ${dlabel(r.transition_date)}" style="left:${pct(dayPos(r.transition_date))}"></div>` : ""}</div></div>`;
  }).join("")).join("");
  el.innerHTML = head + `<div class="gantt"><div class="g-row head"><div class="g-name" style="cursor:default">Изменение · ответственный</div><div class="g-track">${months}<div class="g-today" style="left:${pct(todayV)}"><span>сегодня</span></div></div></div>${body}</div>`;
}
window.planRender = planRender;
document.addEventListener("click", e=>{
  const g = e.target.closest("[data-pl-g]"); if(g){ P.group = g.dataset.plG; planRender(); return; }
  if(e.target.closest("[data-pl-print]")){ printView(); return; }
  if(e.target.closest("[data-pl-csv]")){
    const data = window.brData();
    if (!data) return;
    const C = window.BR_CONST; let rows = data.items.slice();
    if(P.layer) rows = rows.filter(r=>r.layer===P.layer); if(P.stream) rows = rows.filter(r=>r.stream_id===P.stream);
    if(P.status) rows = rows.filter(r=>P.status==="overdue" ? C.overdue(r) : r.status===P.status && !C.overdue(r));
    window.brExportCsv(rows, LANG==="en" ? "Transition_plan.csv" : "План_перехода.csv");
  }
});
document.addEventListener("change", e=>{ const t = e.target; if(t.dataset && t.dataset.plf){ P[t.dataset.plf] = t.value; planRender(); } });
})();
