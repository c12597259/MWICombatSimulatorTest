# MWI 战斗实验室 · 前端页面与模块目录

- **工作目录**：`D:\code\DSH\game\shykai-wasm-sim`
- **当前分支**：`feat/trigger-opt-fast`
- **远端仓库**：`https://github.com/prprmoka/MWISimLab`
- **用途**：供 UI / 前端重构时快速定位页面、样式、核心模块与关键 DOM 锚点（可直接投喂给其他模型或协作者）。

---

## 一、目录树总览

```text
D:\code\DSH\game\shykai-wasm-sim\
├── index.html                        # 主模拟器单页（HTML + 内联 CSS + 全部 Modal）
├── webpack.config.js                 # 构建入口与静态资源拷贝配置
├── js/
│   └── i18n.js                       # 国际化运行时
├── locales/
│   ├── zh/common.json                # 中文文案
│   └── en/common.json                # 英文文案
├── src/
│   ├── main.js                       # 主入口（角色读写、模拟触发、结果渲染、Tab、功能初始化）
│   ├── profitDisplay.js              # 顶部日利 Hero 卡、KPI 网格、地牢收益面板渲染
│   ├── dungeonProfit.js              # 地牢收益计算核心（2×4 矩阵、税前/税后、代币估值）
│   ├── marketPrices.js               # 市场价格缓存与手动拉取（禁止自动请求）
│   ├── expectedDrops.js              # 期望掉落计算（兼容既有回归口径）
│   ├── simSettings.js                # 设置持久化、默认策略、版本号比较、Issue URL 构造
│   ├── simSettingsController.js      # 设置弹窗控制器（#simSettingsModal）
│   ├── mwitoolsImportBridge.js       # 插件导入桥接控制器（unsafeWindow + document Event）
│   ├── buildScoreView.js             # 角色配装评分展示
│   ├── partyLoadoutPresets.js        # 队伍配装预设管理
│   ├── simulationHistory.js          # 模拟历史记录
│   ├── jigsOptimizer.js              # JIGS 投资分析弹窗 UI 与调度
│   ├── jigsCostEngine.js             # JIGS 成本与收益 patch 计算
│   ├── partyTriggerPlaceholder.js    # Trigger 优化弹窗 UI 与控制
│   ├── triggerOptimizer*.js          # Trigger 优化辅助与 Worker
│   ├── triggerSearch*.js             # Trigger 搜索核心与 Worker
│   └── talismanOptimizer.js          # 符石模拟弹窗 UI 与计算
├── userscripts/
│   └── mwi-sim-bridge.user.js        # 配套桥接油猴脚本（当前 v2.1.2）
├── prototype/
│   └── workbench-prototype.html      # 独立交互原型（不接入正式模拟器）
├── docs/
│   └── dungeon-profit-and-bridge-report.zh-CN.md  # 本轮功能与测试回执报告
└── dist/                             # Webpack 生产构建输出（GitHub Pages 部署源）
    ├── index.html
    ├── bundle.js
    └── userscripts/mwi-sim-bridge.user.js
```

---

## 二、核心模块分工说明

| 分类 | 文件 | 职责说明 |
|---|---|---|
| **主页面** | `index.html` | 包含主布局、暗色主题 CSS、全部角色编辑控件、模拟结果区、以及所有功能 Modal |
| **构建配置** | `webpack.config.js` | 定义 `main`、`labyrinth`、`rustWorker`、`triggerOptimizerWorker`、`triggerSearchWorker` 入口与拷贝规则 |
| **交互编排** | `src/main.js` | 页面主入口，负责角色数据快照读写、模拟执行、结果分发及各个弹窗控制器初始化 |
| **结果与收益 UI** | `src/profitDisplay.js` | 渲染顶部日利 Hero 卡、核心 KPI 网格（EPH / 经验 / DPS / 死亡 / 缺蓝 / 地牢车速与团灭）、地牢精简 2 列与展开 4 种定价矩阵 |
| **地牢收益核心** | `src/dungeonProfit.js` | 纯计算模块：`2×4` 定价矩阵（制作/购买钥匙 × 左买右卖/左买左卖/右买右卖/右买左卖）、税前/税后分离、工匠茶+暴饮之囊、代币最高性价比估值 |
| **价格策略** | `src/marketPrices.js` | 本地缓存恢复 `hydrateCachedPrices()` 与手动 `fetchPrices()` |
| **设置与反馈** | `src/simSettings.js` / `src/simSettingsController.js` | 地牢默认策略（默认：扣税 / 工匠茶 / 去披风 / 去牛铃）、桥接脚本版本检测与更新入口、GitHub Issue 反馈链接、鸣谢文案 |
| **导入桥接** | `src/mwitoolsImportBridge.js` | 兼容 `window.__MWI_SIM_BRIDGE__` 与 `document` CustomEvent 双向通信，并在导入前缓存实时 `shopItemDetailMap` |
| **特色功能** | `src/jigsOptimizer.js`、`src/partyTriggerPlaceholder.js`、`src/talismanOptimizer.js` | 三个独立特色功能模块（当前均为 Modal，可按原型方案改为右上角入口 + 独立子视图） |

---

## 三、`index.html` 关键 DOM 锚点

UI 重构时保留以下核心 ID 可避免破坏 `src/main.js` 和现有交互：

| 区块 | 关键 ID |
|---|---|
| 顶部/控制按钮 | `#buttonMwitoolsImport`、`#buttonTalismanOptimizer`、`#buttonPartyTriggerOptimizer`、`#buttonJigsOptimizer`、`#buttonSimSettings` |
| 角色装备/属性 | `#selectEquipment_*`、`#inputEquipmentEnhancementLevel_*`、`#selectEquipment_pouch`、`#inputEquipmentEnhancementLevel_pouch` |
| 模拟结果概览 | `#simulationResultOverview`（大号日利 Hero + KPI 网格） |
| 地牢收益区 | `#dungeonProfitSummary`（默认 2 列精简表 + 展开 4 种定价/设置） |
| 折叠明细区 | `#simulationResultDetailsCollapse`、`#profitSummaryCard`（内含旧版 8 格预览与明细表，全部原有 ID 均保留在内） |
| 功能弹窗 | `#mwitoolsImportModal`、`#simSettingsModal`、`#talismanOptimizerModal`、`#partyTriggerOptimizerModal`、`#jigsOptimizerModal` |

---

## 四、给后续重构协作者的约束提醒

1. **禁止修改 `rust/` 目录**（`git diff c1/main -- rust/` 必须为空）。
2. **禁止自动联网拉取市场价格**（仅允许手动点击获取或导入 JSON，启动时只读本地缓存）。
3. **保留所有现有功能与 DOM ID 兼容**（尤其导入导出、配装预设、历史记录、Trigger/JIGS/符石弹窗、手动线程选择器）。
4. **保持浅色/深色主题一致**（主页面使用 Bootstrap + `body.dark-mode` 样式规则）。
5. **构建与推送**：前端改动后需重新执行 `webpack --mode production` 更新 `dist/`；只向 `origin`（`prprmoka/MWISimLab`）推送，不要推送到 `c1`。
6. **原型参考**：`prototype/workbench-prototype.html` 为独立演示文件（不接入正式构建），可直接打开预览或修改。
