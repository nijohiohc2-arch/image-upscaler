// 고전 보간(Lanczos / 바이큐빅 / 쌍선형) 업스케일 + 언샤프 — 원본 업스케일러의 알고리즘을 그대로 유지
const tick = () => new Promise(r => setTimeout(r, 0));

export function kernel(type) {
  if (type === 'lanczos') return { r: 3, f: x => { x = Math.abs(x); if (x < 1e-8) return 1; if (x >= 3) return 0; const p = Math.PI * x; return 3 * Math.sin(p) * Math.sin(p / 3) / (p * p); } };
  if (type === 'bicubic') return { r: 2, f: x => { x = Math.abs(x); const a = -0.5; if (x < 1) return (a + 2) * x * x * x - (a + 3) * x * x + 1; if (x < 2) return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a; return 0; } };
  return { r: 1, f: x => { x = Math.abs(x); return x < 1 ? 1 - x : 0; } };
}

function weights(src, dst, k) {
  const taps = k.r * 2, idx = new Int32Array(dst * taps), w = new Float32Array(dst * taps), sc = dst / src;
  for (let i = 0; i < dst; i++) {
    const c = (i + .5) / sc - .5, st = Math.floor(c) - k.r + 1; let sum = 0;
    for (let t = 0; t < taps; t++) {
      const p = st + t, v = k.f(c - p), j = i * taps + t;
      w[j] = v; sum += v; idx[j] = p < 0 ? 0 : p >= src ? src - 1 : p;
    }
    for (let t = 0; t < taps; t++) w[i * taps + t] /= sum;
  }
  return { idx, w, taps };
}

function hrow(s, so, d, dof, oW, wt) {
  const { idx, w, taps } = wt;
  for (let x = 0, j = 0; x < oW; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let t = 0; t < taps; t++, j++) {
      const p = so + (idx[j] << 2), q = w[j];
      r += s[p] * q; g += s[p + 1] * q; b += s[p + 2] * q; a += s[p + 3] * q;
    }
    const o = dof + (x << 2);
    d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = a;
  }
}

export async function sharpen(img, amt, onP, cancelled) {
  const { data, width: W, height: H } = img, stride = W * 4;
  let prev = null, cur = data.slice(0, stride), last = performance.now();
  for (let y = 0; y < H; y++) {
    const next = y + 1 < H ? data.slice((y + 1) * stride, (y + 2) * stride) : cur;
    const p = prev || cur, base = y * stride;
    for (let x = 0; x < W; x++) {
      const xl = (x > 0 ? x - 1 : x) << 2, xc = x << 2, xr = (x < W - 1 ? x + 1 : x) << 2;
      for (let c = 0; c < 3; c++) {
        const m = (p[xl + c] + p[xc + c] + p[xr + c] + cur[xl + c] + cur[xc + c] + cur[xr + c] + next[xl + c] + next[xc + c] + next[xr + c]) / 9;
        const v = cur[xc + c];
        data[base + xc + c] = v + amt * (v - m);
      }
    }
    prev = cur; cur = next;
    if (performance.now() - last > 40) { onP && onP(y / H); await tick(); if (cancelled && cancelled()) throw new Error('cancel'); last = performance.now(); }
  }
}

// RGBA(Uint8ClampedArray) W×H → oW×oH ImageData. alpha=true면 알파 곱셈 처리.
export async function resample(srcData, W, H, oW, oH, method, alpha, onP, cancelled) {
  const kern = kernel(method);
  const src = new Uint8ClampedArray(srcData);
  if (alpha) for (let i = 0; i < src.length; i += 4) { const a = src[i + 3] / 255; src[i] *= a; src[i + 1] *= a; src[i + 2] *= a; }
  const wx = weights(W, oW, kern), wy = weights(H, oH, kern);
  const tmp = new Uint8ClampedArray(oW * H * 4);
  let last = performance.now();
  const chk = async (p) => { if (performance.now() - last > 40) { onP && onP(p); await tick(); if (cancelled && cancelled()) throw new Error('cancel'); last = performance.now(); } };
  for (let y = 0; y < H; y++) { hrow(src, y * W * 4, tmp, y * oW * 4, oW, wx); await chk(y / H * .4); }
  const out = new ImageData(oW, oH), rowLen = oW * 4, acc = new Float32Array(rowLen), { idx, w, taps } = wy;
  for (let y = 0; y < oH; y++) {
    acc.fill(0);
    for (let t = 0; t < taps; t++) {
      const base = idx[y * taps + t] * rowLen, q = w[y * taps + t];
      for (let i = 0; i < rowLen; i++) acc[i] += tmp[base + i] * q;
    }
    const ro = y * rowLen;
    out.data.set(acc, ro);
    if (alpha) for (let i = 0; i < rowLen; i += 4) {
      const a = out.data[ro + i + 3];
      if (a > 0 && a < 255) { const f = 255 / a; out.data[ro + i] *= f; out.data[ro + i + 1] *= f; out.data[ro + i + 2] *= f; }
    }
    await chk(.4 + y / oH * .6);
  }
  return out;
}
