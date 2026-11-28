#!/usr/bin/env node
// 小屋世界补丁器：检测游戏版本 → 按规则把我们的功能补回去 → 自检 → 失败回滚
//
// 用法：
//   node patcher/apply.mjs --cabin "E:\小屋世界\CabinWorld" [--check] [--force]
//   --check  只看状态，不动任何文件
//   --force  忽略版本指纹，强制跑一遍规则
//
// 设计原则（对应"不改坏东西"）：
//   1. 动手前把要改的文件备份到 patcher/snapshots/<时间戳>/
//   2. 规则按特征串定位，找不到就跳过并记录，绝不硬塞
//   3. 打完包用资源工具自检，失败就整批回滚
//   4. 全程写 patcher/last-run.json，供插件/人查看
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'

const args = process.argv.slice(2)
const opt = (name, fallback = '') => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback
}
function findCabin() {
  // 2026-11-28: 没给 --cabin 就自己找一遍（每块盘往下两层）
  const valid = (dir) => {
    try {
      return fs.existsSync(path.join(dir, 'editable', 'resources'))
        && fs.existsSync(path.join(dir, 'bridge', 'bridge.config.json'))
    } catch { return false }
  }
  for (const letter of 'CDEFGHIJ'.split('')) {
    const base = letter + ':\\'
    let top = []
    try { top = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { continue }
    for (const d of top) {
      const first = path.join(base, d.name)
      if (valid(first)) return first
      let second = []
      try { second = fs.readdirSync(first, { withFileTypes: true }).filter((x) => x.isDirectory()) } catch { continue }
      for (const e of second) {
        const candidate = path.join(first, e.name)
        if (valid(candidate)) return candidate
      }
    }
  }
  return ''
}
let cabin = path.resolve(opt('cabin', process.env.CABIN_ROOT || 'C:\\'))
if (!fs.existsSync(path.join(cabin, 'editable', 'resources'))) {
  const found = findCabin()
  if (found) cabin = found
}
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const checkOnly = args.includes('--check')
const force = args.includes('--force')

const resDir = path.join(cabin, 'editable', 'resources')
const pck = path.join(cabin, 'CabinWorld.engine.pck')
const rulesFile = path.join(here, 'rules.json')
const stateFile = path.join(here, 'state.json')
const snapDir = path.join(here, 'snapshots')
const report = (o) => console.log(JSON.stringify(o, null, 2))

const sha = (file) => {
  try { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') } catch { return '' }
}
const read = (f) => { try { return fs.readFileSync(f, 'utf8') } catch { return null } }
const write = (f, s) => fs.writeFileSync(f, s, 'utf8')

if (!fs.existsSync(resDir)) { report({ ok: false, error: '找不到游戏的 editable/resources：' + resDir }); process.exit(2) }

const rules = JSON.parse(read(rulesFile) || '{}')
const withCabin = (text) => String(text || '').split('{{CABIN}}').join(cabin.replace(/\\\\/g, '\\\\\\\\'))
const state = JSON.parse(read(stateFile) || '{}')
const pckHash = sha(pck)

// ---- 1. 现在缺什么 ----
const missing = []
for (const rule of rules.rules || []) {
  if (!rule.file) {
    if (rule.createFile && !fs.existsSync(path.join(cabin, rule.createFile))) missing.push({ id: rule.id, file: rule.createFile, reason: '文件不存在' })
    continue
  }
  const src = read(rule.base === 'cabin' ? path.join(cabin, rule.file) : path.join(resDir, rule.file))
  if (src == null) { missing.push({ id: rule.id, file: rule.file, reason: '文件不存在' }); continue }
  if (rule.marker && src.includes(rule.marker)) continue
  missing.push({ id: rule.id, file: rule.file, reason: '缺少标记 ' + rule.marker })
}
const owned = []
for (const own of rules.owned_files || []) {
  const src = read(own.base === 'cabin' ? path.join(cabin, own.path) : path.join(resDir, own.path))
  const ok = src != null && (own.markers || []).every((m) => src.includes(m))
  if (!ok) owned.push({ path: own.path, why: own.why })
}

const versionChanged = Boolean(state.pckHash && state.pckHash !== pckHash)
const status = {
  ok: missing.length === 0 && owned.length === 0,
  pckHash,
  lastPckHash: state.pckHash || null,
  versionChanged,
  missing,
  needsAgent: owned,
}

if (checkOnly) { report(status); process.exit(status.ok ? 0 : 1) }
if (status.ok && !force) { state.pckHash = pckHash; write(stateFile, JSON.stringify(state, null, 2)); report({ ...status, did: 'nothing' }); process.exit(0) }

// ---- 2. 备份 ----
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backup = path.join(snapDir, stamp)
fs.mkdirSync(backup, { recursive: true })
const touched = new Set()
for (const item of missing) { if (item.file) touched.add(item.file) }
const saved = []
for (const rel of touched) {
  const src = path.join(resDir, rel)
  if (!fs.existsSync(src)) continue
  const dst = path.join(backup, rel.replace(/[\\/]/g, '__'))
  fs.copyFileSync(src, dst)
  saved.push(rel)
}

// ---- 3. 应用规则 ----
const applied = []
const skipped = []

// 先处理「补文件」类规则：文件不存在就按片段建出来
for (const rule of rules.rules || []) {
  if (!rule.createFile) continue
  const target = path.join(cabin, rule.createFile)
  if (fs.existsSync(target)) { skipped.push({ id: rule.id, reason: '文件已存在' }); continue }
  const body = withCabin(read(path.join(here, 'snippets', rule.contentFile)))
  if (body == null) { skipped.push({ id: rule.id, reason: '缺片段 ' + rule.contentFile }); continue }
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    if (rule.encoding === 'utf16le') fs.writeFileSync(target, Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(body, 'utf16le')]))
    else fs.writeFileSync(target, body, 'utf8')
    applied.push(rule.id)
  } catch (error) { skipped.push({ id: rule.id, reason: '写不进去：' + (error?.message || error) }) }
}
for (const rule of rules.rules || []) {
  if (!rule.file) continue
  const full = rule.base === 'cabin' ? path.join(cabin, rule.file) : path.join(resDir, rule.file)
  let src = read(full)
  if (src == null) { skipped.push({ id: rule.id, reason: '文件不存在' }); continue }
  if (rule.marker && src.includes(rule.marker)) { skipped.push({ id: rule.id, reason: '已经有了' }); continue }
  if (rule.replace_anchor) {
    if (!src.includes(rule.anchor)) { skipped.push({ id: rule.id, reason: '找不到锚点：' + rule.anchor }); continue }
    src = src.replace(rule.anchor, rule.snippet)
  } else if (rule.replaceWithFile) {
    const snippet = withCabin(read(path.join(here, 'snippets', rule.replaceWithFile)))
    if (snippet == null) { skipped.push({ id: rule.id, reason: '缺片段文件 ' + rule.replaceWithFile }); continue }
    if (!src.includes(rule.anchor)) { skipped.push({ id: rule.id, reason: '找不到锚点：' + rule.anchor }); continue }
    src = src.replace(rule.anchor, snippet.replace(/\n$/, ''))
  } else if (rule.snippetFile) {
    const snippet = withCabin(read(path.join(here, 'snippets', rule.snippetFile)))
    if (snippet == null) { skipped.push({ id: rule.id, reason: '缺片段文件 ' + rule.snippetFile }); continue }
    if (!src.includes(rule.anchor)) { skipped.push({ id: rule.id, reason: '找不到锚点：' + rule.anchor }); continue }
    const idx = src.indexOf(rule.anchor)
    const after = idx + rule.anchor.length
    src = rule.where === 'after'
      ? src.slice(0, after) + String.fromCharCode(10) + snippet + src.slice(after)
      : src.slice(0, idx) + snippet + String.fromCharCode(10) + src.slice(idx)
  } else if (rule.insert_before_anchor) {
    if (!src.includes(rule.anchor)) { skipped.push({ id: rule.id, reason: '找不到锚点：' + rule.anchor }); continue }
    src = src.replace(rule.anchor, rule.snippet + '\n' + rule.anchor)
  } else if (rule.insert_after_anchor) {
    if (!src.includes(rule.anchor)) { skipped.push({ id: rule.id, reason: '找不到锚点：' + rule.anchor }); continue }
    const idx = src.indexOf(rule.anchor) + rule.anchor.length
    src = src.slice(0, idx) + '\n' + rule.snippet + src.slice(idx)
  } else {
    skipped.push({ id: rule.id, reason: '规则没有指定插入方式' })
    continue
  }
  write(full, src)
  applied.push(rule.id)
}

// ---- 4. 打包 + 自检 ----
let packOk = false
let packOut = ''
if (applied.length) {
  const runner = fs.existsSync(path.join(cabin, 'runtime', 'node.exe'))
    ? path.join(cabin, 'runtime', 'node.exe')
    : 'node'
  const r = spawnSync(runner, [path.join(cabin, 'tools', 'resource-kit.mjs'), 'apply'], { cwd: cabin, encoding: 'utf8' })
  packOk = r.status === 0 && /Ready:/.test(String(r.stdout || ''))
  packOut = String(r.stdout || '') + String(r.stderr || '')
} else {
  packOk = true
}

// ---- 5. 失败回滚 ----
const result = {
  ok: packOk,
  at: Date.now(),
  versionChanged,
  pckHashBefore: pckHash,
  applied,
  skipped,
  needsAgent: owned,
  snapshot: saved.length ? backup : null,
  packLog: packOut.split('\n').slice(-4).join('\n'),
}

if (!packOk) {
  for (const rel of saved) {
    const src = path.join(backup, rel.replace(/[\\/]/g, '__'))
    const dst = path.join(resDir, rel)
    try { fs.copyFileSync(src, dst) } catch { /* 尽力回滚 */ }
  }
  result.rolledBack = saved
  write(path.join(here, 'last-run.json'), JSON.stringify(result, null, 2))
  report(result)
  process.exit(1)
}

state.pckHash = sha(pck)
state.lastRun = result.at
write(stateFile, JSON.stringify(state, null, 2))
write(path.join(here, 'last-run.json'), JSON.stringify(result, null, 2))
report(result)
