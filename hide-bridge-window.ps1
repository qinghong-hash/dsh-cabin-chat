# 小屋世界桥窗口看守 v2（后台，无窗口）
#
# 背景：DSH 起 MCP 子进程（node mcp-server.mjs）时没带 windowsHide，
#       Windows 会把它挂进 Windows Terminal，桌面/任务栏上就多一个「Cabin World bridge」黑窗。
#       那个窗口的宿主进程是 WindowsTerminal.exe，不是 node —— 按 PID 找不到它，只能按标题找。
#
# 做什么：
#   1) 按标题 + 按 PID 双路找窗口，逐个藏起来（ShowWindow SW_HIDE），
#      藏不起来就退一步：ShowWindowAsync → 挪出屏幕（SetWindowPos）
#   2) 每 3 秒复查一次；连续 5 轮都藏不掉 → 判定失败，把桥杀掉让 DSH 稍后重拉
#   3) 小屋世界没在跑超过 30 秒 → 把桥停掉（跟游戏同步）
#   4) 状态写到 state 文件，插件/我能读到成功还是失败（这就是自检）
#
# 状态文件：E:\dsh-cabin-chat\bridge-guard-state.json

$STATE = 'E:\dsh-cabin-chat\bridge-guard-state.json'
$TITLE = 'Cabin World bridge'
$GAMES = @('CabinWorld', 'cabin-world', '小屋世界')

$code = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public class CabinWin {
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc f, IntPtr l);
  delegate bool EnumWindowsProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr h, int cmd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);

  public class Hit { public long Hwnd; public uint Pid; public string Title; public bool Visible; }

  public static Hit[] Find(string[] pids, string needle) {
    var list = new List<Hit>();
    EnumWindows((h, l) => {
      int len = GetWindowTextLength(h);
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, len + 2);
      uint pid; GetWindowThreadProcessId(h, out pid);
      bool byPid = false;
      for (int i = 0; i < pids.Length; i++) if (pids[i] == pid.ToString()) byPid = true;
      bool byTitle = sb.Length > 0 && sb.ToString().IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0;
      if (byPid || byTitle) {
        list.Add(new Hit { Hwnd = h.ToInt64(), Pid = pid, Title = sb.ToString(), Visible = IsWindowVisible(h) });
      }
      return true;
    }, IntPtr.Zero);
    return list.ToArray();
  }

  // 返回 1=已藏 0=本来就没显示 -1=藏不掉
  public static int Hide(long hwnd, bool aggressive) {
    IntPtr h = new IntPtr(hwnd);
    if (!IsWindowVisible(h)) return 0;
    ShowWindow(h, 0);
    if (!IsWindowVisible(h)) return 1;
    ShowWindowAsync(h, 0);
    System.Threading.Thread.Sleep(120);
    if (!IsWindowVisible(h)) return 1;
    if (aggressive) {
      // 挪到屏幕外面（x=-30000），同时保留窗口不销毁
      SetWindowPos(h, IntPtr.Zero, -30000, -30000, 200, 200, 0x0010 | 0x0001);
      System.Threading.Thread.Sleep(80);
      if (!IsWindowVisible(h)) return 1;
    }
    return -1;
  }
}
'@
try { Add-Type -TypeDefinition $code -ErrorAction Stop } catch { }

$failStreak = 0
$idleTicks = 0

function Write-State($obj) {
  try { $obj | ConvertTo-Json -Compress | Out-File $STATE -Encoding utf8 } catch { }
}

while ($true) {
  $bridgePids = @()
  $hidden = 0
  $failed = 0
  $found = 0
  try {
    $bridge = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'mcp-server\.mjs' })
    $bridgePids = @($bridge | ForEach-Object { [string]$_.ProcessId })

    $gameRunning = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'CabinWorld*' -or $GAMES -contains $_.ProcessName }).Count -gt 0

    if ($bridge.Count -gt 0) {
      $hits = [CabinWin]::Find($bridgePids, $TITLE)
      $found = $hits.Count
      foreach ($w in $hits) {
        $r = [CabinWin]::Hide($w.Hwnd, $true)
        if ($r -eq 1) { $hidden++ } elseif ($r -eq -1) { $failed++ }
      }

      if ($failed -gt 0) { $failStreak++ } else { $failStreak = 0 }

      if (-not $gameRunning) {
        $idleTicks++
        if ($idleTicks -ge 10) {
          foreach ($p in $bridge) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { } }
          $idleTicks = 0
        }
      } else { $idleTicks = 0 }

      # 保险：连续 5 轮都藏不掉 → 判定流程失败，杀掉桥，等 DSH 按需重拉（重拉后新窗口会再被藏）
      if ($failStreak -ge 5) {
        foreach ($p in $bridge) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop } catch { } }
        $failStreak = 0
        Write-State ([pscustomobject]@{ at = (Get-Date).ToString('o'); ok = $false; action = 'kill-bridge'; reason = '上屏窗口连续 5 轮藏不掉' })
        Start-Sleep -Seconds 3
        continue
      }

      Write-State ([pscustomobject]@{
          at = (Get-Date).ToString('o'); ok = ($failed -eq 0); bridge = $bridgePids.Count
          windows = $found; hidden = $hidden; failed = $failed
          gameRunning = $gameRunning; failStreak = $failStreak
        })
    } else {
      $failStreak = 0; $idleTicks = 0
      Write-State ([pscustomobject]@{ at = (Get-Date).ToString('o'); ok = $true; bridge = 0; note = '桥没在跑' })
    }
  } catch {
    Write-State ([pscustomobject]@{ at = (Get-Date).ToString('o'); ok = $false; error = $_.Exception.Message })
  }
  Start-Sleep -Seconds 3
}
