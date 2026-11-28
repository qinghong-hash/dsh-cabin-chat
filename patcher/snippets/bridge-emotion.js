  // ---- 2026-11-28: 情绪值 ----
  const EMO_FILE = path.join(cfg.dataDir, 'emotion.json');
  const emoLoad = () => {
    try {
      const j = JSON.parse(fs.readFileSync(EMO_FILE, 'utf8'));
      if (typeof j.value === 'number') return { value: j.value, at: j.at || Date.now(), lastAct: j.lastAct || Date.now() };
    } catch { /* 还没存过 */ }
    return { value: 100, at: Date.now(), lastAct: Date.now() };
  };
  const emoSave = (s) => { try { fs.writeFileSync(EMO_FILE, JSON.stringify(s)); } catch { /* 写不了就算了 */ } };
  const lerp = (a, b, t) => a + (b - a) * Math.max(0, Math.min(1, t));
  function emoDecay(s, now = Date.now()) {
    const idle = (now - s.lastAct) / 60000; // 分钟
    let v;
    if (idle <= 15) v = s.value;
    else if (idle <= 60) v = lerp(s.value, 75, (idle - 15) / 45);
    else if (idle <= 180) v = lerp(75, 45, (idle - 60) / 120);
    else if (idle <= 480) v = lerp(45, 10, (idle - 180) / 300);
    else v = 10;
    return Math.max(0, Math.min(100, v));
  }
  // 2026-11-28: 离线（关掉游戏/桥）也掉情绪，但速率只有正常的 35%，最多按 12 小时算，最低停在 28%
  const EMO_OFFLINE_FACTOR = 0.35;
  const EMO_OFFLINE_CAP_H = 12;
  const EMO_OFFLINE_FLOOR = 28;
  function emoSlope(idleMin) {
    if (idleMin <= 60) return (100 - 75) / 45;
    if (idleMin <= 180) return (75 - 45) / 120;
    if (idleMin <= 480) return (45 - 10) / 300;
    return 0;
  }
  function emoApplyOffline() {
    const s = emoLoad();
    const gapMs = Date.now() - (s.at || Date.now());
    if (gapMs < 3 * 60000) return s; // 不到 3 分钟，当作正常在线，不算离线
    const idleAtShutdown = Math.max(0, ((s.at || Date.now()) - (s.lastAct || s.at)) / 60000);
    const v0 = emoDecay(s, s.at);
    const hours = Math.min(gapMs / 3600000, EMO_OFFLINE_CAP_H);
    const drop = emoSlope(idleAtShutdown) * EMO_OFFLINE_FACTOR * hours * 60;
    const floor = Math.min(v0, EMO_OFFLINE_FLOOR);
    s.value = Math.max(floor, v0 - drop);
    s.at = Date.now();
    s.lastAct = s.at;   // 离线这段时间已经结算过了，别让在线衰减立刻再扣一遍
    emoSave(s);
    return s;
  }
  try { emoApplyOffline(); } catch { /* 首次没有存档就跳过 */ }

  function emoValueNow() {
    const s = emoLoad();
    return emoDecay(s);
  }
  /** kind: chat | gift | ride | other；together = 玩家就在旁边 */
  function emoBump(kind, together = false) {
    const s = emoLoad();
    const now = Date.now();
    const idle = (now - s.lastAct) / 60000;
    s.value = emoDecay(s, now);
    if (kind === 'gift' && s.value < 28) {
      s.lastAct = now;
      emoSave(s);
      return { ok: false, reason: 'gift_locked', value: s.value };
    }
    const gain = ({ chat: 3, gift: 8, ride: 12 })[kind] ?? 2;
    const longGap = idle > 180 ? 0.5 : 1;       // 隔得越久，同样的事恢复得越少
    s.value = Math.min(100, s.value + gain * (together ? 2 : 1) * longGap);
    s.lastAct = now;
    s.at = now;
    emoSave(s);
    return { ok: true, value: s.value };
  }
  function emoState() {
    const s = emoLoad();
    const v = emoDecay(s);
    const idleMin = Math.round((Date.now() - s.lastAct) / 60000);
    return { value: Math.round(v), idleMinutes: idleMin, locked: v < 28 };
  }
  const playersNearResident = () => false;

  // 头顶显示：心情后面追加情绪值；心情差时把话说出来（写在 publish 前，谁后接入都管用）
  const decorateMood = (base) => {
    const v = Math.round(emoValueNow());
    if (v < 28) return { icon: '😞', word: `${base.word} · 情绪 ${v}% · 想去玩` };
    return { icon: base.icon, word: `${base.word} · 情绪 ${v}%` };
  };

