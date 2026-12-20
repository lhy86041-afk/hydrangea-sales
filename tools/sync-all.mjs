import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const TOKEN = fs.readFileSync(path.join(process.env.TEMP, 'gh_token.txt'), 'utf8').trim();
const ROOT = 'C:\\Users\\26642\\Doubao\\chats\\2026-12-20\\new-chat';
const REPO = 'hydrangea-sales';
const API = 'https://api.github.com';
const H = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'doubao-agent',
  'Content-Type': 'application/json',
};

const SKIP = new Set(['扫码进入.png', '预览-封面.png', '预览-数据页.png', 'assets/img/cover-b-m.jpg']);
const SKIP_DIRS = new Set(['.git', 'node_modules', '__test__']);

async function api(method, url, body, tries = 6) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url.startsWith('http') ? url : API + url, {
        method, headers: H, body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await r.text();
      let json = {};
      try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
      if (r.ok || [404, 409, 422].includes(r.status)) return { ok: r.ok, status: r.status, json };
      last = new Error(`${r.status} ${text.slice(0, 300)}`);
    } catch (e) { last = e; }
    await new Promise((res) => setTimeout(res, 800 * i));
  }
  throw last;
}

function walk(dir, base = '') {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? base + '/' + ent.name : ent.name;
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      out.push(...walk(path.join(dir, ent.name), rel));
    } else if (!SKIP.has(rel)) out.push(rel);
  }
  return out;
}

function gitSha(buf) {
  return crypto.createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex');
}

const files = walk(ROOT).sort();
const me = (await api('GET', '/user')).json;
const head = (await api('GET', `/repos/${me.login}/${REPO}/git/ref/heads/main`)).json;
const parent = head.object.sha;
const pcommit = (await api('GET', `/repos/${me.login}/${REPO}/git/commits/${parent}`)).json;

const remote = {};
let page = (await api('GET', `/repos/${me.login}/${REPO}/git/trees/${pcommit.tree.sha}?recursive=1`)).json;
(remoteTree => {
  for (const it of page.tree || []) if (it.type === 'blob') remote[it.path] = it.sha;
})(null);
console.log('remote blobs:', Object.keys(remote).length, 'local files:', files.length);

const tree = [];
let added = 0, updated = 0, same = 0;

for (const rel of files) {
  const buf = fs.readFileSync(path.join(ROOT, rel.split('/').join(path.sep)));
  const sha = gitSha(buf);
  if (remote[rel] === sha) { same++; continue; }
  const blob = (await api('POST', `/repos/${me.login}/${REPO}/git/blobs`, {
    content: buf.toString('base64'), encoding: 'base64',
  })).json;
  tree.push({ path: rel, mode: '100644', type: 'blob', sha: blob.sha });
  remote[rel] ? updated++ : added++;
  console.log('  ', remote[rel] ? 'M' : 'A', rel, blob.sha.slice(0, 7));
}

for (const p of Object.keys(remote)) {
  if (!files.includes(p)) {
    tree.push({ path: p, mode: '100644', type: 'blob', sha: null });
    console.log('   D', p);
  }
}

console.log(`same ${same} / added ${added} / updated ${updated}`);

if (!tree.length) {
  console.log('已是最新，本地与 GitHub 完全一致，没有需要提交的改动');
  process.exit(0);
}

const t = (await api('POST', `/repos/${me.login}/${REPO}/git/trees`, { base_tree: pcommit.tree.sha, tree })).json;
const c = (await api('POST', `/repos/${me.login}/${REPO}/git/commits`, {
  message: process.argv[2] || 'UI 优化：总览表、横屏布局与识别引擎下载',
  tree: t.sha,
  parents: [parent],
})).json;
const r = await api('PATCH', `/repos/${me.login}/${REPO}/git/refs/heads/main`, { sha: c.sha, force: false });
console.log('tree', t.sha.slice(0, 7), 'commit', c.sha, 'ref', r.status);
