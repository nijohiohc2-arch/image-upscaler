import { resample, sharpen } from './classic.js';
import { initEngine, upscale4x, engine } from './ai.js';

const $ = s => document.querySelector(s);
const fmt = n => n.toLocaleString('ko-KR');
const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const MAX_PX = IOS ? 16e6 : 50e6, MAX_SIDE = 16384, MAX_INPUT_PX = IOS ? 24e6 : 80e6;
const SLOW_SEC = 120; // 자동 모드에서 AI 예상시간이 이보다 길면 빠른 방식으로 전환
const METHOD_NAME = { ai: 'AI 고화질', lanczos: 'Lanczos', bicubic: '바이큐빅', bilinear: '쌍선형' };

const S = {
  runId: 0, imgId: 0, src: null, w: 0, h: 0, alpha: false, name: 'image',
  scale: 2, method: 'ai', userMethod: false, userFormat: false, userScale: false,
  aiBase: null, aiAbort: null, effMethod: null, ms: 0, blobP: null, blobKey: '', zoom: 'fit', done: false,
};
window.__S = S; window.__engine = engine; // 디버그/테스트용

/* ---------- 공통 UI ---------- */
function msg(t, cls) { const s = $('#status'); s.textContent = t || ''; s.className = 'status' + (cls ? ' ' + cls : ''); }
function heroErr(t) { const e = $('#heroErr'); e.textContent = t || ''; e.hidden = !t; }
// 상태: empty(사진 없음) → ready(사진 올림, 조건 고르는 중) → working(처리 중) → done(결과)
function setState(st) {
  document.body.dataset.state = st;
  $('#hero').hidden = st !== 'empty';
  $('#work').hidden = st === 'empty';
  $('#overlay').hidden = st !== 'working';
  $('#cmpBar').hidden = st !== 'done';
  $('#save').hidden = st !== 'done';
  const showStart = st === 'ready' || st === 'done';
  $('#start').hidden = !showStart;
  $('#start').classList.toggle('ghost', st === 'done');
  $('#start').classList.toggle('primary', st !== 'done');
  document.querySelectorAll('#seg button, #mgrid button').forEach(b => b.disabled = st === 'working' || (b.dataset.s && !okScale(+b.dataset.s)));
  refreshSettings();
  if (st === 'ready') { $('#tagAfter').textContent = ''; setZoom('fit'); }
  syncActH();
}
function refreshSettings() {
  const btns = [...document.querySelectorAll('#seg button')];
  btns.forEach(b => {
    const k = +b.dataset.s; b.disabled = b.disabled || !okScale(k);
    b.querySelector('.out').textContent = okScale(k) ? `${fmt(S.w * k)}×${fmt(S.h * k)}` : '너무 큼';
    const badge = b.querySelector('.rec'); if (badge) badge.remove();
    if (k === recScale() && okScale(k)) { const r = document.createElement('em'); r.className = 'rec'; r.textContent = '추천'; b.appendChild(r); }
  });
  const rec = recScale();
  $('#scaleHint').textContent = S.src ? (S.scale === rec ? `추천 배율은 ${rec}×예요. 다른 배율도 고를 수 있어요.` : `추천 배율: ${rec}× (원본 크기에 맞춰 고른 값이에요)`) : '';
  [...document.querySelectorAll('#mgrid button')].forEach(b => b.setAttribute('aria-checked', String(b.dataset.m === S.method)));
  $('#sharpF').hidden = S.method === 'ai';
  if (S.src) $('#imgSize').textContent = `원본 ${fmt(S.w)}×${fmt(S.h)}`;
  const dirty = S.done && resultDirty();
  $('#startLabel').innerHTML = S.done ? (dirty ? '바뀐 조건으로 다시 시작<span class="start-sub">현재 결과는 새 결과로 바뀌어요</span>' : '다시 업스케일') : `업스케일 시작<span class="start-sub">${S.scale}× · ${METHOD_NAME[S.method]}</span>`;
}
function recScale() { return S.w * S.h <= 1.2e6 ? 4 : 2; }
function settingsChanged() {
  refreshSettings();
  if (!S.src) return;
  const st = document.body.dataset.state, k = S.scale;
  if (st === 'ready') $('#info').textContent = `결과 크기 ${fmt(S.w * k)}×${fmt(S.h * k)} · 조건을 고른 뒤 아래 「업스케일 시작」을 누르세요.`;
  else if (st === 'done') msg(resultDirty() ? '조건이 바뀌었어요. 「바뀐 조건으로 다시 시작」을 누르면 새로 만들어요.' : '');
}

function settingsKey() { return [S.scale, S.method, S.method === 'ai' ? '' : $('#sharp').value].join('|'); }
function resultDirty() { return S.resultKey !== settingsKey(); }
function setProg(p, title, sub, skip) {
  if (p != null) { $('#progbar').style.width = Math.round(p * 100) + '%'; $('#progbar').parentElement.setAttribute('aria-valuenow', Math.round(p * 100)); }
  if (title != null) $('#ovTitle').textContent = title;
  if (sub != null) $('#ovSub').textContent = sub;
  if (skip != null) $('#skipAi').hidden = !skip;
}
const secs = s => s < 60 ? `${Math.max(1, Math.round(s))}초` : `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초`;
const bytes = n => n > 1048576 ? (n / 1048576).toFixed(1) + 'MB' : Math.round(n / 1024) + 'KB';

/* ---------- 테마 ---------- */
const THEMES = ['auto', 'light', 'dark'];
function applyTheme(t) { if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t; }
let theme = localStorage.getItem('theme') || 'auto'; applyTheme(theme);
$('#theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % 3]; localStorage.setItem('theme', theme); applyTheme(theme);
  $('#theme').title = '화면 모드: ' + { auto: '자동', light: '밝게', dark: '어둡게' }[theme];
});

/* ---------- 엔진 예열(처음 건드릴 때 한 번) ---------- */
let warmed = false;
function warm() {
  if (warmed || (navigator.connection && navigator.connection.saveData)) return; warmed = true;
  initEngine(null).catch(() => {});
}
['pointerdown', 'dragenter', 'touchstart', 'paste'].forEach(ev => window.addEventListener(ev, warm, { once: true, passive: true }));

/* ---------- 불러오기 ---------- */
async function loadFile(file) {
  if (!file || !(file.type || '').startsWith('image/')) { heroErr('이미지 파일만 열 수 있어요.'); return; }
  warm(); heroErr('');
  try {
    let bmp;
    try { bmp = await createImageBitmap(file); }
    catch (e) { bmp = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(file); }); }
    const w = bmp.width, h = bmp.height;
    if (!w || !h || w * h > MAX_INPUT_PX) { heroErr(`사진이 너무 커요 (${fmt(w)}×${fmt(h)}). 더 작은 사진으로 시도해 주세요.`); return; }
    const cv = $('#before'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    S.src = ctx.getImageData(0, 0, w, h); S.w = w; S.h = h;
    if (bmp.close) bmp.close();
    S.alpha = false;
    const d = S.src.data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 255) { S.alpha = true; break; }
    S.name = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[^\w가-힣\- ]+/g, '_') || 'image';
    S.imgId++; S.aiBase = null; S.done = false; S.blobP = null; S.userScale = false;
    autoScale();
    $('#after').width = 1; $('#after').height = 1;
    $('#cmp').value = 50; setCmp();
    if (!S.userFormat) $('#format').value = (S.alpha || w * h * S.scale * S.scale <= 12e6) ? 'png' : 'jpg';
    syncFormat();
    S.resultKey = null; S.runId++; // 이전에 돌던 처리가 있으면 무효화
    setState('ready'); fit();
    settingsChanged();
    msg('');
  } catch (e) {
    console.error(e);
    heroErr('이 파일을 읽을 수 없어요. PNG, JPG, WebP 같은 일반 사진 파일인지 확인해 주세요.');
    if (!S.src) setState('empty');
  }
}
function okScale(k) { return S.w * k * S.h * k <= MAX_PX && S.w * k <= MAX_SIDE && S.h * k <= MAX_SIDE; }
function autoScale() {
  if (!S.userScale) S.scale = S.w * S.h <= 1.2e6 ? 4 : 2;
  refreshScale();
}
function refreshScale() {
  const btns = [...document.querySelectorAll('#seg button')];
  btns.forEach(b => b.disabled = !okScale(+b.dataset.s));
  if (!okScale(S.scale)) { const ok = btns.filter(b => !b.disabled).map(b => +b.dataset.s); S.scale = ok.length ? Math.max(...ok) : 0; }
  btns.forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.s === S.scale)));
}

/* ---------- 실행 ---------- */
function aiLimit() { return IOS ? 1e6 : (engine.backend === 'wasm' ? 2e6 : 6e6); }

async function run() {
  if (!S.src || !S.scale) { if (S.src) msg('이미지가 너무 커서 키울 수 없어요. 더 작은 사진을 올려 주세요.', 'err'); return; }
  S.aiAbort = null;
  const id = ++S.runId, cancelled = () => id !== S.runId || !!S.aiAbort;
  S.done = false; S.blobP = null; S.blobKey = '';
  document.body.classList.remove('has-result');
  setState('working'); fit(); msg('');
  $('#info').textContent = `${fmt(S.w)}×${fmt(S.h)} → ${fmt(S.w * S.scale)}×${fmt(S.h * S.scale)} 만드는 중…`; $('#saveLabel').textContent = '다운로드';
  $('#viewport').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const t0 = performance.now(), k = S.scale, W = S.w, H = S.h, oW = W * k, oH = H * k;
  let eff = S.method, note = '';
  setProg(0, '준비 중…', '', false);
  try {
    if (eff === 'ai') {
      if (W * H > aiLimit() && engine.ready || W * H > 6e6) { eff = 'lanczos'; note = `사진이 커서(${(W * H / 1e6).toFixed(1)}MP) 빠른 방식으로 키웠어요. AI는 작은 사진(약 ${(aiLimit() / 1e6).toFixed(0)}MP 이하)에 가장 잘 맞아요.`; }
    }
    if (eff === 'ai' && !S.aiBase) {
      setProg(0, 'AI 엔진 준비 중…', '처음 한 번만 모델(약 5MB)을 내려받아요', false);
      try {
        await initEngine(p => { if (id === S.runId) setProg(p * .9, null, `모델 내려받는 중 ${Math.round(p * 100)}%`); });
        if (id !== S.runId) return;
        if (W * H > aiLimit()) { eff = 'lanczos'; note = `이 기기에서는 AI가 ${(aiLimit() / 1e6).toFixed(0)}MP까지라 빠른 방식으로 키웠어요. (현재 ${(W * H / 1e6).toFixed(1)}MP)`; }
      } catch (e) {
        console.warn(e); if (id !== S.runId) return;
        eff = 'lanczos'; note = 'AI 엔진을 불러오지 못해 빠른 방식(Lanczos)으로 키웠어요. 확대 방식에서 AI를 다시 고르고 시작할 수 있어요.';
      }
    }
    if (eff === 'ai') {
      try {
        if (!S.aiBase) {
          const gpu = engine.backend === 'webgpu';
          setProg(0, 'AI로 선명하게 키우는 중…', gpu ? 'GPU 가속 사용 중' : '내 기기에서 계산 중 · 큰 사진은 시간이 걸려요', true);
          const base = await upscale4x(S.src.data, W, H, (p, eta) => {
            if (id !== S.runId) return;
            setProg(p, null, `${Math.round(p * 100)}%` + (eta != null ? ` · 약 ${secs(eta)} 남음` : '') + (gpu ? ' · GPU' : ' · CPU'), true);
          }, cancelled);
          if (id !== S.runId) return;
          const cv = document.createElement('canvas'); cv.width = W * 4; cv.height = H * 4;
          const bd = new ImageData(base, W * 4, H * 4);
          if (S.alpha) { // 투명도는 AI 대신 Lanczos로
            setProg(.96, '투명 영역 처리 중…', '', false);
            const a = new Uint8ClampedArray(W * H * 4);
            for (let i = 0; i < a.length; i += 4) { const v = S.src.data[i + 3]; a[i] = a[i + 1] = a[i + 2] = v; a[i + 3] = 255; }
            const ar = await resample(a, W, H, W * 4, H * 4, 'lanczos', false, null, cancelled);
            for (let i = 0; i < base.length; i += 4) base[i + 3] = ar.data[i];
          }
          cv.getContext('2d').putImageData(bd, 0, 0);
          S.aiBase = { id: S.imgId, canvas: cv };
        }
        setProg(.98, '마무리 중…', '', false);
        const out = $('#after'); out.width = oW; out.height = oH;
        const ctx = out.getContext('2d');
        ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
        if (k === 4) ctx.drawImage(S.aiBase.canvas, 0, 0);
        else {
          // 4배 결과를 한 번에 줄이면 계단이 생기므로 2배씩 단계적으로 축소
          let cur = S.aiBase.canvas;
          while (cur.width / 2 >= oW * 1.0001 && cur.width > oW * 1.5) {
            const t = document.createElement('canvas'); t.width = Math.round(cur.width / 2); t.height = Math.round(cur.height / 2);
            const tc = t.getContext('2d'); tc.imageSmoothingQuality = 'high'; tc.drawImage(cur, 0, 0, t.width, t.height); cur = t;
          }
          ctx.drawImage(cur, 0, 0, oW, oH);
        }
      } catch (e) {
        if (id !== S.runId) return;
        if (S.aiAbort) { S.aiAbort = null; note = 'AI를 건너뛰고 빠른 방식으로 키웠어요.'; eff = 'lanczos'; }
        else { console.error(e); eff = 'lanczos'; note = 'AI 처리 중 문제가 생겨 빠른 방식(Lanczos)으로 키웠어요.'; }
      }
    }
    if (eff !== 'ai') {
      const m = S.method === 'ai' ? 'lanczos' : S.method;
      setProg(0, '키우는 중…', '', false);
      const cl = () => id !== S.runId;
      const out = await resample(S.src.data, W, H, oW, oH, m, S.alpha, p => { if (id === S.runId) setProg(p * .85); }, cl);
      const amt = S.method === 'ai' ? 0.6 : $('#sharp').value / 100 * 1.5; // AI에서 넘어온 폴백은 기본 선명도
      if (amt > 0) await sharpen(out, amt, p => { if (id === S.runId) setProg(.85 + p * .14); }, cl);
      const cv = $('#after'); cv.width = oW; cv.height = oH; cv.getContext('2d').putImageData(out, 0, 0);
      eff = m;
    }
  } catch (e) {
    if (id !== S.runId) return;
    console.error(e);
    S.done = false; setState('ready');
    msg('메모리가 부족해 만들지 못했어요. 배율을 낮추거나 더 작은 사진으로 시도해 보세요.', 'err');
    $('#after').width = 1; $('#after').height = 1; return;
  }
  if (id !== S.runId) return;
  S.effMethod = eff; S.ms = performance.now() - t0; S.done = true;
  S.resultKey = settingsKey();
  setState('done'); fit();
  $('#tagAfter').textContent = `결과 · ${k}×`;
  $('#info').textContent = `${fmt(W)}×${fmt(H)} → ${fmt(oW)}×${fmt(oH)} (${(oW * oH / 1e6).toFixed(1)}MP) · ${METHOD_NAME[eff]}${eff === 'ai' ? (engine.backend === 'webgpu' ? ' · GPU' : ' · CPU') : ''} · ${(S.ms / 1000).toFixed(1)}초`;
  msg(note, note ? '' : '');
  refreshScale(); prepBlob();
  window.__lastRun = { eff, ms: S.ms, w: oW, h: oH, backend: engine.backend, note };
}

/* ---------- 저장 ---------- */
function outCanvasForSave(cv, f) {
  if (f === 'jpg' && S.alpha) {
    const t = document.createElement('canvas'); t.width = cv.width; t.height = cv.height;
    const c = t.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, t.width, t.height); c.drawImage(cv, 0, 0); return t;
  }
  return cv;
}
function syncFormat() { $('#qf').hidden = $('#format').value === 'png'; }
function prepBlob() {
  const f = $('#format').value, q = +$('#quality').value, key = [S.imgId, S.scale, S.effMethod, f, q, S.ms].join('|');
  if (S.blobKey === key && S.blobP) return S.blobP;
  const type = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[f];
  S.blobKey = key; $('#saveLabel').textContent = '다운로드 준비 중…';
  const p = new Promise(r => outCanvasForSave($('#after'), f).toBlob(r, type, q / 100)).then(b => {
    if (S.blobKey === key && b) {
      const ext = b.type === 'image/jpeg' ? 'jpg' : b.type === 'image/webp' ? 'webp' : 'png';
      S.fileName = `${S.name}_x${S.scale}.${ext}`;
      $('#saveLabel').textContent = `다운로드 · ${ext.toUpperCase()} · ${bytes(b.size)}`;
      if (f !== ext) msg(`이 브라우저는 ${f.toUpperCase()} 저장을 지원하지 않아 ${ext.toUpperCase()}로 저장돼요.`, '');
    }
    return b;
  });
  S.blobP = p; return p;
}
async function save() {
  if (!S.done) return;
  const blob = await prepBlob();
  if (!blob) { msg('파일을 만들지 못했어요. 배율을 낮춰 다시 시도해 보세요.', 'err'); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = S.fileName || 'upscaled.png';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  msg('저장했어요. 다운로드 폴더(또는 사진 앱)를 확인해 보세요.', 'ok');
}
async function share() {
  const blob = await prepBlob(); if (!blob) return;
  const file = new File([blob], S.fileName, { type: blob.type });
  try { await navigator.share({ files: [file], title: '업스케일한 사진' }); } catch (e) { if (e.name !== 'AbortError') msg('공유하지 못했어요. 다운로드를 눌러 주세요.', 'err'); }
}

/* ---------- 보기 ---------- */
function fit() {
  if (!S.src) return;
  const vp = $('#viewport'), stage = $('#stage'), aspect = S.w / S.h;
  let wpx = (S.zoom === 'one' && S.done) ? S.w * S.scale / (window.devicePixelRatio || 1)
    : Math.max(160, Math.min(vp.clientWidth, window.innerHeight * .52 * aspect));
  if (window.innerWidth >= 1000) wpx = Math.min(wpx, window.innerHeight * .74 * aspect);
  stage.style.width = wpx + 'px';
}
function setCmp() { $('#stage').style.setProperty('--pct', $('#cmp').value + '%'); }
function setZoom(z) {
  S.zoom = z; $('#zFit').setAttribute('aria-pressed', String(z === 'fit')); $('#zOne').setAttribute('aria-pressed', String(z === 'one')); fit();
}
function dragCompare(e) {
  if (!S.done) return;
  const st = $('#stage'), r = st.getBoundingClientRect(); st.setPointerCapture(e.pointerId);
  const mv = ev => { $('#cmp').value = Math.max(0, Math.min(100, (ev.clientX - r.left) / r.width * 100)); setCmp(); };
  mv(e); st.addEventListener('pointermove', mv);
  const up = () => { st.removeEventListener('pointermove', mv); st.removeEventListener('pointerup', up); st.removeEventListener('pointercancel', up); };
  st.addEventListener('pointerup', up); st.addEventListener('pointercancel', up);
}

/* ---------- 이벤트 ---------- */
const pickFile = () => $('#file2').click();
$('#file').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
$('#file2').addEventListener('change', e => { loadFile(e.target.files[0]); e.target.value = ''; });
$('#change').addEventListener('click', pickFile);
$('#change2').addEventListener('click', pickFile);
$('#pasteBtn').addEventListener('click', async e => {
  e.preventDefault(); e.stopPropagation(); heroErr('');
  try {
    const items = await navigator.clipboard.read();
    for (const it of items) { const t = it.types.find(x => x.startsWith('image/')); if (t) { loadFile(new File([await it.getType(t)], 'clipboard.png', { type: t })); return; } }
    heroErr('클립보드에 사진이 없어요. 사진을 복사한 뒤 다시 눌러 주세요.');
  } catch (err) { heroErr('붙여넣기 권한이 없어요. 키보드 Ctrl+V(맥은 ⌘V)로 붙여넣어 주세요.'); }
});
$('#pick').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#file').click(); } });
$('#save').addEventListener('click', save);
$('#share').addEventListener('click', share);
$('#skipAi').addEventListener('click', () => { S.aiAbort = 'user'; });
$('#seg').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || b.disabled || !S.src) return;
  S.scale = +b.dataset.s; S.userScale = true; refreshScale(); settingsChanged();
});
$('#cmp').addEventListener('input', setCmp);
$('#stage').addEventListener('pointerdown', dragCompare);
$('#zFit').addEventListener('click', () => setZoom('fit'));
$('#zOne').addEventListener('click', () => setZoom('one'));
$('#sharp').addEventListener('input', e => { $('#sharpv').textContent = e.target.value; settingsChanged(); });
$('#mgrid').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || document.body.dataset.state === 'working') return;
  S.method = b.dataset.m; S.userMethod = true; settingsChanged();
});
$('#start').addEventListener('click', () => run());
$('#quality').addEventListener('input', e => { $('#qualv').textContent = e.target.value; clearTimeout(S.qT); S.qT = setTimeout(() => S.done && prepBlob(), 300); });
$('#format').addEventListener('change', () => { S.userFormat = true; syncFormat(); if (S.done) prepBlob(); });


const dz = document.body;
['dragenter', 'dragover'].forEach(n => dz.addEventListener(n, e => { e.preventDefault(); $('#drop').classList.add('over'); }));
['dragleave', 'drop'].forEach(n => dz.addEventListener(n, e => { e.preventDefault(); $('#drop').classList.remove('over'); }));
dz.addEventListener('drop', e => loadFile([...(e.dataTransfer.files || [])].find(f => f.type.startsWith('image/')) || e.dataTransfer.files[0]));
window.addEventListener('paste', e => {
  const it = [...(e.clipboardData ? e.clipboardData.items : [])].find(i => i.type.startsWith('image/'));
  if (it) loadFile(it.getAsFile());
});
window.addEventListener('resize', fit);
if (navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }) && /Mobi|Android|iP(hone|ad)/.test(navigator.userAgent)) $('#share').hidden = false;
setState('empty');

/* 모바일: 하단 고정 버튼 높이만큼 아래 여백 */
function syncActH() { const a = $('#actions'); document.documentElement.style.setProperty("--actH", (a.offsetHeight - 2) + "px"); }
new ResizeObserver(syncActH).observe($('#actions')); syncActH();
