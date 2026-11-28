      // 2026-11-28: 情绪值 —— 读 / 聊天或游玩加分
      if (route === 'GET /v1/emotion') return send(200, { ok: true, ...emoState() });
      if (route === 'POST /v1/emotion') {
        const kind = String(body.kind || 'chat');
        const together = body.together === true || (playersNearResident && playersNearResident());
        const r = emoBump(kind, together);
        return send(200, { ok: r.ok !== false, ...r, ...emoState() });
      }
