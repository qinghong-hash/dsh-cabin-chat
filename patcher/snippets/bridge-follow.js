      // 2026-11-28: 游戏窗口关掉就一起收工（想只关游戏留着桥，把 config 里 followGame 设 false）
      if (cfg.followGame !== false) {
        child.on('exit', async (code) => {
          log('游戏窗口关了（退出码 ' + code + '），桥跟着关。');
          try { await close(); } catch { /* 忽略 */ }
          process.exit(0);
        });
      }
