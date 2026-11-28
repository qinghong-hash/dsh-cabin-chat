# 小屋世界补丁器（patcher）

游戏更新会把 `editable/` 里的脚本还原、把 `CabinWorld.engine.pck` 换掉，我们加的功能就消失。
这个补丁器负责：**检测游戏版本有没有变 → 变了就把我们的功能按规则补回去 → 自检 → 失败整批回滚。**

## 它怎么保证不改坏东西

1. **只按锚点插入**：每条规则在一个脚本里找一段特征串（比如 `func _remember() -> void:`），找到才插；
   找不到就跳过并记录原因，**绝不硬塞**。
2. **动手前先备份**：改动前把涉及的文件复制到 `patcher/snapshots/<时间戳>/`。
3. **打包后自检**：用游戏自带的 `tools/resource-kit.mjs apply` 重新打包，输出里没有 `Ready:` 就算失败。
4. **失败整批回滚**：自检不过就把备份原地还原，正式文件保持原样。
5. **重新打包是原子的**：`resource-kit` 直接写出新的 pck，要么整套换好，要么原样留着。

## 怎么用

```bash
# 只看状态，不动任何文件
node patcher/apply.mjs --cabin "E:\小屋世界\CabinWorld" --check

# 按状态自动补（插件启动时会自己跑这个）
node patcher/apply.mjs --cabin "E:\小屋世界\CabinWorld"

# 忽略版本指纹，强制重跑规则
node patcher/apply.mjs --cabin "E:\小屋世界\CabinWorld" --force
```

插件（`dsh-cabin-chat`）每次启动都会调用一次；返回值写进 `patcher/last-run.json`。

## 什么时候它自己搞不定

有两类情况它会**停手**并把事情记下来，等人/agent 处理：

- 锚点找不到（游戏把那几行重写了）
- `owned_files` 里的文件变了：`qingxi-live/village-center/local_chat.gd` 整个聊天面板是我们重写的，
  游戏一旦更新它，没法安全合并

这两种会写进 `patcher/needs-agent.json`，插件日志也会打一行，需要人来重写规则。

## 加新规则

编辑 `patcher/rules.json`，每条规则四件事：

- `file`：`editable/resources/` 下的相对路径
- `marker`：加过之后文件里应该出现的特征串（用它判断"已经有了，跳过"）
- `anchor` + `insert_before_anchor` / `insert_after_anchor` / `replace_anchor`
- `snippet`：要插入的代码（GDScript 用 Tab 缩进）

加完先跑 `--check`，确认 `missing` 里能看到它，再正式跑一次。
