/* =====================================================================
   Мост AS_IS → TO_BE (вкладка «Мост») и заморозка AS_IS (вкладка «Привилегии»).

   Сравнение потоков: метки шагов вычисляются по связи «каждый шаг TO_BE помнит свои шаги AS_IS»
   (vs_tb_steps.origin_step_ids) — вручную их никто не ставит:
     без изменений · изменён · перемещён · новый · удалён · разделён · объединён · перенесён в другой поток.
   Реестр изменений: таблица vs_bridge_items, одна строка — одно изменение. По нему же строится План перехода (plan.js).
   Использует общие объекты index.html: sb, me, STREAMS, SMAP, esc, toast, stamp, isAdmin, isTB, FROZEN, …
   ===================================================================== */
(function(){
"use strict";
const LAYERS = {process:"Процессы", function:"Функции", department:"Подразделения", person:"Люди", competency:"Компетенции", authority:"Полномочия"};
const BSTATUS = {planned:"Запланировано", progress:"В работе", done:"Выполнено"};
const MARK = {same:"Без изменений", changed:"Изменён", moved:"Перемещён", new:"Новый", removed:"Удалён", split:"Разделён", merged:"Объединён", out:"Перенесён"};
const MONTHS = ["янв","фев","мар","апр","май","июн","июл","авг","сен","окт","ноя","дек"];
const BR = {data:null, loading:null, tab:"compare", stream:"", onlyCh:false, onlyRows:null, f:{layer:"", stream:"", status:"", resp:"", from:"", to:""}, diff:null};

const todayYM = ()=>new Date().toISOString().slice(0,7);
const ym = d=>String(d||"").slice(0,7);
const formatMonth = index => LANG==="en"
  ? new Intl.DateTimeFormat("en",{month:"short",timeZone:"UTC"}).format(new Date(Date.UTC(2026,index,1))) : MONTHS[index];
const mlabel = d=>{ const v=ym(d); if(!v) return ""; const [y,m]=v.split("-").map(Number); return formatMonth(m-1)+" "+y; };
const dlabel = d=>{ if(!d) return ""; const [y,m,dd] = String(d).slice(0,10).split("-"); return dd + "." + m + "." + y; };
const overdue = r=>r.status!=="done" && ym(r.period_to) < todayYM();
const stLabel = r=>overdue(r) ? `<span class="bst overdue">Просрочено</span>` : `<span class="bst ${r.status}">${BSTATUS[r.status]||esc(r.status)}</span>`;
const scode = sid=>(SMAP[sid]||{}).code || sid || "";

// ---------- данные: обе реальности и Реестр ----------
function side(snap, real){
  const fname = {}; (snap.functions||[]).forEach(f=>{ fname[f.id] = f.name; });
  const rolesBy = {}; Object.values(snap.roles||{}).forEach(list=>list.forEach(r=>{ (rolesBy[r.step_id] = rolesBy[r.step_id] || []).push(r); }));
  const by = {}, all = {};
  (snap.streams||[]).forEach(s=>{
    const rows = ((snap.steps||{})[s.id]||[]).filter(x=>x.active).sort((a,b)=>a.position-b.position);
    by[s.id] = rows.map((x,i)=>{
      const rs = rolesBy[x.id]||[], ow = rs.find(r=>r.role==="owner");
      const o = {id:x.id, stream:s.id, n:i+1, name:x.name||"", content:x.content||"", result:x.result||"", owner:ow ? (fname[ow.function_id]||ow.function_id) : "",
        roles:rs.filter(r=>r.role!=="none").map(r=>(fname[r.function_id]||r.function_id) + ":" + r.role).sort().join("|"), kpi:[x.owner_metric, x.metric_target].filter(Boolean).join(" → "),
        origins: real==="tobe" ? (x.origin_step_ids||[]) : [x.id]};
      all[x.id] = o; return o;
    });
  });
  return {by, all, streams:Object.fromEntries((snap.streams||[]).map(stream=>[stream.id,stream]))};
}
const bridgeSection = () => curView()==="plan" ? "plan" : "bridge";
let bridgeGeneration = 0;
async function brLoad(force) {
  const section = bridgeSection();
  if (BR.data && BR.section === section && !force) return BR.data;
  if (BR.loading && BR.section === section && !force) return BR.loading;
  BR.section = section;
  BR.data = null;
  const generation = ++bridgeGeneration;
  const loading = (async () => {
    const [a,t,it] = await Promise.all([
      canSection("asis") && (section==="bridge" || canSection("bridge")) ? sb.rpc("vs_snapshot") : {data:{}},
      FROZEN && canSection("tobe") && (section==="bridge" || canSection("bridge")) ? sb.rpc("vs_tb_snapshot") : {data:null},
      sb.call("bridge",{p_section:section}),
    ]);
    if (generation !== bridgeGeneration) return null;
    if (a.error) throw a.error;
    if (t.error) throw t.error;
    if (it.error) throw it.error;
    const A = side(a.data, "asis");
    const T = t.data ? side(t.data, "tobe") : side(a.data, "asis");
    const streamIds = Object.keys(A.by).filter(id => Object.hasOwn(T.by, id) && canStream(section,id));
    BR.data = {A,T,streamIds,items:it.data,itemsErr:null};
    BR.diff = null;
    return BR.data;
  })();
  BR.loading = loading;
  try { return await loading; }
  finally { if (BR.loading === loading) BR.loading = null; }
}
window.brInvalidate = () => { bridgeGeneration++; BR.data = null; BR.diff = null; BR.loading = null; };
window.brData = () => BR.section === bridgeSection() ? BR.data : null;
window.brLoad = brLoad;

// ---------- метки: union-find по связям + перемещения (наибольшая возрастающая подпоследовательность) ----------
function lis(arr){
  const p = [], m = [];
  arr.forEach((v,i)=>{ let lo = 0, hi = m.length; while(lo<hi){ const mid = (lo+hi)>>1; if(arr[m[mid]] < v) lo = mid+1; else hi = mid; } p[i] = lo>0 ? m[lo-1] : -1; m[lo] = i; });
  const out = new Set(); let k = m.length ? m[m.length-1] : -1; while(k>=0){ out.add(k); k = p[k]; } return out;
}
function diffAll(){
  if(BR.diff) return BR.diff;
  const {A, T:Tb} = BR.data;
  const par = {}, f = x=>{ while(par[x]!==x){ par[x] = par[par[x]]; x = par[x]; } return x; };
  const add = x=>{ if(!(x in par)) par[x] = x; }, un = (a,b)=>{ par[f(a)] = f(b); };
  Object.values(A.all).forEach(a=>add("A:"+a.id));
  Object.values(Tb.all).forEach(t=>{ add("T:"+t.id); t.origins.forEach(o=>{ if(A.all[o]){ add("A:"+o); un("T:"+t.id, "A:"+o); } }); });
  const comps = {};
  Object.keys(par).forEach(k=>{ const r = f(k); (comps[r] = comps[r] || {A:[], T:[]})[k[0]].push(k.slice(2)); });
  const groups = Object.values(comps).map(c=>{
    const L = c.A.map(id=>A.all[id]).filter(Boolean), R = c.T.map(id=>Tb.all[id]).filter(Boolean);
    let mark, det = [];
    if(!L.length) mark = "new";
    else if(!R.length) mark = "removed";
    else if(L.length===1 && R.length>1) mark = "split";
    else if(L.length>1) mark = "merged";
    else {
      const a = L[0], t = R[0];
      if(a.stream!==t.stream) mark = "out";
      else {
        if(a.name!==t.name) det.push(["Название", a.name, t.name]);
        if(a.content!==t.content) det.push(["Содержание", "", "изменено"]);
        if(a.result!==t.result) det.push(["Результат", a.result, t.result]);
        if(a.owner!==t.owner) det.push(["Владелец", a.owner||"—", t.owner||"—"]);
        else if(a.roles!==t.roles) det.push(["Роли функций", "", "изменены"]);
        if(a.kpi!==t.kpi) det.push(["KPI", a.kpi||"—", t.kpi||"—"]);
        mark = det.length ? "changed" : "same";
      }
    }
    return {L, R, mark, det};
  });
  STREAMS.forEach(s=>{
    const pairs = groups.filter(g=>g.L.length===1 && g.R.length===1 && g.L[0].stream===s.id && g.R[0].stream===s.id);
    pairs.sort((x,y)=>x.L[0].n - y.L[0].n);
    const keep = lis(pairs.map(g=>g.R[0].n));
    pairs.forEach((g,i)=>{ if(!keep.has(i)){ g.moved = true; if(g.mark==="same") g.mark = "moved"; } });
  });
  return BR.diff = groups;
}
function markHtml(g, sid){
  if(g.mark==="out"){ const a = g.L[0], t = g.R[0]; return `<span class="mk out">${a.stream===sid ? "Перенесён в " + esc(scode(t.stream)) : "Перенесён из " + esc(scode(a.stream))}</span>`; }
  let h = `<span class="mk ${g.mark}">${MARK[g.mark]}</span>`;
  if(g.moved && g.mark!=="moved") h += ` <span class="mk moved">Перемещён</span>`;
  return h;
}
function groupsFor(sid){
  const gs = diffAll().filter(g=>g.L.some(x=>x.stream===sid) || g.R.some(x=>x.stream===sid));
  const pos = g=>{ const t = g.R.find(x=>x.stream===sid); if(t) return t.n; const a = g.L.find(x=>x.stream===sid) || g.L[0]; return a.n + 0.5; };
  return gs.sort((a,b)=>pos(a)-pos(b));
}
const rowsFor = g=>(BR.data.items||[]).filter(r=>(r.asis_step_ids||[]).some(a=>g.L.some(x=>x.id===a)) || (r.tobe_step_ids||[]).some(t=>g.R.some(x=>x.id===t)));

// ---------- права на строки Реестра (те же правила проверяет база) ----------
const canAdd = () => bridgeSection()==="bridge" && canSection("bridge","edit");
const canEditRow = row => !!row?.can_edit;

// ---------- вкладка «Мост» ----------
async function brRender(){
  const el = document.getElementById("v-bridge"); if(!el) return;
  if(!window.brData()){
    el.innerHTML = `<h2>Мост <em class="acc">AS_IS → TO_BE</em></h2><p class="faint">Загрузка…</p>`;
    try{ await brLoad(); }catch(e){ el.innerHTML = `<h2>Мост <em class="acc">AS_IS → TO_BE</em></h2><div class="cm-empty">Не загрузилось: ${esc(e.message||e)}</div>`; return; }
    if(curView()!=="bridge" || !window.brData()) return;
  }
  if (!BR.data.streamIds.includes(BR.stream)) BR.stream = BR.data.streamIds.includes(currentStream) ? currentStream : BR.data.streamIds[0] || "";
  const n = BR.data.items.length;
  el.innerHTML = `<h2 data-notr>${LANG==="en" ? "Bridge" : "Мост"} <em class="acc">AS_IS → TO_BE</em></h2>
    <p class="lede">Что меняется и как перейти: слева — как сейчас, справа — как будет, посередине — что произошло с каждым шагом и какие строки Реестра к нему относятся.${FROZEN ? "" : " <b>TO_BE откроется после заморозки AS_IS</b> — пока справа те же шаги, а Реестр уже можно заполнять."}</p>
    <div class="br-sub" role="tablist"><button type="button" role="tab" data-br-tab="compare" aria-selected="${BR.tab==="compare"}">Сравнение потоков</button><button type="button" role="tab" data-br-tab="register" aria-selected="${BR.tab==="register"}">Реестр изменений · ${n}</button></div>
    <div id="brBody"></div>`;
  BR.tab==="compare" ? renderCompare() : renderReg();
}
window.brRender = brRender;

function card(x, side){
  const st = SMAP[x.stream] || {c:"var(--faint)", code:x.stream};
  return `<button type="button" class="sc" style="--c:${st.c}" data-br-open="${side}:${esc(x.id)}"><span class="id">${esc(st.code)}.${x.n}${(st.code + "." + x.n)===x.id || /\.n/.test(x.id) ? "" : ` · ${esc(x.id)}`}</span>${esc(x.name)}<span class="ow">${x.owner ? esc(x.owner) : "нет владельца"}</span></button>`;
}
function renderCompare(){
  if (!window.brData()) return;
  const sid = BR.stream;
  if (!sid) { $("#brBody").textContent = tr("Нет доступных потоков для сравнения"); return; }
  const passport = [["name","Название потока"],["short_name","Короткое название"],["trigger_text","Триггер"],
    ["output","Результат"],["flow_object","Объект потока"],["recipient","Получатель"],["value","Ценность"],
    ["kpi","KPI потока"],["industry_functions","Функции по отрасли"],["handoff","Передача"]];
  const streamDiff = passport.filter(([key]) =>
    JSON.stringify(BR.data.A.streams[sid]?.[key]) !== JSON.stringify(BR.data.T.streams[sid]?.[key]));
  const showValue = value => esc(Array.isArray(value) ? value.join(", ") : value);
  const passportDiff = streamDiff.length ? `<details class="aside-box"><summary>${esc(tr("Изменения паспорта потока"))}</summary>
    <dl>${streamDiff.map(([key,label]) => `<dt>${esc(tr(label))}</dt><dd>${showValue(BR.data.A.streams[sid]?.[key])} → ${showValue(BR.data.T.streams[sid]?.[key])}</dd>`).join("")}</dl></details>` : "";
  let gs = groupsFor(sid); const counts = {};
  gs.forEach(g=>{ counts[g.mark] = (counts[g.mark]||0) + 1; });
  if(BR.onlyCh) gs = gs.filter(g=>g.mark!=="same");
  const body = gs.map(g=>{
    const rr = rowsFor(g);
    const L = g.L.length ? g.L.map(x=>card(x, "asis")).join("") : `<div class="sc ghost">в AS_IS не было</div>`;
    const R = g.R.length ? g.R.map(x=>card(x, "tobe")).join("") : `<div class="sc ghost">в TO_BE нет</div>`;
    const det = g.det.length ? `<div class="det">${g.det.map(([f,a,b])=>a ? `${esc(f)}: ${esc(a)} → <b>${esc(b)}</b>` : `${esc(f)}: <b>${esc(b)}</b>`).join("<br>")}</div>` : "";
    return `<div class="grp"><div class="col-l">${L}</div><div class="col-m">${markHtml(g, sid)}${det}${rr.length ? `<button type="button" class="rcount" data-br-rows="${rr.map(r=>r.id).join(",")}">Реестр: ${rr.length}</button>` : ""}</div><div class="col-r">${R}</div></div>`;
  }).join("") || `<div class="grp"><div class="col-l"></div><div class="col-m"><span class="faint">Изменений нет</span></div><div class="col-r"></div></div>`;
  $("#brBody").innerHTML = `<div class="br-bar"><select id="brStream" aria-label="Поток">${BR.data.streamIds.map(id=>`<option value="${id}" ${id===sid ? "selected" : ""}>${esc(scode(id))} · ${esc(BR.data.A.streams[id]?.name)}</option>`).join("")}</select>
      <label><input type="checkbox" id="brOnly" ${BR.onlyCh ? "checked" : ""}> Только изменения</label>
      <span class="br-legend">${Object.keys(MARK).filter(k=>counts[k]).map(k=>`<span class="mk ${k}">${MARK[k]}: ${counts[k]}</span>`).join("")}</span></div>
    ${passportDiff}<div class="cmp"><div class="hd">AS_IS · старый стиль</div><div class="hd mid">Мост</div><div class="hd">TO_BE · новый стиль</div>${body}</div>
    <p class="faint" style="font-size:13px;margin-top:14px">Метки вычисляются по связи «каждый шаг TO_BE помнит свой шаг AS_IS». Разделите или объедините шаги в «Профиле потока» в TO_BE — Мост пересчитается.</p>`;
}
function regFiltered(){
  const f = BR.f; let rows = (window.brData()?.items || []).slice();
  if(BR.onlyRows) rows = rows.filter(r=>BR.onlyRows.includes(r.id));
  if(f.layer) rows = rows.filter(r=>r.layer===f.layer);
  if(f.stream) rows = rows.filter(r=>r.stream_id===f.stream);
  if(f.status) rows = rows.filter(r=>f.status==="overdue" ? overdue(r) : r.status===f.status && !overdue(r));
  if(f.resp) rows = rows.filter(r=>(r.responsible||"").toLowerCase().includes(f.resp.toLowerCase()));
  if(f.from) rows = rows.filter(r=>ym(r.period_to) >= f.from);
  if(f.to) rows = rows.filter(r=>ym(r.period_from) <= f.to);
  return rows.sort((a,b)=>String(a.period_from).localeCompare(String(b.period_from)) || String(a.transition_date||"").localeCompare(String(b.transition_date||"")) || a.id-b.id);
}
window.brFiltered = ()=>BR.data ? regFiltered() : [];
function stepRef(id, real){
  const x = (real==="asis" ? BR.data.A : BR.data.T).all[id];
  return x ? `${esc(scode(x.stream))}.${x.n}` : esc(id);
}
function registerStreams(rows) {
  return [...new Map(rows.filter(row=>row.stream_id).map(row=>[row.stream_id,row.stream_name || row.stream_id]))]
    .sort(([a],[b])=>a.localeCompare(b));
}
function renderReg(){
  if (!window.brData()) return;
  const f = BR.f, rows = regFiltered();
  $("#brBody").innerHTML = `${BR.data.itemsErr ? `<div class="br-hint">Реестр не загрузился: ${esc(BR.data.itemsErr.message||"")}</div>` : ""}<div class="br-bar">
      <select data-brf="layer" aria-label="Слой"><option value="">Все слои</option>${Object.entries(LAYERS).map(([k,v])=>`<option value="${k}" ${f.layer===k ? "selected" : ""}>${v}</option>`).join("")}</select>
      <select data-brf="stream" aria-label="Поток"><option value="">Все потоки</option>${registerStreams(BR.data.items).map(([id,name])=>`<option value="${esc(id)}" ${f.stream===id ? "selected" : ""}>${esc(name)}</option>`).join("")}</select>
      <select data-brf="status" aria-label="Статус"><option value="">Все статусы</option>${Object.entries(BSTATUS).map(([k,v])=>`<option value="${k}" ${f.status===k ? "selected" : ""}>${v}</option>`).join("")}<option value="overdue" ${f.status==="overdue" ? "selected" : ""}>Просрочено</option></select>
      <input type="text" data-brf="resp" placeholder="Ответственный" value="${esc(f.resp)}" aria-label="Ответственный">
      <label style="font-size:13px">Период с <input type="month" data-brf="from" value="${esc(f.from)}"></label><label style="font-size:13px">по <input type="month" data-brf="to" value="${esc(f.to)}"></label>
      ${BR.onlyRows ? `<button type="button" class="btn" data-br-allrows>Показать все строки</button>` : ""}
      <span class="sp">${canAdd() ? `<button type="button" class="btn primary" data-br-add>+ Изменение</button>` : ""}<button type="button" class="btn" data-br-csv>Скачать для Excel</button></span></div>
    <div style="overflow-x:auto"><table class="breg"><thead><tr><th>Слой</th><th>Что меняется</th><th>Где</th><th>Было → стало / решение</th><th>Дата перехода</th><th>Период</th><th>Ответственный</th><th>Статус</th></tr></thead><tbody>
    ${rows.map(r=>{ const a = r.asis_step_ids||[], t = r.tobe_step_ids||[];
      return `<tr data-br-row="${r.id}" tabindex="0"><td><span class="blayer">${LAYERS[r.layer]||esc(r.layer)}</span></td><td class="what">${esc(r.what)}</td>
      <td style="white-space:nowrap">${esc(scode(r.stream_id))}<div class="faint" style="font-size:12px">${a.length ? "AS_IS: " + a.map(x=>stepRef(x,"asis")).join(", ") : ""}${r.asis_links_hidden ? esc(tr("Есть защищённые связи AS IS")) : ""}${a.length && t.length ? "<br>" : ""}${t.length ? "TO_BE: " + t.map(x=>stepRef(x,"tobe")).join(", ") : ""}${r.tobe_links_hidden ? esc(tr("Есть защищённые связи TO BE")) : ""}</div></td>
      <td><div class="ba">${r.layer==="authority" ? `<b>Решение:</b> ${esc(r.decision||"")}<br><b>Кластер:</b> ${esc(r.cluster||"")}` : `${esc(r.before_text||"—")} → <b>${esc(r.after_text||"—")}</b>`}</div></td>
      <td style="white-space:nowrap">${dlabel(r.transition_date)}</td><td style="white-space:nowrap">${mlabel(r.period_from)} — ${mlabel(r.period_to)}</td><td>${esc(r.responsible||"")}</td><td>${stLabel(r)}</td></tr>`; }).join("")
      || `<tr><td colspan="8" class="faint">${(BR.data.items||[]).length ? "Нет строк по фильтру." : "Реестр пока пуст. Добавьте первое изменение кнопкой «+ Изменение»."}</td></tr>`}
    </tbody></table></div>`;
}

// ---------- экспорт для Excel (CSV, точка с запятой, UTF-8 с BOM) ----------
async function exportCsv(rows, name){
  if (!await authorizeExport()) return;
  const head = ["№","Слой","Что меняется","Поток","Шаги AS_IS","Шаги TO_BE","Было","Стало","Решение","Кластер","Дата перехода","Период с","Период по","Ответственный","Статус","Примечание","Автор"];
  const q = csvCell;
  const lines = [head.map(tr).map(q).join(";")].concat(rows.map(r=>[r.id, tr(LAYERS[r.layer]||r.layer), r.what, scode(r.stream_id), (r.asis_step_ids||[]).join(", "), (r.tobe_step_ids||[]).join(", "),
    r.before_text||"", r.after_text||"", r.decision||"", r.cluster||"", dlabel(r.transition_date), mlabel(r.period_from), mlabel(r.period_to), r.responsible||"",
    tr(overdue(r) ? "Просрочено" : BSTATUS[r.status]||r.status), r.note||"", r.author||""].map(q).join(";")));
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + lines.join("\r\n")], {type:"text/csv;charset=utf-8"}));
  a.download = name || (LANG==="en" ? "Bridge_change_register.csv" : "Мост_реестр_изменений.csv"); document.body.appendChild(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href), 2000);
  logEv("bridge_export", {rows:rows.length}); toast("Файл для Excel скачан");
}
window.brExportCsv = exportCsv;

// ---------- карточка строки Реестра ----------
function dlg(){
  let d = document.getElementById("brDlg");
  if(!d){ d = document.createElement("dialog"); d.className = "br-dlg"; d.id = "brDlg"; document.body.appendChild(d); }
  return d;
}
const closeDlg = ()=>{ const d = document.getElementById("brDlg"); if(d && d.open) d.close(); };
async function openRow(id){
  const section = bridgeSection();
  try{ await brLoad(); }catch(e){ toast("Мост не загрузился: " + (e.message||e)); return; }
  if (!window.brData() || section !== bridgeSection()) return;
  let src = id ? BR.data.items.find(x=>x.id===id) : null;
  if (src && section==="plan" && canStream("bridge",src.stream_id)) {
    const res = await sb.call("bridge", {p_section:"bridge"});
    if (!window.brData() || section !== bridgeSection()) return;
    if (!res.error) src = res.data.find(row => row.id===id) || src;
  }
  if(id && !src){ toast("Строка не найдена: возможно, её уже удалили"); return; }
  const writableStreams = streamIds.filter(stream => canStream("bridge",stream,"edit"));
  const def = writableStreams.includes(BR.stream) ? BR.stream : writableStreams[0] || "";
  const r = src ? JSON.parse(JSON.stringify(src)) : {id:null, layer:"process", what:"", stream_id:def, asis_step_ids:[], tobe_step_ids:[], before_text:"", after_text:"", decision:"", cluster:"",
    transition_date:"", period_from:todayYM() + "-01", period_to:todayYM() + "-01", responsible:"", status:"planned", note:"", history:[]};
  const can = src ? canEditRow(src) : canAdd();
  const dis = can ? "" : "disabled";
  const d = dlg();
  const saveAttempt = sb.mutationAttempt();
  const deleteAttempt = sb.mutationAttempt();
  const dirty = new Set();
  const names = {brL:"layer",brSt:"status",brW:"what",brS:"stream_id",brR:"responsible",brA:"asis_step_ids",brT:"tobe_step_ids",
    brD:"decision",brC:"cluster",brB:"before_text",brAf:"after_text",brDt:"transition_date",brF:"period_from",brTo:"period_to",brN:"note"};
  const canLink = phase => can && !!r.stream_id && canStream(phase,r.stream_id) && !src?.[phase+"_links_hidden"];
  const links = (phase,input,label) => {
    const key = phase+"_step_ids";
    const choices = opts(phase,r[key]||[]);
    if (!canLink(phase)) {
      return src?.[phase+"_links_hidden"] || (r[key]||[]).length
        ? `<p class="muted">${esc(tr(phase==="asis" ? "Есть защищённые связи AS IS" : "Есть защищённые связи TO BE"))}</p>` : "";
    }
    return `<div class="field"><label for="${input}">${label}</label><select id="${input}" multiple size="5">${choices}</select></div>`;
  };
  const opts = (real, sel)=>((real==="asis" ? BR.data.A : BR.data.T).by[r.stream_id]||[]).map(x=>`<option value="${esc(x.id)}" ${sel.includes(x.id) ? "selected" : ""}>${esc(scode(x.stream))}.${x.n} ${esc(x.name)}</option>`).join("");
  const draw = ()=>{
    const auth = r.layer==="authority";
    const hist = (r.history||[]).slice(0, 12).map(h=>`<li>${esc(h.t)} · ${esc(h.who||"")}: ${esc(h.text)}</li>`).join("");
    d.innerHTML = `<header><h3>${src ? "Изменение в Мосте" : "Новое изменение"}</h3><button type="button" data-br-x aria-label="Закрыть">×</button></header><div class="bd">
      ${can ? "" : `<div class="br-hint">Только просмотр: строку правят администратор, её автор и интегратор её потока.</div>`}
      <div class="br-grid2"><div class="field"><label for="brL">Слой</label><select id="brL" ${dis}>${Object.entries(LAYERS).map(([k,v])=>`<option value="${k}" ${r.layer===k ? "selected" : ""}>${v}</option>`).join("")}</select></div>
        <div class="field"><label for="brSt">Статус</label><select id="brSt" ${dis}>${Object.entries(BSTATUS).map(([k,v])=>`<option value="${k}" ${r.status===k ? "selected" : ""}>${v}</option>`).join("")}</select></div></div>
      <div class="field"><label for="brW">Что меняется</label><input id="brW" maxlength="300" value="${esc(r.what)}" ${dis}></div>
      <div class="br-grid2"><div class="field"><label for="brS">Поток</label><select id="brS" ${dis} ${src?.asis_links_hidden || src?.tobe_links_hidden ? "disabled" : ""}>${(!r.stream_id || allowed("bridge","edit")) ? '<option value="">Без потока</option>' : ""}
        ${Array.from(new Set([r.stream_id,...writableStreams].filter(Boolean))).map(id=>`<option value="${id}" ${r.stream_id===id ? "selected" : ""}>${esc(scode(id))} · ${esc(SMAP[id]?.name || "")}</option>`).join("")}</select></div>
        <div class="field"><label for="brR">Ответственный <small>человек или роль, текстом</small></label><input id="brR" maxlength="200" value="${esc(r.responsible||"")}" ${dis}></div></div>
      ${r.stream_id ? `<div class="br-grid2">${links("asis","brA","Шаги AS_IS")}${links("tobe","brT","Шаги TO_BE")}</div>` : ""}
      ${auth ? `<div class="br-hint">Полномочия: вместо «было → стало» укажите решение и кластер — где это решение живёт (процесс, функция, подразделение или другой модуль).</div>
        <div class="field"><label for="brD">Решение</label><input id="brD" value="${esc(r.decision||"")}" ${dis}></div>
        <div class="field"><label for="brC">Кластер</label><input id="brC" value="${esc(r.cluster||"")}"  ${dis}></div>`
      : `<div class="br-grid2"><div class="field"><label for="brB">Было</label><textarea id="brB" rows="2" ${dis}>${esc(r.before_text||"")}</textarea></div><div class="field"><label for="brAf">Стало</label><textarea id="brAf" rows="2" ${dis}>${esc(r.after_text||"")}</textarea></div></div>`}
      <div class="br-grid2"><div class="field"><label for="brDt">Дата перехода</label><input type="date" id="brDt" value="${esc(String(r.transition_date||"").slice(0,10))}" ${dis}></div><span></span>
        <div class="field"><label for="brF">Период с (месяц, год)</label><input type="month" id="brF" value="${esc(ym(r.period_from))}" ${dis}></div><div class="field"><label for="brTo">по (месяц, год)</label><input type="month" id="brTo" value="${esc(ym(r.period_to))}" ${dis}></div></div>
      <div class="field"><label for="brN">Примечание</label><textarea id="brN" rows="2" ${dis}>${esc(r.note||"")}</textarea></div>
      ${src ? `<p class="faint" style="font-size:12.5px;margin:4px 0 0">Автор: ${esc(r.author||"—")} · создано ${esc(fmtDT(r.created_at))}${r.updated_at && r.updated_at!==r.created_at ? ` · изменено ${esc(fmtDT(r.updated_at))}` : ""}</p>` : ""}
      ${hist ? `<details style="margin-top:8px"><summary style="font-size:13px">История строки</summary><ul class="hist">${hist}</ul></details>` : ""}
      <p class="br-err" id="brErr"></p>
      </div><footer>${src && src.can_delete ? `<button type="button" class="btn warn" data-br-del style="margin-right:auto">Удалить</button>` : ""}<button type="button" class="btn" data-br-x>${can ? "Отмена" : "Закрыть"}</button>${can ? `<button type="button" class="btn primary" data-br-save>Сохранить</button>` : ""}</footer>`;
  };
  const v = s=>{ const el = d.querySelector(s); return el ? el.value : null; };
  const grab = ()=>{
    if(!can) return;
    r.layer = v("#brL"); r.status = v("#brSt"); r.what = v("#brW"); r.stream_id = v("#brS") || null; r.responsible = v("#brR");
    for(const [phase,input] of [["asis","#brA"],["tobe","#brT"]]) {
      const field = d.querySelector(input);
      if (field && canLink(phase)) r[phase+"_step_ids"] = [...field.selectedOptions].map(option=>option.value);
    }
    if(d.querySelector("#brD")){ r.decision = v("#brD"); r.cluster = v("#brC"); }
    if(d.querySelector("#brB")){ r.before_text = v("#brB"); r.after_text = v("#brAf"); }
    r.transition_date = v("#brDt") || null; const pf = v("#brF"), pt = v("#brTo");
    r.period_from = pf ? pf + "-01" : null; r.period_to = pt ? pt + "-01" : null; r.note = v("#brN");
  };
  const mark = event => {
    const key = names[event.target.id];
    if (can && key) dirty.add(key);
  };
  d.oninput = mark;
  d.onchange = e=>{
    mark(e);
    if(e.target.id==="brL"){ grab(); draw(); }
    if(e.target.id==="brS") {
      const previous = r.stream_id;
      grab();
      if (previous !== r.stream_id) {
        for (const phase of ["asis","tobe"]) {
          const key = phase+"_step_ids";
          if ((src?.[key]||[]).length || dirty.has(key)) { r[key] = []; dirty.add(key); }
        }
      }
      draw();
    }
  };
  d.onclick = async e=>{
    if(e.target.closest("[data-br-x]")){ d.close(); return; }
    if(e.target.closest("[data-br-del]")){
      const b = e.target.closest("[data-br-del]");
      if(b.dataset.sure!=="1"){ b.dataset.sure = "1"; b.textContent = "Удалить строку навсегда?"; return; }
      const request = {p_action:"delete", p_id:src.id, p_revision:src.revision};
      b.disabled = true;
      const {error} = await sb.call("bridgeEdit", {...request, p_request:deleteAttempt(request)});
      b.disabled = false;
      if (error?.queued) { d.close(); void refreshDrafts(); toast(tr("Неподтверждённое изменение сохранено до закрытия вкладки.")); return; }
      if(error){ d.querySelector("#brErr").textContent = error.message; return; }
      logEv("bridge_delete", {id:src.id}); d.close(); toast("Строка удалена"); await refresh(); return;
    }
    if(e.target.closest("[data-br-save]")){
      grab();
      const err = !r.what || !r.what.trim() ? "Заполните «Что меняется»" : !r.period_from || !r.period_to ? "Укажите период: месяц и год «с» и «по»" : r.period_from > r.period_to ? "Период: «с» позже «по»" : "";
      if(err){ d.querySelector("#brErr").textContent = err; return; }
      const row = {layer:r.layer, what:r.what.trim(), stream_id:r.stream_id, asis_step_ids:r.asis_step_ids||[], tobe_step_ids:r.tobe_step_ids||[],
        before_text:r.layer==="authority" ? null : (r.before_text||null), after_text:r.layer==="authority" ? null : (r.after_text||null),
        decision:r.layer==="authority" ? (r.decision||null) : null, cluster:r.layer==="authority" ? (r.cluster||null) : null,
        transition_date:r.transition_date, period_from:r.period_from, period_to:r.period_to, responsible:(r.responsible||"").trim() || null, status:r.status, note:(r.note||"").trim() || null};
      const patch = src ? Object.fromEntries([...dirty].filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]])) : row;
      if (src && !Object.keys(patch).length) { d.close(); return; }
      if (!src) {
        for (const phase of ["asis","tobe"]) if (!canLink(phase)) delete patch[phase+"_step_ids"];
      }
      const b = e.target.closest("[data-br-save]"); b.disabled = true;
      const request = {p_action:src ? "update" : "insert", p_id:src?.id,p_record:patch,p_revision:src?.revision};
      const res = await sb.call("bridgeEdit", {...request, p_request:saveAttempt(request)});
      b.disabled = false;
      if (res.error?.queued) { d.close(); void refreshDrafts(); toast(tr("Неподтверждённое изменение сохранено до закрытия вкладки.")); return; }
      if(res.error || !res.data || !res.data.length){ d.querySelector("#brErr").textContent = res.error?.code==="40001" ? tr("Данные изменились. Откройте форму заново.") : tr("Не удалось сохранить"); return; }
      logEv(src ? "bridge_edit" : "bridge_add", {layer:row.layer, status:row.status}); d.close(); toast("Сохранено в Мосте"); await refresh();
    }
  };
  draw();
  if(d.showModal) d.showModal(); else d.setAttribute("open", "");
}
window.brOpenRow = openRow;
async function refresh(){
  window.brInvalidate();
  if (curView() === "bridge") await brRender();
  else if (curView() === "plan" && window.planRender) await window.planRender();
  else { try { await brLoad(); } catch {} }
  if(openStep) renderDrawer();
}

// ---------- события вкладки ----------
document.addEventListener("click", async e=>{
  const t = e.target;
  const tab = t.closest("[data-br-tab]"); if(tab){ BR.tab = tab.dataset.brTab; BR.onlyRows = null; brRender(); return; }
  const rowsB = t.closest("[data-br-rows]"); if(rowsB){ BR.tab = "register"; BR.onlyRows = rowsB.dataset.brRows.split(",").map(Number); brRender(); return; }
  if(t.closest("[data-br-allrows]")){ BR.onlyRows = null; renderReg(); return; }
  if(t.closest("[data-br-add]")){ openRow(null); return; }
  if(t.closest("[data-br-csv]")){ if (window.brData()) exportCsv(regFiltered()); return; }
  const tr = t.closest("[data-br-row]"); if(tr){ openRow(+tr.dataset.brRow); return; }
  const op = t.closest("[data-br-open]");
  if(op){
    const [real, id] = op.dataset.brOpen.split(/:(.+)/);
    if(real==="tobe" && !FROZEN){ toast("TO_BE откроется после заморозки AS_IS"); return; }
    const here = isTB() ? "tobe" : "asis";
    if(real!==here){ await switchReality(real); }
    if(STEPMAP[id]) openDrawer(id); else toast("Шаг не найден на доске");
  }
});
document.addEventListener("change", e=>{
  const t = e.target;
  if(t.id==="brStream"){ BR.stream = t.value; renderCompare(); return; }
  if(t.id==="brOnly"){ BR.onlyCh = t.checked; renderCompare(); return; }
  if(t.dataset && t.dataset.brf && t.dataset.brf!=="resp"){ BR.f[t.dataset.brf] = t.value; renderReg(); }
});
document.addEventListener("input", e=>{
  const t = e.target;
  if(t.dataset && t.dataset.brf==="resp"){ BR.f.resp = t.value; const p = t.selectionStart; renderReg(); const n = document.querySelector('[data-brf="resp"]'); if(n){ n.focus(); n.setSelectionRange(p, p); } }
});
document.addEventListener("keydown", e=>{ if(e.key==="Enter" && e.target.matches && e.target.matches("[data-br-row]")) openRow(+e.target.dataset.brRow); });

// ---------- карточка шага: откуда в AS_IS и строки Моста ----------
window.brDrawerExtra = function(st){
  if(!sb || !me || !FROZEN) return "";
  const can = canSeeTab("bridge");
  if(can && !window.brData() && !BR.loading){ brLoad().then(()=>{ if(openStep) renderDrawer(); }).catch(()=>{}); }
  let h = "";
  if(isTB()){
    const o = ORIGINS[st.code] || [];
    const A = BR.data ? BR.data.A.all : {};
    h += `<div class="d-sec"><h4>Откуда в AS_IS</h4><div class="origin">${o.length ? o.map(id=>{ const a = A[id]; return a ? `<b>${esc(a.name)}</b> <span class="faint">(${esc(scode(a.stream))}.${a.n}, id ${esc(id)})</span>` : `<span class="faint">шаг ${esc(id)}${BR.data ? " (в AS_IS удалён)" : ""}</span>`; }).join("<br>") : "<b>Новый шаг</b>, в AS_IS его не было"}</div></div>`;
  }
  if(can && BR.data){
    const key = isTB() ? "tobe_step_ids" : "asis_step_ids";
    const rows = (BR.data.items||[]).filter(r=>(r[key]||[]).includes(st.code));
    if(rows.length) h += `<div class="d-sec"><h4>Строки Моста · ${rows.length}</h4>${rows.map(r=>`<div class="dc" style="cursor:pointer" data-br-row="${r.id}"><small><span class="blayer">${LAYERS[r.layer]}</span> ${stLabel(r)} · ${mlabel(r.period_from)} — ${mlabel(r.period_to)}</small><p>${esc(r.what)}</p></div>`).join("")}</div>`;
  }
  return h;
};

// ---------- Привилегии: заморозка AS_IS ----------
window.brFreezeBlock = function(el){
  if(!el) return;
  if(FROZEN){
    const r = FROZEN;
    el.innerHTML = `<div class="freeze done"><h3>AS_IS заморожен, TO_BE открыт</h3>
      <dl class="kv"><dt>Заморожен</dt><dd>${esc(fmtDT(r.frozen_at))}, ${esc(r.frozen_by||"")}</dd><dt>Резервная копия</dt><dd>схема <code>${esc(r.backup_schema||"")}</code> — создана перед копированием</dd></dl>
      <p class="muted" style="font-size:14px;margin:0">Правка AS_IS теперь только у администратора. Она не попадает в TO_BE — Мост покажет её как различие. Интеграторы работают в TO_BE (переключатель в шапке).</p></div>`;
    return;
  }
  const nAct = STREAMS.reduce((a,s)=>a + s.steps.length, 0);
  el.innerHTML = `<div class="freeze"><h3>Заморозка AS_IS</h3>
    <p class="muted" style="font-size:14px;margin:0">Сейчас AS_IS редактируется как обычно, а TO_BE доступен только как предпросмотр. Когда описание «как сейчас» готово — нажмите кнопку. Одной операцией:</p>
    <ol><li>создаётся резервная копия всех таблиц потоков;</li><li>AS_IS замораживается: править может только администратор, комментарии остаются открытыми;</li>
      <li>AS_IS копируется в TO_BE целиком — сейчас ${nAct} активных шагов в ${STREAMS.length} потоках, плюс удалённые командами (останутся удалёнными), роли и справочник функций;</li>
      <li>копия сверяется с источником поле в поле; при любом расхождении ничего не меняется;</li><li>TO_BE открывается для правки: администратор и интеграторы своих потоков.</li></ol>
    <button type="button" class="btn primary" data-freeze>Заморозить AS_IS и открыть TO_BE</button></div>`;
};
document.addEventListener("click", e=>{
  if(!e.target.closest("[data-freeze]") || !canSeeTab("privileges")) return;
  const d = dlg();
  d.innerHTML = `<header><h3>Заморозить AS_IS?</h3><button type="button" data-br-x aria-label="Закрыть">×</button></header><div class="bd">
    <p>После заморозки AS_IS доступен для чтения и комментариев. Редактирование продолжится в TO_BE.</p>
    <div class="field"><label for="fzIn">Чтобы подтвердить, введите слово ЗАМОРОЗИТЬ</label><input id="fzIn" autocomplete="off"></div><p class="br-err" id="fzErr"></p></div>
    <footer><button type="button" class="btn" data-br-x>Отмена</button><button type="button" class="btn primary" id="fzGo" disabled>Заморозить и открыть TO_BE</button></footer>`;
  d.oninput = ev=>{ if(ev.target.id==="fzIn") d.querySelector("#fzGo").disabled = ev.target.value.trim().toUpperCase()!=="ЗАМОРОЗИТЬ"; };
  d.onchange = null;
  d.onclick = async ev=>{
    if(ev.target.closest("[data-br-x]")){ d.close(); return; }
    if(ev.target.id!=="fzGo") return;
    const b = ev.target; b.disabled = true; b.textContent = "Замораживаю…";
    try{ await writeChain; }catch(_){}
    const {data, error} = await sb.rpc("vs_freeze");
    if(error){ d.querySelector("#fzErr").textContent = "Не заморожено, ничего не изменилось: " + error.message; b.textContent = "Заморозить и открыть TO_BE"; b.disabled = false; logEv("freeze_fail", null, {l:"error", m:"Заморозка не прошла: " + error.message}); return; }
    logEv("freeze", data);
    d.close();
    toast(`AS_IS заморожен. В TO_BE: ${data.streams} потоков, ${data.steps} шагов, ${data.roles} ролей. Переключатель — в шапке`);
    await loadAll(); paintReality(); renderAll(); applyTabAccess();
  };
  if(d.showModal) d.showModal(); else d.setAttribute("open", "");
  setTimeout(()=>{ const i = d.querySelector("#fzIn"); if(i) i.focus(); }, 50);
});
window.BR_CONST = {LAYERS, BSTATUS, formatMonth, overdue, mlabel, dlabel, ym, todayYM, scode, registerStreams};
})();
