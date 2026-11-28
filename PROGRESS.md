# 小屋世界 × 大肥鱼 进度（2026-11-27 夜）

## 已经通的
- 游戏群聊能在整局打开：Y 开关，ESC 关；自带消息列表（不依赖 VADS 面板）
- 桥接发消息进游戏：`POST <bridge>/v1/chat`，body `{actor,name,text,room,sticker,transport}`；没开群聊时自动写进存档补发
- 游戏里主人说话 → 插件交给 Aurabot 想一句 → 回落到同一个频道（群聊回群聊，私聊回私聊）
- E 站在小鲸鱼旁边 = 直接进私聊；私聊/群聊按钮会互相换名
- 「E」提示有 2.5 秒余味，人走开了不会立刻消失
- 面板缩小过一版（-270..270 / 顶 -300）

## 关键文件
- 游戏脚本（改完要跑 `runtime\node.exe tools\resource-kit.mjs apply` 再重启游戏）
  - `E:\小屋世界\CabinWorld\editable\resources\qingxi-live\village-center\local_chat.gd`（聊天 UI、village/dm 两个房间、E 键私聊）
  - `E:\小屋世界\CabinWorld\editable\resources\core\vads_link.gd`（新增 `chat.post` 帧）
  - `E:\小屋世界\CabinWorld\editable\resources\main.gd`（全局挂载群聊 `_attach_global_chat_deferred`）
  - `E:\小屋世界\CabinWorld\editable\resources\qingxi-live\rural.gd`（action_target 粘滞 2.5s）
  - 备份：`editable\_backup-chat-20261127-183737`
- 桥：`E:\小屋世界\CabinWorld\bridge\bridge.mjs`（工具 `cabin_chat_post`、路由 `POST /v1/chat`、离线补发 `queueChatRow`）
- 插件：`E:\dsh-cabin-chat`（package.json / cordis.patch.yml / index.js），已 `pnpm add link:` 进 desktop profile 并写进 bundles
- 聊天存档：`%APPDATA%\Godot\app_userdata\Cabin World Public\qingxi-chat.json`

## 还没做（下次接着来）
1. 牵手交互键：牵上之后一起走路散步
2. 群聊/私聊里的表情：大肥鱼能发 dsh 表情库 + 小黄脸（`<faceType=1,faceId="13",...>`）
3. 玩家侧图片：本地图片选择通道 + 从第三方软件（微信）抓图，抓到后在输入框缩小预览再发
4. 私聊入口的「解锁」条件（现在是先放出来方便测，做表情/牵手时一起收回）

## 已知注意
- 改游戏脚本后必须 apply + 重启游戏；改插件后要重启 DSH
- 桥重启会顺带拉起游戏；`data\bridge.json` 里的 pid 过期就说明桥死了

## 2026-11-28 补丁器（patcher）—— 让插件在游戏更新后自愈
- 位置：`E:\dsh-cabin-chat\patcher\`（apply.mjs / rules.json / snippets/ / snapshots/ / state.json）
- 规则共 17 条：游戏脚本 6 条（聊天挂载、头顶心情、互动键 F、聊天帧转发）+ 桥 10 条（送礼、情绪值、送/回话工具、聊天发帖、路径自发现、/v1/emotion、关游戏跟着关、resident 心情显示）+ 启动器 1 条（start-bridge-silent.vbs，UTF-16 写回）
- 流程：插件启动 → 比对 pck 指纹 → 变了就按锚点补 → 重新打包自检 → 失败整批回滚（实测过：删块能自动补回，藏掉打包工具会回滚，VBS 删掉能重建）
- 补不上的会写 `patcher/needs-agent.json`（锚点被上游重写、或 owned_files 里的 local_chat.gd 被更新）
- 情绪值规则：在线四段衰减（15/60/180/480 分钟 → 75/45/10）；离线斜率 = 关机时阶段斜率 ×0.35，最多算 12 小时，最低 28%（本来更低的不会被抬）
