    cabin_chat_post: async a=>{
      need();
      const actor=String(a.actor||cfg.resident);
      const text=String(a.text||'').slice(0,500);
      const sticker=String(a.sticker||'');
      let room=String(a.room||'');
      if(!room){ try{ const rows=JSON.parse(fs.readFileSync(chatArchive(),'utf8')).messages||[]; const owner=rows.filter(r=>r.actor==='owner').pop(); if(owner&&owner.room)room=owner.room; }catch{} }
      if(!room)room='village';
      if(!text&&!sticker)throw Error('消息内容为空');
      const transport=String(a.transport||('dsh:'+randomBytes(6).toString('hex')));
      const name_=String(a.name||residents.get(actor)?.name||'');
      let r=null, err='';
      try { r=await host.request('chat.post',{actor,name:name_,text,sticker,room,transport,reply_to:Number(a.reply_to||0)},{replyType:'chat.result',timeoutMs:8000}); }
      catch (error) { err=String(error?.message||error); }
      if (r && r.ok === true) return { ok: true, posted: { actor, text, len: text.length, transport }, when: 'live' };
      err = String(r?.error || err || '群聊没有确认这条消息');
      const row = { actor, name: name_ || actor, room, text, sticker, at: Math.floor(Date.now()/1000), to: [], reply_to: Number(a.reply_to||0), source: 'qq', transport, sender_kind: residents.has(actor) ? 'bot' : 'qq_member' };
      if (/群聊还没有打开/.test(err)) { const q = queueChatRow(row); return { ok: true, queued: q.queuedId ?? null, when: 'queued（进清溪村就能看到）', note: q.deduped ? '这条已经在存档里了' : undefined }; }
      return { ok: false, error: err };
    },
    // 1.1 modules: work with the game closed; a change takes effect when the game restarts.
