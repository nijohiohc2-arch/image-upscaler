// 브라우저 안에서 도는 AI 업스케일 (Real-ESRGAN general-x4v3 · onnxruntime-web)
// WebGPU가 되면 GPU, 아니면 WASM(멀티스레드)로 자동 선택. 타일 단위로 처리해 큰 사진도 메모리가 터지지 않게 함.
const MODEL_URL = new URL('../models/realesr-general-x4v3.onnx', import.meta.url).href;
const ORT_DIR = new URL('../vendor/ort/', import.meta.url).href;
const tick = () => new Promise(r => setTimeout(r, 0));

let enginePromise = null;
export const engine = { backend: null, ready: false, error: null };

async function fetchModel(onP) {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error('모델 다운로드 실패 ' + res.status);
  const total = +res.headers.get('content-length') || 4.9e6;
  const reader = res.body.getReader(), chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onP && onP(Math.min(1, got / total)); }
  const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
  return buf;
}

async function makeSession(backend, modelBuf) {
  const ort = await import(backend === 'webgpu' ? ORT_DIR + 'ort.min.mjs' : ORT_DIR + 'ort.wasm.min.mjs');
  ort.env.wasm.wasmPaths = ORT_DIR;
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1)) : 1;
  ort.env.wasm.proxy = backend !== 'webgpu'; // 추론이 화면(메인 스레드)을 막지 않도록
  const session = await ort.InferenceSession.create(modelBuf, {
    executionProviders: backend === 'webgpu' ? ['webgpu'] : ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return { ort, session };
}

// 부드러운 그라디언트를 넣어 결과가 정상 범위인지 검사 (GPU 드라이버 이상 대비)
async function selfTest(h) {
  const n = 24, d = new Float32Array(3 * n * n);
  for (let c = 0; c < 3; c++) for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) d[c * n * n + y * n + x] = (x / (n - 1) * .6 + y / (n - 1) * .3 + c * .03) ;
  const out = (await h.session.run({ input: new h.ort.Tensor('float32', d, [1, 3, n, n]) })).output;
  if (out.dims[2] !== n * 4 || out.dims[3] !== n * 4) throw new Error('출력 크기 이상');
  const o = out.data, N = n * 4; let err = 0, cnt = 0;
  for (let c = 0; c < 3; c++) for (let y = 8; y < N - 8; y++) for (let x = 8; x < N - 8; x++) {
    const ex = (x / (N - 1) * .6 + y / (N - 1) * .3 + c * .03), v = o[c * N * N + y * N + x];
    if (!Number.isFinite(v)) throw new Error('NaN');
    err += Math.abs(v - ex); cnt++;
  }
  if (err / cnt > 0.08) throw new Error('자체 검사 실패 ' + (err / cnt).toFixed(3));
}

export function initEngine(onP) {
  if (enginePromise) return enginePromise;
  enginePromise = (async () => {
    const buf = await fetchModel(onP);
    let handle = null, lastErr = null;
    const order = [];
    if (navigator.gpu && !/[?&]nogpu\b/.test(location.search)) order.push('webgpu');
    order.push('wasm');
    for (const b of order) {
      try {
        if (b === 'webgpu') { const ad = await navigator.gpu.requestAdapter(); if (!ad) throw new Error('no adapter'); }
        const h = await makeSession(b, buf);
        await selfTest(h);
        handle = h; engine.backend = b; break;
      } catch (e) { console.warn('AI 백엔드 실패:', b, e); lastErr = e; }
    }
    if (!handle) throw lastErr || new Error('AI 엔진을 시작하지 못했어요');
    engine.handle = handle; engine.ready = true;
    return engine;
  })().catch(e => { engine.error = e; enginePromise = null; throw e; });
  return enginePromise;
}

// RGBA 소스(Uint8ClampedArray, W×H) → 4배 RGBA(Uint8ClampedArray, 4W×4H)
// onP(진행률 0..1, 남은 초 | null)
export async function upscale4x(rgba, W, H, onP, cancelled) {
  const { ort, session } = engine.handle;
  const gpu = engine.backend === 'webgpu';
  const core = gpu ? 240 : 96, pad = 16;
  const OW = W * 4, OH = H * 4, out = new Uint8ClampedArray(OW * OH * 4);
  const tilesX = Math.ceil(W / core), tilesY = Math.ceil(H / core), total = tilesX * tilesY;
  let done = 0; const t0 = performance.now();
  for (let ty = 0; ty < tilesY; ty++) for (let tx = 0; tx < tilesX; tx++) {
    if (cancelled()) throw new Error('cancel');
    const cx0 = tx * core, cy0 = ty * core, cx1 = Math.min(W, cx0 + core), cy1 = Math.min(H, cy0 + core);
    const ix0 = Math.max(0, cx0 - pad), iy0 = Math.max(0, cy0 - pad), ix1 = Math.min(W, cx1 + pad), iy1 = Math.min(H, cy1 + pad);
    const tw = ix1 - ix0, th = iy1 - iy0, plane = tw * th, inp = new Float32Array(3 * plane);
    for (let y = 0; y < th; y++) {
      let s = ((iy0 + y) * W + ix0) * 4, d = y * tw;
      for (let x = 0; x < tw; x++, s += 4, d++) { inp[d] = rgba[s] / 255; inp[plane + d] = rgba[s + 1] / 255; inp[2 * plane + d] = rgba[s + 2] / 255; }
    }
    const res = await session.run({ input: new ort.Tensor('float32', inp, [1, 3, th, tw]) });
    const o = res.output.data, ow = tw * 4, oplane = ow * th * 4;
    const sx = (cx0 - ix0) * 4, sy = (cy0 - iy0) * 4, cw = (cx1 - cx0) * 4, ch = (cy1 - cy0) * 4;
    for (let y = 0; y < ch; y++) {
      let d = ((cy0 * 4 + y) * OW + cx0 * 4) * 4, s = (sy + y) * ow + sx;
      for (let x = 0; x < cw; x++, s++, d += 4) {
        let r = o[s] * 255, g = o[oplane + s] * 255, b = o[2 * oplane + s] * 255;
        out[d] = r; out[d + 1] = g; out[d + 2] = b; out[d + 3] = 255;
      }
    }
    if (res.output.dispose) res.output.dispose();
    done++;
    const el = (performance.now() - t0) / 1000;
    onP(done / total, done >= 2 ? el / done * (total - done) : null);
    await tick();
  }
  return out;
}
