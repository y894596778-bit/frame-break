#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { loadImage } = require('@napi-rs/canvas');
const { predict, supplied, analyze, matteCanvas } = require('./matte.cjs');
const { composePhotos, flatten, context } = require('./layout.cjs');
const { makeTitle, register } = require('./title.cjs');
const { writeLayers } = require('./psd.cjs');

const usage = [
  'FrameBreak · local layered covers',
  'node scripts/cover.cjs --portrait person.jpg [--top trees.jpg --bottom lake.jpg] --title "湖畔漫步" --out result',
  'node scripts/cover.cjs --sheet triptych.png --title "山野来信" --out result',
  '--ratio 3:4|4:5|9:16|16:9   --width 540..2560   --style air|bold|side|all',
  '--mask portrait-alpha.png | --flat   --cutout   --frame line|paper|none (single photo)',
  '--color auto|#rrggbb   --font my.otf --font-ps PostScriptName   --lift 0..0.35',
  '--top-y 0..1 --bottom-y 0..1   --formats jpg,png,psd   --out NEW_DIRECTORY',
].join('\n');
function options(argv) {
  const specs = { flat: { type: 'boolean' }, help: { type: 'boolean' }, cutout: { type: 'boolean' } };
  for (const k of 'portrait top bottom sheet title out width ratio style frame mask font font-ps color lift formats top-y bottom-y'.split(
    ' ',
  ))
    specs[k] = { type: 'string' };
  const { values: v } = parseArgs({ args: argv, options: specs });
  if (v.help) return { help: true };
  if (!v.out || !(v.portrait || v.sheet)) throw Error(usage);
  if (v.sheet && (v.portrait || v.top || v.bottom)) throw Error('--sheet 与单独照片不能同时使用。');
  if (!!v.top !== !!v.bottom) throw Error('--top 和 --bottom 必须成对输入。');
  if (v.mask && v.flat) throw Error('不能同时指定 --mask 和 --flat。');
  if (v.flat && v.cutout) throw Error('平面模式不能导出人物抠图。');
  if (!!v.font !== !!v['font-ps']) throw Error('自定义字体需要同时指定 --font 和 --font-ps。');
  function choice(key, fallback, list) {
    const value = v[key] ?? fallback;
    if (!list.includes(value)) throw Error('--' + key + ' 可选值 ' + list.join(' / '));
    return value;
  }
  function number(key, fallback, min, max) {
    const value = Number(v[key] ?? fallback);
    if (!Number.isFinite(value) || value < min || value > max)
      throw Error('--' + key + ' 范围 ' + min + ' 到 ' + max);
    return value;
  }
  const triple = !!(v.sheet || v.top);
  const ratio = choice('ratio', triple ? '3:4' : '16:9', ['3:4', '4:5', '9:16', '16:9']);
  const [rw, rh] = ratio.split(':').map(Number),
    w = Math.round(number('width', ratio === '16:9' ? 1920 : 1350, 540, 2560));
  const h = Math.round((w * rh) / rw);
  if (w * h > 8500000) throw Error('画布过大，请减小 --width。');
  const title = (v.title || '').trim().replace(/\s+/gu, ' ');
  if (Array.from(title).length > 48) throw Error('标题上限为 48 字符，建议用短标题。');
  const color = v.color || 'auto';
  if (color !== 'auto' && !/^#[a-f0-9]{6}$/i.test(color)) throw Error('--color 应为 auto 或 #rrggbb。');
  const formats = [...new Set((v.formats || 'jpg,png,psd').split(','))];
  if (formats.some((f) => !['jpg', 'png', 'psd'].includes(f))) throw Error('格式可选 jpg,png,psd。');
  return {
    ...v,
    w,
    h,
    title,
    triple,
    ratio,
    color,
    formats,
    out: path.resolve(v.out),
    fontPS: v['font-ps'] || 'SourceHanSerifCN-SemiBold',
    style: choice('style', 'air', ['air', 'bold', 'side', 'all']),
    frame: choice('frame', 'line', ['line', 'none', 'paper']),
    lift: number('lift', 0.14, 0, 0.35),
    topY: number('top-y', 0.5, 0, 1),
    bottomY: number('bottom-y', 0.5, 0, 1),
  };
}
async function read(file) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(file || '')) throw Error('请传入本地文件路径。');
  if (!file || !/\.(png|jpe?g|webp)$/i.test(file)) throw Error('请选择本地 JPG、PNG 或 WebP 文件。');
  const buf = fs.readFileSync(file);
  const png = buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
  const jpg = buf[0] === 255 && buf[1] === 216 && buf[2] === 255;
  const webp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  if (!png && !jpg && !webp) throw Error('图片格式无法识别。');
  let image;
  // Embedded provenance may itself contain an SVG thumbnail. Decode the PNG
  // pixels directly in that case. Never rewrite the source or its metadata.
  if (png && buf.includes('<svg')) {
    if (buf.length < 24 || buf.readUInt32BE(16) * buf.readUInt32BE(20) > 64000000)
      throw Error('PNG 尺寸不符合要求。');
    const { PNG } = require('pngjs');
    const { width, height, data } = PNG.sync.read(buf);
    const ctx = context(width, height);
    const pixels = ctx.createImageData(width, height);
    pixels.data.set(data);
    ctx.putImageData(pixels, 0, 0);
    image = ctx.canvas;
  } else image = await loadImage(buf);
  if (Math.min(image.width, image.height) < 32 || image.width * image.height > 64000000)
    throw Error('照片分辨率超出范围。');
  return image;
}
async function inputs(o) {
  if (o.sheet) {
    const sheet = await read(o.sheet),
      { width: w, height: h } = sheet;
    if (h < 150) throw Error('三拼图片过小。');
    const take = (i) => {
      const cut = Math.max(1, Math.ceil(h * 0.002));
      const start = Math.round((h * i) / 3) + (i ? cut : 0);
      const end = Math.round((h * (i + 1)) / 3) - (i < 2 ? cut : 0);
      const c = context(w, end - start);
      c.drawImage(sheet, 0, -start);
      return c.canvas;
    };
    return { top: take(0), portrait: take(1), bottom: take(2) };
  }
  return {
    portrait: await read(o.portrait),
    top: o.top && (await read(o.top)),
    bottom: o.bottom && (await read(o.bottom)),
  };
}
function render(input, matte, info, o) {
  const { w, h } = o;
  const scene = composePhotos(input, matte, info, o);
  const { layers: labels, ...title } = makeTitle(scene, {
    ...o,
    flat: o.flat || !info.cx || info.multi,
  });
  const layers = [...scene.layers];
  const caption = title.mode === 'caption';
  if (!caption) layers.push(...labels);
  if (matte && info.cx) layers.push(scene.foreground);
  if (caption) layers.push(...labels);
  const composite = flatten(w, h, layers);
  const { g } = scene;
  const warnings = [];
  if (info.reason) warnings.push(info.reason + '，已停用跨框。');
  else if (g.rise === 0 && o.triple && o.lift > 0) warnings.push('可用画幅不足，保留常规分格。');
  if (g.iw > input.portrait.width * 1.6) warnings.push('人物原片偏小，请复核清晰度。');
  if (title.mode === 'caption') warnings.push('标题已移到安全区域，需复核。');
  if (o.title && title.size < w * 0.043) warnings.push('标题偏长，请复核缩略图可读性。');
  const meta = {
    style: o.style,
    width: w,
    height: h,
    ratio: o.ratio,
    mode: o.triple ? 'triptych' : 'single',
    matte: matte?.source || 'none',
    silhouette: info,
    geometry: g,
    visibleRise: !o.triple && o.frame === 'none' ? 0 : g.rise,
    title,
    warnings,
    layers: layers.map((l) => l.name),
  };
  return { composite, layers, meta };
}
async function run(o) {
  if (fs.existsSync(o.out)) throw Error('输出目录已存在，请使用新目录。');
  register(o);
  const input = await inputs(o);
  const matte = o.flat
    ? null
    : o.mask
      ? supplied(input.portrait, await read(o.mask))
      : await predict(input.portrait);
  const info = matte ? analyze(matte) : { reason: '指定平面模式' };
  if (o.cutout && !info.cx) throw Error('未找到有效人像。请更换人像或提供同尺寸蒙版。');
  const styles = o.style === 'all' ? ['air', 'bold', 'side'] : [o.style];
  fs.mkdirSync(path.dirname(o.out), { recursive: true });
  fs.mkdirSync(o.out);
  if (o.cutout) {
    const { portrait } = input;
    const cut = context(portrait.width, portrait.height);
    cut.drawImage(portrait, 0, 0);
    cut.globalCompositeOperation = 'destination-in';
    cut.drawImage(matteCanvas(matte), 0, 0, portrait.width, portrait.height);
    fs.writeFileSync(path.join(o.out, 'cutout.png'), cut.canvas.toBuffer('image/png'));
  }
  const results = [];
  const pw = Math.min(o.w, styles.length > 1 ? 484 : 780),
    ph = Math.round((o.h * pw) / o.w);
  const gap = styles.length > 1 ? 12 : 0;
  const preview = context(pw * styles.length + gap * (styles.length - 1), ph);
  preview.fillStyle = '#f2f0ea';
  preview.fillRect(0, 0, preview.canvas.width, ph);
  preview.imageSmoothingQuality = 'high';
  for (const [index, style] of styles.entries()) {
    const { composite, layers, meta } = render(input, matte, info, { ...o, style });
    const prefix = path.join(o.out, style);
    if (o.formats.includes('jpg'))
      fs.writeFileSync(prefix + '.jpg', composite.toBuffer('image/jpeg', 95));
    if (o.formats.includes('png')) fs.writeFileSync(prefix + '.png', composite.toBuffer('image/png'));
    if (o.formats.includes('psd')) writeLayers(prefix + '.psd', composite, layers);
    preview.drawImage(composite, (pw + gap) * index, 0, pw, ph);
    results.push(meta);
    console.log(
      style,
      meta.width + 'x' + meta.height,
      '出框 ' + meta.visibleRise + ' px',
      meta.title.mode,
      ...meta.warnings,
    );
  }
  fs.writeFileSync(path.join(o.out, 'preview.jpg'), preview.canvas.toBuffer('image/jpeg', 93));
  fs.writeFileSync(path.join(o.out, 'layout.json'), JSON.stringify(results, null, 2) + '\n');
  return results;
}
if (require.main === module)
  (async () => {
    const o = options(process.argv.slice(2));
    if (o.help) console.log(usage);
    else await run(o);
  })().catch((e) => {
    console.error('FrameBreak · ' + e.message);
    process.exitCode = 1;
  });
module.exports = { options, inputs, read, render, run };
