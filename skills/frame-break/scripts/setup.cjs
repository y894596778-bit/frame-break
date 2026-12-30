'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { parseArgs } = require('node:util');

const root = path.resolve(process.env.FRAME_BREAK_CACHE || path.join(__dirname, '..', '.resources'));
const files = {
  model: {
    name: 'modnet.onnx',
    length: 25888640,
    sha: '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9',
    url: 'https://huggingface.co/Xenova/modnet/resolve/e231692d2977d62c7be22830f92d9f8a2f0737f7/onnx/model.onnx',
  },
  font: {
    name: 'SourceHanSerifCN-SemiBold.otf',
    length: 11771824,
    sha: '50d3f12201ce2dd840650b6bfa47ebb8572ecf767eec0e5ccb20a247b5bfa805',
    url: 'https://raw.githubusercontent.com/adobe-fonts/source-han-serif/release/SubsetOTF/CN/SourceHanSerifCN-SemiBold.otf',
  },
};
function verify(bytes, spec) {
  return (
    bytes.length === spec.length && crypto.createHash('sha256').update(bytes).digest('hex') === spec.sha
  );
}
function resource(key) {
  const spec = files[key],
    dest = path.join(root, spec.name);
  if (!fs.existsSync(dest) || !verify(fs.readFileSync(dest), spec)) {
    throw Error(
      '缺少资源或校验不通过 ' + spec.name + '。请运行 node scripts/setup.cjs 或使用已校验的离线副本。',
    );
  }
  return dest;
}
async function download(spec, useMirror) {
  const url = useMirror
    ? spec.url
        .replace('huggingface.co', 'hf-mirror.com')
        .replace(
          'raw.githubusercontent.com/adobe-fonts/source-han-serif/release',
          'cdn.jsdelivr.net/gh/adobe-fonts/source-han-serif@release',
        )
    : spec.url;
  console.log('GET ' + url);
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw Error('HTTP ' + response.status + ' ' + spec.name);
  const result = Buffer.alloc(spec.length);
  let n = 0;
  for await (const chunk of response.body) {
    if (n + chunk.length > result.length) throw Error('文件长度异常 ' + spec.name);
    result.set(chunk, n);
    n += chunk.length;
  }
  return result.subarray(0, n);
}
async function main() {
  const { values: args } = parseArgs({
    options: {
      from: { type: 'string' },
      mirror: { type: 'boolean' },
      check: { type: 'boolean' },
      only: { type: 'string' },
    },
  });
  if (args.only && !Object.hasOwn(files, args.only)) throw Error('--only model 或 --only font');
  if (args.from && args.mirror) throw Error('--from 仅用于离线导入');
  for (const [key, spec] of Object.entries(files)) {
    if (args.only && key !== args.only) continue;
    try {
      resource(key);
    } catch (failure) {
      if (args.check) throw failure;
      const bytes = args.from
        ? fs.readFileSync(path.join(args.from, spec.name))
        : await download(spec, args.mirror);
      if (!verify(bytes, spec)) throw Error('拒绝使用校验失败的文件 ' + spec.name);
      fs.mkdirSync(root, { recursive: true });
      const tmp = path.join(root, '.' + crypto.randomUUID() + '.part');
      fs.writeFileSync(tmp, bytes, { flag: 'wx' });
      fs.renameSync(tmp, path.join(root, spec.name));
    }
    console.log('SHA256 OK ' + resource(key));
  }
}
if (require.main === module)
  main().catch((e) => {
    console.error(e.message, e.cause?.message || '');
    process.exitCode = 1;
  });
module.exports = { resource, verify, files };
