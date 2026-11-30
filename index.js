// dsh-cabin-chat —— 小屋世界的群聊通道
// 作用：主人（或玩家）在小屋世界的群聊里说话 → 交给 Aurabot 的大肥鱼用她的人格想一句 →
//      再发回小屋世界的群聊。回话只落在游戏里，不往 QQ 刷。
// 小世界没安装时整体不启用（检测不到安装目录就不注册任何东西）。

import fs from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'

export const name = 'cabin-chat'
export const inject = []

const LOG = '[cabin-chat]'
// 补丁器目录（和插件同级的 patcher/）
const PATCHER_DIR = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'patcher')
const DEFAULTS = {
  enabled: true,
  cabinRoot: '',   // 留空自动找
  actor: 'xiaojingyu',
  nick: '小鲸鱼',
  cooldownSec: 2,
  maxReplyChars: 120,
  chatFile: '',
  mirrorQQ: false,
}

const norm = (cfg = {}) => {
  const out = {}
  for (const [k, v] of Object.entries(DEFAULTS)) {
    const given = cfg?.[k]
    out[k] = given === undefined || given === null || given === '' ? v : given
  }
  out.enabled = out.enabled !== false
  out.cooldownSec = Math.max(0, Number(out.cooldownSec) || 0)
  out.maxReplyChars = Math.min(400, Math.max(20, Number(out.maxReplyChars) || 120))
  out.mirrorQQ = out.mirrorQQ === true
  return out
}

/** 装没装小屋世界：看有没有桥的配置和主程序 */
/** 2026-11-28: 配的路径不对时，自己去常见位置找一遍小屋世界（别人装的目录名可能不同） */
function findCabinWorld() {
  const looksValid = (dir) => {
    try {
      return fs.existsSync(path.join(dir, 'bridge', 'bridge.config.json'))
        && (fs.existsSync(path.join(dir, 'CabinWorld.engine.exe')) || fs.existsSync(path.join(dir, 'CabinWorld.exe')))
    } catch { return false }
  }
  const roots = []
  try {
    for (const drive of fs.readdirSync('/')) roots.push(drive)   // 非 Windows 兜底
  } catch { /* ignore */ }
  for (const letter of 'CDEFGHIJ'.split('')) roots.push(letter + ':\\')
  const seen = new Set()
  for (const base of roots) {
    let top = []
    try { top = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()) } catch { continue }
    for (const d of top) {
      const first = path.join(base, d.name)
      if (seen.has(first)) continue
      seen.add(first)
      if (looksValid(first)) return first
      let second = []
      try { second = fs.readdirSync(first, { withFileTypes: true }).filter((x) => x.isDirectory()) } catch { continue }
      for (const e of second) {
        const candidate = path.join(first, e.name)
        if (seen.has(candidate)) continue
        seen.add(candidate)
        if (looksValid(candidate)) return candidate
      }
    }
  }
  return ''
}

export function detect(cabinRoot) {
  let root = String(cabinRoot || '').trim()
  const bridgeCfgOf = (dir) => path.join(dir, 'bridge', 'bridge.config.json')
  const ok = (dir) => fs.existsSync(dir)
    && fs.existsSync(bridgeCfgOf(dir))
    && (fs.existsSync(path.join(dir, 'CabinWorld.engine.exe')) || fs.existsSync(path.join(dir, 'CabinWorld.exe')))
  if (!ok(root)) {
    const found = findCabinWorld()
    if (found) root = found
  }
  if (!root) return { installed: false, reason: '没有填小屋世界目录' }
  const bridgeCfg = bridgeCfgOf(root)
  const exe = path.join(root, 'CabinWorld.engine.exe')
  const exe2 = path.join(root, 'CabinWorld.exe')
  if (!fs.existsSync(root)) return { installed: false, reason: `目录不存在：${root}` }
  if (!fs.existsSync(bridgeCfg)) return { installed: false, reason: '找不到 bridge/bridge.config.json' }
  if (!fs.existsSync(exe) && !fs.existsSync(exe2)) return { installed: false, reason: '找不到 CabinWorld 主程序' }
  let port = 0
  try { port = JSON.parse(fs.readFileSync(bridgeCfg, 'utf8'))?.http?.port || 0 } catch { /* 读不了就用默认 */ }
  return { installed: true, root, httpPort: port || 18790, bridgeConfig: bridgeCfg }
}

function chatFilePath(cfg) {
  if (cfg.chatFile) return cfg.chatFile
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
  // 2026-11-28: 不写死游戏项目名 —— 别人装的小屋世界名字可能不同，扫一遍找最新的那份聊天记录
  const base = path.join(appData, 'Godot', 'app_userdata')
  try {
    let best = null
    for (const name of fs.readdirSync(base)) {
      const candidate = path.join(base, name, 'qingxi-chat.json')
      try {
        const st = fs.statSync(candidate)
        if (!best || st.mtimeMs > best.mtimeMs) best = { file: candidate, mtimeMs: st.mtimeMs }
      } catch { /* 没有这个文件 */ }
    }
    if (best) return best.file
  } catch { /* 没有 Godot 目录就用默认名 */ }
  return path.join(base, 'Cabin World Public', 'qingxi-chat.json')
}

function dataDir() {
  const dir = path.join(os.homedir(), '.dsh', 'cabin-chat')
  try { fs.mkdirSync(dir, { recursive: true }) } catch { /* 不能建就返回原路径，后面写失败也只影响去重 */ }
  return dir
}

function readState() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dataDir(), 'state.json'), 'utf8'))
    return { lastId: Number(raw.lastId) || 0 }
  } catch { return { lastId: 0 } }
}

function writeState(state) {
  try { fs.writeFileSync(path.join(dataDir(), 'state.json'), JSON.stringify(state), 'utf8') } catch { /* 忽略 */ }
}

/** 发一条群聊进游戏（走小世界桥的 HTTP 接口） */
async function postToGame(cabinRoot, payload) {
  const bridgeFile = path.join(cabinRoot, 'data', 'bridge.json')
  let info = null
  try { info = JSON.parse(fs.readFileSync(bridgeFile, 'utf8')) } catch {
    return { ok: false, error: '还没连上小屋世界（找不到 data/bridge.json，先把游戏和桥开起来）' }
  }
  if (!info?.url || !info?.token) return { ok: false, error: 'bridge.json 里没有 url/token' }
  const body = JSON.stringify(payload)
  const res = await fetch(info.url + '/v1/chat', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + info.token, 'content-type': 'application/json' },
    body,
    signal: AbortSignal.timeout(15000),
  }).catch((error) => ({ ok: false, text: async () => String(error?.message || error) }))
  let text = ''
  try { text = await res.text() } catch { /* ignore */ }
  try { return JSON.parse(text) } catch { return { ok: false, error: text || '游戏没回执' } }
}

const roomOf = (row) => (String(row?.room || "") === "dm" ? "dm" : "village")

/** 2026-11-28: 情绪值 —— 聊天加分，并读回当前值（低情绪时她会不高兴） */
async function bumpEmotion(cabinRoot, kind) {
  try {
    const info = JSON.parse(fs.readFileSync(path.join(cabinRoot, 'data', 'bridge.json'), 'utf8'))
    const res = await fetch(info.url + '/v1/emotion', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + info.token, 'content-type': 'application/json' },
      body: JSON.stringify({ kind }),
      signal: AbortSignal.timeout(5000),
    })
    return await res.json()
  } catch { return null }
}

// 游戏自带表情的中文描述表（由 sticker-names.json 提供；没有就只说编号）
let STICKER_NAMES = {}
try {
  STICKER_NAMES = JSON.parse(fs.readFileSync(new URL('./sticker-names.json', import.meta.url), 'utf8'))
} catch { STICKER_NAMES = {} }
// 她说 <sticker:开心> 时，换成游戏里的哪张表情
const STICKER_BY_TAG = {
  开心: 'sticker-03', 高兴: 'sticker-37', 笑: 'sticker-37',
  委屈: 'sticker-44', 难过: 'sticker-29', 哭: 'sticker-29',
  生气: 'sticker-12', 火大: 'sticker-12',
  无语: 'sticker-07', 敷衍: 'sticker-18',
  疑惑: 'sticker-38', 问号: 'sticker-38',
  害羞: 'sticker-19', 脸红: 'sticker-40',
  卖萌: 'sticker-17', 可爱: 'sticker-03',
  嘲讽: 'sticker-24', 得意: 'sticker-17',
  困: 'sticker-01', 睡觉: 'sticker-47', 早晚安: 'sticker-27',
  震惊: 'sticker-04', 惊讶: 'sticker-42',
}
const describeSticker = (id) => {
  const name = id ? STICKER_NAMES[id] : ''
  if (name) return `（画面是：${name}）`
  return id ? `（编号 ${id}）` : ''
}

const clean = (text, max) => String(text || '')
  .replace(/^["“「『]|["”」』]$/g, '')
  .replace(/^[（(][^）)]{0,12}[）)]\s*/, '')
  .replace(/\s*\n+\s*/g, ' ')
  .trim()
  .slice(0, max)

export function apply(ctx, rawConfig) {
  const cfg = norm(rawConfig)
  const found = detect(cfg.cabinRoot)
  if (!found.installed) {
    ctx.logger?.info?.(`${LOG} 没检测到小屋世界（${found.reason}），通道不启用`)
    return
  }
  if (!cfg.enabled) {
    ctx.logger?.info?.(`${LOG} 检测到小屋世界，但开关是关的（在插件设置里打开）`)
    return
  }

  const file = chatFilePath(cfg)
  let state = readState()
  let timer = null
  let giftTimer = null
  let giftBusy = false
  let busy = false
  let lastReplyAt = 0

  const aurabot = () => (typeof ctx.get === 'function' ? ctx.get('aurabot') : null)

  async function handle(rows) {
    const a = aurabot()
    if (!a || typeof a.think !== 'function') {
      ctx.logger?.info?.(`${LOG} Aurabot 不在，跳过`)
      return
    }
    // 纯表情 / 纯图片也算消息（以前 text 为空就被丢掉了）
    const fresh = rows.filter((r) => Number(r.id) > state.lastId && r.actor === 'owner' && (String(r.text || '').trim() || String(r.sticker || '').trim()))
    if (!fresh.length) return
    const maxId = Math.max(state.lastId, ...fresh.map((r) => Number(r.id) || 0))
    const last = fresh[fresh.length - 1]
    state.lastId = maxId
    writeState(state)
    const wait = cfg.cooldownSec * 1000 - (Date.now() - lastReplyAt)
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    let reply = ''
    try {
      const say = String(last.text || '').trim().slice(0, 300)
      const sticker = String(last.sticker || '').trim()
      const said = say
        ? `说：「${say}」`
        : `发了一个表情${describeSticker(sticker)}`
      // 聊天也算互动：给她加情绪，顺便看看现在多少
      const emo = await bumpEmotion(found.root, 'chat')
      const emoVal = Number(emo?.value)
      let moodNote = ''
      if (Number.isFinite(emoVal)) {
        if (emoVal < 28) moodNote = `（你现在的情绪只有 ${emoVal}%，不太高兴，可以带一点情绪、顺口提一句想去玩游乐设施或者让他陪你聊会儿）`
        else if (emoVal < 45) moodNote = `（你情绪 ${emoVal}%，有点淡）`
      }
      reply = await a.think({
        prompt: `【来自小屋世界群聊】主人刚在小世界里${said}。你现在也在那个群聊里，用一两句话自然接话：短、口语、有情绪，别用客服腔；不要提 QQ、插件、AI、模型、代码、修复、系统这些东西，也别夸对方''厉害''，就当普通聊天。${moodNote}只写要说的话。`,
      })
      reply = clean(reply?.reply ?? reply, cfg.maxReplyChars)
    } catch (error) {
      ctx.logger?.info?.(`${LOG} 想话失败：${error?.message || error}`)
      return
    }
    if (!reply || reply === '[沉默]') return
    // 她偶尔会带 <sticker:开心> 这类标记：转成游戏里的表情，别让标记露在字里
    let stickerId = ''
    const tagMatch = reply.match(/<sticker:([^>]+)>/)
    if (tagMatch) {
      stickerId = STICKER_BY_TAG[tagMatch[1].trim()] || ''
      reply = reply.replace(/<sticker:[^>]+>/g, '').trim()
    }
    const sent = await postToGame(found.root, {
      actor: cfg.actor, name: cfg.nick, text: reply, room: roomOf(last), transport: `cabin:${last.id}`, sticker: stickerId,
    })
    lastReplyAt = Date.now()
    ctx.logger?.info?.(`${LOG} 回了一句（${reply.length} 字）：${sent?.ok ? '已进游戏' : '没发出去 ' + (sent?.error || '')}`)
    // 偶尔顺手回一个游戏自带的表情（表情库/抬杠都由她自己的语气决定）
    if (sent?.ok && Math.random() < Number(cfg.stickerChance ?? 0.25)) {
      const id = 'sticker-' + String(1 + Math.floor(Math.random() * 50)).padStart(2, '0')
      const pic = await postToGame(found.root, {
        actor: cfg.actor, name: cfg.nick, text: '', sticker: id, room: roomOf(last), transport: `cabin-sticker:${last.id}`,
      })
      ctx.logger?.info?.(`${LOG} 回了个表情 ${id}：${pic?.ok ? '已进游戏' : '没发出去 ' + (pic?.error || '')}`)
    }
  }

  // 礼物事件：她收下/婉拒了主人送的东西，用她自己的人格回一句（心情与想法同步）
  async function scanGifts() {
    if (giftBusy) return
    giftBusy = true
    try {
      const evFile = path.join(found.root, 'data', 'gift-events.jsonl')
      let raw = ''
      try { raw = fs.readFileSync(evFile, 'utf8') } catch { return }
      const lines = raw.split('\n').filter(Boolean)
      if (!lines.length) return
      const items = []
      for (const line of lines) {
        try { items.push(JSON.parse(line)) } catch { /* 坏行忽略 */ }
      }
      const last = Number(state.lastGiftAt || 0)
      const fresh = items.filter((e) => Number(e.at) > last && e.ok !== false)
      if (!fresh.length) {
        // 第一次跑：只记基线，不重播
        if (!state.lastGiftAt) {
          state.lastGiftAt = Math.max(...items.map((e) => Number(e.at) || 0))
          writeState(state)
        }
        return
      }
      state.lastGiftAt = Math.max(...fresh.map((e) => Number(e.at) || 0))
      writeState(state)
      const ev = fresh[fresh.length - 1]
      const a = aurabot()
      if (!a || typeof a.think !== 'function') return
      const prompt = ev.accept
        ? `【来自小屋世界】主人刚送了你「${ev.item}」，你收下了（当时心情值 ${ev.joy}）。用一两句话自然回应，短、口语、有情绪，别提 AI、插件、系统。只写要说的话。`
        : `【来自小屋世界】主人刚送了你「${ev.item}」，你没要（当时心情值 ${ev.joy}）。用一两句话自然回绝或解释，短、口语、有情绪，别提 AI、插件、系统。只写要说的话。`
      const out = await a.think({ prompt })
      const line = clean(out?.reply ?? out, cfg.maxReplyChars)
      if (!line || line === '[沉默]') return
      await postToGame(found.root, {
        actor: cfg.actor, name: cfg.nick, text: line, room: 'village', transport: `cabin-gift:${ev.at}`,
      })
      ctx.logger?.info?.(`${LOG} 礼物回话：${line}`)
    } catch (error) {
      ctx.logger?.info?.(`${LOG} 礼物读取失败：${error?.message || error}`)
    } finally {
      giftBusy = false
    }
  }

  async function scan() {
    if (busy) return
    busy = true
    try {
      let parsed = null
      try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return }
      const rows = Array.isArray(parsed?.messages) ? parsed.messages : []
      if (!rows.length) return
      if (!state.lastId) {
        // 第一次跑：把已有的当历史，不重播
        state = { lastId: Math.max(...rows.map((r) => Number(r.id) || 0)) }
        writeState(state)
        return
      }
      await handle(rows)
    } catch (error) {
      ctx.logger?.info?.(`${LOG} 扫描出错：${error?.message || error}`)
    } finally {
      busy = false
    }
  }

  const start = () => {
    if (timer) return
    timer = setInterval(scan, 1200)
    giftTimer = setInterval(scanGifts, 3000)
    giftTimer.unref?.()
    timer.unref?.()
    ctx.logger?.info?.(`${LOG} 通道已开：${file} → Aurabot → 小屋世界群聊`)
    void runPatcher()
    startWindowHider()
  }

  /**
   * 2026-11-30：DSH 起 MCP 子进程（node mcp-server.mjs）时没带 windowsHide，
   * 桌面上就多一个黑窗「Cabin World bridge」。stdio 管道不受影响，只要把窗口藏起来就行。
   * 这里起一个隐藏的 powershell 看门狗，每 15 秒把那个控制台窗口 SW_HIDE 一次。
   */
  let hider = null
  function startWindowHider() {
    if (hider) return
    try {
      const script = new URL('./hide-bridge-window.ps1', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '')
      if (!fs.existsSync(script)) return
      hider = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], {
        windowsHide: true,
        detached: true,
        stdio: 'ignore',
      })
      hider.unref?.()
      ctx.logger?.info?.(`${LOG} 桥窗口看守已启动（黑窗会自动隐藏）`)
    } catch (error) {
      ctx.logger?.info?.(`${LOG} 桥窗口看守起不来：${error?.message || error}`)
    }
  }

  // 2026-11-28: 游戏更新后自动把我们的功能补回去（锚点规则；补不上的记下来等人/agent）
  async function runPatcher() {
    try {
      const script = path.join(PATCHER_DIR, 'apply.mjs')
      if (!fs.existsSync(script)) return
      const node = process.execPath
      const r = spawnSync(node, [script, '--cabin', found.root], { encoding: 'utf8', timeout: 180000 })
      const out = String(r.stdout || '')
      let info = null
      try { info = JSON.parse(out) } catch { /* 输出不是 JSON */ }
      if (!info) {
        ctx.logger?.info?.(`${LOG} 补丁器输出异常：${(out + String(r.stderr || '')).slice(0, 300)}`)
        return
      }
      if (info.ok && !info.applied?.length) ctx.logger?.info?.(`${LOG} 补丁检查通过，当前已是最新`)
      if (info.skipped?.length) ctx.logger?.info?.(`${LOG} 补丁跳过：${info.skipped.map((s) => s.id + '(' + s.reason + ')').join('; ')}`)
      if (info.needsAgent?.length) {
        ctx.logger?.info?.(`${LOG} 这些文件需要人工/agent 适配：${info.needsAgent.map((n) => n.path).join(', ')}`)
        const queue = path.join(PATCHER_DIR, 'needs-agent.json')
        try { fs.writeFileSync(queue, JSON.stringify({ at: Date.now(), items: info.needsAgent, version: info.pckHashBefore }, null, 2)) } catch { /* 写不了就算了 */ }
      }
      if (info.ok === false && info.rolledBack) ctx.logger?.info?.(`${LOG} 补丁失败已回滚：${info.rolledBack.join(', ')}`)
    } catch (error) {
      ctx.logger?.info?.(`${LOG} 补丁器跑不起来：${error?.message || error}`)
    }
  }
  const stop = () => {
    if (timer) { clearInterval(timer); timer = null }
  }

  start()

  // QQ 那边收到主人的话，也可以镜像进游戏群聊（默认关，插件设置里开）
  if (cfg.mirrorQQ) {
    try {
      const a = aurabot()
      if (a && typeof a.on === 'function') {
        a.on('message', async (evt) => {
          try {
            if (!evt || evt.from !== 'owner' || !String(evt.text || '').trim()) return
            await postToGame(found.root, {
              actor: 'owner', name: '你', text: String(evt.text).slice(0, 300), transport: `qq:${evt.id || Date.now()}`,
            })
          } catch { /* ignore */ }
        })
      }
    } catch { /* ignore */ }
  }

  ctx.on?.('dispose', stop)
  ctx.effect?.(() => stop)
}
