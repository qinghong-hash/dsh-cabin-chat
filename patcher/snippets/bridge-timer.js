  const timer = setInterval(() => {
    sendWeather();
    for (const r of residents.values()) {
      // 她正在玩游乐设施 → 加情绪
      if (!r.moodOverride) r.moodOverride = decorateMood;
      const label = String(r.task?.label || r.effect?.label || '');
      if (/秋千|滑梯|摇摇|跷跷板|旋转|木马|玩具|游乐/.test(label)) emoBump('ride');
      r.publish();
    }
    if(ready&&flags.invites12&&Date.now()>=nextInvite){
      nextInvite=Date.now()+(35+Math.random()*35)*60000;
      const r=[...residents.values()].find(x=>!x.task&&!x.view?.options?.paused&&x.space==='arcade');
      if(r){try{invitations.offer(r,'xiangqi',r.name+'想在电玩城和你下一盘象棋。');}catch{/* table occupied */}}
    } }, 15000); timer.unref();
