const csvCell = value => {
  const raw = String(value ?? "");
  const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(raw) ? "'" + raw : raw;
  return '"' + safe.replace(/"/g, '""') + '"';
};
/* ValueStreams interface adapted from ef4e82e228d2673d117f71aca127f47859c51ff7. */
const FN_GROUPS = [], FN_ALIAS = {}, CONFLICTS = {}, STREAMS = [], DEFAULTS = {}, DEFMAP = {};
const SMAP = Object.create(null);
let XCUT = [], GATE = [], FEEDBACK = [], VS5ROLES = [], WHY = null;
let mapFlows = {}, mapCaptions = {}, chainBadges = [];
const colors = {VS1:"--vs1", VS2C:"--vs2c", VS3:"--vs3", VS4:"--vs4", VS5:"--vs5", VS6:"--vs6", VS7:"--vs7"};
let streamDocs = {};   // sid -> {steps:[{id,name,content,result}], log:[]}
let ALLSTEPS = [], STEPMAP = {};
function rebuildSteps(){
  STREAMS.forEach(s=>{
    const doc = streamDocs[s.id];
    const list = (doc && Array.isArray(doc.steps)) ? doc.steps : DEFAULTS[s.id];
    s.steps = list.map((x,i)=>{ const def = DEFMAP[x.id]||{};
      return {code:x.id, disp:`${s.code}.${i+1}`, name:x.name, content:x.content||"", result:x.result||"", cand:def.cand||[], conf:x.conf||def.conf||[], gap:("gap" in x) ? (x.gap||"") : (def.gap||""), custom:!!x.custom, stream:s}; });
  });
  ALLSTEPS = STREAMS.flatMap(s=>s.steps);
  STEPMAP = Object.fromEntries(ALLSTEPS.map(s=>[s.code,s]));
}
rebuildSteps();
/* ---------------- STATE ---------------- */
let roles = {};          // code -> doc
let customFns = [];      // [{id,name}]
let dlCap = null;
const LS_KEY = "vs-tool-v1";
let editMode = false, stepForm = null, confirmDel = null, dragId = null, nameEdit = false;
let currentStream = "", currentFn = "", openStep = null, regFilter = "dispute", mapMode = "run";

let FN_ROWS = null;   // справочник функций: {id,name,name_en,grp,sort,is_custom,active}
function initFnRows(){
  if(FN_ROWS) return;
  FN_ROWS = FN_GROUPS.flatMap(([g,l],gi)=>l.map(([id,name,en],i)=>({id, name, name_en:en||"", grp:g, sort:gi*100+i, is_custom:false, active:true})))
    .concat(customFns.map((x,i)=>({id:x.id, name:x.name, name_en:"", grp:"Добавлено на сессии", sort:9000+i, is_custom:true, active:true})));
}
function groupOrder(rows){ const m = {}; rows.forEach(x=>{ m[x.grp] = Math.min(m[x.grp]==null ? 1e9 : m[x.grp], x.sort); }); return m; }
function sortFnRows(rows){ const gm = groupOrder(rows); return rows.slice().sort((a,b)=>(gm[a.grp]-gm[b.grp]) || a.grp.localeCompare(b.grp) || (a.sort-b.sort) || a.name.localeCompare(b.name)); }
function allFns(){
  initFnRows();
  return sortFnRows(FN_ROWS.filter(x=>x.active!==false)).map(x=>({id:x.id, name:(LANG==="en"&&x.name_en)?x.name_en:x.name, who:LANG==="en"?x.name:(x.name_en||""), group:x.grp}));
}
const ROLE_RANK = {owner:3, claimant:2, helper:1, none:0};
function normId(id){ return Object.prototype.hasOwnProperty.call(FN_ALIAS, id) ? FN_ALIAS[id] : id; }
function normalizeRoleDoc(d){
  if(!d || typeof d!=="object") return d;
  const fns = {};
  Object.keys(d.fns||{}).forEach(k=>{ const n = normId(k), r = d.fns[k]; if(!n) return;
    if(!fns[n] || (ROLE_RANK[r]||0) > (ROLE_RANK[fns[n]]||0)) fns[n] = r; });
  if(Object.values(fns).filter(r=>r==="owner").length > 1){ let seen=false; Object.keys(fns).forEach(k=>{ if(fns[k]==="owner"){ if(seen) fns[k]="helper"; seen=true; } }); }
  const out = Object.assign({}, d, {fns});
  if(Array.isArray(d.members)){ const m=[]; d.members.forEach(k=>{ const n=normId(k); if(n && !m.includes(n)) m.push(n); }); out.members = m; }
  if(d.successor){ const n = normId(d.successor); out.successor = (n && fns[n]==="helper") ? n : ""; }
  return out;
}
function normalizeRoles(obj){ const o = {}; Object.keys(obj||{}).forEach(k=>{ o[k] = normalizeRoleDoc(obj[k]); }); return o; }
function fnName(id){ initFnRows(); const x = FN_ROWS.find(r=>r.id===id); return x ? ((LANG==="en"&&x.name_en)?x.name_en:x.name) : id; }
function blankDoc(){ return {fns:{}, metric:"", target:"", until:"", successor:"", rule:"", note:"", history:[]}; }
function getDoc(code){ return roles[code] || blankDoc(); }
function ownerOf(d){ return Object.keys(d.fns).find(k=>d.fns[k]==="owner")||""; }
function byRole(d,r){ return Object.keys(d.fns).filter(k=>d.fns[k]===r); }
function memberList(code, d){
  d = d || getDoc(code); const st = STEPMAP[code] || {cand:[]};
  const base = Array.isArray(d.members) ? d.members.slice() : Array.isArray(d.cand) ? d.cand.slice() : st.cand.slice();
  Object.keys(d.fns).forEach(k=>{ if(d.fns[k] && d.fns[k]!=="none" && !base.includes(k)) base.push(k); });
  return base;
}
function isConfirmed(code){ return Array.isArray(getDoc(code).members); }
function roleOf(d,fid){ return d.fns[fid] || "none"; }
function status(code){
  const d = getDoc(code); const o = ownerOf(d); const cl = byRole(d,"claimant");
  if(cl.length>=2 || (o && cl.length>=1)) return "dispute";
  if(!o) return "empty";
  if(d.metric && d.until) return "fixed";
  return "assigned";
}
function kpiParts(d){
  if(!d || !d.metric) return null;
  const over = !!(d.until && d.until < today());
  return {metric:d.metric, target:d.target||"", until:d.until ? new Date(d.until+"T00:00:00").toLocaleDateString(LANG==="en"?"en-GB":"ru-RU") : "", over};
}
function kpiLine(d){
  const k = kpiParts(d); if(!k) return "";
  return `<span class="kpi-line" title="Метрика владельца шага"><b>KPI</b><span>${esc(k.metric)}${k.target?` → ${esc(k.target)}`:""}</span>${k.until?`<span class="due${k.over?" over":""}">${k.over?"пересмотр просрочен ":"пересмотр до "}${k.until}</span>`:""}</span>`;
}
const STATUS_TXT = {empty:"Нет владельца", assigned:"Владелец назначен", fixed:"Закреплено", dispute:"Спор"};


let sb = null, me = null, grants = {};
const allowed = (section, level = "read") => {
  const levels = ["none", "read", "comment", "edit"];
  return levels.indexOf(grants[section]) >= levels.indexOf(level);
};
const streamIds = ["VS1", "VS2C", "VS3", "VS4", "VS5", "VS6", "VS7"];
const canStream = (section, id, level = "read") => allowed(section, level) ||
  (streamIds.includes(id) && allowed(section + "." + id.toLowerCase(), level));
const canSection = (section, level = "read") => allowed(section, level) ||
  streamIds.some(id => canStream(section, id, level));
const canModerate = () => allowed("comments","edit");
const isAdmin = () => allowed("catalogs", "edit") && !isPreview() &&
  !(REALITY === "asis" && FROZEN) && allowed(REALITY, "edit");
const sections = ["portfolio", "stream", "map", "chain", "guide", "functions", "dict", "register"];
function canEdit(id) {
  return !isPreview() && !(REALITY === "asis" && FROZEN) && canStream(REALITY, id, "edit");
}
const canCorrect = id => REALITY === "asis" && !!FROZEN &&
  canStream("asis", id, "edit") && allowed("asis.correct_frozen", "edit");
function canComment(section) {
  return !isPreview() && canSection(REALITY) && sections.includes(section) && allowed("comments", "comment");
}
const canCommentAny = () => sections.some(canComment);
const canViewAllComments = () => allowed("comments");
const logEv = () => {};
const denyEdit = () => toast(tr("Только просмотр"));
const reportSection = () => ["bridge","plan"].includes(curView()) ? curView() : REALITY;
const noExport = () => !allowed("export") || !canSection(reportSection());
async function authorizeExport() {
  if (noExport()) return false;
  const section = reportSection();
  const result = await sb.call("exportAllowed", {p_section:section});
  return !result.error && result.data === true && section === reportSection();
}
function canSeeTab(view) {
  if (view === "bridge" || view === "plan") return canSection(view);
  if (view === "privileges") return !FROZEN && allowed("freeze","edit") && allowed("asis","edit") && allowed("tobe","edit");
  if (view === "log") return allowed("history") && canSection(REALITY);
  if (view === "comments") return allowed("comments") && canSection(REALITY) && !isPreview();
  if (view === "dict") return allowed("catalogs") && canSection(REALITY);
  return canSection(REALITY) && (!isPreview() || canSection("asis"));
}
function renderWho() {
  $("#who").innerHTML = (canSection("asis") && canSection("tobe") ? realBadge() : "") + "<span>" + esc(me?.label || "") + '</span><button type="button" class="btn" id="tourBtn">' + esc(tr("Инструкция")) + "</button>";
  document.body.classList.toggle("ro-dict", !isAdmin());
  paintFab();
}
function applyTabAccess() {
  document.querySelectorAll(".tabs button").forEach(button => { button.hidden = !canSeeTab(button.dataset.view); });
  $("#printBtn").hidden = noExport();
  $("#exportBtn").hidden = noExport();
  if (!canSeeTab(curView())) {
    const next = document.querySelector(".tabs button:not([hidden])");
    if (next) setView(next.dataset.view);
  }
}
const dbSteps = {};                            // sid -> Set(id шагов, которые есть в базе)
let writeChain = Promise.resolve(), pendingWrites = 0, reloadTimer = null;
let boardRevision = null;
let editBatch = {blocked:false}, editIntent = 0, boardRequest = 0;
const T = sid=>sid.toLowerCase();
/* ---------------- РЕАЛЬНОСТИ AS_IS / TO_BE ----------------
   AS_IS — компания как сейчас (таблицы vsN_steps / vsN_roles), TO_BE — как будет (vs_tb_*).
   Реальность выбирают при входе и меняют в шапке без выхода. До заморозки AS_IS TO_BE — предпросмотр:
   показываем AS_IS, только чтение. Заморозку делает администратор во вкладке «Привилегии» (rpc vs_freeze). */
let REALITY = "asis"; try{ if(localStorage.getItem("vs-reality")==="tobe") REALITY = "tobe"; }catch(e){}
let FROZEN = null;                             // строка vs_settings после заморозки, иначе null
let ORIGINS = {};                              // TO_BE: id шага -> шаги AS_IS, из которых он получился
const isTBmode = ()=>!!sb && REALITY==="tobe";
const isTB = ()=>isTBmode() && !!FROZEN;
const isPreview = ()=>isTBmode() && !FROZEN;
const stepTbl = sid=>isTB() ? "vs_tb_steps" : T(sid)+"_steps";
const roleTbl = sid=>isTB() ? "vs_tb_roles" : T(sid)+"_roles";
const streamTbl = ()=>isTB() ? "vs_tb_streams" : "vs_streams";
const fnTbl = ()=>isTB() ? "vs_tb_functions" : "vs_functions";
const TB_RPC = new Set(["vs_add_comment","vs_comment_counts","vs_my_comments","vs_comments_public","vs_edit_my_comment","vs_delete_my_comment"]);
const realNow = ()=>isTB() ? "tobe" : "asis";   // куда сейчас уходят данные
const rpcN = (fn, re)=>((re || realNow())==="tobe" && TB_RPC.has(fn)) ? fn.replace(/^vs_/, "vs_tb_") : fn;
function setReality(r){ REALITY = r==="tobe" ? "tobe" : "asis"; try{ localStorage.setItem("vs-reality", REALITY); }catch(e){} }
const fmtDT = v=>{ if(!v) return ""; const d = new Date(v); return d.toLocaleDateString(LANG==="en"?"en-GB":"ru-RU") + " " + d.toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit"}); };
function paintReality(){
  const tb = isTBmode();
  cmtKind = isTB() ? "to_be" : "as_is";   // в TO_BE по умолчанию комментарий «как должно быть»
  document.body.classList.toggle("real-tobe", tb);
  document.body.classList.toggle("real-preview", isPreview());
  const n = document.getElementById("realityNote"); if(!n) return;
  let h = "";
  if(isPreview()) h = `<b>Предпросмотр TO_BE.</b> Пока показан AS_IS, только для чтения: редактирование откроется, когда администратор заморозит AS_IS.`;
  else if(isTB()) h = `<b>Вы в TO_BE — новом стиле компании.</b> Изменения здесь не затрагивают AS_IS. Копия AS_IS снята ${esc(fmtDT(FROZEN.frozen_at))}.`;
  else if(sb && FROZEN) h = `<b>AS_IS заморожен ${esc(fmtDT(FROZEN.frozen_at))}.</b> ${esc(tr("Исправления выполняются с отдельным правом и указанием причины."))}`;
  n.innerHTML = h; n.className = "real-note" + (h ? " on" : "") + (tb ? " tb" : "");
  document.querySelectorAll("#gateReal [data-real]").forEach(b=>b.setAttribute("aria-pressed", String(b.dataset.real===REALITY)));
}
function realBadge(){
  if(!sb || !me) return "";
  const tb = isTBmode();
  const sub = tb ? (FROZEN ? "новый стиль" : "предпросмотр") : (FROZEN ? "старый стиль · заморожен" : "старый стиль");
  return `<button type="button" id="realityBtn" class="rbadge${tb ? " tb" : ""}" title="Переключить реальность без выхода" data-notr><i aria-hidden="true"></i><b>${tb ? "TO_BE" : "AS_IS"}</b><small>${esc(tr(sub))}</small><small aria-hidden="true">⇄</small></button>`;
}
let realBusy = false;
async function switchReality(to){
  if(realBusy) return; realBusy = true;
  to = to || (REALITY==="tobe" ? "asis" : "tobe");
  try{
    try{ await writeChain; }catch(e){}            // начатые правки дописываются в свою реальность
    setReality(to); editMode = false; stepForm = null; confirmDel = null; nameEdit = false; ASIS_PUB = null;
    if(openStep) closeDrawer();
    logEv("reality", {to, frozen:!!FROZEN});
    await loadAll();
    paintReality(); applyTabAccess(); renderAll();
    toast(to==="tobe" ? (FROZEN ? "TO_BE: новый стиль компании" : "Предпросмотр TO_BE: только чтение до заморозки AS_IS") : "AS_IS: компания как сейчас");
  }catch(e){ console.error(e); toast("Не удалось переключить: " + (e.message||e)); }
  finally{ realBusy = false; }
}
document.addEventListener("click", e=>{ if(e.target.closest("#realityBtn")) switchReality(); });
// Комментарии AS_IS в TO_BE: скрыты, по флажку — только чтение, грузятся по запросу
let ASIS_PUB = null, SHOW_ASIS = false; try{ SHOW_ASIS = localStorage.getItem("vs-show-asis")==="1"; }catch(e){}
async function loadAsisPub(){
  const r = await sb.rpc("vs_comments_public");
  ASIS_PUB = (!r.error && r.data) || [];
}
async function setShowAsis(on){
  SHOW_ASIS = !!on; try{ localStorage.setItem("vs-show-asis", on ? "1" : "0"); }catch(e){}
  if(on && !ASIS_PUB){ try{ await loadAsisPub(); }catch(e){ ASIS_PUB = []; } }
  if(openStep) renderDrawer(); if(curView()==="comments") renderComments(); if(curView()==="stream") renderStream();
}
const asisPubFor = code=>(ASIS_PUB||[]).filter(c=>(ORIGINS[code]||[]).includes(c.step_id));
function asisCmtHtml(list){
  return list.map(c=>`<div class="dc asis-c"><small><span class="asis-tag">AS_IS</span> ${kindTag(kindOf(c))} <b>${esc(c.author)}</b> · ${esc(fmtWhen(c.created_at))}${c.step_id ? ` · шаг ${esc(c.step_id)}` : ""}</small><p>${esc(c.body)}</p></div>`).join("");
}
document.addEventListener("change", e=>{ if(e.target.matches && e.target.matches("[data-show-asis]")) setShowAsis(e.target.checked); });
// Разделить и объединить шаги TO_BE (связь с AS_IS сохраняет база)
document.addEventListener("click", async e=>{
  const sp = e.target.closest("[data-tb-split]"), mg = e.target.closest("[data-tb-merge]");
  if(!sp && !mg) return;
  if(!isTB()) return;
  const btn = sp || mg; btn.disabled = true;
  try{
    try{ await writeChain; }catch(_){}
    const r = sp ? await sb.rpc("vs_tb_split_step", {p_id:sp.dataset.tbSplit})
                 : await sb.rpc("vs_tb_merge_steps", {p_target:mg.dataset.tbMerge, p_sources:[mg.dataset.tbWith]});
    if(r.error) throw r.error;
    logEv(sp ? "tb_split" : "tb_merge", {step:btn.dataset.tbSplit || btn.dataset.tbMerge});
    toast(sp ? "Шаг разделён на два. Связь с AS_IS сохранена — Мост покажет «Разделён»" : "Шаги объединены. Связь со всеми исходными шагами AS_IS сохранена");
    await loadAll(); renderAll();
  }catch(err){ toast("Не получилось: " + (err.message||err)); btn.disabled = false; }
});
function check(res){ if(res && res.error) throw res.error; return res ? res.data : null; }
async function saveBoardEdit(draft, batch) {
  const {key} = check(await draft);
  const result = await sb.call("submitBoardEdit", {key, p_revision:batch.blocked ? null : boardRevision});
  if (result.error) throw result.error;
  boardRevision = result.data.revision;
}
function enqueue(label, payload) {
  if (isPreview()) return Promise.resolve();
  // Keep the accepted operation in tab memory even if an earlier write loses its revision.
  const batch = editBatch;
  editIntent++;
  const draft = sb.call("stageBoardEdit", payload);
  pendingWrites++;
  writeChain = writeChain.then(() => saveBoardEdit(draft, batch)).catch(error => {
    batch.blocked = true;
    if (editBatch === batch) boardRevision = null;
    if (error?.queued || !error?.code) void refreshDrafts();
    const message = error?.code === "42501" ? tr("Нет доступа") : error?.queued ?
      tr("Правка сохранена в очереди вкладки.") : tr("Не удалось сохранить");
    toast(message + " · " + label);
    scheduleReload(0);
  }).finally(() => { pendingWrites--; });
  return writeChain;
}
function saveDoc(code) {
  const st = STEPMAP[code];
  if (!st) return;
  const reality = realNow(), sid = st.stream.id, d = structuredClone(getDoc(code));
  const members = memberList(code, d).map(function_id => ({ function_id, role: d.fns[function_id] || "none" }));
  enqueue("роли шага", {
    p_reality: reality, p_stream: sid, p_operation: "roles",
    p_data: { step_id: code, members, members_confirmed: Array.isArray(d.members), owner_metric: d.metric || null,
      metric_target: d.target || null, fixed_until: d.until || null, successor_id: d.successor || null,
      swap_rule: d.rule || null, note: d.note || null },
  });
}
function saveStream(sid) {
  const reality = realNow(), doc = structuredClone(streamDocs[sid]);
  enqueue("шаги потока", {
    p_reality: reality, p_stream: sid, p_operation: "steps",
    p_data: doc.steps.map(x => ({ id:x.id, name:x.name, content:x.content||null, result:x.result||null, hot_points:x.conf||[], gap_note:x.gap||null })),
  });
}
function mutateSteps(sid, fn, log){
  if(!canEdit(sid)){ denyEdit(sid); return; }
  const cur = streamDocs[sid] && Array.isArray(streamDocs[sid].steps) ? JSON.parse(JSON.stringify(streamDocs[sid])) : {steps: DEFAULTS[sid].map(x=>({id:x.id,name:x.name,content:x.content,result:x.result})), log: (streamDocs[sid]&&streamDocs[sid].log)||[]};
  fn(cur.steps);
  if(log) cur.log = [{t:stamp(), text:log}].concat(cur.log||[]).slice(0,40);
  streamDocs[sid] = cur; rebuildSteps(); saveStream(sid); renderAll();
}
function saveFunctions(changed, msg){
  if(isPreview()){ toast("Предпросмотр TO_BE: правка откроется после заморозки AS_IS"); return; }
  if(!isAdmin()){ toast("Справочник функций меняет администратор"); return; }
  initFnRows();
  changed.forEach(row=>{ const i = FN_ROWS.findIndex(x=>x.id===row.id); if(i>=0) FN_ROWS[i] = Object.assign({}, FN_ROWS[i], row); else FN_ROWS.push(row); });
  renderAll();
  if(msg) toast(msg);
  if(!sb){ saveLocal(); return; }
  const rows = changed.map(c=>{ const x = FN_ROWS.find(r=>r.id===c.id); return {id:x.id, name:x.name, name_en:x.name_en||null, grp:x.grp, sort:x.sort, is_custom:!!x.is_custom, active:x.active!==false}; });
  const reality = realNow();
  enqueue("справочник функций", {p_reality:reality, p_operation:"functions", p_data:rows});
}
function addFunction(name, en, grp){
  name = (name||"").trim(); en = (en||"").trim(); grp = (grp||"").trim() || "Добавлено на сессии";
  if(!name){ toast("Укажите название функции"); return null; }
  initFnRows();
  if(FN_ROWS.some(x=>x.name.trim().toLowerCase()===name.toLowerCase())){ toast("Функция с таким названием уже есть"); return null; }
  const inGrp = FN_ROWS.filter(x=>x.grp===grp);
  const sort = inGrp.length ? Math.max(...inGrp.map(x=>x.sort)) + 1 : (Math.floor(Math.max(0, ...FN_ROWS.filter(x=>x.sort<9000).map(x=>x.sort))/100)+1)*100;
  const id = "f" + Date.now().toString(36);
  saveFunctions([{id, name, name_en:en, grp, sort, is_custom:true, active:true}], `Функция «${name}» добавлена в справочник`);
  return id;
}

let lastLoadAt = 0, syncMarker, syncBusy = false;
async function loadAll({background = false, settings} = {}) {
  const reality = REALITY, request = ++boardRequest, intent = editIntent;
  const config = settings ?? check(await sb.call("settings"));
  const frozen = config?.as_is_frozen ? config : null;
  const preview = reality === "tobe" && !frozen;
  const data = !canSection(reality) || (preview && !canSection("asis")) ?
    { functions:[], streams:[], hot_points:[], steps:{}, roles:{}, i18n:[] } :
    check(await sb.call("snapshot", {p_reality:reality, p_preview:preview}));
  // A read started before an edit cannot replace the revision or optimistic board.
  if (request !== boardRequest || intent !== editIntent || reality !== REALITY ||
      (background && !canRefreshBoard())) return false;
  FROZEN = frozen;
  syncMarker = config?.sync_marker;
  boardRevision = data.revision ?? null;
  if (editBatch.blocked) editBatch = {blocked:false};
  const fns = data.functions, strs = data.streams, hps = data.hot_points, i18n = data.i18n;
  Object.keys(SMAP).forEach(id => delete SMAP[id]);
  STREAMS.splice(0, STREAMS.length, ...strs.filter(r => Object.hasOwn(colors, r.id)).map(r => ({
    id: r.id, code: r.code || r.id, c: "var(" + colors[r.id] + ")", short: r.short_name || r.name, steps: [],
  })));
  STREAMS.forEach(stream => { SMAP[stream.id] = stream; DEFAULTS[stream.id] = []; });
  const stepsBy = STREAMS.map(stream => data.steps[stream.id] || []);
  const rolesBy = STREAMS.map(stream => data.roles[stream.id] || []);
  if (!SMAP[currentStream]) currentStream = STREAMS[0]?.id || "";
  const content = data.presentation || {};
  XCUT = content.crossCutting || []; GATE = content.gate || []; FEEDBACK = content.feedback || [];
  VS5ROLES = content.partnerRoles || []; WHY = content.why || null;
  mapFlows = content.mapFlows || {}; mapCaptions = content.mapCaptions || {}; chainBadges = content.chainBadges || [];
  document.querySelectorAll("[data-vs-presentation]").forEach(node => {
    const value = content[node.dataset.vsPresentation];
    node.textContent = typeof value === "string" ? value : "";
  });
  lastLoadAt = Date.now();
  // справочник функций
  const groups = [];
  fns.filter(f=>!f.is_custom && f.active).sort((a,b)=>a.sort-b.sort).forEach(f=>{
    let g = groups.find(x=>x[0]===f.grp); if(!g){ g=[f.grp,[]]; groups.push(g); }
    g[1].push([f.id, f.name, f.name_en||""]);
  });
  FN_GROUPS.splice(0, FN_GROUPS.length, ...groups);
  customFns = fns.filter(f=>f.is_custom && f.active).sort((a,b)=>a.sort-b.sort).map(f=>({id:f.id, name:f.name}));
  FN_ROWS = fns.map(f=>({id:f.id, name:f.name, name_en:f.name_en||"", grp:f.grp, sort:f.sort, is_custom:f.is_custom, active:f.active}));
  // точки накала
  Object.keys(CONFLICTS).forEach(id => delete CONFLICTS[id]);
  hps.forEach(h=>{ CONFLICTS[h.id] = h.description; });
  setDynamic(i18n);
  // потоки, шаги, роли
  const nextDocs = {}, nextRoles = {}, nextOrig = {};
  STREAMS.forEach((s,i)=>{
    const r = strs.find(x=>x.id===s.id);
    if(r) Object.assign(s, {code:r.code||s.code, origin:r.origin||"", team:r.team, tier:r.tier, name:r.name, short:r.short_name||s.short, trigger:r.trigger_text||"", out:r.output||"", object:r.flow_object||"", recipient:r.recipient||"", value:r.value||"", kpi:r.kpi||[], fns:r.industry_functions||"", handoff:r.handoff||""});
    const steps = stepsBy[i];
    dbSteps[s.id] = new Set(steps.map(x=>x.id));
    steps.forEach(x=>{ if(Array.isArray(x.origin_step_ids)) nextOrig[x.id] = x.origin_step_ids; });
    nextDocs[s.id] = {steps: steps.filter(x=>x.active).sort((a,b)=>a.position-b.position)
      .map(x=>({id:x.id, name:x.name, content:x.content||"", result:x.result||"", conf:x.hot_points||[], gap:x.gap_note||"", custom:x.is_custom})), log: (r&&r.change_log)||[]};
    const byStep = {};
    rolesBy[i].forEach(x=>{ (byStep[x.step_id] = byStep[x.step_id] || []).push(x); });
    steps.forEach(x=>{
      const rs = (byStep[x.id]||[]).sort((a,b)=>a.function_id.localeCompare(b.function_id));
      const d = {fns:{}, metric:x.owner_metric||"", target:x.metric_target||"", until:x.fixed_until||"", successor:x.successor_id||"", rule:x.swap_rule||"", note:x.note||"", history:x.history||[]};
      rs.forEach(y=>{ if(y.role!=="none") d.fns[y.function_id] = y.role; });
      if(x.members_confirmed) d.members = rs.map(y=>y.function_id); else d.cand = rs.map(y=>y.function_id);
      nextRoles[x.id] = d;
    });
  });
  streamDocs = nextDocs; roles = nextRoles; ORIGINS = nextOrig; rebuildSteps(); rebuildFnNameMap();
  if(window.brInvalidate) window.brInvalidate();
  if(openStep && !STEPMAP[openStep]) closeDrawer();
  await loadComments();
  return true;
}
// Перечитать доску. Если связи нет — повторяем сами, с растущей паузой (5, 15, 30, 60 с), а не ждём действий человека.

const NET = {state:"ok"};
function isNetErr(error) { return !error?.code; }
function saveLocal() {}
function lockApp(message) {
  document.body.classList.add("locked");
  $("#gate").hidden = false;
  $("#gateErr").textContent = message || tr("Нет доступа");
}
function unlockApp() {
  document.body.classList.remove("locked");
  $("#gate").hidden = true;
}
function scheduleReload(delay = 500) {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try { await writeChain; if (await loadAll()) renderAll(true); }
    catch { toast(tr("Модуль не загрузился. Обновите страницу.")); }
  }, delay);
}
let drafts = [];
function outboxLoad() {
  return drafts.filter(item => item.operation === "comment" && item.payload.p_reality === realNow())
    .map(item => ({...item, args:item.payload.p_record, t:""}));
}
async function refreshDrafts() {
  if (!sb) return;
  const {data, error} = await sb.call("outbox");
  if (error) { drafts = []; }
  else drafts = data;
  const panel = $("#pendingEdits");
  panel.hidden = !drafts.length;
  panel.querySelector("summary").textContent = tr("Ожидают отправки") + " · " + drafts.length;
  const list = panel.querySelector("ul");
  list.replaceChildren();
  drafts.forEach(item => {
    const row = document.createElement("li"), preview = document.createElement("details");
    const title = document.createElement("summary"), text = document.createElement("pre");
    title.textContent = item.operation === "comment" ? tr("Комментарии") : item.operation === "bridgeEdit" ? tr("Мост AS_IS → TO_BE") : tr("Изменения");
    text.style.whiteSpace = "pre-wrap";
    text.textContent = item.operation === "comment" ? item.payload.p_record.p_body :
      JSON.stringify(item.payload.p_data || item.payload.p_record || {}, null, 2);
    preview.append(title,text);
    row.append(preview);
    if (item.conflict || item.waiting) {
      const note = document.createElement("p");
      note.textContent = item.waiting ? tr("Правка не отправлена. Сравните с актуальной записью перед повторной правкой.") :
        tr("Ревизия изменилась. Сравните с актуальной записью перед повторной правкой.");
      row.append(note);
    }
    const retry = document.createElement("button"), discard = document.createElement("button");
    retry.type = discard.type = "button";
    retry.className = discard.className = "btn";
    retry.textContent = tr("Повторить отправку");
    retry.disabled = !!(item.conflict || item.waiting);
    discard.textContent = tr("Отменить черновик");
    retry.onclick = async () => {
      retry.disabled = discard.disabled = true;
      const result = await sb.call("retry",{key:item.key});
      if (result.error) toast(tr("Не отправлено"));
      else scheduleReload(0);
      await refreshDrafts();
    };
    discard.onclick = async () => {
      if (!confirm(tr("Удалить несохранённое изменение?"))) return;
      await sb.call("discard",{key:item.key});
      await refreshDrafts();
    };
    row.append(retry,discard);
    list.append(row);
  });
}

const canRefreshBoard = () => !realBusy && !pendingWrites && !editMode && !stepForm && !nameEdit &&
  !document.querySelector("dialog[open]") && !document.activeElement?.matches("input,textarea,select,[contenteditable=true]");
async function pollSync() {
  if (!sb || document.hidden || syncBusy || !lastLoadAt) return;
  syncBusy = true;
  try {
    const response = await sb.call("settings");
    if (response.error) {
      if (response.error.code === "42501") {
        drafts = [];
        $("#cmtBody").value = "";
        resetInlineComment();
        document.querySelectorAll("dialog[open]").forEach(dialog=>dialog.close());
        $("#pendingEdits").hidden = true;
        lockApp(tr("Нет доступа"));
      } else setSync(false, tr("Нет связи"));
      return;
    }
    setSync(true, tr("Подключено"));
    unlockApp();
    if (canRefreshBoard() && syncMarker !== response.data.sync_marker &&
        await loadAll({background:true, settings:response.data}) && canRefreshBoard()) renderAll(true);
    if (!document.querySelector("dialog[open]")) await refreshDrafts();
  } catch {
    setSync(false, tr("Нет связи"));
  } finally { syncBusy = false; }
}
setInterval(pollSync, 15000);
window.addEventListener("online", pollSync);
document.addEventListener("visibilitychange", pollSync);

function setSync(live, txt){ const s=document.getElementById("sync"); s.classList.toggle("live",live); document.getElementById("syncTxt").textContent=txt; }
const browserDownloads = { save: async ({filename, data})=>{ const url = URL.createObjectURL(data); const a = document.createElement("a"); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url), 2000); } };
/* ---------------- I18N ----------------
   Язык интерфейса RU/EN. Весь текст на странице переводится по словарю i18n-en.js
   (точные фразы + шаблоны с {0}); названия функций берутся из поля name_en справочника.
   Текст, введённый командами, показывается как введён. */
let LANG = (()=>{ try{ return localStorage.getItem("vs-lang")==="en" ? "en" : "ru"; }catch(e){ return "ru"; } })();
const I18N = window.I18N_EN || {exact:{}, patterns:[]};
const CYR = /[А-Яа-яЁё]/;
const I18N_PATS = (I18N.patterns||[]).map(([ru,en])=>{
  const src = ru.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\\?\{(\d)\\?\}/g, "(.+?)").replace(/\{(\d)\}/g, "(.+?)");
  return [new RegExp("^" + src + "$"), en];
});
window.__i18nMissing = new Set();
let fnNameMap = Object.create(null);
function rebuildFnNameMap(){ fnNameMap = Object.create(null); (FN_ROWS||[]).forEach(x=>{ if(x.name_en) fnNameMap[x.name] = x.name_en; }); }
/* Переводы текстов, которые ввели команды (таблица vs_i18n): ключ — исходный текст.
   en — для русских исходников, ru — для английских. Если команда изменит текст, старый перевод
   перестанет совпадать и покажется исходник, пока не появится новый перевод. */
let DYN = {en:Object.create(null), ru:Object.create(null)}, DYN_RU_N = 0;
function setDynamic(rows){
  DYN = {en:Object.create(null), ru:Object.create(null)};
  (rows||[]).forEach(r=>{ const k = String(r.src||"").trim(); if(!k) return; if(r.en) DYN.en[k] = r.en; if(r.ru) DYN.ru[k] = r.ru; });
  DYN_RU_N = Object.keys(DYN.ru).length;
}
const LAT = /[A-Za-z]/;
function mayTr(s){ return !!s && (CYR.test(s) || (DYN_RU_N > 0 && LAT.test(s))); }
function trCore(c, depth){
  depth = depth||0;
  if(!c) return c;
  const en = LANG==="en", D = en ? DYN.en : DYN.ru;
  if(D[c] != null) return D[c];
  if(en){
    if(!CYR.test(c)) return c;
    if(I18N.exact[c] != null) return I18N.exact[c];
    if(fnNameMap[c]) return fnNameMap[c];
    if(/^[ВПСУ]\d+( [ВПСУ]\d+)*$/.test(c)) return c.replace(/[ВПСУ]/g, x=>({"В":"O","П":"H","С":"C","У":"N"})[x]);
    for(const [re, out] of I18N_PATS){ const m = c.match(re); if(m) return out.replace(/\{(\d)\}/g, (_,i)=>trCore(m[+i+1], depth+1)).replace(/№\s?/g, "No. "); }
  } else if(!DYN_RU_N || !LAT.test(c)) return c;
  if(depth < 4){
    let m = c.match(/^((?:VS\d[A-Z]?(?:\.[\dn][\w]*)?|№\s?\d+)[.,:]?\s+)([\s\S]+)$/);
    if(m){ const t2 = trCore(m[2], depth+1); if(t2 !== m[2]) return m[1].replace("№","No. ") + t2; }
    m = c.match(/^([\s\S]+?)([.:,;!?…]+)$/);
    if(m && (D[m[1]]!=null || (en && (I18N.exact[m[1]]!=null || fnNameMap[m[1]])))) return trCore(m[1], depth+1) + m[2];
    for(const sep of [" · ", " → ", " — ", "; ", ": ", ", "]){
      if(c.includes(sep)){ const parts = c.split(sep), tp = parts.map(p=>trCore(p, depth+1)); if(tp.some((x,i)=>x!==parts[i])) return tp.join(sep); }
    }
  }
  if(depth===0 && en) window.__i18nMissing.add(c);
  return c;
}
function tr(s){
  if(!s || (LANG==="en" ? !CYR.test(s) : !(DYN_RU_N && LAT.test(s)))) return s;
  const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return m[1] + trCore(m[2]) + m[3];
}
const TR_ATTRS = ["title","aria-label","placeholder","label"];
function trNode(n){
  if(n.nodeType===3){
    const p = n.parentNode; if(!p || p.nodeName==="SCRIPT" || p.nodeName==="STYLE" || p.nodeName==="TEXTAREA") return;
    if(p.closest && p.closest("[data-notr]")) return;
    if(n.__out !== undefined && n.nodeValue !== n.__out) n.__ru = undefined;   // код поменял текст
    if(n.__ru === undefined){ if(!mayTr(n.nodeValue)) return; n.__ru = n.nodeValue; }
    const v = tr(n.__ru);
    if(n.nodeValue !== v) n.nodeValue = v;
    n.__out = v;
    return;
  }
  if(n.nodeType!==1 || n.closest && n.closest("[data-notr]")) return;
  TR_ATTRS.forEach(a=>{
    if(!n.hasAttribute(a)) return;
    const cur = n.getAttribute(a), key = "__ru_"+a, okey = "__out_"+a;
    if(n[okey] !== undefined && cur !== n[okey]) n[key] = undefined;
    if(n[key] === undefined){ if(!mayTr(cur)) return; n[key] = cur; }
    const v = tr(n[key]);
    if(cur !== v) n.setAttribute(a, v);
    n[okey] = v;
  });
}
function trTree(root){
  trNode(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let n; while((n = w.nextNode())) trNode(n);
}
let trObserver = null;
function startTranslator(){
  if(trObserver) return;
  trObserver = new MutationObserver(ms=>{
    if(LANG!=="en" && !DYN_RU_N) return;
    ms.forEach(m=>{
      if(m.type==="childList") m.addedNodes.forEach(n=>{ if(n.nodeType===1) trTree(n); else trNode(n); });
      else trNode(m.target);
    });
  });
  trObserver.observe(document.body, {subtree:true, childList:true, characterData:true, attributes:true, attributeFilter:TR_ATTRS});
}
function applyLang(){
  document.documentElement.lang = LANG;
  document.title = LANG==="en" ? "Value Streams · Coral Club" : "Потоки создания ценности · Coral Club";
  const gl = document.getElementById("gateLang"); if(gl) gl.textContent = LANG==="en" ? "RU" : "EN";
  const b = document.getElementById("langBtn"); if(b){ b.textContent = LANG==="en" ? "RU" : "EN"; b.setAttribute("aria-label", LANG==="en" ? "Переключить на русский" : "Switch to English"); b.dataset.notr = ""; }
  rebuildFnNameMap();
  document.querySelectorAll("[data-en]").forEach(el=>{ if(el.__ruHTML===undefined) el.__ruHTML = el.innerHTML; el.innerHTML = LANG==="en" ? el.dataset.en : el.__ruHTML; });
  trTree(document.body);
}
function setLang(l) {
  LANG = l;
  if (!stepForm && !nameEdit && !openStep && !document.querySelector("dialog[open]")) renderAll(true);
  applyLang();
}

/* ---------------- HELPERS ---------------- */
const $ = s=>document.querySelector(s);
function esc(s){ return String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
function toast(t){ const el=$("#toast"); el.textContent=t; el.classList.add("on"); clearTimeout(toast._t); toast._t=setTimeout(()=>el.classList.remove("on"),2600); }
function today(){ return new Date().toISOString().slice(0,10); }
function stamp(){ const d=new Date(); return d.toLocaleDateString(LANG==="en"?"en-GB":"ru-RU")+" "+d.toLocaleTimeString("ru-RU",{hour:"2-digit",minute:"2-digit"}); }

function setView(v){
  if(!canSeeTab(v)){ const first = [...document.querySelectorAll(".tabs button")].map(b=>b.dataset.view).find(canSeeTab); v = canSeeTab("portfolio") ? "portfolio" : (first || "portfolio"); }
  if(v !== setView._last){ setView._last = v; logEv("view", {v}); }
  renderWho();
  document.querySelectorAll(".tabs button").forEach(b=>b.setAttribute("aria-selected", b.dataset.view===v));
  document.querySelectorAll(".view").forEach(s=>s.classList.toggle("on", s.id==="v-"+v));
  window.scrollTo({top:0});
  renderView(v);
}
function curView(){ const b=document.querySelector('.tabs button[aria-selected="true"]'); return b?b.dataset.view:"portfolio"; }
function paintFab(){ const fab = document.getElementById("cmtFab"); if(fab) fab.hidden = !canComment(curView()); }
function renderView(v){
  paintFab();
  if(v==="portfolio") renderPortfolio();
  if(v==="stream") renderStream();
  if(v==="map" && STREAMS.length) renderMap();
  if(v==="chain") renderChain();
  if(v==="guide") {}
  if(v==="dict") renderDict();
  if(v==="functions") renderFunctions();
  if(v==="register") renderRegister();
  if(v==="comments") renderComments();
  if(v==="log") renderLog();
  if(v==="bridge" && window.brRender) window.brRender();
  if(v==="plan" && window.planRender) window.planRender();
  paintComments();
}
let syncRender = false;   // перерисовка по сигналу живой синхронизации: служебные вкладки не перезагружаем
function renderAll(fromSync){
  renderWho();
  const ae = document.activeElement;
  const busy = fromSync && ae && ((ae.closest && ae.closest("#v-dict") && ae.tagName==="INPUT") || (ae.classList && ae.classList.contains("addsel")) || $("#roleMenu").classList.contains("on") || (ae.closest && ae.closest(".stepform")));
  syncRender = !!fromSync;
  try{ if(!busy) renderView(curView()); } finally { syncRender = false; }
  if(openStep) renderDrawer(fromSync);
  paintComments();
}


/* ---------------- ЗНАКИ ПОТОКОВ ----------------
   У каждого потока свой знак — белая линейная иконка в круге цвета потока, для запоминания. */
const STREAM_ICONS = {
  VS1:  {d:'<rect x="6" y="8" width="12" height="13" rx="2.5"/><path d="M8.5 8V5h7v3"/><path d="M9 18c0-3.2 2.2-5 5.5-5 0 3.2-2.2 5-5.5 5z"/><path d="M9 18l3-3"/>'},
  VS2:  {d:'<path d="M3.5 10v4h3l6 4.5v-13L6.5 10h-3z"/><path d="M16 9.2a4 4 0 0 1 0 5.6"/><path d="M18.8 6.6a7.6 7.6 0 0 1 0 10.8"/>'},
  VS2C: {d:'<path d="M3.8 10h16.4l-1.7 8.3a2 2 0 0 1-2 1.7H7.5a2 2 0 0 1-2-1.7L3.8 10z"/><path d="M8 10l3.2-5.5"/><path d="M16 10l-3.2-5.5"/><path d="M9.5 13.5v3.2M14.5 13.5v3.2"/>'},
  VS3:  {d:'<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M4 7.5l8 4.5 8-4.5"/><path d="M12 12v9"/><path d="M8 5.3l8 4.5"/>'},
  VS4:  {d:'<path d="M12 20s-7.3-4.4-8.7-9.2A4.6 4.6 0 0 1 12 6.6a4.6 4.6 0 0 1 8.7 4.2C19.3 15.6 12 20 12 20z"/><path d="M6.8 12.2h2.6l1.3-2.2 2 4 1.4-1.8h3.1"/>'},
  VS5:  {d:'<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="18.2" r="2.2"/><circle cx="19" cy="18.2" r="2.2"/><circle cx="12" cy="12.8" r="1.7"/><path d="M12 7.2v3.9M10.6 13.8l-3.8 2.9M13.4 13.8l3.8 2.9M7.2 18.2h9.6"/>'},
  VS6:  {d:'<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.8"/><path d="M6 6l3.3 3.3M14.7 14.7L18 18M18 6l-3.3 3.3M9.3 14.7L6 18"/>'},
  VS7:  {d:'<path d="M12 3.2l2.7 5.4 6 .9-4.35 4.2 1.03 5.95L12 16.85 6.62 19.65l1.03-5.95L3.3 9.5l6-.9L12 3.2z"/>'}
};
function sIcon(sid, size){
  const s = SMAP[sid] || STREAMS.find(x=>x.id===sid); const ic = STREAM_ICONS[sid];
  if(!s || !ic) return "";
  return `<span class="slogo" style="--c:${s.c};--sz:${size||24}px" title="${esc(s.code)} · ${esc(s.name)}" aria-hidden="true"><svg viewBox="0 0 24 24">${ic.d}</svg></span>`;
}
/* ---------------- PORTFOLIO ---------------- */
function streamStats(s){
  const st = s.steps.map(x=>status(x.code));
  return {st, owners: st.filter(x=>x!=="empty" && x!=="dispute").length, disputes: st.filter(x=>x==="dispute").length, fixed: st.filter(x=>x==="fixed").length, hot: s.steps.filter(x=>x.conf.length).length, kpi: s.steps.filter(x=>{ const d=getDoc(x.code); return !!ownerOf(d) && !!d.metric && status(x.code)!=="dispute"; }).length};
}
function vcard(s){
  const k = streamStats(s);
  return `<button class="vcard" style="--c:${s.c}" data-open-stream="${s.id}">
    <span class="vhead">${sIcon(s.id, 40)}<span class="vcode">${s.code}. ${esc(s.short)}<span class="team" title="${s.origin?"Поток из предложения v0.4, команда не назначена":"Команда трека"}">${esc(s.team)}</span></span></span>
    <span class="vname">${esc(s.name)}</span>
    <span class="flowline"><span><b>Триггер</b>${esc(s.trigger)}</span><span class="arr">→</span><span><b>Ценность на выходе</b>${esc(s.out)}</span></span>
    <span class="strip" title="Шаги потока">${k.st.map((x,i)=>`<i class="${x}" title="${s.steps[i].disp} ${esc(s.steps[i].name)}"></i>`).join("")}</span>
    <span class="vstats"><span><b>${s.steps.length}</b> шагов</span><span>Владельцы: <b>${k.owners}/${s.steps.length}</b></span><span>Споры: <b>${k.disputes}</b></span><span>С KPI: <b>${k.kpi}/${k.owners}</b></span><span>Точки накала из свода: <b>${k.hot}</b></span></span>
    <span class="kpis">${s.kpi.slice(0,4).map(x=>`<span>${esc(x)}</span>`).join("")}</span>
  </button>`;
}
function renderPortfolio(){
  $("#tier1").innerHTML = ["VS1","VS5","VS7"].map(id=>SMAP[id]).filter(Boolean).map(vcard).join("");
  $("#tier2").innerHTML = ["VS2C","VS3","VS4","VS6"].map(id=>SMAP[id]).filter(Boolean).map(vcard).join("");
  $("#xcutList").innerHTML = XCUT.map(([a,b])=>`<span><b>${esc(a)}</b> — ${esc(b)}</span>`).join("");
}

/* ---------------- STREAM ---------------- */
let hlFn = "";
function renderStream(){
  $("#streamPick").innerHTML = STREAMS.map(s=>`<button style="--c:${s.c}" data-pick="${s.id}" aria-pressed="${s.id===currentStream}">${sIcon(s.id, 22)}${s.code}. ${esc(s.name)} · ${esc(s.team)}</button>`).join("");
  const s = SMAP[currentStream]; if (!s) { $("#streamBody")?.replaceChildren(); return; } const k = streamStats(s);
  const ro = !canEdit(s.id); if(ro) editMode = false;
  const roNote = ro ? `<div class="ro-note">${tr("Только просмотр")}</div>`
    : `<div class="ro-note mine"><button class="help-link" data-guide>Что означают роли</button></div>`;
  const fnOpts = `<option value="">Подсветить шаги функции…</option>` + allFns().map(f=>`<option value="${f.id}" ${hlFn===f.id?"selected":""}>${esc(f.name)}</option>`).join("");
  let html = `<div class="profile" style="--c:${s.c}">
    <div>
      ${canCorrect(s.id) ? `<button class="btn" type="button" data-frozen-stream="${s.id}">${esc(tr("Исправить замороженный AS IS"))}</button>` : ""}
      <span class="plogo">${sIcon(s.id, 56)}</span>
      <span class="vcode" style="--c:${s.c};color:${s.c}">${s.code}. Уровень ${s.tier===1?"1, создать готовность":"2, реализовать ценность"}<span class="team" style="--c:${s.c};background:${s.c}">${s.origin?esc(s.team):"Команда "+esc(s.team)}</span></span>
      ${nameEdit && !ro ? `<div class="stepform rename" data-rename-form style="margin:6px 0 12px">
        <div class="field"><label for="sn-name">Название потока <small>как команда называет свой поток</small></label><input id="sn-name" value="${esc(s.name)}" maxlength="90"></div>
        <div class="field"><label for="sn-short">Короткое название <small>для таблиц и подписей, одно-два слова</small></label><input id="sn-short" value="${esc(s.short)}" maxlength="30"></div>
        <div class="acts"><button class="btn primary" data-rename-save>Сохранить</button><button class="btn" data-rename-cancel>Отмена</button></div>
      </div>` : `<h2 style="margin:4px 0 12px">${esc(s.name)}${ro?"":` <button class="help-link rename-btn" data-rename title="Изменить название потока">Изменить название</button>`}</h2>`}<span class="rainbow" style="width:96px" aria-hidden="true"></span>
      <p class="quote" style="--c:${s.c}">${esc(s.value)} ${fBtn(s.id, "value")}</p>
      <div class="kpis">${s.kpi.map(x=>`<span>${esc(x)}</span>`).join("")}${fBtn(s.id, "kpi")}</div>
    </div>
    <dl>
      <dt>Объект потока ${fBtn(s.id, "object")}</dt><dd>${esc(s.object)}</dd>
      <dt>Получатель ${fBtn(s.id, "recipient")}</dt><dd>${esc(s.recipient)}</dd>
      <dt>Триггер ${fBtn(s.id, "trigger")}</dt><dd>${esc(s.trigger)}</dd>
      <dt>Результат ${fBtn(s.id, "out")}</dt><dd>${esc(s.out)}</dd>
      <dt>Функции по отраслевой модели ${fBtn(s.id, "fns")}</dt><dd>${esc(s.fns)}</dd>
      <dt>Ключевые передачи ${fBtn(s.id, "handoff")}</dt><dd>${esc(s.handoff)}</dd>
      <dt>Состояние ролей</dt><dd>Владельцы на ${k.owners} из ${s.steps.length} шагов, KPI задан на ${k.kpi}, споров ${k.disputes}, закреплено ${k.fixed}</dd>
    </dl>
  </div>
  ${roNote}
  <div class="steps-head"><h3>Шаги потока</h3>
    ${ro?"":`<div class="seg" role="group" aria-label="Режим"><button data-emode="roles" aria-pressed="${!editMode}">Функции и роли</button><button data-emode="edit" aria-pressed="${editMode}">Редактировать шаги</button></div>`}
    ${editMode?"":`<select id="hlSel" aria-label="Подсветить функцию">${fnOpts}</select>`}</div>
  <p class="faint" style="font-size:13px;margin:-4px 0 10px">${editMode?"Перетащите шаг за ручку ⋮⋮ или используйте стрелки. Названия, содержание и результат меняются кнопкой «Изменить». Новый шаг вставляется в любое место по шаблону.":(ro?"Функции на шагах и их роли. Карточка шага открывается по нажатию.":"Сначала соберите состав функций (× убрать, + добавить), затем нажмите на функцию и назначьте роль")}</p>
  ${editMode?"":`<div class="step-legend"><span class="chip owner">Владелец</span><span class="chip claimant">Претендент</span><span class="chip">Помощник</span><span class="chip member">Без роли</span><span class="chip hyp">Гипотеза из свода</span><button class="help-link" data-guide>Что означают роли</button></div>`}
  <ol class="steps${editMode?" editing":""}" style="--c:${s.c}">`;
  if(editMode){ html += renderEditSteps(s); }
  else s.steps.forEach((st,i)=>{
    const d = getDoc(st.code); const stt = status(st.code);
    const conf = isConfirmed(st.code);
    const order = {owner:0, claimant:1, helper:2, none:3};
    const mem = memberList(st.code, d).sort((a,b)=>order[roleOf(d,a)]-order[roleOf(d,b)]);
    const rTitle = {owner:"Владелец", claimant:"Претендует на владение", helper:"Помощник", none:"Роль не назначена"};
    let chips = mem.map(fid=>{
      const r = roleOf(d,fid);
      const cls = r==="owner"?"owner":r==="claimant"?"claimant":r==="helper"?"":(conf?"member":"hyp");
      if(ro) return `<span class="chip static ${cls}" title="${rTitle[r]}">${esc(fnName(fid))}</span>`;
      return `<span class="chip ${cls}"><button class="cn" data-menu="${fid}" data-code="${st.code}" title="${rTitle[r]}${conf||r!=="none"?"":", гипотеза из свода"}. Нажмите, чтобы назначить роль">${esc(fnName(fid))}</button><button class="x" data-rm="${fid}" data-code="${st.code}" aria-label="Убрать ${esc(fnName(fid))} с шага" title="Убрать с шага">×</button></span>`;
    }).join("");
    if(!ro) chips += `<span class="addwrap" data-addwrap="${st.code}"><button class="addfn" data-add="${st.code}">+ Функция</button></span>`;
    if(!conf) chips += `<span class="comp-note">${mem.length?"Состав из свода, гипотеза":"Функций нет"}${mem.length&&!ro?`<button data-confirm="${st.code}">Состав верный</button>`:""}</span>`;
    chips += kpiLine(d);
    const dim = hlFn && !mem.includes(hlFn) ? " dim":"";
    html += `<li><div class="step${dim}" data-step="${st.code}" tabindex="0" role="button" aria-label="${st.disp} ${esc(st.name)}">
      <span class="dot"><b>${i+1}</b></span>
      <span><span class="t">${esc(st.name)}</span>${tbOriginTag(st.code)}<br><span class="r ct">${esc(st.content)}</span><br><span class="r">Результат: <b style="color:var(--ink);font-weight:500">${esc(st.result)}</b></span>
        ${st.conf.length?`<div class="flag">Точка накала из свода: №${st.conf.join(", №")}</div>`:""}${st.gap?`<div class="flag">${esc(st.gap)}</div>`:""}</span>
      <span class="roles">${chips}</span>
      <span class="st"><span class="badge ${stt}">${STATUS_TXT[stt]}</span></span>
    </div></li>`;
  });
  html += `</ol>${cardHistory(s.id)}`;
  const slog = (streamDocs[s.id]&&streamDocs[s.id].log)||[];
  if(slog.length) html += `<div class="aside-box"><h3>Изменения шагов потока</h3><ul class="hist">${slog.map(x=>`<li>${esc(x.t)}: ${esc(x.text)}</li>`).join("")}</ul></div>`;
  if(editMode) html += `<div class="aside-box">
    ${streamDocs[s.id]?`<div style="margin-top:12px">${confirmDel==="__reset"?`<span style="font-size:14px">Вернуть все шаги к отраслевой модели? Роли на удалённых шагах сохранятся и вернутся вместе с ними.</span> <button class="btn warn" data-reset-yes="${s.id}">Да, вернуть</button> <button class="btn" data-del-no>Отмена</button>`:`<button class="btn" data-reset="${s.id}">Вернуть отраслевую модель</button>`}</div>`:""}</div>`;
  if(s.id==="VS5" && VS5ROLES.length){
    html += `<div class="aside-box"><h3>${esc(tr(mapCaptions.partnersTitle||""))}</h3><table class="plain"><tbody>${VS5ROLES.map(r=>`<tr><td style="width:160px;font-weight:600">${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join("")}</tbody></table></div>`;
  }
  if(s.id==="VS4"){
    html += `<div class="aside-box"><h3>Четыре исхода VS4</h3><p class="muted" style="margin:0;font-size:14px">Повторная покупка, изменение решения, завершение программы или эскалация (жалоба, нежелательное событие, возврат, проблема качества). Каждый исход возвращается в систему через обратные связи на карте.</p></div>`;
  }
  $("#streamBody").innerHTML = html;
  const hs = $("#hlSel"); if(hs) hs.onchange = e=>{ hlFn = e.target.value; renderStream(); };
  if(editMode) bindEditSteps(s);
  paintComments();   // кнопки и метки комментариев на шагах (иначе пропадают при выборе другого потока)
}

// TO_BE: откуда шаг — новый (в AS_IS не было) или объединение нескольких шагов AS_IS. Полные метки — во вкладке «Мост»
function tbOriginTag(code){
  if(!isTB() || !ORIGINS[code]) return "";
  const o = ORIGINS[code];
  if(!o.length) return ` <span class="mk new" title="В AS_IS такого шага не было">Новый в TO_BE</span>`;
  if(o.length > 1) return ` <span class="mk merged" title="Объединены шаги AS_IS: ${esc(o.join(", "))}">Объединён из ${o.length}</span>`;
  if(o[0] !== code) return ` <span class="mk split" title="Выделен из шага AS_IS ${esc(o[0])}">Из шага ${esc(o[0])}</span>`;
  return "";
}
/* ---------------- EDIT STEPS ---------------- */
function formHtml(s, mode, pos, st){
  const v = st || {name:"",content:"",result:""};
  let tpl = "";
  if(mode==="add"){
    const present = new Set(s.steps.map(x=>x.code));
    const removed = DEFAULTS[s.id].filter(x=>!present.has(x.id));
    const others = STREAMS.filter(o=>o.id!==s.id);
    tpl = `<div class="field"><label for="sf-tpl">Шаблон</label><select id="sf-tpl"><option value="">Пустой шаг</option>
      ${removed.length?`<optgroup label="Удалённые шаги этого потока (вернутся с ролями)">${removed.map(x=>`<option value="R|${x.id}">${esc(x.name)}</option>`).join("")}</optgroup>`:""}
      ${others.map(o=>`<optgroup label="Скопировать из ${o.id}. ${esc(o.name)}">${o.steps.map(x=>`<option value="C|${x.code}">${x.disp} ${esc(x.name)}</option>`).join("")}</optgroup>`).join("")}
    </select></div>`;
  }
  return `<li><div class="stepform" data-sf="${mode}" data-pos="${pos}" data-id="${st?st.code:""}">
    <h4>${mode==="add"?`Новый шаг на позиции ${pos+1}`:`Изменить шаг ${st.disp}`}</h4>
    ${tpl}
    <div class="field"><label for="sf-name">Название шага <small>глагол + объект, например «Проверить заказ»</small></label><input id="sf-name" value="${esc(v.name)}" maxlength="90"></div>
    <div class="field"><label for="sf-content">Что происходит на шаге <small>ключевые действия через запятую</small></label><textarea id="sf-content" maxlength="400">${esc(v.content)}</textarea></div>
    <div class="field"><label for="sf-result">Результат шага <small>что получает следующий шаг, например «Валидированный заказ»</small></label><input id="sf-result" value="${esc(v.result)}" maxlength="140"></div>
    <div class="acts"><button class="btn primary" data-sf-save>${mode==="add"?"Добавить шаг":"Сохранить"}</button><button class="btn" data-sf-cancel>Отмена</button></div>
  </div></li>`;
}
function renderEditSteps(s){
  let out = "";
  const ins = pos=>`<li class="ins"><button data-ins="${pos}">+ Вставить шаг${pos===0?" в начало":pos===s.steps.length?" в конец":" сюда"}</button></li>`;
  if(stepForm && stepForm.mode==="add" && stepForm.pos===0) out += formHtml(s,"add",0); else out += ins(0);
  s.steps.forEach((st,i)=>{
    if(stepForm && stepForm.mode==="edit" && stepForm.id===st.code){ out += formHtml(s,"edit",i,st); }
    else {
      const nFn = memberList(st.code).length;
      const del = confirmDel===st.code;
      out += `<li><div class="erow" draggable="true" data-eid="${st.code}">
        <span class="handle" title="Перетащить" aria-hidden="true">⋮⋮</span>
        <span class="num">${i+1}</span>
        <span><span class="t">${esc(st.name)}</span>${st.custom?`<span class="tag">добавлен командой</span>`:""}${tbOriginTag(st.code)}<br><span class="r ct">${esc(st.content)}</span><br><span class="r">Результат: <b style="color:var(--ink);font-weight:500">${esc(st.result)}</b></span><br><span class="r">Функций на шаге: ${nFn}</span></span>
        <span class="eacts">${del?`<span style="font-size:13px;align-self:center">Удалить шаг?</span><button class="btn warn" data-del-yes="${st.code}">Удалить</button><button class="btn" data-del-no>Отмена</button>`:
          `<button class="btn" data-mv="-1" data-mid="${st.code}" ${i===0?"disabled":""} aria-label="Выше">↑</button><button class="btn" data-mv="1" data-mid="${st.code}" ${i===s.steps.length-1?"disabled":""} aria-label="Ниже">↓</button><button class="btn" data-edit="${st.code}">Изменить</button>${isTB() ? `<button class="btn" data-tb-split="${st.code}" title="Разделить шаг на два: оба помнят шаг AS_IS">Разделить</button>${i<s.steps.length-1 ? `<button class="btn" data-tb-merge="${st.code}" data-tb-with="${s.steps[i+1].code}" title="Объединить со следующим шагом: связь с обоими шагами AS_IS сохранится">Объединить со следующим</button>` : ""}` : ""}<button class="btn" data-del="${st.code}">Удалить</button>`}</span>
      </div></li>`;
    }
    const pos = i+1;
    if(stepForm && stepForm.mode==="add" && stepForm.pos===pos) out += formHtml(s,"add",pos); else out += ins(pos);
  });
  return out;
}
function bindEditSteps(s){
  const root = $("#streamBody");
  const sf = root.querySelector(".stepform");
  if(sf){
    const nm = $("#sf-name"); setTimeout(()=>{ if(document.activeElement===document.body || !sf.contains(document.activeElement)) (($("#sf-tpl"))||nm).focus(); }, 30);
    const tpl = $("#sf-tpl");
    if(tpl) tpl.onchange = ()=>{ const [k,id] = tpl.value.split("|"); const src = k==="R" ? DEFMAP[id] : STEPMAP[id];
      if(src){ $("#sf-name").value = src.name; $("#sf-content").value = src.content; $("#sf-result").value = src.result; } };
    sf.querySelector("[data-sf-cancel]").onclick = ()=>{ stepForm=null; renderStream(); };
    sf.querySelector("[data-sf-save]").onclick = ()=>{
      const name = $("#sf-name").value.trim(), content = $("#sf-content").value.trim(), result = $("#sf-result").value.trim();
      if(!name){ toast("Укажите название шага"); $("#sf-name").focus(); return; }
      if(sf.dataset.sf==="add"){
        const t = tpl ? tpl.value.split("|") : [""];
        const presentIds = new Set(s.steps.map(x=>x.code));
        const id = (t[0]==="R" && !presentIds.has(t[1])) ? t[1] : `${s.id}.n${Date.now().toString(36)}`;
        const pos = +sf.dataset.pos;
        stepForm = null;
        mutateSteps(s.id, arr=>{ arr.splice(pos,0,{id,name,content,result}); }, `Добавлен шаг «${name}» на позицию ${pos+1}`);
      } else {
        const id = sf.dataset.id; const old = STEPMAP[id];
        stepForm = null;
        const changes = [];
        if(old.name!==name) changes.push(`название «${old.name}» → «${name}»`);
        if(old.content!==content) changes.push("содержание");
        if(old.result!==result) changes.push("результат");
        if(!changes.length){ renderStream(); return; }
        mutateSteps(s.id, arr=>{ const x = arr.find(a=>a.id===id); if(x){ x.name=name; x.content=content; x.result=result; } }, `Шаг ${old.disp}: изменено ${changes.join(", ")}`);
      }
    };
    sf.addEventListener("keydown", e=>{ if(e.key==="Enter" && e.target.tagName==="INPUT"){ e.preventDefault(); sf.querySelector("[data-sf-save]").click(); } });
  }
  // drag and drop
  root.querySelectorAll(".erow[draggable]").forEach(row=>{
    row.addEventListener("dragstart", e=>{ dragId = row.dataset.eid; row.classList.add("dragging"); e.dataTransfer.effectAllowed="move"; try{ e.dataTransfer.setData("text/plain", dragId); }catch(_){} });
    row.addEventListener("dragend", ()=>{ dragId=null; root.querySelectorAll(".erow").forEach(r=>r.classList.remove("dragging","over-top","over-bot")); });
    row.addEventListener("dragover", e=>{ if(!dragId || dragId===row.dataset.eid) return; e.preventDefault(); const r=row.getBoundingClientRect(); const top = e.clientY < r.top + r.height/2; row.classList.toggle("over-top",top); row.classList.toggle("over-bot",!top); });
    row.addEventListener("dragleave", ()=>row.classList.remove("over-top","over-bot"));
    row.addEventListener("drop", e=>{ e.preventDefault(); if(!dragId) return; const r=row.getBoundingClientRect(); const top = e.clientY < r.top + r.height/2; moveStep(s.id, dragId, row.dataset.eid, top); });
  });
}
function moveStep(sid, id, targetId, before){
  const s = SMAP[sid]; const from = s.steps.findIndex(x=>x.code===id); if(from<0 || id===targetId) return;
  const name = s.steps[from].name;
  mutateSteps(sid, arr=>{ const i = arr.findIndex(a=>a.id===id); const [it] = arr.splice(i,1); let t = arr.findIndex(a=>a.id===targetId); if(!before) t+=1; arr.splice(t,0,it); }, null);
  const to = SMAP[sid].steps.findIndex(x=>x.code===id);
  if(to!==from) logStreamOnly(sid, `Шаг «${name}» перемещён с позиции ${from+1} на ${to+1}`);
}
function saveStreamName(sid, name, short){
  if(!canEdit(sid)){ denyEdit(sid); return; }
  const s = SMAP[sid]; name = (name||"").trim().replace(/\s+/g," "); short = (short||"").trim().replace(/\s+/g," ");
  if(!name){ toast("Укажите название потока"); return; }
  const changes = [];
  if(name !== s.name) changes.push(`Название потока: «${s.name}» → «${name}»`);
  if(short && short !== s.short) changes.push(`Короткое название: «${s.short}» → «${short}»`);
  nameEdit = false;
  if(!changes.length){ renderStream(); return; }
  s.name = name; if(short) s.short = short;
  const d = streamDocs[sid] = streamDocs[sid] || {steps: DEFAULTS[sid].map(x=>({id:x.id,name:x.name,content:x.content,result:x.result})), log:[]};
  d.log = changes.map(text=>({t:stamp(), text})).concat(d.log||[]).slice(0,40);
  renderAll(); toast("Название потока сохранено");
  if(!sb){ saveLocal(); return; }
  const log = JSON.parse(JSON.stringify(d.log));
  const STR = streamTbl();
  const reality = realNow();
  enqueue("название потока", {p_reality:reality, p_stream:sid, p_operation:"rename", p_data:{name:s.name, short_name:s.short}});
}
function logStreamOnly(sid, text){ const d = streamDocs[sid]; d.log = [{t:stamp(), text}].concat(d.log||[]).slice(0,40); saveStream(sid); if(curView()==="stream") renderStream(); }
function shiftStep(sid, id, dir){
  const s = SMAP[sid]; const i = s.steps.findIndex(x=>x.code===id); const j = i+dir; if(j<0||j>=s.steps.length) return;
  moveStep(sid, id, s.steps[j].code, dir<0);
  setTimeout(()=>{ const b = document.querySelector(`[data-mv="${dir}"][data-mid="${CSS.escape(id)}"]`) || document.querySelector(`[data-mid="${CSS.escape(id)}"]`); b && b.focus(); }, 0);
}

/* ---------------- DRAWER ---------------- */
function openDrawer(code){ if(openStep !== code) logEv("step_open", {step:code}); openStep = code; renderDrawer(); $("#drawer").classList.add("on"); $("#scrim").classList.add("on"); $("#drawer").setAttribute("aria-hidden","false"); setTimeout(()=>{ const c=$("#drawer .close"); c&&c.focus(); },50); }
function closeDrawer(){ openStep = null; $("#drawer").classList.remove("on"); $("#scrim").classList.remove("on"); $("#drawer").setAttribute("aria-hidden","true"); }
function mutate(code, fn, log){
  const sidM = STEPMAP[code] && STEPMAP[code].stream.id;
  if(!canEdit(sidM)){ denyEdit(sidM); renderAll(); return; }
  const d = JSON.parse(JSON.stringify(getDoc(code)));
  if(!Array.isArray(d.members)) d.members = memberList(code, d);
  delete d.cand;
  fn(d);
  if(log){ d.history = [{t:stamp(), text:log}].concat(d.history||[]).slice(0,40); }
  roles[code] = d; saveDoc(code); renderAll();
}
function setRole(code, fid, r){
  const d0 = getDoc(code); const prev = d0.fns[fid]||"none"; if(prev===r) return;
  mutate(code, d=>{
    if(r==="owner"){
      const cur = ownerOf(d);
      const cl = byRole(d,"claimant");
      if(cur && cur!==fid) d.fns[cur]="helper";
      cl.forEach(x=>{ if(x!==fid) d.fns[x]="helper"; });
      if(d.successor===fid) d.successor = cur||"";
    }
    if(r==="none") delete d.fns[fid]; else d.fns[fid]=r;
    if(!d.members.includes(fid)) d.members.push(fid);
    if(r!=="helper" && d.successor===fid) d.successor="";
  }, r==="owner" ? `Владелец: ${fnName(fid)}${byRole(d0,"claimant").length?" (спор решён)":""}` : r==="claimant" ? `${fnName(fid)} претендует на владение` : r==="helper" ? `${fnName(fid)}: помощник` : `${fnName(fid)}: роль снята`);
}
function addMember(code, fid){
  if(!fid) return;
  mutate(code, d=>{ if(!d.members.includes(fid)) d.members.push(fid); }, `${fnName(fid)} добавлена на шаг`);
}
function removeMember(code, fid){
  const wasOwner = ownerOf(getDoc(code))===fid;
  mutate(code, d=>{ d.members = d.members.filter(x=>x!==fid); delete d.fns[fid]; if(d.successor===fid) d.successor=""; }, `${fnName(fid)} убрана с шага${wasOwner?" (была владельцем)":""}`);
}
function confirmMembers(code){ mutate(code, d=>{}, "Состав функций подтверждён"); }
function renderDrawer(fromSync){
  const st = STEPMAP[openStep]; if(!st) return;
  const dr = $("#drawer");
  const active = document.activeElement;
  if(fromSync && dr.contains(active) && (active.tagName==="INPUT"||active.tagName==="TEXTAREA")) return; // don't clobber typing
  const d = getDoc(openStep); const s = st.stream; const stt = status(openStep);
  const ro = !canEdit(s.id); const dis = ro ? " disabled" : "";
  const o = ownerOf(d); const cl = byRole(d,"claimant"); const helpers = byRole(d,"helper");
  const rows = memberList(openStep, d); const conf = isConfirmed(openStep);
  const others = allFns().filter(f=>!rows.includes(f.id));
  const seg = fid=>{ const r = d.fns[fid]||"none"; return `<span class="rseg" role="group" aria-label="Роль">${[["none","Без роли"],["helper","Помощник"],["claimant","Претендент"],["owner","Владелец"]].map(([k,t])=>`<button data-r="${k}" data-fid="${fid}" aria-pressed="${r===k}">${t}</button>`).join("")}</span>`; };
  let disp = "";
  if(stt==="dispute"){
    const parties = (o?[o]:[]).concat(cl);
    disp = `<div class="d-sec dispute-box"><b>Спор за владение шагом.</b> Претендуют: ${parties.map(x=>esc(fnName(x))).join(", ")}. Назначьте владельца, остальные станут помощниками. Если решение временное, закрепите роль с метрикой и сроком ниже.
      ${ro?"":`<div class="actions">${parties.map(x=>`<button class="btn warn" data-resolve="${x}">Владелец: ${esc(fnName(x))}</button>`).join("")}</div>`}</div>`;
  }
  dr.innerHTML = `<div class="d-head" style="--c:${s.c}">
      <button class="close" aria-label="Закрыть">×</button>
      <span class="code">${sIcon(s.id, 20)} ${st.disp}, ${esc(s.name)}</span>
      <h3>${esc(st.name)}</h3>
      ${canCorrect(s.id) ? `<button class="btn" type="button" data-frozen-step="${esc(st.code)}">${esc(tr("Исправить замороженный AS IS"))}</button>` : ""}
      <span class="badge ${stt}">${STATUS_TXT[stt]}</span>${cmtStepCount(st.code)?` <span class="cbadge" title="Новые комментарии к шагу">${CMT_ICON}${cmtStepCount(st.code)}</span>`:""}
      ${canComment(curView()==="chain" ? "chain" : "stream")?`<div style="margin-top:10px"><button class="btn d-cmt" type="button" data-cmt-step="${st.code}">${CMT_ICON}Комментировать шаг</button></div>`:""}
    </div>
    <div class="d-body">
      <div class="d-sec"><p class="ct">${esc(st.content)}</p><p class="muted">Результат шага: <b style="color:var(--ink)">${esc(st.result)}</b></p></div>
      ${disp}
      ${window.brDrawerExtra ? window.brDrawerExtra(st) : ""}
      ${drawerComments(st)}
      <div class="d-sec"><h4>Роли функций на шаге</h4>
        <p class="faint" style="font-size:13px">${ro?(s.origin?`Просмотр. Поток из предложения v0.4: роли на этом шаге назначает администратор.`:`Просмотр. Роли на этом шаге назначает интегратор команды ${esc(s.team)}.`):"Один владелец отвечает за результат шага. Помощники дают ресурс и экспертизу. Претендент заявляет право на владение, и это фиксируется как спор. Лишнюю функцию уберите крестиком, недостающую добавьте из списка."} <button class="help-link" data-guide>Памятка по ролям</button></p>
        ${rows.length?"":`<p class="faint" style="font-size:13px">На шаге нет функций. Добавьте их ниже.</p>`}
        ${ro ? rows.map(fid=>{ const r=roleOf(d,fid); return `<div class="rolerow"><span class="nm">${esc(fnName(fid))}</span><span class="chip static ${r==="owner"?"owner":r==="claimant"?"claimant":r==="helper"?"":(conf?"member":"hyp")}">${({owner:"Владелец",claimant:"Претендент",helper:"Помощник",none:conf?"Без роли":"Гипотеза"})[r]}</span></div>`; }).join("")
          : rows.map(fid=>`<div class="rolerow"><span class="nm">${esc(fnName(fid))}${!conf&&roleOf(d,fid)==="none"?"<small>гипотеза из свода</small>":""}</span><span style="display:inline-flex;gap:6px;align-items:center">${seg(fid)}<button class="btn" data-drm="${fid}" aria-label="Убрать с шага" title="Убрать с шага" style="padding:4px 9px">×</button></span></div>`).join("")}
        <div class="addrow" ${ro?"hidden":""}><select id="addFnSel" aria-label="Добавить функцию"><option value="">Добавить другую функцию на шаг…</option>${others.map(f=>`<option value="${f.id}">${esc(f.name)}</option>`).join("")}</select></div>
      </div>
      <div class="d-sec"><h4>Закрепление роли на время</h4>
        <p class="faint" style="font-size:13px">Роль владельца закрепляется до даты пересмотра. Если метрика не выполнена, владение переходит к сменщику, а текущий владелец становится помощником.</p>
        <div class="field"><label for="f-metric">Метрика владельца</label><input id="f-metric"${dis} value="${esc(d.metric)}" placeholder="${esc(s.kpi[0])}"></div>
        <div class="two-f">
          <div class="field"><label for="f-target">Целевое значение</label><input id="f-target"${dis} value="${esc(d.target)}" placeholder="например, 95%"></div>
          <div class="field"><label for="f-until">Закреплено до</label><input id="f-until" type="date"${dis} value="${esc(d.until)}"></div>
        </div>
        <div class="field"><label for="f-succ">Сменщик (из помощников)</label><select id="f-succ"${dis}><option value="">Не выбран</option>${helpers.map(x=>`<option value="${x}" ${d.successor===x?"selected":""}>${esc(fnName(x))}</option>`).join("")}</select></div>
        <div class="field"><label for="f-rule">Условие смены ролей</label><input id="f-rule"${dis} value="${esc(d.rule)}" placeholder="например, два месяца подряд ниже цели"></div>
        <button class="btn primary" id="swapBtn" ${o&&d.successor&&!ro?"":"disabled"} ${ro?"hidden":""}>Метрика не выполнена: передать владение сменщику</button>
      </div>
      ${st.conf.length||st.gap?`<div class="d-sec"><h4>Что известно из свода анкет</h4>${st.conf.map(n=>`<div class="conf"><b>№${n}.</b> ${esc(CONFLICTS[n]||"")}</div>`).join("")}${st.gap?`<div class="conf">${esc(st.gap)}</div>`:""}</div>`:""}
      <div class="d-sec"><h4>Заметка для реестра «на дорешение»</h4><div class="field"><textarea id="f-note"${dis} placeholder="Аргументы сторон, договорённости, кто эскалирует">${esc(d.note)}</textarea></div></div>
      <div class="d-sec"><h4>История</h4>${(d.history||[]).length?`<ul class="hist">${d.history.map(h=>`<li>${esc(h.t)}: ${esc(h.text)}</li>`).join("")}</ul>`:""}${cardHistory(s.id,st.code)}</div>
    </div>`;
  dr.querySelector(".close").onclick = closeDrawer;
  dr.querySelectorAll(".rseg button").forEach(b=>b.onclick=()=>setRole(openStep,b.dataset.fid,b.dataset.r));
  dr.querySelectorAll("[data-resolve]").forEach(b=>b.onclick=()=>setRole(openStep,b.dataset.resolve,"owner"));
  $("#addFnSel").onchange = e=>addMember(openStep, e.target.value);
  dr.querySelectorAll("[data-drm]").forEach(b=>b.onclick=()=>removeMember(openStep,b.dataset.drm));
  const bindField = (id,key,label)=>{ const el=$("#"+id); el.onchange = ()=>{ const val = el.value; if((getDoc(openStep)[key]||"")===val) return; mutate(openStep, d=>{ d[key]=val; }, key==="note"?null:`${label}: ${key==="successor"?(val?fnName(val):"не выбран"):(val||"очищено")}`); }; };
  bindField("f-metric","metric","Метрика"); bindField("f-target","target","Цель"); bindField("f-until","until","Закреплено до");
  bindField("f-succ","successor","Сменщик"); bindField("f-rule","rule","Условие смены"); bindField("f-note","note","Заметка");
  $("#swapBtn").onclick = ()=>{
    const d0 = getDoc(openStep); const cur = ownerOf(d0), nx = d0.successor; if(!cur||!nx) return;
    mutate(openStep, d=>{ d.fns[cur]="helper"; d.fns[nx]="owner"; d.successor=cur; d.until=""; }, `Смена ролей по метрике: владелец ${fnName(nx)}, сменщик ${fnName(cur)}`);
    toast("Роли поменялись. Задайте новую дату пересмотра.");
  };
}

/* ---------------- MAP ---------------- */
const NODES = {
  VS1:{x:40,y:110,w:290,h:150}, VS5:{x:350,y:110,w:290,h:150}, VS7:{x:660,y:110,w:290,h:150},
  GATE:{x:170,y:320,w:660,h:70},
  VS2C:{x:40,y:430,w:910,h:124},
  VS3:{x:40,y:594,w:910,h:112},
  VS4:{x:40,y:746,w:445,h:124}, VS6:{x:505,y:746,w:445,h:124},
  FB:{x:250,y:910,w:500,h:44}
};
const TARGETS = ["VS1","VS2C","VS3","VS4","VS5","VS6","VS7","X_q","X_sc","X_comp"];
const TLABEL = {X_q:"targetQuality", X_sc:"targetSupply", X_comp:"targetOther"};
const tLabel = id=>mapCaptions[TLABEL[id]] || (SMAP[id] ? SMAP[id].code : "");
TARGETS.forEach((id,i)=>{ NODES["T_"+id] = {x:26+i*87, y:994, w:80, h:40}; });
function wrapText(t, max){ const out = []; let cur = ""; String(t).split(" ").forEach(w=>{ if(cur && (cur+" "+w).length > max){ out.push(cur); cur = w; } else cur = cur ? cur+" "+w : w; }); if(cur) out.push(cur); return out; }
function ctr(id){ const n=NODES[id]; return [n.x+n.w/2, n.y+n.h/2]; }
function renderMap(){
  const svg = $("#mapSvg");
  const cs = getComputedStyle(document.documentElement);
  const v = n=>cs.getPropertyValue(n).trim();
  const ink=v("--ink"), muted=v("--muted"), faint=v("--faint"), line=v("--line"), surf2=v("--surface-2"), surf=v("--surface");
  const col = id=>v("--"+id.toLowerCase());
  const arrow = (x1,y1,x2,y2)=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${muted}" stroke-width="2" marker-end="url(#ah)"/>`;
  const node = id=>{
    const n=NODES[id], s=SMAP[id], k=streamStats(s);
    const cellW = Math.min((n.w-(n.w>600?190:230))/s.steps.length, 40);
    const wide = n.w > 600, fs = wide ? 21 : n.w > 400 ? 19 : 18;
    const title = wrapText(`${s.code}. ${tr(s.name)}`, Math.floor((n.w-60)/(fs*0.53)));
    const flow = wrapText(tr(mapFlows[id]||""), Math.floor((n.w-60)/7.4));
    let ty = n.y+36;
    const tl = title.map((ln,i)=>{ const y = ty + i*(fs+4); const m = i===0 ? ln.match(/^(\S+\.)\s(.*)$/) : null;
      return `<text x="${n.x+26}" y="${y}" font-size="${fs}" fill="${ink}" data-notr>${m?`<tspan font-weight="700" fill="${col(id)}">${esc(m[1])}</tspan> <tspan font-weight="300">${esc(m[2])}</tspan>`:`<tspan font-weight="300">${esc(ln)}</tspan>`}</text>`; }).join("");
    ty += title.length*(fs+4) + 2;
    const fl = flow.map((ln,i)=>`<text x="${n.x+26}" y="${ty + i*19}" font-size="${wide?16:14}" fill="${muted}" data-notr>${esc(ln)}</text>`).join("");
    return `<g class="node" data-node="${id}" tabindex="0" role="button" aria-label="${s.code} ${esc(s.name)}">
      <rect class="box" x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="12" fill="${surf}" stroke="${col(id)}" stroke-width="2"/>
      <rect x="${n.x}" y="${n.y}" width="8" height="${n.h}" rx="4" fill="${col(id)}"/>
      ${tl}${fl}
      ${k.st.map((x,i)=>`<rect x="${n.x+26+i*cellW}" y="${n.y+n.h-30}" width="${Math.max(cellW-4,2)}" height="8" rx="2" fill="${x==="dispute"?v("--coral"):x==="fixed"?v("--ok"):x==="assigned"?v("--ice"):line}"><title>${s.steps[i].disp} ${esc(s.steps[i].name)}</title></rect>`).join("")}
      <g><rect x="${n.x+26}" y="${n.y-13}" width="${tr(s.team).length*8.6+26}" height="26" rx="7" fill="${col(id)}"/><text x="${n.x+39}" y="${n.y+5}" font-size="14" font-weight="500" fill="${v("--on-c")}">${esc(s.team)}</text></g>
      <text x="${n.x+n.w-24}" y="${n.y+n.h-22}" text-anchor="end" font-size="13" fill="${faint}">владельцы ${k.owners}/${s.steps.length}${k.disputes?`, споры ${k.disputes}`:""}</text>
      <g class="seqbadge" data-badge="${id}"></g>
    </g>`;
  };
  let h = `<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${muted}"/></marker>
    <marker id="ahc" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${v("--coral")}"/></marker></defs>`;
  // top: three streams that create readiness
  h += `<text x="500" y="34" text-anchor="middle" font-size="16" font-weight="600" fill="${ink}" letter-spacing=".5">${esc(tr(mapCaptions.mapTop||""))}</text>`;
  h += `<line x1="500" y1="46" x2="500" y2="72" stroke="${muted}" stroke-width="2"/><line x1="185" y1="72" x2="805" y2="72" stroke="${muted}" stroke-width="2"/>`;
  h += arrow(185,72,185,106) + arrow(495,72,495,106) + arrow(805,72,805,106);
  // bracket to gate
  h += `<path d="M 185 260 V 288 H 805 V 260" fill="none" stroke="${muted}" stroke-width="2"/>` + arrow(500,288,500,316);
  // gate
  const G = NODES.GATE;
  h += `<g class="node" data-node="GATE" tabindex="0" role="button" aria-label="Коммерческая готовность"><rect class="box" x="${G.x}" y="${G.y}" width="${G.w}" height="${G.h}" rx="10" fill="${surf2}" stroke="${ink}" stroke-width="1.5" stroke-dasharray="6 4"/>
    <text x="500" y="${G.y+30}" text-anchor="middle" font-size="17" font-weight="700" fill="${ink}" letter-spacing=".5">Коммерческая готовность</text>
    <text x="500" y="${G.y+55}" text-anchor="middle" font-size="15" fill="${muted}">${esc(tr(mapCaptions.gateLine||""))}</text><g class="seqbadge" data-badge="GATE"></g></g>`;
  // gate → demand (VS2) → VS3 → VS4 / VS6
  const L = 262, Rr = 727;
  h += arrow(500,G.y+G.h+2,500,426);
  h += arrow(500,556,500,590);
  h += arrow(L,708,L,742) + arrow(Rr,708,Rr,742);
  h += `<text x="${L-10}" y="730" text-anchor="end" font-size="12" fill="${faint}">${esc(tr(mapCaptions.leftLane||""))}</text><text x="${Rr+10}" y="730" text-anchor="start" font-size="12" fill="${faint}">${esc(tr(mapCaptions.rightLane||""))}</text>`;
  // repeat & feedback
  const F=NODES.FB;
  h += `<path d="M ${L} 872 V 888 H ${Rr} V 872" fill="none" stroke="${muted}" stroke-width="2"/>` + arrow(500,888,500,F.y-4);
  h += `<rect x="${F.x}" y="${F.y}" width="${F.w}" height="${F.h}" rx="22" fill="${surf2}" stroke="${line}"/><text x="500" y="${F.y+28}" text-anchor="middle" font-size="16" font-weight="600" fill="${ink}" letter-spacing=".5">${esc(tr(mapCaptions.feedbackTitle||""))}</text>`;
  h += arrow(500,F.y+F.h+2,500,990);
  // targets row
  TARGETS.forEach((id,i)=>{
    const n=NODES["T_"+id], isVS=!id.startsWith("X_"), c=isVS?col(id):muted;
    h += `<g class="xc${isVS?" tnode":""}" data-x="T_${id}" ${isVS?`data-go="${id}" role="button" tabindex="0" style="cursor:pointer"`:""}><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="8" fill="${isVS?surf:surf2}" stroke="${c}" stroke-width="${isVS?2:1}" ${isVS?"":'stroke-dasharray="4 3"'}/><text x="${n.x+n.w/2}" y="${n.y+25}" text-anchor="middle" font-size="${isVS?14:11}" font-weight="${isVS?700:400}" fill="${isVS?c:ink}">${esc(tLabel(id))}</text></g>`;
  });
  h += `<line x1="40" y1="1048" x2="960" y2="1048" stroke="${line}"/><text x="500" y="1068" text-anchor="middle" font-size="13" fill="${faint}">${esc(tr(mapCaptions.mapFooter||""))}</text>`;
  // run-mode loop to VS2
  h += `<g id="loopRun" opacity="0"><path d="M ${F.x} ${F.y+22} H 30 Q 18 ${F.y+22} 18 ${F.y+10} V 504 Q 18 492 30 492 H 36" fill="none" stroke="${col("vs2c")}" stroke-width="2.5" marker-end="url(#ahc)"/><text x="12" y="700" font-size="13" fill="${col("vs2c")}" transform="rotate(-90 12 700)" text-anchor="middle">повторный VS2</text></g>`;
  h += `<g id="fbLayer"></g>`;
  h += STREAMS.filter(stream=>Object.hasOwn(NODES, stream.id)).map(stream=>node(stream.id)).join("");
  svg.innerHTML = h;
  const bindGo = (el,id)=>{ const go=()=>{ if(id==="GATE"){ toggleGate(true); return; } if (!SMAP[id]) return; currentStream=id; hlFn=""; setView("stream"); }; el.onclick=go; el.onkeydown=e=>{ if(e.key==="Enter"||e.key===" "){ e.preventDefault(); go(); } }; };
  svg.querySelectorAll(".node").forEach(g=>bindGo(g,g.dataset.node));
  svg.querySelectorAll("[data-go]").forEach(g=>bindGo(g,g.dataset.go));
  applyMode();
  $("#fbList").innerHTML = FEEDBACK.map((f,i)=>`<button class="fb" data-fb="${i}"><span><b>${esc(f[0])}</b><small>из ${esc(tLabel(f[1]))}</small></span><span>${esc(f[3])}<small>в ${esc(f[2].map(tLabel).join(", "))}</small></span></button>`).join("");
  $("#fbList").querySelectorAll(".fb").forEach(b=>{
    b.onmouseenter = ()=>showFb(+b.dataset.fb); b.onfocus = ()=>showFb(+b.dataset.fb);
    b.onclick = ()=>showFb(+b.dataset.fb, true);
  });
  $("#fbList").onmouseleave = ()=>{ if(showFb.pinned==null) clearFb(); else showFb(showFb.pinned); };
  $("#vs5Roles").innerHTML = VS5ROLES.map(r=>`<tr><td style="width:110px;font-weight:600">${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join("");
  $("#gateList").innerHTML = GATE.map(g=>`<li>${esc(g)}</li>`).join("");
  renderWhy();
}
function clearFb(){ const svg=$("#mapSvg"); svg.classList.remove("focus"); svg.querySelectorAll(".hl").forEach(n=>n.classList.remove("hl")); $("#fbLayer").innerHTML=""; document.querySelectorAll(".fb.on").forEach(b=>b.classList.remove("on")); }
function showFb(i, pin){
  if(pin){ if(showFb.pinned===i){ showFb.pinned=null; clearFb(); return; } showFb.pinned=i; }
  clearFb();
  const f = FEEDBACK[i]; const svg=$("#mapSvg"); const coral = getComputedStyle(document.documentElement).getPropertyValue("--coral").trim();
  svg.classList.add("focus");
  document.querySelector(`.fb[data-fb="${i}"]`).classList.add("on");
  const src = svg.querySelector(`[data-node="${f[1]}"]`); src && src.classList.add("hl");
  const S = NODES[f[1]]; const leftSide = S.x < 100 && S.x+S.w < 600;
  const sx = leftSide ? S.x : S.x+S.w, sy = S.y+S.h/2;
  let paths = "";
  f[2].forEach((t,k)=>{
    const el = svg.querySelector(`[data-x="T_${t}"]`); el && el.classList.add("hl");
    const T = NODES["T_"+t]; const tx = T.x+T.w/2, ty = T.y-2;
    const rx = leftSide ? 22 + k*8 : 985 - k*8;
    paths += leftSide
      ? `<path d="M ${sx-2} ${sy} H ${rx+12} Q ${rx} ${sy} ${rx} ${sy+12} V ${T.y-38} Q ${rx} ${T.y-26} ${rx+12} ${T.y-26} H ${tx-10} Q ${tx} ${T.y-26} ${tx} ${T.y-16} V ${ty}" fill="none" stroke="${coral}" stroke-width="2.5" marker-end="url(#ahc)"/>`
      : `<path d="M ${sx+2} ${sy} H ${rx-12} Q ${rx} ${sy} ${rx} ${sy+12} V ${T.y-38} Q ${rx} ${T.y-26} ${rx-12} ${T.y-26} H ${tx+10} Q ${tx} ${T.y-26} ${tx} ${T.y-16} V ${ty}" fill="none" stroke="${coral}" stroke-width="2.5" marker-end="url(#ahc)"/>`;
  });
  $("#fbLayer").innerHTML = paths;
}
function toggleGate(show){ const b=$("#gateBox"); b.hidden = show===undefined ? !b.hidden : !show; if(!b.hidden) b.scrollIntoView({behavior:"smooth",block:"nearest"}); }
function applyMode(){
  document.querySelectorAll("#modeSeg button").forEach(b=>b.setAttribute("aria-pressed", b.dataset.mode===mapMode));
  const svg=$("#mapSvg"); const cs=getComputedStyle(document.documentElement); const navy=cs.getPropertyValue("--navy").trim();
  const order = mapMode==="launch" ? {VS1:"1",VS5:"2",VS7:"2",GATE:"3",VS2C:"4",VS3:"5",VS4:"6",VS6:"6"} : {VS1:"∞",VS5:"∞",VS7:"∞",VS2C:"1",VS3:"2",VS4:"3",VS6:"3"};
  svg.querySelectorAll(".seqbadge").forEach(g=>{
    const id=g.dataset.badge; const t=order[id]; if(!t){ g.innerHTML=""; return; }
    const n = NODES[id];
    g.innerHTML = `<circle cx="${n.x+n.w-24}" cy="${n.y+24}" r="15" fill="${navy}" stroke="#fff" stroke-width="1.5"/><text x="${n.x+n.w-24}" y="${n.y+29}" text-anchor="middle" font-size="14" font-weight="700" fill="#fff">${t}</text>`;
  });
  const loop = $("#loopRun"); if(loop) loop.setAttribute("opacity", mapMode==="run"?"1":"0");
  $("#seqLine").textContent = mapCaptions[mapMode==="launch" ? "sequenceLaunch" : "sequenceRun"] || "";
}


/* ---------- Почему потоков стало семь (лист на карте связей) ---------- */
let whyOpen = true;
function renderWhy(){
  const box = $("#whyBox"), btn = $("#whyBtn"); if(!box || !btn) return;
  if (!WHY) { box.hidden = true; btn.hidden = true; return; }
  btn.hidden = false;
  const L = LANG==="en" ? 1 : 0, T = k=>WHY[k][L];
  btn.textContent = whyOpen ? (L ? "Hide: why seven streams" : "Скрыть пояснение") : T("title");
  btn.setAttribute("aria-expanded", String(whyOpen)); btn.dataset.notr = "";
  box.hidden = !whyOpen;
  if(!whyOpen){ box.innerHTML = ""; return; }
  const col = id=>SMAP[id] ? SMAP[id].c : "var(--muted)";
  box.innerHTML = `<h3>${esc(T("title"))}</h3>
    <p class="why-lead">${esc(T("lead"))}</p>
    <p class="why-shift">${esc(T("shift"))}</p>
    <h4>${esc(T("reasonsTitle"))}</h4>
    <div class="why-reasons">${WHY.reasons.map((r,i)=>`<div class="why-reason" style="--c:${col(r.streams[r.streams.length-1])}">
      <div class="ft"><span>${i+1}.</span><span class="from">${esc(r.from[L])}</span><span aria-hidden="true">→</span><span class="to">${esc(r.to[L])}</span></div>
      <b>${esc(r.t[L])}</b><p>${esc(r.d[L])}</p></div>`).join("")}</div>
    <h4>${esc(T("meaningTitle"))}</h4>
    <div class="why-streams">${WHY.meanings.map(([id,obj,d])=>{ const s = SMAP[id]; if(!s) return "";
      return `<button type="button" class="why-stream" style="--c:${s.c}" data-why-go="${id}" title="${esc(T("open"))}: ${esc(s.code)}">
        <span class="code">${sIcon(s.id, 26)} ${esc(s.code)} · ${esc(LANG==="en" ? tr(s.short) : s.short)}</span>
        <span class="obj"><small>${L ? "Transforms" : "Объект преобразования"}</small>${esc(obj[L])}</span><p>${esc(d[L])}</p></button>`; }).join("")}</div>
    <p class="why-note">${esc(T("vs2note"))}</p>
    <p class="why-src">${esc(T("src"))}</p>`;
  box.querySelectorAll("[data-why-go]").forEach(b=>b.onclick = ()=>{ currentStream = b.dataset.whyGo; hlFn = ""; setView("stream"); });
}


/* ---------------- ПЕЧАТЬ ---------------- */
function fillPrintHead(){
  const en = LANG==="en", v = curView();
  const tab = document.querySelector(`.tabs [data-view="${v}"]`);
  let title = tab ? tab.textContent.trim() : "";
  if(v==="stream" && SMAP[currentStream]){ const s = SMAP[currentStream]; title += ` · ${s.code}. ${en ? tr(s.name) : s.name}`; }
  if(v==="chain" && chainStream && SMAP[chainStream]){ const s = SMAP[chainStream]; title += ` · ${s.code}`; }
  const d = new Date().toLocaleDateString(en ? "en-GB" : "ru-RU", {day:"numeric", month:"long", year:"numeric"});
  $("#printHead").innerHTML = `<b>Coral Club · ${en ? "Value streams" : "Потоки создания ценности"}</b><span>${esc(title)}</span><span>${esc(d)}</span>`;
}
async function printView(){
  if (!await authorizeExport()) return;
  if(openStep) closeDrawer();
  closeRoleMenu();
  fillPrintHead();
  setTimeout(()=>window.print(), 60);
}
window.addEventListener("beforeprint", fillPrintHead);

/* ---------------- CHAIN ---------------- */
let chainHl = "hot", chainFnId = "", chainOwner = true, chainStream = "";
function chainMatch(st){
  const stt = status(st.code);
  if(chainHl==="hot") return st.conf.length>0 || !!st.gap;
  if(chainHl==="dispute") return stt==="dispute";
  if(chainHl==="empty") return stt==="empty";
  if(chainHl==="kpi"){ const d=getDoc(st.code); return !!ownerOf(d) && !!d.metric && stt!=="dispute"; }
  if(chainHl==="nokpi"){ const d=getDoc(st.code); return !!ownerOf(d) && !d.metric; }
  if(chainHl==="custom") return st.custom;
  if(chainHl==="fn") return !!chainFnId && memberList(st.code).includes(chainFnId);
  return false;
}
function chevs(s){
  if (!s) return "";
  return `<ol class="chevs">${s.steps.map(st=>{
    const d = getDoc(st.code), o = ownerOf(d), stt = status(st.code), dark = chainMatch(st);
    const alert = dark && (chainHl==="dispute");
    const tip = `${st.disp} ${st.name}. Результат: ${st.result}${stt==="dispute"?". Спор за владение":""}`;
    return `<li class="chev${dark?" dark":""}${alert?" alert":""}" role="button" tabindex="0" data-chev="${st.code}" title="${esc(tip)}">
      <span class="n">${st.disp}</span>${esc(st.name)}${chainOwner?(o?`<br><span class="own" title="Владелец шага">${esc(fnName(o))}</span>${d.metric?`<span class="kpi-mini" title="KPI владельца">KPI: ${esc(d.metric)}${d.target?` → ${esc(d.target)}`:""}</span>`:""}`:(stt==="dispute"?`<br><span class="own none">Спор</span>`:"")):""}
      ${!dark&&stt==="dispute"?`<span class="mark" style="background:var(--coral)" aria-label="Спор"></span>`:""}</li>`;
  }).join("")}</ol>`;
}
function band(s){
  if (!s) return "";
  return `<button class="band" style="--c:${s.c}" data-band="${s.id}">${sIcon(s.id, 20)}<span class="bc">${s.code}</span> ${esc(s.name)}<span class="team" style="--c:${s.c};background:${s.c}">${esc(s.team)}</span></button>`;
}
function renderChain(){
  const sel = $("#chainHl"); sel.value = chainHl;
  const fsel = $("#chainFn");
  fsel.hidden = chainHl!=="fn";
  fsel.innerHTML = `<option value="">Выберите функцию…</option>` + allFns().map(f=>`<option value="${f.id}" ${f.id===chainFnId?"selected":""}>${esc(f.name)}</option>`).join("");
  $("#chainOwner").checked = chainOwner;
  const S = SMAP;
  const cs = $("#chainStream");
  cs.innerHTML = `<option value="">Все потоки</option>` + STREAMS.map(s=>`<option value="${s.id}" ${s.id===chainStream?"selected":""}>${s.code} · ${esc(s.team)}</option>`).join("");
  if(chainStream && SMAP[chainStream]){
    const s = SMAP[chainStream]; const k = streamStats(s);
    const cnt = s.steps.filter(chainMatch).length;
    $("#chainBody").innerHTML = `<p class="faint" id="chainCount" style="font-size:13px;margin:-10px 0 18px">Владельцы назначены на ${k.owners} из ${s.steps.length} шагов${chainHl==="none"?"":`, выделено ${cnt}`}</p>
      <div class="chain-frame chain-one"><span class="chain-tag"><b>Уровень ${s.tier}.</b> ${s.tier===1?"Создать готовность":"Реализовать ценность"}</span>${band(s)}${chevs(s)}</div>`;
    return;
  }
  const count = ALLSTEPS.filter(chainMatch).length;
  let html = `<p class="faint" id="chainCount" style="font-size:13px;margin:-10px 0 18px">${chainHl==="none"?"":`Выделено шагов: ${count} из ${ALLSTEPS.length}`}</p>`;
  const cols = (a,b,la,lb)=>`<div class="chain-cols">${[[a,la],[b,lb]].filter(([id])=>S[id]).map(([id,l])=>`<div>${l?`<p class="cycle-tag">${l}</p>`:""}${band(S[id])}${chevs(S[id])}</div>`).join("")}</div>`;
  html += `<div class="chain-frame"><span class="chain-tag"><b>Уровень 1.</b> Создать готовность</span>
    ${cols("VS1","VS5")}<div style="margin-top:18px">${band(S.VS7)}${chevs(S.VS7)}</div></div>`;
  html += `<div class="gate-band" role="button" tabindex="0" data-gate><b>Коммерческая готовность</b><span class="muted">${esc(tr(mapCaptions.gateLine||""))}</span></div>`;
  html += `<div class="chain-frame"><span class="chain-tag"><b>Уровень 2.</b> Реализовать ценность</span>
    <div><p class="cycle-tag">Спрос</p>${band(S.VS2C)}${chevs(S.VS2C)}</div><div style="margin:18px 0">${band(S.VS3)}${chevs(S.VS3)}</div>${cols("VS4","VS6","Клиентский цикл","Партнёрский цикл")}</div>`;
  html += `<div class="chain-frame"><span class="chain-tag"><b>Уровень 3.</b> Обновить систему</span>
    <div class="fb-band"><span>Повторная покупка и обратная связь возвращаются в</span>${chainBadges.map(text=>`<span class="pill">${esc(text)}</span>`).join("")}</div></div>`;
  $("#chainBody").innerHTML = html;
}

/* ---------------- FUNCTIONS ---------------- */
function fnInvolvement(fid){
  return ALLSTEPS.map(st=>{ const d=getDoc(st.code); if(!memberList(st.code,d).includes(fid)) return null;
    const r = roleOf(d,fid); if(r!=="none") return {st, r, kpi: r==="owner" && !!d.metric, d}; return {st, r: isConfirmed(st.code)?"member":"hyp", d}; }).filter(Boolean);
}
function renderFunctions(){
  const fns = allFns();
  let rows = `<thead><tr><th>Функция</th>${STREAMS.map(s=>`<th style="color:${s.c}">${s.code}</th>`).join("")}</tr></thead><tbody>`;
  let grp = "";
  fns.forEach(f=>{
    if(f.group!==grp){ grp=f.group; rows += `<tr class="grp"><td colspan="6">${esc(grp)}</td></tr>`; }
    const inv = fnInvolvement(f.id);
    rows += `<tr class="${f.id===currentFn?"sel":""}"><td class="fnname" data-fn="${f.id}">${esc(f.name)}${f.who&&f.who!==f.name?`<br><span class="faint" style="font-size:12px">${esc(f.who)}</span>`:""}</td>`;
    STREAMS.forEach(s=>{
      const x = inv.filter(i=>i.st.stream.id===s.id);
      const O=x.filter(i=>i.r==="owner").length, H=x.filter(i=>i.r==="helper").length, C=x.filter(i=>i.r==="claimant").length, Y=x.filter(i=>i.r==="hyp").length, M=x.filter(i=>i.r==="member").length;
      const K = x.filter(i=>i.kpi).length;
      let txt = [O?`В${O}`:"",H?`П${H}`:"",C?`С${C}`:"",M?`У${M}`:""].filter(Boolean).join(" ");
      let style = "", kcls = (O && K===O && !C) ? "kpi-all" : "";
      if(C) style = "background:var(--coral-soft)"; else if(O) style="background:var(--navy);color:#fff"; else if(H) style="background:var(--ice-soft)"; else if(M) style="border:1px solid var(--faint)";
      if(!txt && Y){ txt = `${Y}`; style="border:1px dashed var(--faint);color:var(--muted)"; }
      const title = O ? `Владелец на ${O} шаг.; KPI задан на ${K}` : "";
      rows += `<td class="cell" data-fn="${f.id}" data-s="${s.id}" ${title?`title="${title}"`:""}>${txt?`<span class="${kcls}" style="${style}">${txt}</span>${O&&K&&K<O?`<i class="kmark">KPI ${K}/${O}</i>`:(O&&K===O?`<i class="kmark">KPI ✓</i>`:"")}`:""}</td>`;
    });
    rows += `</tr>`;
  });
  $("#matrix").innerHTML = rows + "</tbody>";
  if(!document.getElementById("matrixLegend")) $("#matrix").insertAdjacentHTML("afterend", `<div class="matrix-legend" id="matrixLegend">
    <span><i style="background:var(--navy)"></i>Владелец, KPI не задан</span>
    <span><i style="background:var(--ok)"></i>Владелец, KPI задан на всех его шагах</span>
    <span><b style="color:var(--ok);font-weight:500">KPI 1/3</b> KPI задан на части шагов</span>
    <span><i style="background:var(--coral-soft)"></i>Есть спор</span>
    <span><i style="background:var(--ice-soft)"></i>Помощник</span>
    <span><i style="border:1px dashed var(--faint)"></i>Гипотеза из свода</span></div>`);
  $("#matrix").querySelectorAll("[data-fn]").forEach(td=>td.onclick=()=>{ currentFn = td.dataset.fn; if(td.dataset.s){ currentStream=td.dataset.s; hlFn=currentFn; setView("stream"); } else renderFunctions(); });
  $("#fnSelect").innerHTML = fns.map(f=>`<option value="${f.id}" ${f.id===currentFn?"selected":""}>${esc(f.name)}</option>`).join("");
  $("#fnSelect").onchange = e=>{ currentFn=e.target.value; renderFunctions(); };
  const inv = fnInvolvement(currentFn);
  const lbl = {owner:"Владелец",helper:"Помощник",claimant:"Претендент",hyp:"Гипотеза",member:"Без роли"};
  const cls = {owner:"owner",helper:"",claimant:"claimant",hyp:"hyp",member:"member"};
  $("#fnSteps").innerHTML = inv.length ? `<p class="muted" style="font-size:14px;margin:0 0 6px">Шагов с участием: ${inv.length}. Владелец: ${inv.filter(i=>i.r==="owner").length} (с KPI: ${inv.filter(i=>i.kpi).length}), помощник: ${inv.filter(i=>i.r==="helper").length}, спорит: ${inv.filter(i=>i.r==="claimant").length}.</p>` +
    inv.map(i=>`<div class="fn-row" data-step="${i.st.code}"><span class="code" style="color:${i.st.stream.c}">${i.st.disp}</span><span>${esc(i.st.name)}<br><span class="faint" style="font-size:12.5px">${esc(i.st.stream.name)}</span></span><span class="chip ${cls[i.r]}">${lbl[i.r]}</span>${i.r==="owner"&&i.d&&i.d.metric?`<span class="kpi-sub" style="grid-column:2">KPI: ${esc(i.d.metric)}${i.d.target?` → ${esc(i.d.target)}`:""}</span>`:""}</div>`).join("")
    : `<div class="empty-state">Функция пока не найдена ни в одном шаге. Откройте поток и добавьте её на шаг, где она создаёт результат.</div>`;
  $("#fnSteps").querySelectorAll("[data-step]").forEach(r=>r.onclick=()=>openDrawer(r.dataset.step));
}

/* ---------------- DICTIONARY ---------------- */
function fnUsage(){
  const u = {};
  ALLSTEPS.forEach(st=>{ memberList(st.code).forEach(fid=>{ u[fid] = (u[fid]||0) + 1; }); });
  return u;
}
function renderDict(){
  initFnRows();
  const rows = sortFnRows(FN_ROWS), usage = fnUsage();
  const groups = [...new Set(rows.map(x=>x.grp))];
  $("#dictGroups").innerHTML = groups.map(g=>`<option value="${esc(g)}">`).join("");
  let html = `<table class="dict"><thead><tr><th>Название</th><th>English</th><th>Группа</th><th style="text-align:center">На шагах</th><th></th></tr></thead><tbody>`;
  let grp = null;
  const active = rows.filter(x=>x.active!==false), hidden = rows.filter(x=>x.active===false);
  const row = (x, i, list)=>{
    const n = usage[x.id]||0, sib = list.filter(y=>y.grp===x.grp), k = sib.findIndex(y=>y.id===x.id);
    return `<tr class="${x.active===false?"off":""}" data-fid="${x.id}">
      <td><input data-dk="name" value="${esc(x.name)}" aria-label="Название" maxlength="90"></td>
      <td><input data-dk="name_en" value="${esc(x.name_en||"")}" aria-label="English" maxlength="90"></td>
      <td><input data-dk="grp" value="${esc(x.grp)}" list="dictGroups" aria-label="Группа" maxlength="60"></td>
      <td class="num">${n}</td>
      <td class="acts">${x.active===false ? `<button class="btn" data-dshow="${x.id}">Вернуть</button>` :
        `<button class="btn" data-dmv="-1" data-did="${x.id}" ${k<=0?"disabled":""} aria-label="Выше">↑</button> <button class="btn" data-dmv="1" data-did="${x.id}" ${k>=sib.length-1?"disabled":""} aria-label="Ниже">↓</button> <button class="btn" data-dhide="${x.id}" ${n?`disabled title="Функция стоит на ${n} шаг., сначала уберите её с шагов"`:""}>Скрыть</button>`}</td></tr>`;
  };
  active.forEach((x,i)=>{ if(x.grp!==grp){ grp = x.grp; html += `<tr class="grp"><td colspan="5">${esc(grp)}</td></tr>`; } html += row(x,i,active); });
  if(hidden.length){ html += `<tr class="grp"><td colspan="5">Скрытые функции: не предлагаются при выборе на шагах</td></tr>`; hidden.forEach((x,i)=>{ html += row(x,i,hidden); }); }
  html += `</tbody></table>`;
  $("#dictBody").innerHTML = html;
  $("#dictBody").querySelectorAll("input[data-dk]").forEach(inp=>{
    inp.onchange = ()=>{
      const fid = inp.closest("tr").dataset.fid, key = inp.dataset.dk, val = inp.value.trim(), cur = FN_ROWS.find(x=>x.id===fid);
      if(!cur || (cur[key]||"")===val) return;
      if(key!=="name_en" && !val){ toast("Поле не может быть пустым"); inp.value = cur[key]; return; }
      if(key==="name" && FN_ROWS.some(x=>x.id!==fid && x.name.trim().toLowerCase()===val.toLowerCase())){ toast("Функция с таким названием уже есть"); inp.value = cur.name; return; }
      const ch = {id:fid}; ch[key] = val;
      if(key==="grp"){ const inGrp = FN_ROWS.filter(x=>x.grp===val); if(inGrp.length) ch.sort = Math.max(...inGrp.map(x=>x.sort)) + 1; }
      saveFunctions([ch], key==="name" ? `Переименовано: «${cur.name}» → «${val}»` : "Сохранено");
    };
    inp.onkeydown = e=>{ if(e.key==="Enter"){ e.preventDefault(); inp.blur(); } };
  });
  if(!isAdmin()) $("#dictBody").querySelectorAll("input, button").forEach(x=>{ if(x.tagName==="INPUT") x.readOnly = true; else x.disabled = true; });
}
function moveFunction(fid, dir){
  const list = sortFnRows(FN_ROWS.filter(x=>x.active!==false)); const x = list.find(r=>r.id===fid); if(!x) return;
  const sib = list.filter(r=>r.grp===x.grp); const k = sib.indexOf(x), j = k + dir; if(j<0 || j>=sib.length) return;
  const y = sib[j]; let a = x.sort, b = y.sort; if(a===b){ b = a + dir; }
  saveFunctions([{id:x.id, sort:b}, {id:y.id, sort:a}]);
}

/* ---------------- REGISTER ---------------- */
function renderRegister(){
  document.querySelectorAll("#regSeg button").forEach(b=>b.setAttribute("aria-pressed", b.dataset.f===regFilter));
  let list = ALLSTEPS;
  if(regFilter==="hyp") list = list.filter(s=>s.conf.length||s.gap);
  else list = list.filter(s=>status(s.code)===regFilter);
  if(regFilter==="fixed") list = list.slice().sort((a,b)=>(getDoc(a.code).until||"").localeCompare(getDoc(b.code).until||""));
  const empty = {dispute:"Споров нет. Когда на шаге две функции отмечены претендентами, он появится здесь.", fixed:"Закреплённых ролей пока нет. Задайте на шаге метрику владельца и дату пересмотра.", empty:"У всех шагов есть владелец.", hyp:""}[regFilter];
  if(!list.length){ $("#regTable").innerHTML = `<div class="empty-state">${empty}</div>`; return; }
  const t = today();
  let h = `<table class="plain"><thead><tr><th>Шаг</th><th>Поток</th><th>Владелец</th><th>${regFilter==="dispute"?"Претенденты":"Помощники"}</th><th>Метрика и цель</th><th>До</th><th>${regFilter==="hyp"?"Из свода":"Заметка"}</th></tr></thead><tbody>`;
  list.forEach(st=>{
    const d=getDoc(st.code); const o=ownerOf(d);
    const second = regFilter==="dispute" ? byRole(d,"claimant") : byRole(d,"helper");
    const over = d.until && d.until < t;
    h += `<tr data-step="${st.code}"><td><b style="color:${st.stream.c}">${st.disp}</b> ${esc(st.name)}</td><td>${esc(st.stream.short)}</td><td>${o?esc(fnName(o)):'<span class="faint">нет</span>'}</td><td>${second.map(x=>esc(fnName(x))).join(", ")||'<span class="faint">—</span>'}</td><td>${esc(d.metric)}${d.target?` → ${esc(d.target)}`:""}</td><td class="${over?"overdue":""}">${d.until?esc(new Date(d.until).toLocaleDateString(LANG==="en"?"en-GB":"ru-RU"))+(over?" пересмотреть":""):""}</td><td style="max-width:320px">${regFilter==="hyp"?(st.conf.map(n=>"№"+n+". "+esc(CONFLICTS[n])).join("<br>")+(st.gap?esc(st.gap):"")):esc(d.note)}</td></tr>`;
  });
  $("#regTable").innerHTML = h + "</tbody></table>";
  $("#regTable").querySelectorAll("tr[data-step]").forEach(r=>r.onclick=()=>openDrawer(r.dataset.step));
}
async function exportCsv(){
  if(!dlCap || !await authorizeExport()) return;
  const q = csvCell;
  const rows = [["Поток","Код","Шаг","Статус","Владелец","Помощники","Претенденты","Метрика","Цель","Закреплено до","Сменщик","Условие смены","Заметка"].map(tr)];
  ALLSTEPS.forEach(st=>{ const d=getDoc(st.code); rows.push([st.stream.code+" "+st.stream.name, st.disp, st.name, tr(STATUS_TXT[status(st.code)]), fnName(ownerOf(d)), byRole(d,"helper").map(fnName).join(", "), byRole(d,"claimant").map(fnName).join(", "), d.metric, d.target, d.until, d.successor?fnName(d.successor):"", d.rule, d.note]); });
  const csv = "\ufeff" + rows.map(r=>r.map(q).join(";")).join("\r\n");
  try{ await dlCap.save({filename:`роли_в_потоках_${today()}.csv`, data:new Blob([csv],{type:"text/csv"})}); }
  catch(e){ toast("Файл не сохранён"); }
}


/* ---------------- COMMENTS ----------------
   Комментатор (учётная запись commenter) смотрит всё и оставляет комментарии через rpc vs_add_comment.
   Текст читает только администратор (таблица vs_comments, RLS). Остальным rpc vs_comment_counts
   отдаёт, где есть новые комментарии, — по этим счётчикам подсвечиваются вкладки, потоки и шаги. */
const CMT_ICON = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M2 2.5h12v8.5H6.5L3 14v-3H2z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
const MODULE_TXT = {portfolio:"Портфель потоков", stream:"Профиль потока", map:"Карта связей", chain:"Цепочка ценности", guide:"Памятка по ролям", functions:"Функции в потоках", dict:"Справочник функций", register:"Споры и закрепления"};
let CMT = {counts:[], list:[], mine:[], pub:[]}, cmFilter = "new", cmModule = "", cmDelConfirm = null;
// Тип комментария: AS IS (как есть), TO BE (как должно быть), зона ответственности, риск
const CMT_KINDS = {
  as_is:{t:"AS IS", d:"как происходит сейчас", ph:"Как сейчас на самом деле: кто делает этот шаг, как, где сбоит. Или: «Такого шага сейчас нет»"},
  to_be:{t:"TO BE", d:"как должно быть", ph:"Как это должно быть устроено: кто должен делать, что изменить, какой результат"},
  zone:{t:"Зона", d:"зона ответственности", ph:"Чья это зона ответственности, где граница с другой функцией, кто на деле принимает решение"},
  risk:{t:"Риск", d:"что может пойти не так", ph:"Какой риск видите: что может пойти не так, к чему приведёт, как заметить заранее"}
};
const KIND_KEYS = Object.keys(CMT_KINDS);
const kindOf = c=>CMT_KINDS[c && c.kind] ? c.kind : "as_is";
const kindTag = k=>`<span class="ck ck-${CMT_KINDS[k] ? k : "as_is"}" title="${esc((CMT_KINDS[k]||CMT_KINDS.as_is).d)}">${(CMT_KINDS[k]||CMT_KINDS.as_is).t}</span>`;
let cmtKind = "as_is", cmKind = "", cmtEditKind = null;
// База ещё без типов (миграция 019 не применена) — шлём без p_kind, чтобы комментарий не потерялся
function rpcKind(fn, args, re) { return sb.rpc(rpcN(fn, re), args); }
async function loadComments(){
  CMT = {counts:[], list:[], mine:[], pub:[]};
  if (!allowed("comments") || !canSection(realNow()) || isPreview()) return;
  const result = await sb.call("comments", { p_reality: realNow() });
  if (result.error) return;
  CMT.pub = result.data;
  CMT.list = [...result.data].reverse();
  CMT.mine = result.data.filter(c=>c.mine);
  CMT.counts = result.data.filter(c=>c.status==="new").map(c=>({...c, n:1}));
}
const cmtSum = f=>CMT.counts.filter(f).reduce((a,x)=>a + (x.n||0), 0);
// Комментарии коллег к шагу (видят все вошедшие)
const stepPub = code=>(CMT.pub||[]).filter(c=>c.step_id===code);
const replyTo = c=>{ const m = /в ответ на (.+)$/.exec(c.context||""); return m ? m[1] : ""; };
// Свои комментарии: исправить или удалить, пока администратор не учёл (проверяет и база)
let cmtEditing = null, cmtEditDraft = "", cmtEditOriginal = null, cmtDelAsk = null;
function hasInlineCommentDraft() {
  return !!cmtEditOriginal && (cmtEditDraft !== cmtEditOriginal.body || cmtEditKind !== cmtEditOriginal.kind);
}
function canDiscardInlineComment() {
  return !hasInlineCommentDraft() || confirm(tr("Правка комментария не сохранена. Отменить её?"));
}
function resetInlineComment() {
  cmtEditing = null;
  cmtEditDraft = "";
  cmtEditKind = null;
  cmtEditOriginal = null;
  syncCommentDraft();
}
const editedMark = c=>c.edited_at ? ` · <span class="dc-ed" title="Изменён ${esc(fmtWhen(c.edited_at))}">изменён</span>` : "";
function ownBody(c){
  if(cmtEditing===c.uid) return `<div class="ck-edit">${KIND_KEYS.map(k=>`<button type="button" class="ck-opt sm ck-${k}${k===(cmtEditKind||kindOf(c)) ? " on" : ""}" data-cmt-editkind="${k}"><b>${CMT_KINDS[k].t}</b></button>`).join("")}</div><textarea class="dc-edit" data-cmt-editbox="${esc(c.uid)}" maxlength="2000" rows="4">${esc(cmtEditDraft)}</textarea>
    <div class="dc-acts"><button type="button" class="btn primary" data-cmt-editsave="${esc(c.uid)}">Сохранить</button><button type="button" class="btn" data-cmt-editcancel>Отмена</button></div>`;
  return `<p>${esc(c.body)}</p>` + (c.mine && c.status==="new" ? `<div class="dc-acts">${cmtDelAsk===c.uid
      ? `<span class="dc-ask">Удалить комментарий?</span><button type="button" class="btn warn" data-cmt-delyes="${esc(c.uid)}">Удалить</button><button type="button" class="btn" data-cmt-delno>Нет</button>`
      : `<button type="button" class="btn dc-own" data-cmt-edit="${esc(c.uid)}">Изменить</button><button type="button" class="btn dc-own" data-cmt-del="${esc(c.uid)}">Удалить</button>`}</div>`
    : c.mine && c.status==="done" ? `<small class="dc-lock">Учтено администратором — изменить нельзя, можно написать новый</small>` : "");
}
function pubItem(c, canReply){
  const rt = replyTo(c);
  return `<div class="dc${c.mine ? " mine" : ""}${c.status==="done" ? " done" : ""}">
    <small>${kindTag(kindOf(c))} <b>${esc(c.author)}</b>${c.mine ? " (вы)" : ""} · ${esc(fmtWhen(c.created_at))}${editedMark(c)} · ${c.status==="new" ? `<span class="cm-new">Новый</span>` : `<span class="cm-ok">Учтено</span>`}</small>
    ${rt ? `<small class="dc-rt">↩ в ответ на ${esc(rt)}</small>` : ""}
    ${ownBody(c)}
    ${canReply && !c.mine ? `<button type="button" class="btn dc-reply" data-cmt-reply="${esc(c.uid)}">Не согласен — моя версия</button>` : ""}
  </div>`;
}
function repaintComments(){
  paintComments();
  if(openStep) renderDrawer();
  if($("#cmtDlg").open) paintCmtOthers();
  if(curView()==="comments") renderComments();
}
async function ownCommentCall(fn, args, okMsg, ev){
  const {error} = await rpcKind(fn, args);
  if(error){ toast(tr("Не удалось сохранить")); return; }
  logEv(ev, args.p_kind ? {kind:args.p_kind} : null);
  if (cmtEditing === args.p_uid) {
    if (fn === "vs_edit_my_comment" && (cmtEditDraft.trim() !== args.p_body || cmtEditKind !== args.p_kind)) {
      cmtEditOriginal = {body:args.p_body,kind:args.p_kind};
      syncCommentDraft();
    } else resetInlineComment();
  }
  cmtDelAsk = null;
  await loadComments(); repaintComments(); toast(okMsg); return true;
}
function drawerComments(st){
  const all = stepPub(st.code), authors = new Set(all.map(c=>c.author));
  const can = canComment(curView()==="chain" ? "chain" : "stream");
  let asis = "";
  if(isTB()){
    const list = SHOW_ASIS ? asisPubFor(st.code) : [];
    asis = `<label class="toggle-asis"><input type="checkbox" data-show-asis ${SHOW_ASIS ? "checked" : ""}> Показать комментарии AS_IS${SHOW_ASIS ? ` (${list.length || "нет"})` : ""}</label>${SHOW_ASIS ? (ASIS_PUB ? asisCmtHtml(list) : `<p class="faint" style="font-size:13px">Загрузка…</p>`) : ""}`;
  }
  const h = isTB() ? "Комментарии TO_BE" : "Комментарии участников";
  if(!all.length) return `<div class="d-sec d-cmts" id="d-cmts"><h4>${h}</h4><p class="faint" style="font-size:13px">Комментариев к шагу пока нет.</p>${asis}</div>`;
  return `<div class="d-sec d-cmts" id="d-cmts"><h4>${h} · ${all.length}${authors.size > 1 ? ` <span class="cm-conf-tag">мнений: ${authors.size}</span>` : ""}</h4>
    ${all.map(c=>pubItem(c, can)).join("")}${asis}</div>`;
}
function cmtModuleCount(v){ return cmtSum(x=>x.module===v); }
function cmtStreamCount(sid){ return cmtSum(x=>x.stream_id===sid); }
function cmtStepCount(code){ return cmtSum(x=>x.step_id===code); }
function cmtNewTotal(){ return cmtSum(()=>true); }
function paintComments(){
  document.querySelectorAll("[data-cmt-field]").forEach(b=>{ const [sid, f] = b.dataset.cmtField.split(":"); const h = fBtn(sid, f); if(h) b.outerHTML = h; });
  document.querySelectorAll(".tabs button").forEach(b=>{
    const v = b.dataset.view, n = v==="comments" ? cmtNewTotal() : cmtModuleCount(v);
    let el = b.querySelector(".cbadge");
    if(n){ if(!el){ el = document.createElement("span"); el.className = "cbadge"; b.appendChild(el); } el.innerHTML = CMT_ICON + n; el.title = v==="comments" ? "Новых комментариев" : "Новые комментарии в разделе"; b.classList.add("has-cmt"); }
    else { if(el) el.remove(); b.classList.remove("has-cmt"); }
  });
  document.querySelectorAll(".vcard[data-open-stream]").forEach(c=>{
    const n = cmtStreamCount(c.dataset.openStream); let el = c.querySelector(".cmark");
    c.classList.toggle("has-cmt", !!n);
    if(n){ if(!el){ el = document.createElement("span"); el.className = "cmark"; c.appendChild(el); } el.innerHTML = CMT_ICON + `Комментарии: ${n}`; }
    else if(el) el.remove();
  });
  document.querySelectorAll("#v-stream .step[data-step]").forEach(c=>{
    const n = cmtStepCount(c.dataset.step); let el = c.querySelector(".cmark");
    c.classList.toggle("has-cmt", !!n);
    const host = c.children[1];
    const all = stepPub(c.dataset.step), authors = new Set(all.map(x=>x.author)).size, tot = all.length || n;
    c.classList.toggle("has-cmt", !!n);
    if(tot && host){
      if(!el){ el = document.createElement("button"); el.type = "button"; el.className = "cmark"; host.appendChild(el); }
      el.dataset.cmtShow = c.dataset.step; el.title = "Показать комментарии участников";
      el.innerHTML = CMT_ICON + `Комментарии: ${tot}${n && tot > n ? ` · новых ${n}` : ""}${authors > 1 ? ` · мнений ${authors}` : ""}`;
      el.classList.toggle("multi", authors > 1);
    }
    else if(el) el.remove();
    const stc = c.querySelector(".st"); let btn = c.querySelector(".cmt-step");
    if(canComment("stream") && stc){
      if(!btn){ btn = document.createElement("button"); btn.type = "button"; btn.className = "cmt-step"; btn.dataset.cmtStep = c.dataset.step; stc.appendChild(btn); }
      btn.classList.toggle("has", !!n);
      btn.title = "Комментировать шаг"; btn.setAttribute("aria-label", "Комментировать шаг " + c.dataset.step);
      btn.innerHTML = CMT_ICON + (n ? String(n) : "Комментарий");
    } else if(btn) btn.remove();
  });
  // баннер в разделе: администратору — переход к комментариям, остальным — пометка
  const v = curView(), sec = document.getElementById("v-" + v);
  document.querySelectorAll(".cmt-banner").forEach(x=>{ if(!sec || !sec.contains(x)) x.remove(); });
  if(sec && v!=="comments"){
    const n = cmtModuleCount(v); let bn = sec.querySelector(".cmt-banner");
    if(n){
      if(!bn){ bn = document.createElement("div"); bn.className = "cmt-banner"; sec.prepend(bn); }
      bn.innerHTML = `${CMT_ICON}<span>В этом разделе новых комментариев: <b>${n}</b></span>` + (canModerate() && sb ? `<button type="button" data-cmt-open="${v}">Открыть комментарии</button>` : "");
    } else if(bn) bn.remove();
  }
}
// Паспорт потока: комментарий к полю хранится с ключом «поток:поле» в step_id (например VS1:trigger)
const STREAM_FIELDS = {value:"Ценность для клиента", kpi:"KPI потока", object:"Объект потока", recipient:"Получатель", trigger:"Триггер", out:"Результат", fns:"Функции по отраслевой модели", handoff:"Ключевые передачи"};
const FIELD_ORDER = Object.keys(STREAM_FIELDS);
const isFieldKey = k=>/^[A-Z0-9]+:[a-z]+$/.test(k||"");
function fieldOf(k){ const [sid, f] = String(k).split(":"); return {sid, f, label:STREAM_FIELDS[f] || f}; }
function fBtn(sid, f){
  const key = `${sid}:${f}`, tot = stepPub(key).length, n = cmtStepCount(key), authors = new Set(stepPub(key).map(c=>c.author)).size;
  if(!canComment("stream") && !tot) return "";
  return `<button type="button" class="fcmt${tot ? " has" : ""}${authors > 1 ? " multi" : ""}${n ? " new" : ""}" data-cmt-field="${key}" title="${canComment("stream") ? "Комментарий к полю «" + STREAM_FIELDS[f] + "»" : "Комментарии к полю"}${tot ? ": уже " + tot : ""}" aria-label="Комментарий к полю ${STREAM_FIELDS[f]}">${CMT_ICON}${tot ? `<span>${tot}</span>` : ""}</button>`;
}
function cmtContexts(stepCode){
  const cv = curView(), v = canComment(cv) ? cv : (canComment("stream") ? "stream" : cv), opts = [];
  if(isFieldKey(stepCode)){
    const fd = fieldOf(stepCode), s = SMAP[fd.sid];
    opts.push({v:"stream", sid:fd.sid, step:stepCode, label:`Поток ${s ? s.code : fd.sid} · ${fd.label}`});
    if(s) opts.push({v:"stream", sid:fd.sid, step:"", label:`Поток ${s.code}. ${s.name} — целиком`});
    return opts;
  }
  const sid = cv==="stream" ? currentStream : (cv==="chain" ? chainStream : "");
  const sc = (stepCode && STEPMAP[stepCode]) ? stepCode : openStep;
  if(sc && STEPMAP[sc]){ const st = STEPMAP[sc]; opts.push({v, sid:st.stream.id, step:st.code, label:`Шаг ${st.disp}. ${st.name}`}); }
  if(sid && SMAP[sid]){ const s = SMAP[sid]; opts.push({v, sid, step:"", label:`Поток ${s.code}. ${s.name}`}); }
  if (allowed(REALITY)) opts.push({v, sid:"", step:"", label:`Раздел «${MODULE_TXT[v]||v}» целиком`});
  if (!opts.length) STREAMS.forEach(s => opts.push({v, sid:s.id, step:"", label:`Поток ${s.code}. ${s.name}`}));
  return opts;
}
let cmtOpts = [];
let cmtReplyC = null;
// Объект комментария = то, что выбрано в «К чему комментарий»: шаг, поле паспорта, поток целиком или раздел целиком.
// В окне показываем обсуждение только этого объекта — все участники, по времени, свои можно править.
function cmtSameObj(c, o){
  if(!o) return false;
  if(o.step) return c.step_id===o.step;
  if(o.sid) return !c.step_id && c.stream_id===o.sid;
  return !c.step_id && !c.stream_id && c.module===o.v;
}
function plural(n, one, few, many){ const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many; }
const cmtObjWord = o=>!o ? "" : isFieldKey(o.step) ? "полю паспорта" : o.step ? "шагу" : o.sid ? "потоку целиком" : "разделу целиком";
function paintCmtOthers(){
  const o = cmtOpts[+$("#cmtWhere").value] || cmtOpts[0], box = $("#cmtOthers");
  const all = (CMT.pub||[]).filter(c=>cmtSameObj(c, o)).sort((a,b)=>a.created_at < b.created_at ? -1 : 1);
  const queued = outboxLoad().filter(q=>q.args && cmtSameObj({step_id:q.args.p_step||null, stream_id:q.args.p_stream||null, module:q.args.p_module}, o));
  const authors = new Set(all.map(c=>c.author)), others = all.filter(c=>!c.mine).length;
  box.hidden = false;
  box.innerHTML = `<h4>Обсуждение по этому ${cmtObjWord(o)}${all.length ? ` · ${all.length} ${plural(all.length, "комментарий", "комментария", "комментариев")} от ${authors.size} ${plural(authors.size, "участника", "участников", "участников")}` : ""}${authors.size > 1 ? ` <span class="cm-conf-tag">мнений: ${authors.size}</span>` : ""}</h4>` +
    (all.length || queued.length ? all.map(c=>{ const rt = replyTo(c);
      return `<div class="dc${c.mine ? " mine" : ""}${c.status==="done" ? " done" : ""}"><small>${kindTag(kindOf(c))} <b>${esc(c.author)}</b>${c.mine ? " (вы)" : ""} · ${esc(fmtWhen(c.created_at))}${editedMark(c)}${c.status==="done" ? " · учтено" : ""}</small>${rt ? `<small class="dc-rt">↩ в ответ на ${esc(rt)}</small>` : ""}${ownBody(c)}${!c.mine ? `<button type="button" class="btn dc-reply" data-cmt-reply-in="${esc(c.uid)}">Ответить своей версией</button>` : ""}</div>`; }).join("") +
      queued.map(q=>`<div class="dc mine queued"><small>${kindTag(q.args.p_kind)} <b>Вы</b> · ${esc(fmtWhen(q.t))} · ждёт отправки</small><p>${esc(q.args.p_body)}</p></div>`).join("")
    : `<p class="cmt-empty">Об этом ${o && o.step ? (isFieldKey(o.step) ? "поле" : "шаге") : o && o.sid ? "потоке" : "разделе"} пока никто не писал — ваш комментарий будет первым.</p>`);
  box.dataset.n = String(others);
  const rb = $("#cmtReply");
  rb.hidden = !cmtReplyC;
  rb.innerHTML = cmtReplyC ? `<span>Ваша версия в ответ на <b>${esc(cmtReplyC.author)}</b>: «${esc(cmtReplyC.body.slice(0, 140))}${cmtReplyC.body.length > 140 ? "…" : ""}»</span><button type="button" class="x" data-cmt-unreply aria-label="Убрать ответ">×</button>` : "";
  $("#cmtKind").innerHTML = KIND_KEYS.map(k=>`<button type="button" role="radio" aria-checked="${k===cmtKind}" class="ck-opt ck-${k}${k===cmtKind ? " on" : ""}" data-cmt-kind="${k}"><b>${CMT_KINDS[k].t}</b><span>${CMT_KINDS[k].d}</span></button>`).join("");
  $("#cmtBody").placeholder = cmtReplyC && cmtKind==="as_is" ? "Как это происходит у вас на самом деле" : CMT_KINDS[cmtKind].ph;
  renderMine(true);
}
let commentAttempt;
function openComment(stepCode, replyUid){
  if(!canComment(curView()) && !(stepCode && canComment("stream"))) return;
  if(isFieldKey(stepCode) && !canComment("stream")) return;
  cmtOpts = cmtContexts(stepCode).filter(o => canStream(realNow(), o.sid));
  if (!cmtOpts.length) return;
  commentAttempt = sb.mutationAttempt();
  $("#cmtWhere").innerHTML = cmtOpts.map((o,i)=>`<option value="${i}">${esc(o.label)}</option>`).join("");
  $("#cmtErr").textContent = ""; $("#cmtBody").value = ""; $("#cmtCount").textContent = "0 / 2000";

  cmtReplyC = replyUid ? (CMT.pub||[]).find(c=>c.uid===replyUid) || null : null;
  cmtKind = "as_is";
  if(cmtReplyC && cmtReplyC.step_id){ const i = cmtOpts.findIndex(x=>x.step===cmtReplyC.step_id); if(i >= 0) $("#cmtWhere").value = String(i); }
  paintCmtOthers();
  logEv("comment_open", {step:stepCode||openStep||undefined});
  renderMine();
  const d = $("#cmtDlg"); if(d.showModal) d.showModal(); else d.setAttribute("open","");
  syncCommentDraft();
  setTimeout(()=>$("#cmtBody").focus(), 30);
}
// Свои комментарии к другим объектам — свёрнуто, чтобы не отвлекать от обсуждения выбранного
function renderMine(fromThread){
  if(!fromThread){ paintCmtOthers(); return; }
  const o = cmtOpts[+$("#cmtWhere").value] || cmtOpts[0];
  const q = outboxLoad().filter(x=>!(x.args && cmtSameObj({step_id:x.args.p_step||null, stream_id:x.args.p_stream||null, module:x.args.p_module}, o)));
  const pubMine = (CMT.pub||[]).some(c=>c.mine);
  const mine = pubMine ? (CMT.pub||[]).filter(c=>c.mine && !cmtSameObj(c, o)).slice().reverse() : CMT.mine.filter(c=>!cmtSameObj(c, o));
  const box = $("#cmtMine"), n = mine.length + q.length;
  box.hidden = !n;
  box.querySelector("summary").innerHTML = `Мои комментарии к другим шагам и потокам · ${n}`;
  $("#cmtMineList").innerHTML = q.map(c=>`<li class="queued"><small>${esc(fmtWhen(c.t))} · ${esc(c.label)} · ждёт отправки</small><p>${esc(c.args.p_body)}</p></li>`).join("") +
    mine.map(c=>`<li class="${c.status==="done" ? "done" : ""}"><small>${kindTag(kindOf(c))} ${esc(fmtWhen(c.created_at))}${editedMark(c)} · ${esc(c.context||MODULE_TXT[c.module]||c.module)}${c.status==="done"?" · учтено":""}</small>${pubMine ? ownBody(c) : `<p>${esc(c.body)}</p>`}</li>`).join("");
}
function fmtWhen(t){ const d = new Date(t); return d.toLocaleDateString(LANG==="en"?"en-GB":"ru-RU", {day:"2-digit", month:"2-digit"}) + " " + d.toLocaleTimeString("ru-RU", {hour:"2-digit", minute:"2-digit"}); }
function syncCommentDraft() {
  const text = $("#cmtBody").value;
  $("#cmtCount").textContent = text.length + " / 2000";
  sb?.setUnsentComment(($("#cmtDlg").open && text.length > 0) || hasInlineCommentDraft());
}
function canCloseComment() {
  return !$("#cmtBody").value || confirm(tr("Текст комментария не отправлен. Закрыть форму без сохранения?"));
}
async function sendComment(){
  const o0 = cmtOpts[+$("#cmtWhere").value] || cmtOpts[0], body = $("#cmtBody").value.trim();
  if (!o0 || !canComment(o0.v) || !canStream(realNow(),o0.sid)) return;
  const reply = cmtReplyC && cmtReplyC.step_id===o0.step ? cmtReplyC : null;
  const o = Object.assign({}, o0, {label: reply ? `${o0.label} · в ответ на ${reply.author}` : o0.label});
  if(!body){ $("#cmtErr").textContent = "Напишите текст комментария"; return; }
  const button = $("#cmtGo"), textarea = $("#cmtBody");
  if (button.disabled) return;
  button.disabled = true;
  textarea.readOnly = true;
  try {
    const request = {p_reality:realNow(), p_action:"create", p_record:{p_module:o.v, p_stream:o.sid||"",
      p_step:o.step||"", p_context:o.label, p_body:body, p_kind:cmtKind}};
    const {error} = await sb.call("comment", {...request, p_request:commentAttempt(request)});
    if(error) throw error;
    commentAttempt = sb.mutationAttempt();
    logEv("comment_sent", {module:o.v, step:o.step||undefined, len:body.length, kind:cmtKind, reply:reply ? true : undefined}, {c:o.sid||undefined});
    cmtReplyC = null;
    textarea.value = "";
    syncCommentDraft();
    await loadComments(); paintComments(); if(openStep) renderDrawer();
    renderMine(); paintCmtOthers();
    toast(reply ? "Ваша версия отправлена: она стоит рядом с мнением коллеги" : "Комментарий отправлен, его видят администратор и участники");
  }catch(e){
    const msg = (e && e.message) || String(e);
    if (e?.queued) {
      textarea.value = "";
      syncCommentDraft();
      $("#cmtDlg").close();
      toast(tr("Неподтверждённое изменение сохранено до закрытия вкладки."));
      void refreshDrafts();
      return;
    }
    $("#cmtErr").textContent = isNetErr(e) ? tr("Нет связи. Текст остался в форме.") : tr("Не отправлено") + " · " + msg;
  }
  finally{ button.disabled = false; textarea.readOnly = false; }
}
function cmtGo(c){
  if(c.stream_id && SMAP[c.stream_id]){ currentStream = c.stream_id; if(c.module==="chain") chainStream = c.stream_id; }
  setView(canSeeTab(c.module) ? c.module : "portfolio");
  if(c.step_id && STEPMAP[c.step_id]) openDrawer(c.step_id);
  if(isFieldKey(c.step_id)){ setView("stream"); setTimeout(()=>{ const b = document.querySelector(`[data-cmt-field="${CSS.escape(c.step_id)}"]`); if(b){ b.scrollIntoView({block:"center"}); b.classList.add("flash"); setTimeout(()=>b.classList.remove("flash"), 1600); } }, 100); }
}
let cmView = "matrix", cmStream = "", cmOnlyConf = false;
// Где оставлен комментарий: шаг → поток целиком → раздел целиком
function cmPlace(c){
  if(isFieldKey(c.step_id)){
    const fd = fieldOf(c.step_id), s = SMAP[fd.sid], first = ALLSTEPS.findIndex(x=>x.stream.id===fd.sid);
    return {key:"f:" + c.step_id, ord:(first < 0 ? 8000 : first) - 1 + FIELD_ORDER.indexOf(fd.f) * 0.01, stream:s||null, step:null, field:fd};
  }
  const st = c.step_id && STEPMAP[c.step_id];
  if(st) return {key:"s:" + st.code, ord:ALLSTEPS.indexOf(st), stream:st.stream, step:st};
  if(c.step_id) return {key:"s:" + c.step_id, ord:9000, stream:SMAP[c.stream_id]||null, step:null, stepId:c.step_id};
  if(c.stream_id && SMAP[c.stream_id]) return {key:"p:" + c.stream_id, ord:9500 + STREAMS.findIndex(x=>x.id===c.stream_id), stream:SMAP[c.stream_id], step:null};
  return {key:"m:" + c.module, ord:9900 + Object.keys(MODULE_TXT).indexOf(c.module), stream:null, step:null, module:c.module};
}
function cmPlaceCells(pl){
  const sc = pl.stream ? `<span class="cm-sc-w">${sIcon(pl.stream.id, 22)}<span class="cm-sc" style="--c:${pl.stream.c||"var(--navy)"}">${esc(pl.stream.code)}</span></span>` : `<span class="lg-dash">—</span>`;
  const step = pl.field ? `<b>Паспорт</b> ${esc(pl.field.label)}` : pl.step ? `<b>${esc(pl.step.disp)}</b> ${esc(pl.step.name)}` : pl.stepId ? `<b>${esc(pl.stepId)}</b> <small class="faint">шаг удалён</small>`
    : pl.stream ? `<i>Поток целиком</i>` : `<i>Раздел «${esc(MODULE_TXT[pl.module]||pl.module)}» целиком</i>`;
  return [sc, step];
}
// Доп. сведения о месте: название потока, объект, получатель, функции шага
function cmPlaceInfo(pl){
  const s = pl.stream, d = pl.step ? getDoc(pl.step.code) : null;
  const own = d ? ownerOf(d) : "";
  return {
    name: s ? (s.name || s.short || "") : "",
    object: s ? (s.object || "") : "",
    recipient: s ? (s.recipient || "") : "",
    owner: own ? fnName(own) : "",
    helpers: d ? byRole(d, "helper").map(fnName) : [],
    claimants: d ? byRole(d, "claimant").map(fnName) : []
  };
}
function cmFnHtml(inf){
  if(!inf.owner && !inf.helpers.length && !inf.claimants.length) return "";
  return `<div class="mx-fn">` +
    (inf.owner ? `<span><b>Владелец:</b> ${esc(inf.owner)}</span>` : "") +
    (inf.helpers.length ? `<span><b>Помогают:</b> ${inf.helpers.map(esc).join(", ")}</span>` : "") +
    (inf.claimants.length ? `<span><b>Претендуют:</b> ${inf.claimants.map(esc).join(", ")}</span>` : "") + `</div>`;
}
function cmFnTxt(inf){
  return [inf.owner && `Владелец: ${inf.owner}`, inf.helpers.length && `Помогают: ${inf.helpers.join(", ")}`, inf.claimants.length && `Претендуют: ${inf.claimants.join(", ")}`].filter(Boolean).join("; ");
}
function cmFiltered(){
  let list = CMT.list.filter(c=>cmFilter==="all" || c.status===cmFilter);
  // раздел фильтрует только комментарии без шага: шаг один и тот же, из какого раздела о нём ни написали
  if(cmModule) list = list.filter(c=>c.step_id || c.module===cmModule);
  if(cmKind) list = list.filter(c=>kindOf(c)===cmKind);
  if(cmStream) list = list.filter(c=>c.stream_id===cmStream || (c.step_id && STEPMAP[c.step_id] && STEPMAP[c.step_id].stream.id===cmStream));
  return list;
}
// Группы по месту: сколько разных авторов высказались — конфликт, если двое и больше
function cmGroups(list){
  const g = new Map();
  list.forEach(c=>{ const pl = cmPlace(c); const x = g.get(pl.key) || {pl, items:[], authors:new Set()}; x.items.push(c); x.authors.add(c.author); g.set(pl.key, x); });
  return [...g.values()].sort((a,b)=>a.pl.ord - b.pl.ord);
}
function cmActs(c){
  if(!canModerate()) return "";
  return (c.status==="new" ? `<button class="btn" data-cdone="${cuid(c)}">Учтено</button>` : `<button class="btn" data-creopen="${cuid(c)}">Вернуть</button>`) +
    (cmDelConfirm===cuid(c) ? `<button class="btn warn" data-cdelyes="${cuid(c)}">Удалить?</button>` : `<button class="btn" data-cdel="${cuid(c)}" aria-label="Удалить комментарий">×</button>`);
}
function renderComments(){
  if(!sb || !(canModerate() || canViewAllComments())) return;
  { const box = $("#cmAsis");
    if(box) box.innerHTML = !isTB() ? "" : `<label class="toggle-asis"><input type="checkbox" data-show-asis ${SHOW_ASIS ? "checked" : ""}> Показать комментарии AS_IS (только чтение)</label>` +
      (SHOW_ASIS ? (ASIS_PUB ? (ASIS_PUB.length ? `<details open><summary>Комментарии AS_IS: ${ASIS_PUB.length}</summary>${asisCmtHtml(ASIS_PUB.slice().reverse())}</details>` : `<p class="faint">Комментариев AS_IS нет.</p>`) : `<p class="faint">Загрузка…</p>`) : ""); }
  const ro = !canModerate();                                   // участник: только смотрит
  document.body.classList.toggle("cm-ro", ro);
  if(ro) cmFilter = "all";                                 // «Новые / Учтённые» — служебное разделение администратора
  $("#cmLede").innerHTML = ro ? "Общая картина: что написали все участники к каждому шагу, полю паспорта и потоку. Сравните мнения — если видите иначе, откройте шаг и ответьте своей версией."
    : "Что написали комментаторы в каждом разделе. Новые комментарии подсвечивают раздел, поток и шаг у всех участников, пока вы не отметите их «Учтено».";
  requestAnimationFrame(cmArrows);
  const all = CMT.list, nNew = all.filter(c=>c.status==="new").length;
  const confAll = cmGroups(all.filter(c=>c.status==="new")).filter(x=>x.authors.size > 1).length;
  $("#cmStats").innerHTML = `<div><b>${nNew}</b><span>новых</span></div><div><b>${all.length - nNew}</b><span>учтённых</span></div><div><b>${new Set(all.map(c=>c.author)).size}</b><span>авторов</span></div><div class="${confAll ? "cm-stat-conf" : ""}"><b>${confAll}</b><span>конфликтов среди новых</span></div>`;
  document.querySelectorAll("#cmSeg button").forEach(b=>b.setAttribute("aria-pressed", String(b.dataset.cf===cmFilter)));
  document.querySelectorAll("#cmView button").forEach(b=>b.setAttribute("aria-pressed", String(b.dataset.cv===cmView)));
  const mods = Object.keys(MODULE_TXT);
  $("#cmModule").innerHTML = `<option value="">Все разделы</option>` + mods.map(m=>{ const n = all.filter(c=>c.module===m).length; return `<option value="${m}" ${m===cmModule?"selected":""}>${esc(MODULE_TXT[m])}${n?` (${n})`:""}</option>`; }).join("");
  $("#cmStream").innerHTML = `<option value="">Все потоки</option>` + STREAMS.map(s=>`<option value="${s.id}" ${s.id===cmStream?"selected":""}>${esc(s.code)} · ${esc(s.short||s.name)}</option>`).join("");
  $("#cmKind").innerHTML = `<option value="">Все типы</option>` + KIND_KEYS.map(k=>{ const n = all.filter(c=>kindOf(c)===k).length; return `<option value="${k}" ${k===cmKind?"selected":""}>${CMT_KINDS[k].t} — ${CMT_KINDS[k].d}${n?` (${n})`:""}</option>`; }).join("");
  $("#cmConf").checked = cmOnlyConf;
  $("#cmLegend").hidden = cmView!=="matrix";
  const list = cmFiltered();
  // заметная пометка: что скрыто фильтрами (кроме «Новые/Учтённые»)
  { const byStatus = all.filter(c=>cmFilter==="all" || c.status===cmFilter), hidden = byStatus.length - list.length, fn = $("#cmFilterNote");
    const parts = [cmKind && `тип ${esc(CMT_KINDS[cmKind].t)}`, cmStream && `поток ${esc((SMAP[cmStream]||{}).code||cmStream)}`, cmModule && `раздел «${esc(MODULE_TXT[cmModule]||cmModule)}» (комментарии к разделу целиком)`].filter(Boolean);
    fn.hidden = !hidden;
    fn.innerHTML = hidden ? `Включён фильтр: ${parts.join(", ")}. Скрыто комментариев: <b>${hidden}</b>. <button type="button" class="btn" data-cm-reset>Показать все</button>` : ""; }
  const empty = msg=>{ $("#cmTable").innerHTML = `<div class="cm-empty">${msg}</div>`; };
  if(!list.length) return empty(cmFilter==="new" ? "Новых комментариев нет." : "Комментариев нет.");
  let groups = cmGroups(list);
  if(cmOnlyConf) groups = groups.filter(x=>x.authors.size > 1);

  if(cmView==="list"){
    // Список: кто, когда, поток, шаг, комментарий. Комментарии одного шага идут подряд, конфликт подсвечен.
    const rows = groups.flatMap(gr=>gr.items.sort((a,b)=>a.created_at < b.created_at ? -1 : 1).map((c,i)=>({c, gr, first:i===0})));
    if(!rows.length) return empty("Конфликтов нет: на каждом шаге пока высказался один человек.");
    $("#cmTable").innerHTML = `<table class="cm-list"><thead><tr><th>Кто</th><th>Когда</th><th>Поток</th><th>Шаг и функции</th><th>Объект потока</th><th>Получатель</th><th>Тип</th><th>Комментарий</th><th>Статус</th><th></th></tr></thead><tbody>` +
      rows.map(({c, gr, first})=>{ const [sc, step] = cmPlaceCells(gr.pl), inf = cmPlaceInfo(gr.pl), conf = gr.authors.size > 1;
        return `<tr class="${c.status==="done"?"done":""}${conf?" conf":""}${first?" gfirst":""}">
        <td>${esc(c.author)}<br><small class="faint">${esc(loginTxt(c))}</small></td>
        <td class="when">${esc(fmtWhen(c.created_at))}</td>
        <td class="mx-s-l">${sc}${inf.name ? `<div class="mx-sn">${esc(inf.name)}</div>` : ""}</td>
        <td class="mx-st-l"><button type="button" class="go" data-cgo="${cuid(c)}" title="Открыть место комментария">${step}</button>${cmFnHtml(inf)}${conf && first ? `<span class="cm-conf-tag">Конфликт · мнений: ${gr.authors.size}</span>` : ""}</td>
        <td class="mx-ob">${inf.object ? esc(inf.object) : `<span class="lg-dash">—</span>`}</td>
        <td class="mx-rc">${inf.recipient ? esc(inf.recipient) : `<span class="lg-dash">—</span>`}</td>
        <td>${kindTag(kindOf(c))}</td>
        <td class="body">${esc(c.body)}${c.edited_at ? `<br><small class="dc-ed">изменён ${esc(fmtWhen(c.edited_at))}</small>` : ""}</td>
        <td>${c.status==="new" ? `<span class="cm-new">Новый</span>` : `<span class="cm-ok">Учтено</span>`}</td>
        <td class="acts">${cmActs(c)}</td></tr>`; }).join("") + `</tbody></table>`;
    return;
  }

  // Матрица: строка — место (шаг), столбец — автор
  if(!groups.length) return empty("Конфликтов нет: на каждом шаге пока высказался один человек.");
  const cnt = {}; groups.forEach(gr=>gr.items.forEach(c=>{ cnt[c.author] = (cnt[c.author]||0) + 1; }));
  const authors = Object.keys(cnt).sort((a,b)=>cnt[b] - cnt[a] || a.localeCompare(b, "ru"));
  const login = {}; list.forEach(c=>{ login[c.author] = loginTxt(c); });
  $("#cmTable").innerHTML = `<table class="cm-matrix"><thead><tr><th class="mx-s">Поток</th><th class="mx-st">Шаг и функции</th><th class="mx-ob">Объект потока</th><th class="mx-rc">Получатель</th>` +
    authors.map(a=>`<th class="mx-a">${esc(a)}<small>${esc(login[a])} · ${cnt[a]}</small></th>`).join("") + `</tr></thead><tbody>` +
    groups.map(gr=>{
      const [sc, step] = cmPlaceCells(gr.pl), inf = cmPlaceInfo(gr.pl), conf = gr.authors.size > 1, first = gr.items[0];
      return `<tr class="${conf ? "conf" : ""}"><td class="mx-s">${sc}${inf.name ? `<div class="mx-sn">${esc(inf.name)}</div>` : ""}</td>
        <td class="mx-st"><button type="button" class="go" data-cgo="${cuid(first)}" title="Открыть шаг">${step}</button>${cmFnHtml(inf)}${conf ? `<span class="cm-conf-tag">Конфликт · мнений: ${gr.authors.size}</span>` : ""}</td>
        <td class="mx-ob">${inf.object ? esc(inf.object) : `<span class="lg-dash">—</span>`}</td>
        <td class="mx-rc">${inf.recipient ? esc(inf.recipient) : `<span class="lg-dash">—</span>`}</td>` +
        authors.map(a=>{
          const mine = gr.items.filter(c=>c.author===a).sort((x,y)=>x.created_at < y.created_at ? -1 : 1);
          if(!mine.length) return `<td class="mx-c empty"></td>`;
          return `<td class="mx-c">${mine.map(c=>`<div class="mx-cm ${c.status==="done" ? "done" : ""}">
            <small>${kindTag(kindOf(c))} ${esc(fmtWhen(c.created_at))} · ${c.status==="new" ? `<span class="cm-new">Новый</span>` : `<span class="cm-ok">Учтено</span>`}</small>
            ${replyTo(c) ? `<small class="dc-rt">↩ в ответ на ${esc(replyTo(c))}</small>` : ""}${c.edited_at ? `<small class="dc-ed">изменён ${esc(fmtWhen(c.edited_at))}</small>` : ""}<p>${esc(c.body)}</p><div class="acts">${cmActs(c)}</div></div>`).join("")}</td>`;
        }).join("") + `</tr>`;
    }).join("") + `</tbody></table>`;
}
// стрелки ‹ › для прокрутки матрицы вбок: видны, только когда есть куда листать
function cmArrows(){
  const box = $("#cmTable"); if(!box) return;
  const max = box.scrollWidth - box.clientWidth;
  const l = document.querySelector(".cm-arrow.l"), r = document.querySelector(".cm-arrow.r");
  if(l) l.hidden = !(max > 4 && box.scrollLeft > 4);
  if(r) r.hidden = !(max > 4 && box.scrollLeft < max - 4);
}
// матрица на весь экран: окно браузера во весь монитор (если можно) + таблица на всё окно
function cmFullSet(on){
  const w = $("#cmWrap"); if(!w) return;
  w.classList.toggle("full", on); document.body.classList.toggle("cm-full-on", on);
  if(on){
    const st = $("#cmStats"); $("#cmFullInfo").textContent = st ? [...st.children].map(d=>d.innerText.replace(/\s+/g, " ").trim()).join(" · ") : "";
    try{ if(!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(()=>{}); }catch(e){}
    logEv("cm_full", {});
  } else {
    try{ if(document.fullscreenElement) document.exitFullscreen().catch(()=>{}); }catch(e){}
  }
  requestAnimationFrame(cmArrows);
}
$("#cmFull").onclick = ()=>cmFullSet(true);
$("#cmFullClose").onclick = ()=>cmFullSet(false);
document.addEventListener("keydown", e=>{ if(e.key==="Escape" && $("#cmWrap").classList.contains("full")) cmFullSet(false); });
// переход к шагу из матрицы — сначала свернуть полноэкранный режим
document.addEventListener("click", e=>{ if(e.target.closest("[data-cgo]") && $("#cmWrap").classList.contains("full")) cmFullSet(false); }, true);
document.addEventListener("fullscreenchange", ()=>{ if(!document.fullscreenElement && $("#cmWrap").classList.contains("full")) cmFullSet(false); });
$("#cmTable").addEventListener("scroll", ()=>requestAnimationFrame(cmArrows), {passive:true});
window.addEventListener("resize", ()=>requestAnimationFrame(cmArrows));
document.addEventListener("click", e=>{
  const b = e.target.closest("[data-cmscroll]"); if(!b) return;
  const box = $("#cmTable"), stick = box.querySelector(".mx-st");
  const step = Math.max(240, box.clientWidth - (stick ? stick.getBoundingClientRect().right - box.getBoundingClientRect().left : 0) - 40);
  box.scrollBy({left: +b.dataset.cmscroll * step, behavior:"smooth"});
});
// каждый комментатор пишет в свою таблицу vs_cN_comments; общая таблица vs_comments — их объединение
const cuid = c=>`${c.src}-${c.id}`;
const loginTxt = () => "";
async function setCommentStatus(uid, status){
  const res = await sb.call("comment", {p_reality:realNow(), p_action:"moderate", p_uid:uid, p_record:{status}});
  if (res.error) { toast("Не сохранено"); return; }
  await loadComments(); renderComments(); paintComments();
}
async function deleteComment(uid){
  const res = await sb.call("comment", {p_reality:realNow(), p_action:"retire_moderated", p_uid:uid});
  cmDelConfirm = null;
  if (res.error) { toast("Не удалено"); return; }
  await loadComments(); renderComments(); paintComments();
}
async function exportComments(){
  if (!await authorizeExport()) return;
  const q = csvCell;
  // выгрузка повторяет то, что на экране: матрицу или список, с теми же фильтрами
  let groups = cmGroups(cmFiltered()); if(cmOnlyConf) groups = groups.filter(x=>x.authors.size > 1);
  const plTxt = pl=>{ const inf = cmPlaceInfo(pl);
    return [pl.stream ? pl.stream.code : "", inf.name, pl.field ? "Паспорт" : pl.step ? pl.step.disp : (pl.stepId || ""), pl.field ? pl.field.label : pl.step ? pl.step.name : pl.stream ? "Поток целиком" : pl.module ? `Раздел «${MODULE_TXT[pl.module]||pl.module}» целиком` : "",
      cmFnTxt(inf), inf.object, inf.recipient]; };
  const PL_HEAD = ["Поток","Название потока","Шаг","Название шага","Функции","Объект потока","Получатель"];
  let rows;
  if(cmView==="matrix"){
    const authors = [...new Set(groups.flatMap(g=>g.items.map(c=>c.author)))].sort((a,b)=>a.localeCompare(b, "ru"));
    rows = [PL_HEAD.concat(["Конфликт"], authors)].concat(groups.map(g=>plTxt(g.pl).concat([g.authors.size > 1 ? `да, мнений: ${g.authors.size}` : ""],
      authors.map(a=>g.items.filter(c=>c.author===a).map(c=>`[${CMT_KINDS[kindOf(c)].t}] ${fmtWhen(c.created_at)}${c.status==="done" ? " (учтено)" : ""}: ${c.body}`).join("\n\n")))));
  } else {
    rows = [["Кто","Вход","Когда"].concat(PL_HEAD, ["Тип","Комментарий","Конфликт","Статус","Учтено когда","Учёл"])].concat(groups.flatMap(g=>g.items.map(c=>{
      return [c.author, loginTxt(c), fmtWhen(c.created_at)].concat(plTxt(g.pl), [CMT_KINDS[kindOf(c)].t, c.body, g.authors.size > 1 ? `да, мнений: ${g.authors.size}` : "", c.status==="new"?"Новый":"Учтено", c.done_at?fmtWhen(c.done_at):"", c.done_by||""]);
    })));
  }
  const csv = "﻿" + rows.map(r=>r.map(q).join(";")).join("\r\n");
  logEv("export", {what:"comments", n:CMT.list.length});
  try{ await (dlCap||browserDownloads).save({filename:`Комментарии_${cmView==="matrix" ? "матрица_" : ""}${today()}.csv`, data:new Blob([csv],{type:"text/csv;charset=utf-8"})}); }
  catch(e){ toast("Файл не сохранён"); }
}
$("#cmtFab").onclick = ()=>openComment();
$("#cmtCancel").onclick = ()=>{ if (canCloseComment()) $("#cmtDlg").close(); };
$("#cmtDlg").addEventListener("cancel", event => { if (!canCloseComment()) event.preventDefault(); });
$("#cmtDlg").addEventListener("close", syncCommentDraft);
document.addEventListener("input", e=>{
  if (e.target.matches?.("[data-cmt-editbox]")) {
    cmtEditDraft = e.target.value;
    syncCommentDraft();
  }
});
$("#cmtWhere").onchange = ()=>{ if(cmtReplyC && (cmtOpts[+$("#cmtWhere").value]||{}).step !== cmtReplyC.step_id) cmtReplyC = null; paintCmtOthers(); };
$("#cmtForm").onsubmit = e=>{ e.preventDefault(); sendComment(); };
$("#cmtBody").oninput = syncCommentDraft;
$("#cmModule").onchange = e=>{ cmModule = e.target.value; renderComments(); };
$("#cmKind").onchange = e=>{ cmKind = e.target.value; renderComments(); };
$("#cmStream").onchange = e=>{ cmStream = e.target.value; renderComments(); };
$("#cmConf").onchange = e=>{ cmOnlyConf = e.target.checked; renderComments(); };
$("#cmExport").onclick = exportComments;
document.addEventListener("click", async e=>{
  const cs = e.target.closest("[data-cmt-step]"); if(cs){ e.preventDefault(); e.stopImmediatePropagation(); openComment(cs.dataset.cmtStep); return; }
  const cfl = e.target.closest("[data-cmt-field]"); if(cfl){ e.preventDefault(); e.stopImmediatePropagation();
    if(canComment("stream")){ logEv("comment_field_open", {field:cfl.dataset.cmtField}); openComment(cfl.dataset.cmtField); }
    else toast("Комментарии к полю: " + stepPub(cfl.dataset.cmtField).map(c=>c.author).join(", "));
    return; }
  const csh = e.target.closest("[data-cmt-show]"); if(csh){ e.preventDefault(); e.stopImmediatePropagation(); openDrawer(csh.dataset.cmtShow); logEv("comments_view", {step:csh.dataset.cmtShow}); setTimeout(()=>{ const x = document.getElementById("d-cmts"); if(x) x.scrollIntoView({behavior:"smooth", block:"start"}); }, 120); return; }
  const ced = e.target.closest("[data-cmt-edit]"); if(ced){ e.preventDefault(); e.stopImmediatePropagation(); const c = (CMT.pub||[]).find(x=>x.uid===ced.dataset.cmtEdit); if(!c || !canDiscardInlineComment()) return;
    cmtEditing = c.uid; cmtEditDraft = c.body; cmtEditKind = kindOf(c); cmtDelAsk = null;
    cmtEditOriginal = {body:cmtEditDraft,kind:cmtEditKind}; syncCommentDraft(); repaintComments();
    setTimeout(()=>{ const t = document.querySelector(`[data-cmt-editbox="${CSS.escape(c.uid)}"]`); if(t){ t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, 40); return; }
  if(e.target.closest("[data-cmt-editcancel]")){ e.preventDefault(); e.stopImmediatePropagation();
    if (canDiscardInlineComment()) { resetInlineComment(); repaintComments(); } return; }
  const csv = e.target.closest("[data-cmt-editsave]"); if(csv){ e.preventDefault(); e.stopImmediatePropagation();
    const body = cmtEditDraft.trim(); if(!body){ toast("Текст пустой. Чтобы убрать комментарий, нажмите «Удалить»"); return; }
    csv.disabled = true; await ownCommentCall("vs_edit_my_comment", {p_uid:csv.dataset.cmtEditsave, p_body:body, p_kind:cmtEditKind||"as_is"}, "Комментарий исправлен", "comment_edited"); csv.disabled = false; return; }
  const cek = e.target.closest("[data-cmt-editkind]"); if(cek){ e.preventDefault(); e.stopImmediatePropagation(); cmtEditKind = cek.dataset.cmtEditkind;
    document.querySelectorAll("[data-cmt-editkind]").forEach(b=>b.classList.toggle("on", b.dataset.cmtEditkind===cmtEditKind)); syncCommentDraft(); return; }
  const ckp = e.target.closest("[data-cmt-kind]"); if(ckp){ e.preventDefault(); cmtKind = ckp.dataset.cmtKind; paintCmtOthers(); $("#cmtBody").focus(); return; }
  const cdl = e.target.closest("[data-cmt-del]"); if(cdl){ e.preventDefault(); e.stopImmediatePropagation();
    if (canDiscardInlineComment()) { cmtDelAsk = cdl.dataset.cmtDel; resetInlineComment(); repaintComments(); } return; }
  if(e.target.closest("[data-cmt-delno]")){ e.preventDefault(); e.stopImmediatePropagation(); cmtDelAsk = null; repaintComments(); return; }
  const cdy = e.target.closest("[data-cmt-delyes]"); if(cdy){ e.preventDefault(); e.stopImmediatePropagation();
    await ownCommentCall("vs_delete_my_comment", {p_uid:cdy.dataset.cmtDelyes}, "Комментарий удалён", "comment_deleted"); return; }
  const crp = e.target.closest("[data-cmt-reply]"); if(crp){ e.preventDefault(); e.stopImmediatePropagation(); const c = (CMT.pub||[]).find(x=>x.uid===crp.dataset.cmtReply); logEv("comment_reply_open", {step:c && c.step_id}); openComment(c && c.step_id, crp.dataset.cmtReply); return; }
  const cri = e.target.closest("[data-cmt-reply-in]"); if(cri){ e.preventDefault(); cmtReplyC = (CMT.pub||[]).find(x=>x.uid===cri.dataset.cmtReplyIn) || null; paintCmtOthers(); $("#cmtBody").focus(); return; }
  if(e.target.closest("[data-cmt-unreply]")){ e.preventDefault(); cmtReplyC = null; paintCmtOthers(); return; }
  const co = e.target.closest("[data-cmt-open]"); if(co){ cmModule = co.dataset.cmtOpen; cmFilter = "new"; setView("comments"); return; }
  const cf = e.target.closest("#cmSeg [data-cf]"); if(cf){ cmFilter = cf.dataset.cf; renderComments(); return; }
  if(e.target.closest("[data-cm-reset]")){ cmModule = ""; cmStream = ""; cmKind = ""; renderComments(); return; }
  const cvw = e.target.closest("#cmView [data-cv]"); if(cvw){ cmView = cvw.dataset.cv; renderComments(); return; }
  const cg = e.target.closest("[data-cgo]"); if(cg){ const c = CMT.list.find(x=>cuid(x)===cg.dataset.cgo); if(c) cmtGo(c); return; }
  const cd = e.target.closest("[data-cdone]"); if(cd){ setCommentStatus(cd.dataset.cdone, "done"); return; }
  const cr = e.target.closest("[data-creopen]"); if(cr){ setCommentStatus(cr.dataset.creopen, "new"); return; }
  const cx = e.target.closest("[data-cdel]"); if(cx){ cmDelConfirm = cx.dataset.cdel; renderComments(); return; }
  const cy = e.target.closest("[data-cdelyes]"); if(cy){ deleteComment(cy.dataset.cdelyes); return; }
});


function cardHistory(stream, step = "") {
  if (!canSeeTab("log") || isPreview()) return "";
  return `<details class="aside-box" data-history-stream="${esc(stream)}" data-history-step="${esc(step)}">
    <summary>${esc(tr("История изменений"))}</summary><div></div></details>`;
}

document.addEventListener("toggle", ({target}) => {
  if (!(target instanceof HTMLDetailsElement) || !target.open || !target.hasAttribute("data-history-stream")) return;
  renderBusinessHistory(target.lastElementChild, realNow(), target.dataset.historyStream, target.dataset.historyStep || null);
}, true);

function renderLog() {
  renderBusinessHistory($("#businessHistory"), realNow());
}

async function renderBusinessHistory(box, section, stream = null, step = null) {
  const list = document.createElement("div");
  const next = document.createElement("button");
  next.type = "button";
  next.className = "btn";
  next.textContent = tr("Загрузить ещё");
  next.hidden = true;
  box.replaceChildren(list, next);
  let cursor = 0;
  async function loadPage() {
    next.disabled = true;
    const answer = await sb.call("history", {p_reality:section,p_after:cursor,p_stream:stream,p_step:step});
    if (section !== realNow() || !list.isConnected) return;
    next.disabled = false;
    if (answer.error) {
      next.hidden = true;
      if (!cursor) list.textContent = tr("Нет доступа");
      return;
    }
    for (const row of answer.data) {
      const item = document.createElement("details");
      const title = document.createElement("summary");
      const operations = {INSERT:"Создание",UPDATE:"Изменение",DELETE:"Удаление",correct_frozen:"Исправление замороженного AS IS"};
      title.textContent = [fmtDT(row.created_at), tr(operations[row.operation] || row.operation), row.author]
        .filter(Boolean).join(" · ");
      item.append(title);
      for (const [label, value] of [["Прежнее значение", row.old_record], ["Новое значение", row.new_record], ["Причина", row.reason]]) {
        if (value == null) continue;
        const field = document.createElement("div");
        const caption = document.createElement("strong");
        caption.textContent = tr(label);
        const content = document.createElement("pre");
        content.style.whiteSpace = "pre-wrap";
        content.textContent = typeof value === "string" ? value : JSON.stringify(value, null, 2);
        field.append(caption, content);
        item.append(field);
      }
      list.append(item);
      cursor = row.id;
    }
    if (!cursor) list.textContent = tr("История пока пуста.");
    next.hidden = answer.data.length < 250;
  }
  next.onclick = loadPage;
  await loadPage();
}

/* ---------------- EVENTS ---------------- */
document.querySelectorAll(".tabs button").forEach(b=>b.onclick=()=>setView(b.dataset.view));
document.addEventListener("click", e=>{
  if(e.target.closest("#tourBtn")){ (window.introStart || window.tourStart)?.(); return; }
  const dmv = e.target.closest("[data-dmv]"); if(dmv){ moveFunction(dmv.dataset.did, +dmv.dataset.dmv); return; }
  const dhide = e.target.closest("[data-dhide]"); if(dhide){ const x = FN_ROWS.find(r=>r.id===dhide.dataset.dhide); saveFunctions([{id:x.id, active:false}], `Функция «${x.name}» скрыта`); return; }
  const dshow = e.target.closest("[data-dshow]"); if(dshow){ const x = FN_ROWS.find(r=>r.id===dshow.dataset.dshow); saveFunctions([{id:x.id, active:true}], `Функция «${x.name}» снова доступна`); return; }
  if(e.target.closest("[data-guide]")){ closeDrawer(); setView("guide"); return; }
  const c = e.target.closest("[data-open-stream]"); if(c){ currentStream=c.dataset.openStream; hlFn=""; setView("stream"); return; }
  const p = e.target.closest("[data-pick]"); if(p){ currentStream=p.dataset.pick; stepForm=null; nameEdit=false; confirmDel=null; renderStream(); return; }
  const cv = e.target.closest("[data-chev]"); if(cv){ openDrawer(cv.dataset.chev); return; }
  const bd = e.target.closest("[data-band]"); if(bd){ currentStream = bd.dataset.band; hlFn=""; setView("stream"); return; }
  const gt = e.target.closest("[data-gate]"); if(gt){ setView("map"); toggleGate(true); return; }
  if(e.target.closest("[data-rename]")){ nameEdit = true; renderStream(); const i = $("#sn-name"); if(i){ i.focus({preventScroll:true}); i.select(); } return; }
  if(e.target.closest("[data-rename-cancel]")){ nameEdit = false; renderStream(); return; }
  if(e.target.closest("[data-rename-save]")){ saveStreamName(currentStream, $("#sn-name").value, $("#sn-short").value); return; }
  const em = e.target.closest("[data-emode]"); if(em){ editMode = em.dataset.emode==="edit"; stepForm=null; confirmDel=null; renderStream(); return; }
  const insB = e.target.closest("[data-ins]"); if(insB){ stepForm={mode:"add", pos:+insB.dataset.ins}; confirmDel=null; renderStream(); return; }
  const edB = e.target.closest("[data-edit]"); if(edB){ stepForm={mode:"edit", id:edB.dataset.edit}; confirmDel=null; renderStream(); return; }
  const mvB = e.target.closest("[data-mv]"); if(mvB){ shiftStep(currentStream, mvB.dataset.mid, +mvB.dataset.mv); return; }
  const dlB = e.target.closest("[data-del]"); if(dlB){ confirmDel = dlB.dataset.del; stepForm=null; renderStream(); return; }
  const dlY = e.target.closest("[data-del-yes]"); if(dlY){ const st = STEPMAP[dlY.dataset.delYes]; confirmDel=null; if(st) mutateSteps(currentStream, arr=>{ const i=arr.findIndex(a=>a.id===st.code); if(i>=0) arr.splice(i,1); }, `Удалён шаг ${st.disp} «${st.name}»`); return; }
  if(e.target.closest("[data-del-no]")){ confirmDel=null; renderStream(); return; }
  const rs = e.target.closest("[data-reset]"); if(rs){ confirmDel="__reset"; renderStream(); return; }
  const rsY = e.target.closest("[data-reset-yes]"); if(rsY){ confirmDel=null; const sid=rsY.dataset.resetYes; mutateSteps(sid, arr=>{ arr.splice(0, arr.length, ...DEFAULTS[sid].map(x=>({id:x.id,name:x.name,content:x.content,result:x.result}))); }, "Шаги возвращены к отраслевой модели"); return; }
  const mn = e.target.closest("[data-menu]"); if(mn){ e.stopPropagation(); openRoleMenu(mn.dataset.code, mn.dataset.menu, mn); return; }
  if(!e.target.closest("#roleMenu")) closeRoleMenu();
  const rm = e.target.closest("[data-rm]"); if(rm){ removeMember(rm.dataset.code, rm.dataset.rm); return; }
  const ad = e.target.closest("[data-add]"); if(ad){ showAddSelect(ad.dataset.add); return; }
  const cf = e.target.closest("[data-confirm]"); if(cf){ confirmMembers(cf.dataset.confirm); return; }
  if(e.target.closest(".addsel")) return;
  const s = e.target.closest(".step[data-step]"); if(s && !e.target.closest(".roles")){ openDrawer(s.dataset.step); return; }
});
$("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", e=>{
  if(e.target && e.target.closest && e.target.closest("[data-rename-form]")){
    if(e.key==="Enter"){ e.preventDefault(); saveStreamName(currentStream, $("#sn-name").value, $("#sn-short").value); return; }
    if(e.key==="Escape"){ nameEdit = false; renderStream(); return; }
  }
  if(e.key==="Escape"){ if($("#roleMenu").classList.contains("on")) { closeRoleMenu(); return; } if(openStep) closeDrawer(); }
  if((e.key==="Enter"||e.key===" ") && e.target.matches && e.target.matches(".step[data-step]")){ e.preventDefault(); openDrawer(e.target.dataset.step); }
  if((e.key==="Enter"||e.key===" ") && e.target.matches && e.target.matches("[data-chev],[data-gate]")){ e.preventDefault(); e.target.click(); }
});
let menuOpenedAt = 0;
window.addEventListener("scroll", ()=>{ if(Date.now()-menuOpenedAt > 400) closeRoleMenu(); }, {passive:true});
function openRoleMenu(code, fid, anchor){
  const m = $("#roleMenu"); const r = roleOf(getDoc(code), fid);
  const opts = [["owner","Владелец","var(--navy)"],["claimant","Претендент на владение","var(--coral)"],["helper","Помощник","var(--surface-2)"],["none","Без роли","transparent"]];
  m.innerHTML = `<div class="h">${esc(fnName(fid))}, ${STEPMAP[code]?STEPMAP[code].disp:code}</div>` + opts.map(([k,t,c])=>`<button role="menuitemradio" data-setr="${k}" aria-pressed="${r===k}"><i style="background:${c}"></i>${t}</button>`).join("") + `<hr><button data-delr="1"><i style="border-color:var(--coral)"></i>Убрать с шага</button>`;
  m.querySelectorAll("[data-setr]").forEach(b=>b.onclick=()=>{ closeRoleMenu(); setRole(code, fid, b.dataset.setr); });
  m.querySelector("[data-delr]").onclick = ()=>{ closeRoleMenu(); removeMember(code, fid); };
  const rc = anchor.getBoundingClientRect();
  m.classList.add("on"); menuOpenedAt = Date.now();
  const w = m.offsetWidth, hh = m.offsetHeight;
  m.style.left = Math.max(8, Math.min(rc.left, window.innerWidth - w - 8)) + "px";
  m.style.top = (rc.bottom + hh + 8 > window.innerHeight ? rc.top - hh - 6 : rc.bottom + 6) + "px";
  const first = m.querySelector('[aria-pressed="true"]') || m.querySelector("button"); first && first.focus({preventScroll:true});
}
function closeRoleMenu(){ const m=$("#roleMenu"); if(m) m.classList.remove("on"); }
function showAddSelect(code){
  const wrap = document.querySelector(`[data-addwrap="${code}"]`); if(!wrap) return;
  const mem = memberList(code);
  const fns = allFns().filter(f=>!mem.includes(f.id));
  let grp = "", opts = `<option value="">Выберите функцию…</option>`;
  fns.forEach(f=>{ if(f.group!==grp){ if(grp) opts+="</optgroup>"; grp=f.group; opts+=`<optgroup label="${esc(grp)}">`; } opts+=`<option value="${f.id}">${esc(f.name)}</option>`; });
  if(grp) opts += "</optgroup>";
  wrap.innerHTML = `<select class="addsel" aria-label="Добавить функцию на шаг">${opts}</select>`;
  const sel = wrap.querySelector("select"); sel.focus();
  sel.onchange = ()=>{ if(sel.value) addMember(code, sel.value); };
  sel.onblur = ()=>{ setTimeout(()=>{ if(document.activeElement!==sel && curView()==="stream") renderStream(); }, 150); };
}
document.querySelectorAll("#modeSeg button").forEach(b=>b.onclick=()=>{ mapMode=b.dataset.mode; applyMode(); });
$("#gateBtn").onclick = ()=>toggleGate();
$("#printBtn").onclick = printView;
$("#whyBtn").onclick = ()=>{ whyOpen = !whyOpen; try{ localStorage.setItem("vs-why", whyOpen ? "1" : "0"); }catch(e){} renderWhy(); if(whyOpen) $("#whyBox").scrollIntoView({behavior:"smooth", block:"nearest"}); };
document.querySelectorAll("#regSeg button").forEach(b=>b.onclick=()=>{ regFilter=b.dataset.f; renderRegister(); });
$("#exportBtn").onclick = exportCsv;
$("#chainHl").onchange = e=>{ chainHl = e.target.value; renderChain(); };
$("#chainFn").onchange = e=>{ chainFnId = e.target.value; renderChain(); };
$("#chainOwner").onchange = e=>{ chainOwner = e.target.checked; renderChain(); };
$("#dictAdd").onsubmit = e=>{ e.preventDefault(); const id = addFunction($("#dAddName").value, $("#dAddEn").value, $("#dAddGrp").value); if(id){ $("#dAddName").value=""; $("#dAddEn").value=""; setTimeout(()=>$("#dAddName").focus(), 30); } };
$("#chainStream").onchange = e=>{ chainStream = e.target.value; renderChain(); };
$("#presentBtn").onclick = async ()=>{
  const v = document.getElementById("v-chain"); v.classList.add("present");
  try{ if(v.requestFullscreen) await v.requestFullscreen(); }catch(err){}
};
$("#presentExit").onclick = ()=>{ if(document.fullscreenElement) document.exitFullscreen(); else document.getElementById("v-chain").classList.remove("present"); };
document.addEventListener("fullscreenchange", ()=>{ if(!document.fullscreenElement) document.getElementById("v-chain").classList.remove("present"); });
$("#addFnBtn").onclick = ()=>{
  if(!isAdmin()){ toast("Добавлять функции в справочник может администратор"); return; }
  const id = addFunction($("#newFnName").value, "", "Добавлено на сессии");
  if(id){ currentFn = id; $("#newFnName").value = ""; renderFunctions(); }
};
window.matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", ()=>{ if(curView()==="map") renderMap(); });

$("#langBtn").onclick = ()=>setLang(LANG==="en" ? "ru" : "en");
paintReality();
startTranslator();
applyLang();
dlCap = browserDownloads;
window.acceptValueStreams = async (client, state) => {
  const first = !sb;
  const accessBefore = JSON.stringify(grants);
  sb = client;
  grants = state.grants;
  const accessAfter = JSON.stringify(grants);
  me = { id: state.uid || "", label: state.name, display_name: state.name };
  if (!canSection(REALITY)) REALITY = canSection("asis") ? "asis" : "tobe";
  if (first && LANG !== state.lang) { LANG = state.lang; applyLang(); }
  if (!first && accessBefore === accessAfter) {
    if (LANG !== state.lang) setLang(state.lang);
    applyTabAccess();
    return;
  }
  if (!first) {
    lockApp(tr("Загрузка…"));
    document.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
    closeDrawer();
    ASIS_PUB = null;
    window.brInvalidate?.();
    boardRevision = null;
    if (LANG !== state.lang) { LANG = state.lang; applyLang(); }
  }
  try {
    await loadAll();
    void refreshDrafts();
    unlockApp();
    setSync(true, tr("Общая доска"));
    paintReality();
    applyTabAccess();
    renderAll();
    if (first) window.tourMaybeStart?.();
  } catch {
    lockApp(tr("Модуль не загрузился. Обновите страницу."));
  }
};

function openFrozenCorrection(entity, object) {
  const stream = entity === "stream" ? object.id : object.stream.id;
  if (!canCorrect(stream) || boardRevision === null) return;
  const revision = boardRevision;
  const fields = entity === "stream"
    ? [["name", "Название потока", object.name], ["short_name", "Короткое название", object.short]]
    : [["name", "Название шага", object.name], ["content", "Содержание", object.content],
       ["result", "Результат", object.result], ["gap_note", "Зона неопределённости", object.gap],
       ["owner_metric", "Метрика", getDoc(object.code).metric], ["metric_target", "Целевое значение", getDoc(object.code).target]];
  const dialog = $("#frozenCorrection");
  dialog.innerHTML = `<form class="stepform">
    <h3>${esc(tr("Исправить замороженный AS IS"))}</h3>
    ${fields.map(([key,label,value]) => `<label class="field">${esc(tr(label))}
      <textarea name="${key}" rows="2" ${key === "name" ? "required" : ""}>${esc(value)}</textarea></label>`).join("")}
    <label class="field">${esc(tr("Причина исправления"))}<textarea name="reason" required maxlength="2000" rows="3"></textarea></label>
    <p role="alert"></p>
    <div class="acts"><button type="submit" class="btn primary">${esc(tr("Сохранить"))}</button>
    <button type="button" class="btn" data-cancel-correction>${esc(tr("Отмена"))}</button></div>
  </form>`;
  const form = dialog.querySelector("form");
  form.querySelector("[data-cancel-correction]").onclick = () => dialog.close();
  form.onsubmit = async event => {
    event.preventDefault();
    const values = new FormData(form);
    const reason = values.get("reason").trim();
    const patch = Object.fromEntries(fields.flatMap(([key, , original]) =>
      values.get(key) === String(original ?? "") ? [] : [[key, values.get(key) || null]]));
    const message = form.querySelector("[role=alert]");
    if (!reason || !Object.keys(patch).length) {
      message.textContent = tr(!reason ? "Укажите причину исправления" : "Внесите изменение");
      return;
    }
    const save = form.querySelector("[type=submit]");
    save.disabled = true;
    const result = await sb.call("correct", {
      p_stream:stream, p_entity:entity, p_id:entity === "stream" ? object.id : object.code,
      p_patch:patch, p_reason:reason, p_revision:revision,
    });
    if (!dialog.open) return;
    save.disabled = false;
    if (result.error) {
      message.textContent = tr(result.error.code === "40001" ? "Данные изменились. Откройте форму заново." : "Не удалось сохранить");
      if (result.error.code === "40001") scheduleReload(0);
      return;
    }
    dialog.close();
    await loadAll();
    renderAll();
    toast(tr("Исправление сохранено"));
  };
  dialog.showModal();
}
document.addEventListener("click", event => {
  const stream = event.target.closest("[data-frozen-stream]")?.dataset.frozenStream;
  const step = event.target.closest("[data-frozen-step]")?.dataset.frozenStep;
  if (stream && SMAP[stream]) openFrozenCorrection("stream", SMAP[stream]);
  if (step && STEPMAP[step]) openFrozenCorrection("step", STEPMAP[step]);
});
