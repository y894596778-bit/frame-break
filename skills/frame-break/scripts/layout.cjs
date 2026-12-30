'use strict';
const { createCanvas } = require('@napi-rs/canvas');
const { clamp, matteCanvas } = require('./matte.cjs');

const round = Math.round;
const context = (w, h) => createCanvas(w, h).getContext('2d');
function crop(image, w, h, fx = 0.5, fy = 0.5) {
  const ctx = context(w, h),
    s = Math.max(w / image.width, h / image.height);
  const iw = Math.ceil(image.width * s),
    ih = Math.ceil(image.height * s);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, round((w - iw) * fx), round((h - ih) * fy), iw, ih);
  return ctx.canvas;
}
// Fit the photographic background and the matte with one transform. Keep as much
// of the body as possible while guaranteeing pixels below the crossing point.
function plan(image, info, o) {
  const { w, h, triple, style } = o,
    aspect = image.width / image.height;
  const valid = !!info.cx,
    lift = info.reason ? 0 : o.lift;
  const side = style === 'side',
    pad = style === 'air';
  let mid = h,
    a = 0;
  if (triple) {
    let share = clamp(0.37 + (w / h - 0.75) * 0.11, 0.34, 0.49);
    if (valid && !info.reason) {
      // When the portrait is already large, give the setting more space.
      const bestHeight = ((((1 - info.y0) * w) / aspect) * 0.3) / info.headWidth / (1 + lift);
      share = clamp(Math.min(share, bestHeight / h), 0.29, share);
    }
    mid = round(h * share);
    a = round((h - mid) * 0.535);
  }
  const b = a + mid;
  const goal = style === 'bold' ? 0.235 : side ? 0.21 : 0.214;
  let iw = Math.max(w, mid * aspect),
    y;
  let rise = 0;
  if (triple && valid && !info.reason && lift > 0) {
    iw = Math.max(iw, Math.min(2 * w, (goal * w) / info.headWidth));
    rise = Math.min(lift * mid, 0.48 * iw * info.headWidth, a * 0.55);
    iw = Math.max(iw, ((mid + rise) * aspect) / (1 - info.y0));
    if (iw <= Math.max(2.6 * w, mid * aspect * 1.65)) {
      y = a - rise - (info.y0 * iw) / aspect;
    } else {
      iw = Math.max(w, mid * aspect);
      rise = 0;
    }
  }
  iw = Math.ceil(iw);
  const ih = Math.ceil(iw / aspect);
  const subjectX = valid && !info.multi ? info.cx : 0.5;
  const targetX = side ? (subjectX <= 0.5 ? 0.327 : 0.673) : pad ? 0.515 : 0.5;
  let x = round(clamp(w * targetX - subjectX * iw, w - iw, 0));
  if (y === undefined) {
    const aim = valid && !info.multi ? info.y0 * ih - mid * 0.086 : (ih - mid) / 2;
    y = a - clamp(aim, 0, ih - mid);
  }
  y = round(clamp(y, b - ih, a));
  const cx = round(x + subjectX * iw),
    head = valid ? info.headWidth * iw : 0.28 * w;
  const crown = round(y + (info.y0 || 0) * ih);
  if (!triple && lift > 0 && valid) {
    rise = Math.min(head * 0.3, mid * lift * 0.65);
    if (crown + rise > mid * 0.43) rise = 0;
  }
  const seam = triple ? a : rise > 0 ? round(crown + rise) : 0;
  return {
    w,
    h,
    iw,
    ih,
    x,
    y,
    cx,
    head,
    crown,
    seam,
    a,
    b,
    mid,
    rise: rise > 0 ? Math.max(0, seam - crown) : 0,
  };
}

// Refine only the transition band using local color statistics. Avoid changing
// the photograph inside the silhouette. Unmix background tint at the hairline.
function refine(ctx, matteCtx, seam, radius) {
  const { width: w, height: h } = ctx.canvas;
  const data = ctx.getImageData(0, 0, w, h),
    rgb = data.data;
  const mask = matteCtx.getImageData(0, 0, w, h).data;
  const r = clamp(round(radius), 2, 7);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const j = (y * w + x) * 4,
        a = mask[j + 3];
      if (a < 7) {
        rgb[j + 3] = 0;
        continue;
      }
      if (a > 248) {
        rgb[j + 3] = 255;
        continue;
      }
      if (y >= seam + 2) {
        rgb[j + 3] = a;
        continue;
      }
      let f0 = 0,
        f1 = 0,
        f2 = 0,
        b0 = 0,
        b1 = 0,
        b2 = 0,
        nf = 0,
        nb = 0;
      for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy += 2) {
        for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx += 2) {
          const k = 4 * (yy * w + xx),
            m = mask[k + 3];
          if (m > 207) {
            nf++;
            f0 += rgb[k];
            f1 += rgb[k + 1];
            f2 += rgb[k + 2];
          }
          if (m < 42) {
            nb++;
            b0 += rgb[k];
            b1 += rgb[k + 1];
            b2 += rgb[k + 2];
          }
        }
      }
      let coverage = a / 255;
      if (nf && nb) {
        b0 /= nb;
        b1 /= nb;
        b2 /= nb;
        const dr = f0 / nf - b0,
          dg = f1 / nf - b1,
          db = f2 / nf - b2,
          denom = dr * dr + dg * dg + db * db;
        if (denom > 1500) {
          const estimate = clamp(
            ((rgb[j] - b0) * dr + (rgb[j + 1] - b1) * dg + (rgb[j + 2] - b2) * db) / denom,
          );
          const amount = clamp(denom / 18000, 0, 0.86);
          coverage = clamp(coverage * (1 - amount) + estimate * amount);
          for (let c = 0; c < 3; c++) {
            const bg = c === 0 ? b0 : c === 1 ? b1 : b2;
            const recovered = (rgb[j + c] - bg * (1 - coverage)) / Math.max(0.16, coverage);
            rgb[j + c] = rgb[j + c] * 0.4 + clamp(recovered, 0, 255) * 0.6;
          }
        }
      }
      rgb[j + 3] = round(coverage * 255);
    }
  ctx.putImageData(data, 0, 0);
}

function composePhotos(input, matte, info, options) {
  const { portrait, top, bottom } = input;
  const g = plan(portrait, info, options);
  const { w, h, a, b, mid, x, y, iw, ih, seam } = g;
  const layers = [];
  if (top) layers.push({ name: '01 · 上景', canvas: crop(top, w, a, 0.5, options.topY), top: 0 });
  const bg = context(w, mid);
  bg.imageSmoothingQuality = 'high';
  bg.drawImage(portrait, x, y - a, iw, ih);
  layers.push({ name: '02 · 人像原片', canvas: bg.canvas, top: a });
  if (bottom)
    layers.push({ name: '03 · 下景', canvas: crop(bottom, w, h - b, 0.5, options.bottomY), top: b });
  if (!top && seam > 0 && options.frame !== 'none') {
    const edge = context(w, h);
    if (options.frame === 'paper') {
      edge.fillStyle = '#f5f3e9';
      edge.fillRect(0, 0, w, seam);
    } else {
      const margin = round(Math.min(w, h) * 0.045);
      edge.strokeStyle = 'rgba(255,255,250,0.85)';
      edge.lineWidth = Math.max(1, Math.min(w, h) * 0.0022);
      edge.strokeRect(margin, seam, w - 2 * margin, h - seam - margin);
    }
    layers.push({ name: '04 · 画框', canvas: edge.canvas });
  }
  const outer = options.triple && g.rise ? Math.max(0, round(g.crown - 0.055 * mid)) : a;
  const front = context(w, b - outer),
    mask = context(w, b - outer);
  if (matte && info.cx) {
    front.imageSmoothingQuality = 'high';
    front.drawImage(portrait, x, y - outer, iw, ih);
    mask.drawImage(matteCanvas(matte), x, y - outer, iw, ih);
    if (matte.source === 'modnet') {
      refine(
        front,
        mask,
        (options.triple ? a : options.frame === 'paper' ? seam : 0) - outer,
        (iw / matte.w) * 2.25,
      );
    } else {
      front.globalCompositeOperation = 'destination-in';
      front.drawImage(mask.canvas, 0, 0);
      front.globalCompositeOperation = 'source-over';
    }
    if (outer < a) {
      // Ignore unrelated objects floating far away from the principal crown.
      const band = front.getImageData(0, 0, w, a - outer);
      for (let row = 0; row < a - outer; row++) {
        for (let i = 0; i < w; i++) {
          const j = (row * w + i) * 4 + 3;
          const d = Math.abs(i - g.cx) / Math.max(1, g.head);
          band.data[j] *= clamp((1.13 - d) * 6);
        }
      }
      front.putImageData(band, 0, 0);
    }
  }
  const foreground = { name: '08 · 人物前景', canvas: front.canvas, top: outer };
  return { layers, foreground, g };
}

function flatten(w, h, layers) {
  const ctx = context(w, h);
  for (const layer of layers) ctx.drawImage(layer.canvas, layer.left || 0, layer.top || 0);
  return ctx.canvas;
}
module.exports = { plan, context, crop, composePhotos, flatten };
