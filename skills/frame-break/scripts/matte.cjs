'use strict';
const fs = require('node:fs');
const { createCanvas } = require('@napi-rs/canvas');
const { resource } = require('./setup.cjs');
const clamp = (v, min = 0, max = 1) => Math.min(max, Math.max(v, min));

function raster(image, w, h) {
  const ctx = createCanvas(w, h).getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h).data;
}

// Input accepted by the dynamic ONNX export, bounded to avoid large WASM heaps.
async function predict(image) {
  const ort = require('onnxruntime-web/wasm');
  ort.env.wasm.numThreads = 1;
  const scale = Math.min(
    512 / Math.min(image.width, image.height),
    1152 / Math.max(image.width, image.height),
  );
  const dim = (n) => Math.max(64, Math.floor((n * scale) / 32) * 32);
  const w = dim(image.width),
    h = dim(image.height),
    n = w * h;
  const pixels = raster(image, w, h),
    input = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) input[k * n + i] = pixels[i * 4 + k] / 127.5 - 1;
  }
  const session = await ort.InferenceSession.create(
    new Uint8Array(fs.readFileSync(resource('model'))),
    { executionProviders: ['wasm'] },
  );
  try {
    const tensor = new ort.Tensor('float32', input, [1, 3, h, w]);
    const result = await session.run({ [session.inputNames[0]]: tensor });
    const out = result[session.outputNames[0]];
    if (out.data.length !== n) throw Error('Unexpected MODNet output');
    const alpha = Uint8Array.from(out.data, (a) => Math.round(255 * clamp((a - 0.025) / 0.95)));
    return { alpha, w, h, source: 'modnet' };
  } finally {
    await session.release();
  }
}
function supplied(image, mask) {
  if (image.width !== mask.width || image.height !== mask.height)
    throw Error('蒙版尺寸必须与人像原图相同。');
  const w = mask.width,
    h = mask.height,
    data = raster(mask, w, h);
  const alpha = new Uint8Array(w * h);
  let transparent = false;
  for (let i = 3; i < data.length; i += 4)
    if (data[i] < 255) {
      transparent = true;
      break;
    }
  for (let i = 0; i < alpha.length; i++) {
    const j = i * 4;
    alpha[i] = transparent
      ? data[j + 3]
      : Math.round(0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]);
  }
  return { alpha, w, h, source: transparent ? 'alpha' : 'gray' };
}

// Locate the main connected silhouette, ignoring tiny detached background specks.
// All geometric measurements below are fractions of the original photograph.
function analyze({ alpha, w, h }) {
  const n = w * h,
    seen = new Uint8Array(n),
    queue = new Int32Array(n);
  let best = 0,
    second = 0,
    main = null;
  const add = (j) => {
    if (!seen[j] && alpha[j] >= 122) {
      queue[end++] = j;
      seen[j] = 1;
    }
  };
  let end;
  for (let i = 0; i < n; i++) {
    if (seen[i] || alpha[i] < 122) continue;
    end = 0;
    add(i);
    let start = 0,
      x0 = w,
      y0 = h,
      x1 = 0,
      y1 = 0;
    while (start < end) {
      const j = queue[start++],
        x = j % w,
        y = (j / w) | 0;
      x0 = Math.min(x, x0);
      x1 = Math.max(x, x1);
      y0 = Math.min(y, y0);
      y1 = Math.max(y, y1);
      if (x > 0) add(j - 1);
      if (x < w - 1) add(j + 1);
      if (y > 0) add(j - w);
      if (y < h - 1) add(j + w);
    }
    if (end > best) {
      second = best;
      best = end;
      main = { x0, y0, x1: x1 + 1, y1: y1 + 1, ids: queue.slice(0, end) };
    } else second = Math.max(second, end);
  }
  if (!main || best / n < 0.006 || (main.y1 - main.y0) / h < 0.125)
    return { reason: '人物过小或轮廓不明确' };
  if (best / n > 0.91) return { reason: '蒙版几乎覆盖整张照片' };
  const { x0, x1, y0, y1, ids } = main,
    height = y1 - y0;
  const lo = y0 + height * 0.065,
    hi = y0 + height * 0.235;
  const left = new Int32Array(h).fill(w),
    right = new Int32Array(h).fill(-1);
  for (const j of ids) {
    const y = (j / w) | 0,
      x = j % w;
    if (y < lo || y > hi) continue;
    left[y] = Math.min(x, left[y]);
    right[y] = Math.max(x, right[y]);
  }
  const median = (a) => {
    a.sort((a, b) => a - b);
    return a[Math.floor(a.length / 2)];
  };
  const xs = [],
    widths = [];
  for (let y = 0; y < h; y++)
    if (right[y] >= left[y]) {
      xs.push((left[y] + right[y] + 1) / 2);
      widths.push(right[y] - left[y] + 1);
    }
  const result = {
    x0: x0 / w,
    x1: x1 / w,
    y0: y0 / h,
    y1: y1 / h,
    cx: (median(xs) ?? (x0 + x1) / 2) / w,
    headWidth: (median(widths) ?? x1 - x0) / w,
    coverage: best / n,
    multi: second > best * 0.24,
    clipped: y0 <= Math.max(1, 0.004 * h),
  };
  if (result.multi) result.reason = '检测到多个较大轮廓';
  else if (result.clipped) result.reason = '主体已触及照片上边缘';
  else if (result.headWidth > 0.7 || result.headWidth < 0.025) result.reason = '上部轮廓尺寸不适合出框';
  else if (result.cx - result.headWidth / 2 < 0.002 || result.cx + result.headWidth / 2 > 0.998)
    result.reason = '上部轮廓已贴住侧边';
  return result;
}
function matteCanvas({ alpha, w, h }) {
  const c = createCanvas(w, h),
    ctx = c.getContext('2d'),
    p = ctx.createImageData(w, h);
  for (let i = 0; i < alpha.length; i++) p.data[4 * i + 3] = alpha[i];
  ctx.putImageData(p, 0, 0);
  return c;
}
module.exports = { predict, supplied, analyze, matteCanvas, raster, clamp };
