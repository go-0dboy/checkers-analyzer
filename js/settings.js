/**
 * @module settings
 * Шестерёнка + модалка. Темы/скины; видимость панелей; колонки слева/справа;
 * порядок стрелками (центральные сверху, разделитель, правые, разделитель, левые);
 * поведение: автоход, автобой, скорость автобоя (слайдер).
 */
import { savePrefs, loadPrefs } from './storage.js';
import { analysisPrefs, HASH_SIZES } from './analysis-options.js';
import { THEME_IDS, BOARD_IDS, updateThemeMenu, updateBoardMenu } from './themes.js';

const DEFAULT_PANELS = { players: false, notation: true, library: true, openings: true, gamesdb: true, archive: true, setupTags: true, setupFen: true, analysis: true, review: true };
export function getPanelPrefs() { const p = loadPrefs(); return Object.assign({}, DEFAULT_PANELS, p.panels || {}); }

const DEFAULT_SIDES = {notation: 'right', library: 'left', openings: 'left', gamesdb: 'right', archive: 'right', setupTags: 'right', analysis: 'right', review: 'right' };
export function getSidePrefs() { return {...DEFAULT_SIDES}; }

const DEFAULT_ORDER = {
  analyze: {notation: 0, library: 1, archive: 2, openings: 3, gamesdb: 4, analysis: 5, review: 6 },
  setup:   { setupTags: 0 }, 
};
export function getOrderPrefs() {
  const p = loadPrefs(); const o = p.order || {};
  const ranks=Object.assign({},DEFAULT_ORDER.analyze,o.analyze||{});
  const tabs=Object.keys(DEFAULT_ORDER.analyze).filter(k=>k!=='archive').sort((a,b)=>ranks[a]-ranks[b]);
  // R41 introduces the requested default position even for R40 saved orders.
  // Subsequent explicit reordering stays fully user-controlled.
  if(p.archiveOrderFix===true&&Number.isFinite(o.analyze?.archive))tabs.splice(0,tabs.length,...Object.keys(DEFAULT_ORDER.analyze).sort((a,b)=>ranks[a]-ranks[b]));
  else tabs.splice(tabs.indexOf('library')+1,0,'archive');
  return {analyze:Object.fromEntries(tabs.map((k,i)=>[k,i])),setup:Object.assign({}, DEFAULT_ORDER.setup, o.setup||{})};
}
const MODE_OF = {notation: 'analyze', openings: 'analyze', library: 'analyze', gamesdb: 'analyze', archive: 'analyze', setupTags: 'setup', analysis: 'analyze', review: 'analyze' };

const DELAY_MIN = 100, DELAY_MAX = 1500, DELAY_STEP = 100, DELAY_DEF = 400;
const clampDelay = (v) => { const n = Number(v); if (!Number.isFinite(n)) return DELAY_DEF; return Math.min(DELAY_MAX, Math.max(DELAY_MIN, Math.round(n / DELAY_STEP) * DELAY_STEP)); };
export function getAutoPrefs() { const p = loadPrefs(); return { move: p.autoMove !== false, capture: p.autoCapture !== false, delay: clampDelay(p.autoDelay) }; }

const THEME_NAMES = { dark: 'Орех', light: 'Пергамент', forest: 'Изумруд', midnight: 'Полночь', stone: 'Камень', wine: 'Бордо', teal: 'Океан' };
const BOARD_NAMES = { classic: 'Классика', marble: 'Мрамор', green: 'Сукно', cherry: 'Вишня', ocean: 'Океан', graphite: 'Графит', sand: 'Песок' };
const PANEL_LABELS = {
  players: 'Панель игроков', notation: 'Панель нотации',
  openings: 'Панель дебютов', library: 'Панель библиотеки', gamesdb: 'База партий', archive: 'Архив',
  setupTags: 'Панель тегов', setupFen: 'Панель FEN',
  analysis: 'Панель анализа', review: 'Панель разбора',
};

function applyTheme(id) { if (!THEME_IDS.includes(id)) return; document.documentElement.dataset.theme = id; savePrefs({ theme: id }); updateThemeMenu(); }
function applyBoard(id) { if (!BOARD_IDS.includes(id)) return; document.documentElement.dataset.board = id; savePrefs({ board: id }); updateBoardMenu(); document.dispatchEvent(new CustomEvent('app:board-style')); }

export function initSettings() {
  if(globalThis.CheckersAndroid)document.getElementById('gdb-autosave-setting')?.setAttribute('hidden','');
  const gear = document.getElementById('settings-toggle');
  const modal = document.getElementById('settings-modal');
  if (!gear || !modal) return;

  const themeBox = modal.querySelector('#set-themes');
  const boardBox = modal.querySelector('#set-boards');
  themeBox.innerHTML = THEME_IDS.map((id) => `<button class="set-opt" data-set-theme="${id}"><span class="set-swatch set-swatch-${id}"></span><span class="set-name">${THEME_NAMES[id] || id}</span></button>`).join('');
  boardBox.innerHTML = BOARD_IDS.map((id) => `<button class="set-opt" data-set-board="${id}"><span class="set-swatch set-board-${id}"></span><span class="set-name">${BOARD_NAMES[id] || id}</span></button>`).join('');
  themeBox.addEventListener('click', (e) => { const b = e.target.closest('[data-set-theme]'); if (!b) return; applyTheme(b.dataset.setTheme); refreshActive(); });
  boardBox.addEventListener('click', (e) => { const b = e.target.closest('[data-set-board]'); if (!b) return; applyBoard(b.dataset.setBoard); refreshActive(); });

  modal.addEventListener('change', (e) => {
    if (e.target.matches('input[data-panel]')) {
      const p = loadPrefs(); const panels = Object.assign({}, DEFAULT_PANELS, p.panels || {});
      panels[e.target.dataset.panel] = e.target.checked; savePrefs({ panels });
      document.dispatchEvent(new CustomEvent('app:settings'));
    }
  });

  modal.querySelectorAll('input[data-auto]').forEach((cb) => cb.addEventListener('change', () => {
    savePrefs(cb.dataset.auto === 'move' ? { autoMove: cb.checked } : { autoCapture: cb.checked });
  }));
  
  const sliders=[
    {id:'ai-depth',pref:'analysisDepth',read:p=>p.depth,value:Number,label:v=>String(v)},
    {id:'ai-lines',pref:'aiLines',read:p=>p.lines,value:Number,label:v=>String(v)},
    {id:'ai-hash',pref:'aiHashMb',read:p=>HASH_SIZES.indexOf(p.hashMb),value:v=>HASH_SIZES[Number(v)],label:v=>v+' МБ'},
  ].map(s=>({...s,input:modal.querySelector('#'+s.id),output:modal.querySelector('#'+s.id+'-val')}));
  function showSlider(s){
    const label=s.label(s.value(s.input.value));
    s.output.textContent=label;s.input.setAttribute('aria-valuetext',label);
  }
  function syncSearchOptions(){
    const p=analysisPrefs(loadPrefs());
    for(const s of sliders){s.input.value=s.read(p);showSlider(s);}
  }
  for(const s of sliders){
    s.input.addEventListener('input',()=>showSlider(s));
    s.input.addEventListener('change',()=>{
      savePrefs({[s.pref]:s.value(s.input.value)});
      syncSearchOptions();document.dispatchEvent(new CustomEvent('app:settings'));
    });
  }
  const arrowRange=modal.querySelector('#ai-arrow-count'),arrowVal=modal.querySelector('#ai-arrow-count-val');
  function syncArrowCount(){arrowRange.value=Math.max(1,Math.min(5,Number(loadPrefs().aiArrowCount)||3));arrowVal.textContent=arrowRange.value;}
  arrowRange.addEventListener('input',()=>arrowVal.textContent=arrowRange.value);
  arrowRange.addEventListener('change',()=>{savePrefs({aiArrowCount:Number(arrowRange.value)});document.dispatchEvent(new CustomEvent('app:settings'));});
  const aiRange = modal.querySelector('#ai-time-range');
  const aiVal = modal.querySelector('#ai-time-val');
  const aiHint = modal.querySelector('#ai-time-hint');
  function syncAiTime() {
    if (!aiRange) return;
    const t = Math.max(300,analysisPrefs(loadPrefs()).timeMs);
    aiRange.value = t;
    if (aiVal) aiVal.textContent = (t / 1000).toFixed(1) + ' с';
    if (aiHint) {
      aiHint.textContent = t >= 2500
        ? 'Больше времени на поиск; выше нагрузка на процессор и батарею'
        : t >= 1500 ? 'умеренное потребление ресурсов' : 'Экономный режим; фактическая глубина может быть меньше установленной';
      aiHint.classList.toggle('warn', t >= 2500);
    }
  }
  aiRange?.addEventListener('input', () => { if(aiVal)aiVal.textContent=(Number(aiRange.value)/1000).toFixed(1)+' с'; });
  aiRange?.addEventListener('change', () => {
    savePrefs({ aiTime: Number(aiRange.value) });syncAiTime();document.dispatchEvent(new CustomEvent('app:settings'));
  });
  

  const PREF_DEFAULTS = { showCoordinates:true, gdbAutosave: false, analysisOn: true, aiArrow: true, aiKnowledge: true, aiOpeningBook:true, aiGrade:true, aiClassicEval:false };
  modal.querySelectorAll('input[data-pref]').forEach((cb) => cb.addEventListener('change', () => {
    savePrefs({ [cb.dataset.pref]: cb.checked });
    document.dispatchEvent(new CustomEvent('app:settings'));
  }));

  const delayRange = modal.querySelector('#auto-delay-range');
  const delayVal = modal.querySelector('#auto-delay-val');
  function syncSpeed() { const d = getAutoPrefs().delay; if (delayRange) delayRange.value = d; if (delayVal) delayVal.textContent = (d / 1000).toFixed(1) + ' с'; }
  delayRange?.addEventListener('input', () => { savePrefs({ autoDelay: clampDelay(Number(delayRange.value)) }); syncSpeed(); });

  function refreshActive() {
    const t = document.documentElement.dataset.theme, b = document.documentElement.dataset.board;
    themeBox.querySelectorAll('[data-set-theme]').forEach((el) => el.classList.toggle('active', el.dataset.setTheme === t));
    boardBox.querySelectorAll('[data-set-board]').forEach((el) => el.classList.toggle('active', el.dataset.setBoard === b));
  }

  function orderedTabs(){
    const order=getOrderPrefs().analyze;
    return ['notation','library','openings','gamesdb','analysis','review','archive'].sort((a,b)=>order[a]-order[b]);
  }
  function buildRow(key,list=[]) {
    const i=list.indexOf(key);
    const controls=i<0?'':`<span class="set-order" data-order-for="${key}"><button type="button" data-order="up" title="Левее" ${i===0?'disabled':''}>↑</button><button type="button" data-order="down" title="Правее" ${i===list.length-1?'disabled':''}>↓</button></span>`;
    return `<div class="set-row"><label class="set-check"><input type="checkbox" data-panel="${key}" ${getPanelPrefs()[key]?'checked':''}> ${PANEL_LABELS[key]}</label>${controls}</div>`;
  }
  function renderPanelRows(){
    const list=orderedTabs();
    const a=document.getElementById('set-analyze-rows'),b=document.getElementById('set-setup-rows');
    const divider='<div class="set-divider" role="separator"></div>';
    const next=buildRow('players')+divider+list.map(k=>buildRow(k,list)).join('');
    const setup=buildRow('setupFen')+divider+buildRow('setupTags');
    if(a.dataset.layout!==next){a.innerHTML=next;a.dataset.layout=next;}
    if(b.dataset.layout!==setup){b.innerHTML=setup;b.dataset.layout=setup;}

  }
  modal.addEventListener('click',e=>{
    const b=e.target.closest('.set-order button');if(!b)return;
    const list=orderedTabs(),key=b.closest('[data-order-for]').dataset.orderFor,i=list.indexOf(key),j=i+(b.dataset.order==='up'?-1:1);
    if(j<0||j>=list.length)return;
    [list[i],list[j]]=[list[j],list[i]];
    const order=getOrderPrefs();order.analyze=Object.fromEntries(list.map((k,n)=>[k,n]));
    savePrefs({order,archiveOrderFix:true});renderPanelRows();document.dispatchEvent(new CustomEvent('app:settings'));
  });

  function syncBoxes() {
    const panels = getPanelPrefs();
    modal.querySelectorAll('input[data-panel]').forEach((cb) => { cb.checked = !!panels[cb.dataset.panel]; });
    const ap = getAutoPrefs();
    modal.querySelectorAll('input[data-auto]').forEach((cb) => { cb.checked = cb.dataset.auto === 'move' ? ap.move : ap.capture; });
    modal.querySelectorAll('input[data-pref]').forEach((cb) => {
      cb.checked = (loadPrefs()[cb.dataset.pref] ?? PREF_DEFAULTS[cb.dataset.pref] ?? false);
    });
  }

  const open = () => { if(!modal.hidden)return; document.dispatchEvent(new CustomEvent('app:settings-open')); syncSearchOptions(); syncAiTime(); syncArrowCount(); syncSpeed(); renderPanelRows(); syncBoxes(); refreshActive(); modal.hidden = false; };
  const close = () => { if(modal.hidden)return;modal.hidden = true;document.dispatchEvent(new CustomEvent('app:settings-close')); };

  gear.addEventListener('click', (e) => { e.stopPropagation(); open(); });
  modal.addEventListener('click', (e) => { if (e.target === modal || e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) close(); });
}