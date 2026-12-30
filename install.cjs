#!/usr/bin/env node
'use strict';
const fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { parseArgs } = require('node:util');
const { execFileSync } = require('node:child_process');

function install() {
  const { values: v } = parseArgs({
    options: {
      dir: { type: 'string' },
      mirror: { type: 'boolean' },
      from: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (v.help) {
    console.log(
      'node install.cjs [--dir SKILLS_DIRECTORY] [--from VERIFIED_RESOURCE_DIRECTORY | --mirror]',
    );
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < 20) throw Error('需要 Node.js 20 或更高版本');
  if (v.from && v.mirror) throw Error('离线资源和镜像只能选一种。');
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const parent = path.resolve(v.dir || path.join(home, 'skills'));
  const target = path.join(parent, 'frame-break');
  if (fs.existsSync(target)) throw Error('已存在同名目录，保留原安装 ' + target);
  const root = path.join(__dirname, 'skills', 'frame-break');
  const manifest = [
    'agents/openai.yaml',
    'SKILL.md',
    'LICENSE',
    'package.json',
    'package-lock.json',
    ...['cover', 'layout', 'matte', 'psd', 'setup', 'title', 'test'].map(
      (s) => 'scripts/' + s + '.cjs',
    ),
  ];
  fs.mkdirSync(parent, { recursive: true });
  const stage = fs.mkdtempSync(path.join(parent, '.frame-break-install-'));
  try {
    for (const file of manifest) {
      const dest = path.join(stage, file);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(root, file), dest, fs.constants.COPYFILE_EXCL);
    }
    const env = { ...process.env };
    delete env.FRAME_BREAK_CACHE;
    const opts = { cwd: stage, env, stdio: 'inherit', windowsHide: true };
    const args = ['ci', '--ignore-scripts', '--no-fund', '--no-audit'];
    if (process.platform === 'win32') {
      execFileSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], opts);
    } else execFileSync('npm', args, opts);
    const source = v.from ? ['--from', path.resolve(v.from)] : v.mirror ? ['--mirror'] : [];
    execFileSync(process.execPath, ['scripts/setup.cjs', ...source], opts);
    execFileSync(process.execPath, ['scripts/cover.cjs', '--help'], opts);
    if (fs.existsSync(target)) throw Error('保留已存在的安装 ' + target);
    fs.renameSync(stage, target);
  } catch (e) {
    // Only the unique staging directory created by this invocation is disposable.
    if (path.dirname(stage) === parent && path.basename(stage).startsWith('.frame-break-install-'))
      fs.rmSync(stage, { recursive: true, force: true });
    throw e;
  }
  console.log('Installed ' + target);
}
try {
  install();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
