# 地牢收益、桥接脚本与模拟结果 UI 实施回执报告

- **日期**：2026-12-28
- **工作分支**：`feat/trigger-opt-fast`（远端：`origin` → `https://github.com/prprmoka/MWISimLab.git`）
- **基准提交**：`aff3a8a`
- **关联前期报告**：
  - `docs/hybrid-v3.1-round1-report.zh-CN.md`（Round 1 A1～A7）
  - `docs/hybrid-v3.1-r1-report.zh-CN.md`（R1～R6 修复与资源调度）

> **硬约束核验**：`git diff c1/main -- rust/` 保持为空；未向 `c1` 上游推送；未干扰端口 `9000`；未自动联网拉取市场价格；未提交任何本地调试目录/私人文件。

---

## 一、提交与变更总览

| Commit | 说明 |
|---|---|
| `b624e33` | 完成 `hybrid_v3.1` Round 1（A1～A7）及 R1～R6 修复与验证 |
| `7ce9746` | 新增 `src/dungeonProfit.js` 基础版、`src/rustWorker.js` `time_series` 节流、`getRecommendedWorkerCount`、GitHub Pages 工作流 `.github/workflows/deploy-pages.yml` 与 `dist/` 构建 |
| `ac0d669` | 桥接脚本升至 `v2.1.0`：修复队友真实吃喝导入，补齐 GitHub Pages `@match` 与 `@updateURL`/`@downloadURL` |
| `03418cc` | 桥接脚本升至 `v2.1.1`：新增 `document` CustomEvent 跨沙箱通信通道与 DOM 版本标记，修复部分浏览器/MV3 环境下提示「未检测到桥接脚本」的问题 |
| `059f8dd` | 地牢收益 `2×4` 定价矩阵与代币最高性价比估值、`bridge v2.1.2` 实时同步 `shopItemDetailMap`、模拟结果区域玩家视角 UI 重构、初版回执报告与回归测试 |
| 本次更新（待提交） | 新增「设置」弹窗（`#simSettingsModal`）：地牢默认开启工匠茶/去披风/去牛铃/扣税、桥接脚本版本检测与更新入口、GitHub Issue 反馈与模板、鸣谢文案移入设置弹窗 |

本次涉及文件：
- 核心与前端：`src/simSettings.js`、`src/simSettingsController.js`、`src/dungeonProfit.js`、`src/profitDisplay.js`、`src/main.js`、`src/mwitoolsImportBridge.js`、`index.html`
- 桥接脚本：`userscripts/mwi-sim-bridge.user.js`
- GitHub 模板：`.github/ISSUE_TEMPLATE/bug_report.md`、`.github/ISSUE_TEMPLATE/feature_request.md`
- 构建产物：`dist/bundle.js`、`dist/index.html`、`dist/userscripts/mwi-sim-bridge.user.js`
- 测试：`tests/dungeonProfit.test.mjs`、`tests/bridgeAndWorkers.test.mjs`
- 文档：`docs/dungeon-profit-and-bridge-report.zh-CN.md`

---

## 二、桥接脚本修复（v2.0.0 → v2.1.2）

### 1. 真实吃喝导入（v2.1.0）
对照 `MWI-Importer - SeaL773-2.6.22.txt`，定位并修复以下问题：
- `profile_shared` 新增保存 `combatConsumables`、`food`、`drinks`（此前完全丢弃）。
- `new_battle` 兼容读取 `msg.players` 和 `msg.battle?.players`。
- 新增 `splitCombatConsumables(list)`，以 `hrid.includes("coffee") || hrid.endsWith("_tea")` 区分饮料与食物（避免误伤未来含 `tea` 子串的食物名称）。
- 队友吃喝读取优先级：`new_battle.combatConsumables` → `profile_shared.combatConsumables` → `profile_shared.actionType*SlotsMap` → 兜底 `defaultConsumablesForWeapon`。
- 自身吃喝在 `battle.updatedAt > charData.updatedAt` 且 `combatConsumables` 非空时优先采用当前战斗数据。
- 补充 `@match`（`https://prprmoka.github.io/MWISimLab/*`）及 `@updateURL`/`@downloadURL`（指向 `origin/feat/trigger-opt-fast` 的 GitHub Raw 地址）。

### 2. 跨沙箱通信与检测修复（v2.1.1）
- 修复原脚本 `window.dispatchEvent("mwi-sim-bridge-ready")` 打在油猴隔离沙箱 `window` 上导致页面监听不到的问题。
- 新增 `document` CustomEvent 双向 RPC 通道（`mwi-sim-bridge-ping`/`pong`、`mwi-sim-bridge-request`/`response`）与 `data-mwi-sim-bridge-version` DOM 标记；保留 `unsafeWindow.__MWI_SIM_BRIDGE__` 兼容，即使 `unsafeWindow` 写入被拦截也能正常检测与导入。
- 扩展 `@match` 覆盖无尾斜杠 `https://prprmoka.github.io/MWISimLab` 及小写路径 `https://prprmoka.github.io/mwisimlab/*`。
- 优化空数据提示：脚本已安装但尚未捕获到数据时，直接弹出警告提示刷新游戏页，不再误弹「未检测到桥接脚本」弹窗。

### 3. 实时地牢商店代币表同步（v2.1.2）
- 监听登录单次下发的 `init_client_data` 帧（零战斗卡顿），仅筛选出消耗 5 种地牢代币的 `shopItemDetailMap` 条目并随 `getPayload()` 输出。
- `src/mwitoolsImportBridge.js` 在导入前先将 `shopItemDetailMap` 持久化到 `localStorage["mwi_sim_dungeon_shop_items_v1"]`，确保后续重算立即使用最新官方兑换比例（包括 `constellation_token` 与 `kraken_fang` 等新增条目）。

---

## 三、地牢收益计算升级（对齐 MWI Sunrishe Toolkit v2.23.0）

### 1. 与原版插件逐项核对结论
- **一致项**：
  - 市场税率：普通 `4%`（`0.96`）、牛铃/牛铃袋 `18%`（`0.82`）、牛铃袋兜底价 `1404339`
  - 钥匙配方（5 个地牢门票与开箱钥匙）
  - 工匠茶 + 暴饮之囊公式：`0.1 * (1 + (0.1 + level * 0.002))`
  - 嵌套宝箱 `large_treasure_chest` 递归展开、5 个精炼宝箱掉落表
  - `SPECIAL_PRICE_SOURCES`（牛铃袋 ÷10、三披风按保护镜估值）
  - 通关掉落默认 `per_run` 缩放（保留 `per_chest` 兼容参数）
- **已修复差异项**：
  1. **地牢代币此前按 0 估值**：仓库缺少 `shopItemDetailMap.json`，每箱固定期望 `487.5` 个代币（`1×375 + 0.05×2250`）全丢。现已支持：
     - 优先级：`options.shopItems` → `localStorage["mwi_sim_dungeon_shop_items_v1"]`（`live_cache`）→ 内置 4 个老地牢兜底表 `BUILTIN_DUNGEON_SHOP_ITEMS`（`builtin`，**未编造** `constellation_token` / `kraken_fang` 等未核实数据）。
     - 按最高性价比迭代计算每种代币单价，并在启用「去披风 / 去牛铃」时同步排除对应兑换项。
  2. **税前产出与税后收益分离**：拆分 `pretaxTokenValues`（用于 `gross*` 税前产出行）与 `tokenValues`（用于税后利润与单箱收益），与原版插件严格一致。
  3. **完整 `2 × 4` 定价矩阵**：导出 `DUNGEON_PRICE_MODES`，同时算出 `制作钥匙` / `购买钥匙` × `左买右卖 (ask_bid)` / `左买左卖 (ask_ask)` / `右买右卖 (bid_bid)` / `右买左卖 (bid_ask)`。
  4. **分档位动态吃喝成本**：`calculateDungeonProfitFromSimResult` 新增 `dailyConsumablesCostBySide: { ask, bid }`，左买/右买分别按当前角色实际吃喝消耗折算 24h 成本。
  5. **暴饮之囊自动检测**：`src/main.js` 新增 `getPlayerGuzzlingPouchInfo(playerToDisplay)`，优先读取当前角色模拟快照/配置中装备槽的 `/items/guzzling_pouch` 强化等级（跳过背包内未装备物品），支持界面手动覆盖与一键「还原自动」。

> **备注**：早期曾按误解创建过独立页面 `dungeon-profit.html` / `src/dungeonProfitPage.js`，已按用户要求完整撤除，所有功能直接集成在主模拟器「期望日利」区域。

---

## 四、模拟结果前端布局重构

1. **顶部大号加粗日利主卡（`#simulationResultOverview`）**：
   - **普通星球**：大号加粗展示 **税后期望日利 (24h)**（`1.7rem` 加粗、正绿负红），副行展示税前日利、吃喝消耗/日、模拟时长。
   - **地牢**：并排大号加粗展示 **`制作钥匙 · 左买右卖`** 与 **`制作钥匙 · 右买左卖`** 两张日利主卡（`1.45rem` 加粗），副行展示每车收益与每日总成本。
2. **核心指标 KPI 卡片网格**：
   - 通用：`EPH`、`总经验 / 时`、`DPS`、`死亡 / 时`（0 绿 / >0 红）、`是否缺蓝`（`不缺蓝` 绿 / `缺蓝 X.X%` 黄）。
   - 地牢额外突出：**`平均完成时间`**（`分/车`）和 **`团灭次数`**（0 绿 / >0 红）。
3. **地牢表格默认精简 + 按需展开（`#dungeonProfitSummary`）**：
   - 默认仅显示 **`制作钥匙 · 左买右卖`** 与 **`制作钥匙 · 右买左卖`** 两列的核心 5 行（每日总成本、普通/精炼宝箱产出、每车期望收益、每日期望收益），顶部一行紧凑展示人数、掉落加成、当前角色吃喝（左买/右买）、暴饮之囊等级（自动/手动）。
   - 点击 **`展开全部 4 种定价 / 购买钥匙 / 设置 ▾`** 后可查看全部 4 种定价、购买钥匙对照、所有开关（扣税 4%/18%、工匠茶、暴饮之囊+等级、去披风、去牛铃）、完整细目行、代币最高性价比估值及缺价提示。
4. **详细数据折叠（`#simulationResultDetailsCollapse`）**：
   - 原本冗长的双栏明细（各怪击杀、各技能 XP/DPS 明细、承伤、回血回蓝、吃喝明细、旧版 8 格 `profitSummaryCard`、掉落物明细、碎片耗时）默认折叠，一键展开；全部原有 DOM ID 完整保留，浅/深色模式均已适配。

### 5. 「设置」弹窗、默认策略与反馈入口（`#simSettingsModal`）
- **入口**：顶部工具栏「JIGS优化」旁新增 **「设置」** 按钮。
- **地牢收益默认策略**（`src/simSettings.js`，持久化键 `mwi_sim_user_settings_v1`）：
  - 默认勾选：**扣除市场税（4%/18%）**、**工匠茶**、**去披风**、**去牛铃**。
  - 支持配置展开后的默认定价模式（全部 4 种 / 左买右卖 / 左买左卖 / 右买右卖 / 右买左卖）、默认钥匙来源（制作+购买 / 仅制作 / 仅购买）及默认是否展开全部定价与设置。
  - 提供「保存并应用」（立即刷新当前地牢收益面板）与「恢复默认」。
- **桥接油猴脚本（安装 / 更新）**：
  - 实时检测并对比当前脚本版本与推荐版本（`v2.1.2`），未安装或版本过旧时高亮提醒。
  - 提供 **「安装 / 更新脚本 (GitHub Raw)」**、**「本站直链下载」** 与 **「打开手动导入弹窗」** 三个入口，解决已装插件后点击「插件导入」无法再打开更新入口的问题。
- **反馈与建议（GitHub Issues）**：
  - 提供「提交 Bug 反馈」「提出功能建议」「查看已有 Issues」链接，点击自动预填当前页面地址与检测到的桥接脚本版本。
  - 仓库新增 `.github/ISSUE_TEMPLATE/bug_report.md` 与 `.github/ISSUE_TEMPLATE/feature_request.md` 模板。
- **关于与鸣谢**：
  - 移除页面底部旧的 `Credit to KuganDev, Vlad (mwisim) and AmVoidGuy`，移入设置弹窗并更新为：  
    `Created by prprmoka, Neon, and Astra | Inspired by shykai, Vlad (mwisim), c12597259, Seal773, and aiwwb`

---

## 五、验证结果

### 1. 专项单元测试与端到端验证
- `node --check userscripts/mwi-sim-bridge.user.js`：通过。
- `node --test tests/dungeonProfit.test.mjs tests/batchProfitAndPricePolicy.test.mjs tests/bridgeAndWorkers.test.mjs`：**19 / 19 通过**（含 `simSettings` 默认开启工匠茶/去披风/去牛铃、存储读写/重置、版本比较、Issue URL 构造及 `computeDungeonProfitView` 默认继承验证）。
- 端到端模拟隔离沙箱（`window.__MWI_SIM_BRIDGE__ === undefined` 且 `unsafeWindow` 写入抛错）：`initMwitoolsImportBridge` 自动识别脚本并经 `document` CustomEvent 通道成功导入真实食物/饮料。
- `index.html` DOM 嵌套校验：无重复 `#dungeonProfitSummary`，`div` 配对平衡（`opens: 66, closes: 68`，差值 2 对应外层 `col-md-5` 与 `row`）。

### 2. 常规回归与生产构建
- `webpack --mode production`：构建成功（输出 `dist/bundle.js`、`dist/index.html`、`dist/userscripts/mwi-sim-bridge.user.js`，保留既有 2 条体积警告）。
- `git diff --check`：无空白/冲突标记问题。
- `git diff c1/main -- rust/`：**为空**（未修改 Rust 战斗引擎）。
- `npm test`：**112 / 112 通过**（0 失败，0 跳过；在 `059f8dd` 推送前已全量通过，本轮设置弹窗未改动 `npm test` 覆盖模块）。

---

## 六、小范围使用说明与已知边界

1. **更新桥接脚本到 `v2.1.2`**：
   - GitHub Raw（油猴自动检查更新）：`https://raw.githubusercontent.com/prprmoka/MWISimLab/feat/trigger-opt-fast/userscripts/mwi-sim-bridge.user.js`
   - GitHub Pages：`https://prprmoka.github.io/MWISimLab/userscripts/mwi-sim-bridge.user.js`
   - 更新后**刷新一次游戏页**，重新点开队友资料或进入战斗，再切回模拟器点击「插件导入」，即可同步实时吃喝和 5 地牢代币商店兑换表。
2. **已知边界**：
   - 在未通过 `bridge v2.1.2` 同步实时 `init_client_data.shopItemDetailMap` 前，`constellation_token` 及 `pirate_token` 的 `kraken_fang` 等新增兑换条目不会包含在内置旧表兜底中（界面会明确标注「内置旧表」）。
   - 主模拟器页面仍保持手动点击「获取价格」/ 导入 JSON 策略，不自动发起网络请求。
   - 若对比原版 Sunrishe Toolkit，需确认两边「去披风 / 去牛铃 / 扣税 / 工匠茶 / 暴饮之囊等级 / 掉落数量加成 / 药水成本」开关与市场行情时间点一致。
