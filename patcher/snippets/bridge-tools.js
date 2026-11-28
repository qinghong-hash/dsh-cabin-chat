    // 2026-11-28: 礼物 —— 她送礼给玩家 / 她答复玩家送来的礼
    cabin_gift: async a => {
      need();
      const actor = String(a.actor || cfg.resident);
      const peer = String(a.peer || 'owner');
      const product = String(a.product || '');
      if (!product) throw Error('要送什么？');
      const id = 'res-gift-' + randomBytes(4).toString('hex');
      const r = await host.request('economy.do', { id, actor, op: 'social', action: 'gift', peer, product, ticket: id }, { replyType: 'economy.result', timeoutMs: 8000 });
      return { ok: r?.ok === true, ...r };
    },
    cabin_gift_answer: async a => {
      need();
      const actor = String(a.actor || cfg.resident);
      const ticket = String(a.ticket || '');
      const action = String(a.action || 'accept');
      if (!ticket) throw Error('缺少 ticket');
      if (!['accept', 'decline'].includes(action)) throw Error('action 只能是 accept / decline');
      const r = await host.request('economy.do', { id: 'ans-' + randomBytes(4).toString('hex'), actor, op: 'social', action, ticket, reason: String(a.reason || '') }, { replyType: 'economy.result', timeoutMs: 8000 });
      return { ok: r?.ok === true, ...r };
    },
