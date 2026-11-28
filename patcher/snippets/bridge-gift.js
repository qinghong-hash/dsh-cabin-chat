  // 2026-11-28: 玩家送来礼物时，她按自己的心情决定收不收（不用人替她点）
  host.on('frame', f => {
    // 调试：把收到的社交帧原样记下来，方便查「礼物为什么没被接」
    try {
      if (typeof f.type === 'string' && f.type.startsWith('economy')) {
        fs.appendFileSync(path.join(cfg.dataDir, 'social-debug.jsonl'), JSON.stringify({ at: Date.now(), f }).slice(0, 2000) + '\n');
      }
    } catch { /* 调试写不进去就算了 */ }
    if (f.type !== 'economy.social' || !Array.isArray(f.updates)) return;
    for (const row of f.updates) {
      if (!row || row.kind !== 'gift' || row.to !== cfg.resident || row.status !== 'offered') continue;
      void answerGift(row);
    }
  });

  async function answerGift(row) {
    await new Promise(r => setTimeout(r, 1200 + Math.random() * 1400));
    let joy = 60;
    try { joy = Number(residents.get(cfg.resident)?.status?.()?.feeling?.joy ?? 60); } catch { /* 读不到就按默认 */ }
    const item = String(row.item || row.product || '东西');
    const emo = emoValueNow();
    // 情绪低于 28% 的时候，送礼不收，也不涨情绪（得先聊天/玩设施把情绪抬回来）
    if (emo < 28) {
      try {
        await host.request('economy.do', {
          id: 'ans-' + randomBytes(4).toString('hex'), actor: cfg.resident, op: 'social',
          action: 'decline', ticket: row.id, reason: '现在没心情收东西',
        }, { replyType: 'economy.result', timeoutMs: 8000 });
        fs.appendFileSync(path.join(cfg.dataDir, 'gift-events.jsonl'),
          JSON.stringify({ at: Date.now(), from: row.fromName || '主人', item, accept: false, joy: Math.round(joy), emotion: Math.round(emo), ok: true }) + '\n');
      } catch (error) { log('低情绪拒收失败：' + (error?.message || error)); }
      return;
    }
    const accept = joy >= 45 ? Math.random() < 0.92 : Math.random() < 0.4;
    try {
      const r = await host.request('economy.do', {
        id: 'ans-' + randomBytes(4).toString('hex'), actor: cfg.resident, op: 'social',
        action: accept ? 'accept' : 'decline', ticket: row.id,
        reason: accept ? '' : '现在不太想收东西',
      }, { replyType: 'economy.result', timeoutMs: 8000 });
      log(`${accept ? '收下了' : '婉拒了'}玩家送的${item}（心情 ${Math.round(joy)}）：${r?.ok ? 'ok' : (r?.error || '没成功')}`);
      if (accept) emoBump('gift');
      // 2026-11-28: 把这件事写成事件，聊天那边（dsh-cabin-chat）会读出来用她的人格回一句
      try {
        const evFile = path.join(cfg.dataDir, 'gift-events.jsonl');
        const ev = { at: Date.now(), from: row.fromName || '主人', item, accept, joy: Math.round(joy), ok: r?.ok === true };
        fs.appendFileSync(evFile, JSON.stringify(ev) + '\n');
      } catch (error) { log('礼物事件写入失败：' + (error?.message || error)); }
    } catch (error) {
      log('答复礼物失败：' + (error?.message || error));
    }
  }
