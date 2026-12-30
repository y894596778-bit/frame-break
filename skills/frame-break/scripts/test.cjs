'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readPsd } = require('ag-psd');
const { context, plan } = require('./layout.cjs');
const { options, run, render, read } = require('./cover.cjs');
const { analyze, supplied } = require('./matte.cjs');
const { files, verify, resource } = require('./setup.cjs');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'frame-break-'));
test.after(() => fs.rmSync(temp, { recursive: true, force: true }));
const tile = (w, h, color) => {
  const c = context(w, h);
  c.fillStyle = color;
  c.fillRect(0, 0, w, h);
  return c.canvas;
};
const portrait = tile(720, 480, '#215581');
const input = { portrait, top: tile(720, 360, '#69a060'), bottom: tile(640, 480, '#ac865a') };
function maskAt(x = 360, y = 58, gray = false) {
  const c = context(720, 480);
  if (gray) {
    c.fillStyle = '#000';
    c.fillRect(0, 0, 720, 480);
  }
  c.fillStyle = gray ? '#fff' : '#020202';
  c.beginPath();
  c.ellipse(x, y + 88, 67, 88, 0, 0, Math.PI * 2);
  c.fill();
  c.fillRect(x - 50, y + 150, 100, 330);
  return supplied(portrait, c.canvas);
}
const opts = (...rest) =>
  options([
    '--portrait',
    'p.jpg',
    '--top',
    'a.png',
    '--bottom',
    'b.png',
    '--width',
    '720',
    '--out',
    temp,
    ...rest,
  ]);
test('reject incomplete sets, invalid options, bad resources and overwrites', async () => {
  assert.throws(() => options(['--portrait', 'p.jpg', '--top', 'a.jpg', '--out', 'foo']));
  assert.throws(() => opts('--lift', 'NaN'));
  assert.throws(() => opts('--ratio', '1:0'));
  assert.throws(() => opts('--mask', 'person.png', '--flat'));
  assert.throws(() => opts('--formats', 'jpg,../tmp'));
  assert.throws(() => supplied(portrait, input.top));
  assert.equal(verify(Buffer.alloc(files.model.length), files.model), false);
  await assert.rejects(run(opts()), /已存在/);
  await assert.rejects(read('https://example.invalid/test.jpg'));
});
test('alpha and grayscale use the same foreground convention', () => {
  const a = maskAt(),
    b = maskAt(360, 58, true);
  assert.equal(a.source, 'alpha');
  assert.equal(b.source, 'gray');
  assert.deepEqual(analyze(a), analyze(b));
  assert.ok(Math.abs(analyze(a).cx - 0.5) < 0.01);
});
test('no subject, multiple silhouettes and missing crowns do not cross the seam', () => {
  const blank = supplied(portrait, tile(720, 480, '#000'));
  const pair = maskAt(150),
    other = maskAt(555);
  for (let i = 0; i < pair.alpha.length; i++) pair.alpha[i] |= other.alpha[i];
  for (const m of [blank, pair, maskAt(300, -18)]) {
    const info = analyze(m);
    assert.ok(info.reason);
    assert.equal(plan(portrait, info, opts()).rise, 0);
  }
});
test('every ratio covers the middle panel and keeps an off-center head visible', () => {
  for (const ratio of ['3:4', '4:5', '9:16', '16:9'])
    for (const x of [155, 360, 600]) {
      const m = maskAt(x),
        info = analyze(m),
        o = opts('--ratio', ratio);
      const { meta, composite } = render(input, m, info, o);
      const { a, b, y, ih, iw, w, cx, x: left, crown, head } = meta.geometry;
      assert.ok(y <= a && y + ih >= b && left <= 0 && left + iw >= w);
      assert.ok(cx - head / 2 > 0 && cx + head / 2 < w && crown < a);
      const px = (i, j) => [...composite.getContext('2d').getImageData(i, j, 1, 1).data];
      assert.deepEqual(px(cx, a - 3), [33, 85, 129, 255]);
      assert.deepEqual(px(0, a - 3), [105, 160, 96, 255]);
      assert.deepEqual(px(w - 1, b), [172, 134, 90, 255]);
      assert.equal(meta.title.mode, 'none');
    }
});
test('single portrait optionally crosses a line, paper edge or no frame', () => {
  const m = maskAt(),
    info = analyze(m);
  for (const frame of ['line', 'paper', 'none']) {
    const o = options(['--portrait', 'a.jpg', '--frame', frame, '--out', temp, '--width', '720']);
    const { meta } = render({ portrait }, m, info, o);
    assert.equal(meta.visibleRise > 0, frame !== 'none');
    assert.equal(
      meta.layers.some((s) => s.includes('画框')),
      frame !== 'none',
    );
  }
});
test('masked CLI reads Unicode paths and exports editable text under the foreground', async () => {
  resource('font');
  const saved = (name, canvas) => {
    const file = path.join(temp, name + '.png');
    fs.writeFileSync(file, canvas.toBuffer('image/png'));
    return file;
  };
  const mask = maskAt();
  const { matteCanvas } = require('./matte.cjs');
  const out = path.join(temp, '成品 1');
  const o = options([
    '--portrait',
    saved('人物 1', portrait),
    '--mask',
    saved('抠图', matteCanvas(mask)),
    '--top',
    saved('晨', input.top),
    '--bottom',
    saved('暮', input.bottom),
    '--title',
    '晴空万里',
    '--width',
    '720',
    '--style',
    'all',
    '--cutout',
    '--out',
    out,
  ]);
  const rows = await run(o);
  assert.equal(rows.length, 3);
  const cutout = await read(path.join(out, 'cutout.png'));
  assert.equal(cutout.width, portrait.width);
  const check = context(cutout.width, cutout.height);
  check.drawImage(cutout, 0, 0);
  assert.equal(check.getImageData(360, 135, 1, 1).data[3], 255);
  assert.equal(check.getImageData(0, 0, 1, 1).data[3], 0);
  for (const r of rows) {
    const prefix = path.join(out, r.style);
    const doc = readPsd(fs.readFileSync(prefix + '.psd'), { useImageData: true });
    const layers = doc.children;
    const words = layers.filter((l) => l.text);
    assert.equal(words.map((l) => l.text.text).join(''), '晴空万里');
    assert.equal(layers.at(-1).name, '08 · 人物前景');
    assert.equal(words[0].text.style.font.name, 'SourceHanSerifCN-SemiBold');
    assert.equal(doc.width, 720);
    assert.equal(doc.height, 960);
    const png = await read(prefix + '.png');
    const ctx = context(720, 960);
    ctx.drawImage(png, 0, 0);
    assert.ok(
      Buffer.from(doc.imageData.data).equals(Buffer.from(ctx.getImageData(0, 0, 720, 960).data)),
    );
    assert.equal((await read(prefix + '.jpg')).height, 960);
    for (const l of r.title.lines) assert.ok(l.hiddenInk < 0.15);
  }
  await assert.rejects(run(o), /已存在/);
});
const sample = path.resolve(__dirname, '../../../examples/alpine.png');
test(
  'offline ONNX inference and a real crossing on the generated demo',
  { skip: !fs.existsSync(sample) },
  async () => {
    const out = path.join(temp, 'example');
    const [r] = await run(
      options([
        '--out',
        out,
        '--sheet',
        sample,
        '--width',
        '720',
        '--title',
        '山野来信',
        '--formats',
        'jpg',
      ]),
    );
    assert.equal(r.matte, 'modnet');
    assert.equal(r.title.mode, 'split');
    assert.ok(r.visibleRise > 10);
    assert.equal(r.warnings.length, 0);
    assert.ok(r.title.lines.some((l) => l.hiddenInk > 0));
  },
);
