'use strict';

const { writeFileSync } = require('node:fs');
const { createCanvas, ImageData } = require('@napi-rs/canvas');
const { initializeCanvas, writePsdBuffer } = require('ag-psd');

// ag-psd also needs a canvas adapter for cropping transparent raster layers.
initializeCanvas(createCanvas, (w, h) => new ImageData(w, h));

function pointText(type, layer, index) {
  const { text, fontPS, size, x, baseline, color, tracking = 0 } = type;
  if (
    !text ||
    !fontPS ||
    ![size, x, baseline, tracking].every(Number.isFinite) ||
    size <= 0 ||
    !/^#[0-9a-f]{6}$/i.test(color)
  ) {
    throw new Error(`Invalid PSD text metadata for ${layer.name}`);
  }

  // Photoshop records point text in coordinates relative to its baseline.
  // Keep the cached pixels as well so viewers without the font see the design.
  const { canvas } = layer;
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const { data } = ctx.getImageData(0, 0, width, height);
  let minX = width,
    minY = height,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < height; y++) {
    let a = 0,
      b = width - 1;
    const row = y * width * 4 + 3;
    while (a < width && !data[row + 4 * a]) a++;
    if (a === width) continue;
    while (b > a && !data[row + 4 * b]) b--;
    minX = Math.min(minX, a);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, b);
    maxY = y;
  }
  if (maxY < 0) throw new Error(`No visible pixels for text layer ${layer.name}`);
  const w = maxX - minX + 1,
    h = maxY - minY + 1;
  layer.left += minX;
  layer.top += minY;
  layer.imageData = ctx.getImageData(minX, minY, w, h);
  delete layer.canvas;
  const left = layer.left - x,
    top = layer.top - baseline;
  const right = left + w,
    bottom = top + h;
  const px = (value) => ({ value, units: 'Pixels' });
  const bounds = { left: px(left), top: px(top), right: px(right), bottom: px(bottom) };
  const rgb = parseInt(color.slice(1), 16);
  return {
    text,
    index,
    transform: [1, 0, 0, 1, x, baseline],
    left,
    top,
    right,
    bottom,
    bounds,
    boundingBox: bounds,
    shapeType: 'point',
    orientation: 'horizontal',
    antiAlias: 'smooth',
    useFractionalGlyphWidths: true,
    paragraphStyle: { justification: 'left', autoHyphenate: false },
    style: {
      font: { name: fontPS },
      fontSize: size,
      tracking: Math.round(tracking),
      strokeFlag: false,
      fillFlag: true,
      fillColor: { r: rgb >>> 16, g: (rgb >>> 8) & 255, b: rgb & 255 },
    },
  };
}

// Layers are ordered back to front. The supplied composite is the merged preview.
function writeLayers(file, composite, layers) {
  const { width, height } = composite;
  let textIndex = 0;
  const children = layers.map(({ name, canvas, left = 0, top = 0, type }) => {
    const layer = { name, canvas, left: Math.round(left), top: Math.round(top) };
    if (type) layer.text = pointText(type, layer, textIndex++);
    return layer;
  });
  const doc = { width, height, canvas: composite, children };
  const bytes = writePsdBuffer(doc, { noBackground: true, trimImageData: true });
  writeFileSync(file, bytes);
}

module.exports = { writeLayers };
