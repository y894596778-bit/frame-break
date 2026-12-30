'use strict';
const { GlobalFonts } = require('@napi-rs/canvas');
const { clamp } = require('./matte.cjs');
const { context, flatten } = require('./layout.cjs');
const { resource } = require('./setup.cjs');
const round = Math.round;
function register(opts) {
  if (!opts.title) return;
  if (!GlobalFonts.registerFromPath(opts.font || resource('font'), 'FrameSerif'))
    throw Error('字体载入失败。请选择可读的 OTF 或 TTF 字体。');
}
function ink(ctx, size, tracking) {
  ctx.font = '600 ' + size + 'px FrameSerif';
  ctx.letterSpacing = (size * tracking) / 1000 + 'px';
  ctx.textBaseline = 'alphabetic';
}
function parts(title) {
  const words = title.split(/\s+/u);
  if (words.length > 1) {
    let best,
      score = Infinity;
    for (let i = 1; i < words.length; i++) {
      const pair = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const d = Math.abs(pair[0].length - pair[1].length);
      if (d < score) {
        best = pair;
        score = d;
      }
    }
    return best;
  }
  if (!/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(title))
    return [title];
  const units = Array.from(title),
    pivot = Math.ceil(units.length / 2);
  return [units.slice(0, pivot).join(''), units.slice(pivot).join('')].filter(Boolean);
}
function spans(front, g) {
  const { canvas, top } = front,
    ctx = canvas.getContext('2d');
  const { w, cx } = g;
  const mask = ctx.getImageData(0, 0, w, canvas.height).data;
  return function band(y, size) {
    let lefts = [],
      rights = [];
    for (let i = 0; i < 23; i++) {
      const row = round(y - top + size * (i / 22 - 0.5));
      if (row < 0 || row >= canvas.height) continue;
      let x0 = w,
        x1 = -1;
      for (let x = 0; x < w; x += 2)
        if (mask[4 * (row * w + x) + 3] > 125) {
          x0 = Math.min(x, x0);
          x1 = x;
        }
      if (x1 < 0) continue;
      lefts.push(x0);
      rights.push(x1);
    }
    lefts.sort((a, b) => a - b);
    rights.sort((a, b) => b - a);
    const i = Math.floor(lefts.length * 0.12);
    return [lefts[i] ?? cx, rights[i] ?? cx];
  };
}
function placement(g, front, o) {
  const { a, mid, cx, w, head, crown } = g,
    { style } = o;
  const texts = parts(o.title),
    tracking = style === 'air' ? 115 : style === 'bold' ? 18 : 65;
  const ctx = context(4, 4);
  ink(ctx, 100, tracking);
  const width = (s) => ctx.measureText(s).width / 100 - tracking / 1000;
  const dims = texts.map(width);
  const span = spans(front, g);
  const margin = w * (style === 'bold' ? 0.042 : style === 'air' ? 0.082 : 0.065);
  const overlap = style === 'bold' ? 0.195 : 0.125;
  const aim = clamp(crown + head * 0.86, a + mid * 0.26, a + mid * 0.52);
  let best;
  if (texts.length === 2 && style !== 'side' && !o.flat) {
    for (const k of [0, -0.06, 0.06, -0.12, 0.12, 0.18]) {
      const cy = clamp(aim + mid * k, a + 0.21 * mid, a + 0.68 * mid);
      let size = Math.min(mid * 0.35, w * 0.165);
      let left, right;
      for (let i = 0; i < 4; i++) {
        [left, right] = span(cy, size);
        size = Math.min(
          (left - margin) / (dims[0] - overlap),
          (w - margin - right) / (dims[1] - overlap),
          mid * (style === 'bold' ? 0.372 : 0.33),
          w * 0.18,
          (cy - a) * 1.6,
        );
        if (size <= 0) break;
      }
      if (size < Math.min(mid * 0.085, w * 0.06)) continue;
      const score = size * (1 - Math.abs(k) * 0.75);
      if (!best || score > best.score) {
        best = {
          score,
          size: Math.floor(size),
          mode: 'split',
          tracking,
          lines: [
            { text: texts[0], center: cy, edge: left + size * overlap, align: 'end' },
            { text: texts[1], center: cy, edge: right - size * overlap, align: 'start' },
          ],
        };
      }
    }
  }
  if (best) return best;
  const n = texts.length;
  const frameTop = !o.triple && o.frame !== 'none' && g.seam > 0 ? g.seam : a;
  const cy = clamp(aim + 0.055 * mid, frameTop + (mid + a - frameTop) * 0.4, a + mid * 0.68);
  const [left, right] = span(cy, mid * 0.62);
  const atLeft = left > w - right;
  const budget = Math.max(left, w - right) - margin * 1.36;
  const size = Math.floor(
    Math.min(budget / Math.max(...dims), mid * (n === 1 ? 0.33 : 0.255), w * 0.157),
  );
  if (size > Math.min(w * 0.047, mid * 0.08) && !o.flat) {
    return {
      size,
      mode: 'side',
      tracking,
      lines: texts.map((text, i) => ({
        text,
        center: cy + (i - (n - 1) / 2) * size * 1.18,
        align: atLeft ? 'end' : 'start',
        edge: atLeft ? left - margin * 0.33 : right + margin * 0.33,
      })),
    };
  }
  // Respect an already-cropped or ambiguous head: move the title off the portrait.
  const fullWidth = width(o.title);
  const block = o.triple ? g.a : mid;
  let position = 0.49;
  if (!o.triple) {
    const occupied = (y) => {
      const [l, r] = span(y * block, block * 0.27);
      return r - l;
    };
    position = occupied(0.16) < occupied(0.84) ? 0.16 : 0.84;
  }
  return {
    size: Math.floor(Math.min(block * 0.21, w * 0.132, (w - 2 * margin) / fullWidth)),
    mode: 'caption',
    tracking,
    lines: [{ text: o.title, center: block * position, align: 'center', edge: w / 2 }],
  };
}

function luminance(base, lines, size) {
  const { width: w, height: h } = base;
  const ctx = base.getContext('2d');
  let sum = 0,
    count = 0;
  for (const { x, width, center } of lines) {
    const a = clamp(round(x), 0, w - 1),
      b = clamp(round(center - size * 0.45), 0, h - 1);
    const data = ctx.getImageData(
      a,
      b,
      clamp(round(width), 1, w - a),
      clamp(round(size * 0.9), 1, h - b),
    ).data;
    for (let j = 0; j < data.length; j += 92) {
      sum += (data[j] * 0.2126 + data[j + 1] * 0.7152 + data[j + 2] * 0.0722) / 255;
      count++;
    }
  }
  return sum / count;
}
function makeTitle(scene, o) {
  if (!o.title) return { mode: 'none', layers: [] };
  const { g, foreground: front } = scene;
  const { w, h } = g;
  const { size, lines, mode, tracking } = placement(g, front, o);
  if (size < 5) throw Error('标题过长，请缩短标题或增大画布。');
  const measure = context(1, 1);
  ink(measure, size, tracking);
  for (const line of lines) {
    const m = measure.measureText(line.text);
    line.width = m.width - (size * tracking) / 1000;
    line.x = round(
      clamp(
        line.edge - line.width * { end: 1, start: 0, center: 0.5 }[line.align],
        w * 0.02,
        w * 0.98 - line.width,
      ),
    );
    line.baseline = round(line.center + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  }
  if (mode === 'split') {
    const baseline = round((lines[0].baseline + lines[1].baseline) / 2);
    for (const line of lines) line.baseline = baseline;
  }
  const base = flatten(w, h, scene.layers);
  const color =
    o.color === 'auto' ? (luminance(base, lines, size) > 0.6 ? '#14282d' : '#ffffff') : o.color;
  const layers = [],
    fg = front.canvas.getContext('2d').getImageData(0, 0, w, front.canvas.height).data;
  const label = context(w, h);
  for (const line of lines) {
    const cw = Math.min(w, Math.ceil(line.width + size * 0.5)),
      ch = Math.ceil(size * 1.55);
    const tx = context(cw, ch);
    ink(tx, size, tracking);
    tx.fillStyle = color;
    const top = round(line.center - ch / 2),
      off = Math.min(round(size * 0.2), line.x);
    tx.fillText(line.text, off, line.baseline - top);
    let left = line.x - off;
    // Check actual glyph ink, including the innermost character, against the
    // silhouette. Move outward in small increments if too much would disappear.
    const data = tx.getImageData(0, 0, cw, ch).data;
    const occluded = () => {
      let total = 0,
        hidden = 0,
        near = 0,
        nearHidden = 0;
      for (let y = 0; y < ch; y += 2)
        for (let x = 0; x < cw; x += 2) {
          const alpha = data[(y * cw + x) * 4 + 3] / 255;
          if (alpha < 0.1) continue;
          const j = y + top - front.top;
          const mask =
            j < 0 || j >= front.canvas.height || x + left < 0 || x + left >= w
              ? 0
              : fg[(j * w + x + left) * 4 + 3] / 255;
          total += alpha;
          hidden += alpha * mask;
          if ((line.align === 'end' ? line.width + off - x : x - off) < size) {
            near += alpha;
            nearHidden += alpha * mask;
          }
        }
      return { all: hidden / Math.max(1, total), inner: nearHidden / Math.max(1, near) };
    };
    let hidden = occluded();
    // A contour box can include flyaways. Let the type slide just under the
    // hair itself, leaving the counters and most of each glyph visible.
    if (mode === 'split') {
      const target = o.style === 'bold' ? 0.092 : 0.06;
      for (let n = 0; n < 8 && hidden.inner < target && hidden.all < 0.05; n++) {
        const step = (line.align === 'end' ? 1 : -1) * Math.ceil(size * 0.023);
        const edge = left + off + step + (line.align === 'end' ? line.width : 0);
        if (line.align === 'end' ? edge >= g.cx : edge <= g.cx) break;
        left += step;
        hidden = occluded();
      }
    }
    for (let n = 0; n < 20 && mode !== 'caption'; n++) {
      if (hidden.all < 0.075 && hidden.inner < (o.style === 'bold' ? 0.175 : 0.121)) break;
      const next = left + (line.align === 'end' ? -1 : 1) * Math.ceil(size * 0.02);
      if (next + off < w * 0.022 || next + off + line.width > w * 0.978) break;
      left = next;
      hidden = occluded();
    }
    if (mode !== 'caption' && (hidden.all > 0.15 || hidden.inner > 0.24))
      return makeTitle(scene, { ...o, flat: true });
    line.x = left + off;
    line.hiddenInk = Number(hidden.all.toFixed(4));
    label.drawImage(tx.canvas, left, top);
    layers.push({
      name: '06 · ' + line.text,
      canvas: tx.canvas,
      left,
      top,
      type: {
        text: line.text,
        x: line.x,
        baseline: line.baseline,
        size,
        tracking,
        color,
        fontPS: o.fontPS,
      },
    });
  }
  // If just one half of a white heading lands in bright sky, balance the
  // contrast with a soft local gradient behind that word, under the subject.
  const shade = context(w, h);
  if (color.toLowerCase() === '#ffffff')
    for (const line of lines) {
      const density = clamp((luminance(base, [line], size) - 0.52) * 0.88, 0, 0.35);
      if (density < 0.05) continue;
      shade.save();
      shade.beginPath();
      const section = mode === 'caption' && o.triple ? [0, g.a] : [g.a, g.mid];
      shade.rect(0, section[0], w, section[1]);
      shade.clip();
      shade.translate(line.x + line.width * 0.5, line.center);
      shade.scale(line.width * 0.7 + size * 1.3, size * 1.85);
      const grad = shade.createRadialGradient(0, 0, 0.3, 0, 0, 1);
      grad.addColorStop(0, 'rgba(5,22,35,' + density + ')');
      grad.addColorStop(1, 'rgba(5,22,35,0)');
      shade.fillStyle = grad;
      shade.fillRect(-1, -1, 2, 2);
      shade.restore();
    }
  shade.shadowColor = color === '#14282d' ? 'rgba(255,255,245,.50)' : 'rgba(5,20,32,.38)';
  shade.shadowBlur = Math.max(2, size * 0.055);
  shade.shadowOffsetY = Math.max(1, size * 0.012);
  shade.drawImage(label.canvas, 0, 0);
  shade.globalCompositeOperation = 'destination-out';
  shade.drawImage(label.canvas, 0, 0);
  layers.unshift({ name: '05 · 字影', canvas: shade.canvas });
  if (mode !== 'caption') {
    const shadow = context(w, h);
    shadow.shadowBlur = size * 0.115;
    shadow.shadowColor = 'rgba(3,15,23,.40)';
    shadow.drawImage(front.canvas, 0, front.top);
    shadow.globalCompositeOperation = 'destination-in';
    shadow.drawImage(label.canvas, 0, 0);
    layers.push({ name: '07 · 交界投影', canvas: shadow.canvas });
  }
  return { mode, size, color, lines, layers };
}
module.exports = { register, makeTitle, parts };
