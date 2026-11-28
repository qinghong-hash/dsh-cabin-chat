  // 2026-11-28: 不写死游戏项目名 —— 扫一遍 Godot 用户目录，取最新的那份聊天记录
  const chatArchive = () => {
    const base = path.join(process.env.APPDATA || '', 'Godot', 'app_userdata');
    try {
      let best = null;
      for (const name of fs.readdirSync(base)) {
        const candidate = path.join(base, name, 'qingxi-chat.json');
        try {
          const st = fs.statSync(candidate);
          if (!best || st.mtimeMs > best.mtimeMs) best = { file: candidate, mtimeMs: st.mtimeMs };
        } catch { /* 没有 */ }
      }
      if (best) return best.file;
    } catch { /* 没有 Godot 目录 */ }
    return path.join(base, 'Cabin World Public', 'qingxi-chat.json');
  };
