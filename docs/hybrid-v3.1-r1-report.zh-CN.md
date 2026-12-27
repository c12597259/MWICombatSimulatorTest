# `hybrid_v3.1-R1` 补修回执（R1～R6）

- **日期**：2026-12-28
- **工作目录**：`D:\code\DSH\game\shykai-wasm-sim`
- **分支 / 基准 HEAD**：`feat/trigger-opt-fast` / `aff3a8a`（未提交、未推送、未重打包、未覆盖 `dist/`）
- **上一轮回执**：已完整保留 `docs/hybrid-v3.1-round1-report.zh-CN.md`，未覆盖
- **当前状态**：R1～R6 补修与对应验证已完成，等待 Codex 独立复审（停在第一轮）

---

## 一、交接前与完成后文件指纹（SHA256）

| 文件 | 交接前 SHA256 | 完成后 SHA256 | 变更说明 |
|---|---|---|---|
| `src/triggerSearchCore.js` | `2E49F3D1B1A010AB6815125B185CF4B545D3978B4843CED2BB646EB495F56274` | `3D9940182D3AB66936AA3C9B56ABBB3B27F7462D1BA4E4CFAA41604A63CAAFD2` | R1：`validateNativeMetrics`、严格 `normalizeNativeEvalEntry` |
| `src/triggerSearchV2.js` | `71000E39D7C140E5D8EDC4B2A0FE96D083DEA7C81D8247FC4407BFB1C543F34A` | `0F8EF4D8DB4EE9BC7811915A63FE922F4A70937054F3AFFC163819ECA786C4FD` | R1/R2：严格类型校验与配对、等权逐种子地牢评分 |
| `src/triggerOptimizerSearchWorker.js` | `8FBD94EC8D629A5CD075844AAD73D314BA3BA5399B4D8323F6856BA2A8AD29B7` | `2EA44EC2073F4230E27F22936BA76F746434033822FEAB4DF79F0024BD2AE191` | R1/R4/R5：显式传 `mode`、统一截止时间、幂等取消/关闭/单终态 |
| `src/partyTriggerPlaceholder.js` | `52F9541BF6A1BE613F2C1A1C97050544D7E0DBE428268AE8D8B26822E034FB87` | `9A2291E60D6D0DF8B327B7F14077DFD8E8E02505387BBE89D354D7417B8BA27F` | R4/R5：传 `startedEpochMs`/`deadlineEpochMs`/`cleanupReserveMs`/`jobId`，区分预算中止与 `unavailable` |
| `scripts/native-bridge.cjs` | `12EFD198DE3515183A659AEEA80074BAFA3546C4B745D0DF43BD5ADE17F553A3` | `F9F0117A3847190802561B3DEE333DFAFEC04529AD77AE92B237B6BFA3DDBCBF` | R3/R5：迟到 `open` 回收（断连+交付前+RPC 超时）、幂等 `cancelSession`/`closeSession` |
| `tests/triggerAdaptiveGrid.test.mjs` | `58A651182A8438C9316220ECAFC0A330C567E66594D4E6B95A75081B14856BBC` | `58A651182A8438C9316220ECAFC0A330C567E66594D4E6B95A75081B14856BBC` | 未改动 |
| `tests/triggerV31Round1.test.mjs`（未跟踪） | `03E78BB88674FB36696DDAEF7C7A6384C7F5F597FB8B54A683944E5BE78DEBC9` | `03E78BB88674FB36696DDAEF7C7A6384C7F5F597FB8B54A683944E5BE78DEBC9` | 未改动，完整保留 |
| `tests/triggerV31R1Repro.test.mjs`（新增未跟踪） | 不存在 | `B5D29817D4F10D5CB77B101AA58BA949061D502A2FFF8B27C0D13D9BFF0C0B80` | R1～R5 失败复现与补修回归测试（5 项） |

- `git diff -w --stat`（仅 tracked 修改）：`6 files changed, 1304 insertions(+), 169 deletions(-)`
- 新增未跟踪文件（未计入 `git diff`）：`tests/triggerV31R1Repro.test.mjs`、`tests/triggerV31Round1.test.mjs`（既有）、`docs/hybrid-v3.1-r1-construction.zh-CN.md`（输入单）、`docs/hybrid-v3.1-round1-report.zh-CN.md`（既有）、`docs/hybrid-v3.1-r1-report.zh-CN.md`（本文件）
- 原有本地未跟踪目录/文件未触碰：`.workbuddy/`、`Test/`、`native/combat-native/target/`、`native/combat-native/target-v2/`、`native/rust/`、`启动本地模拟器.bat`
- `git diff c1/main -- rust/`：**空（`RUST_DIFF_LEN=0`）**
- `git diff --check`：**退出码 0**

---

## 二、R1～R6 修复前后证据与源码位置

### R1 · 原始指标校验与最终验证保护（P0）

- **源码位置**：
  - `src/triggerSearchCore.js`：`isPlainObject`、`isStrictFinitePositiveNumber`、`isStrictNonNegativeSafeInt`、`isValidSimTimeConsistency`、`validateNativeMetrics`、`normalizeNativeEvalEntry`
  - `src/triggerOptimizerSearchWorker.js`：`evaluateTasks` 中改为 `aligned.map((entry) => normalizeNativeEvalEntry(entry, { mode }))`，避免 `Array.map` 下标误传
  - `src/triggerSearchV2.js`：`alignEvaluatorResults`、`validTask`、`calcFitnessV2`
- **核对 Native `full` / `lite` 契约**（`native/combat-native/src/model.rs`）：两者均输出 `hours`、`simulatedTimeNs`、`encounters`、`dungeonsCompleted`、`dungeonsFailed`、`wipes`。仅展示字段（`seconds`、`wipesPer100Hours`、`eph`、`avgCompletionMinutes`、`teamDps`、`totalDeaths`、`deathsPerHour`、`expPerHour*` 等）允许缺省回退展示默认值，不参与裁决。
- **修复前失败证据**（`node --test tests/triggerV31R1Repro.test.mjs`）：
  - 用例 1 失败：`expected missing encounters to fail validation (false !== true)`
  - 用例 2 失败：V0 缺 `metrics.encounters` 时 `budgetStopReason` 为 `null` 而非 `'invalid_safeguard'`（缺失值被补 `0` 形成虚假 `+100`）
- **修复后**：拒绝缺失、`null`、空白、数字字符串、布尔、数组、对象、非有限值、负数、非整数计数与 `simulatedTimeNs` 不一致；保留合法 `0`；保留 `[0.999999, 1.001]` 时长容差；保留原始 `candidateId`/`seed`/`invalidField`；单次重试仅重跑失败项（测试验证 `retriedCount === 1`）。

### R2 · 统一地牢排名与配对统计（P1）

- **源码位置**：`src/triggerSearchV2.js` 中 `calcFitnessV2`、`summarizeEntriesV2`、及 `buildResult` 内三处 `summarizeEntriesV2(..., { equalWeightDungeon: isV3 })` 调用。
- **修复前失败证据**：`R2` 用例报 `A score=0.29986506072267477`（旧聚合 `6 / 20.009` 高于 B `0.2998500749625187`）。
- **修复后**：`hybrid_v3.1` 地牢固定时长分支改为逐种子 `completed / 实际有效 hours` 等权算术平均，并同步输出 `aggregateSuccessPerHour` 与原始总量供审计；`A = 0.29982016185433114`、`B = 0.2998500749625187`（误差 `< 1e-12`），`meanDiff === B.score - A.score`；上一轮 `0.25` vs `0.30` 用例同步保持通过。

### R3 · 回收取消时迟到的 `open` 会话（P1）

- **源码位置**：`scripts/native-bridge.cjs` 中 `NativeBridge`（`pendingMeta`、`onStdout`、`rpc`、`cancelSession`、`closeSession`）与 `attachNativeRoute`。
- **关键修复**：
  - 发起 `open` 前挂载 `res.on("close")` 与 `res.on("finish")`，同时覆盖“客户端先断开后 `open` 迟到返回”和“响应到达但尚未 `writableFinished` 完成交付”两个窗口，调用 `bridge.closeSession(orphanId)` 回收孤立会话；已正常交付会话不受影响。
  - 修复过程中真实 HTTP 测试额外发现 Node 22 在 `collectBody(req)` 读完请求体后即设置 `req.destroyed = true`，已修正判断为 `res.destroyed || res.writableEnded || req.aborted`。
  - `NativeBridge.onStdout` 对已超时 `open` 的迟到成功响应同样自动执行 `closeSession`。
- **修复前失败证据**：`R3` 用例报 `expected 1 orphan close, got []`（耗时 4052ms）。
- **修复后**：`R3` 用例 **146ms** 通过——孤立会话恰好关闭 1 次、并行活动会话保持活跃且可继续 `evaluateBatch`。

### R4 · 整体墙钟预算（P1）

- **源码位置**：`src/partyTriggerPlaceholder.js`（`startSearchRun`、`onSearchWorkerMessage`）、`src/triggerOptimizerSearchWorker.js`（`handleStart`、`timedSetupRpc`、`closeSession`、`makeBudgetStopResult`）、`src/triggerSearchV2.js`。
- **关键修复**：
  - 从前端发起搜索时刻建立 `startedEpochMs`、`deadlineEpochMs`、`cleanupReserveMs = min(2000, floor(budgetMs * 0.05))`，Worker 端转换为本地单调时钟 `deadlineMono`/`workDeadlineMono`，不再跨上下文混用 `performance.now()`，且向 `runTriggerSearch` 传 `overheadMs: 0`（避免重复扣除 `initElapsedMs`）。
  - `info`、`open`、`evaluateBatch`、`closeSession` 共用同一截止时间；`info`/`open` 预算超时返回 `budget_exhausted` 的 V0 结果而非 `unavailable`（防止触发全额 WASM 回退）；真实 `native_unavailable` 保留回退。
  - `closeSession` 在预算剩余 `<= 0` 时不无条件追加 5s 等待，仅在剩余预算内等待 `min(remainingTotalMs, 5000)`；结果单列 `initElapsedMs`、`searchElapsedMs`、`cleanupElapsedMs`、`endToEndElapsedMs`。
  - 保留 `limitedStages` 非空且最终 `safeguard` 正常完成时 `budgetStopReason: null`（已在真实 Native `dungeon-4T`/`planet-1T`/`planet-8T` 验证）。
- **修复前失败证据**：`R4/R5` 用例 `info` 挂起超出 `deadlineEpochMs` 后未收到任何终态消息（`got []`）。
- **修复后**：`info` 超时、`open` 超时均在预算附近退出并返回单次 V0 `budget_exhausted` 终态，`endToEndElapsedMs < 1000ms` 且不误发 `close`。

### R5 · 取消幂等（P1）

- **源码位置**：`src/triggerOptimizerSearchWorker.js`（`job.cancel`、`closeSession`、`postTerminal`、`self.onmessage`）、`scripts/native-bridge.cjs`（`cancellingSessions`、`closingSessions`、`closedSessions`）、`src/partyTriggerPlaceholder.js`（`cancel` 消息附带 `jobId`）。
- **修复后**：
  - 同一任务连续取消、超时+取消同刻、关闭中取消均复用 `cancelPromise`/`closePromise`，每会话最多 1 次有效 `cancel` 与 1 次有效 `close`。
  - 过期 `jobId` 的迟到 `cancel` 被忽略；`postTerminal` 保证单终态。
  - 已关闭会话加入有界 `closedSessions`（上限 1000），后续重复 `cancel`/`close` 直接短路。

---

## 三、四类验证证据汇总

### 1. 虚拟时钟 / 单元测试（命令与数量）

| 命令 | 通过 | 失败 | 跳过 | 备注 |
|---|---:|---:|---:|---|
| `node --test tests/triggerAdaptiveGrid.test.mjs tests/triggerChangesReport.test.mjs tests/triggerV31Round1.test.mjs` | 28 | 0 | 0 | 耗时 801ms |
| `node --test tests/triggerV31R1Repro.test.mjs` | 5 | 0 | 0 | 含 R1～R5 全部补修场景，耗时 1018ms（含模拟 HTTP 传输与 Worker） |
| `npm test` | 112 | 0 | 0 | 耗时 551ms |
| `npm run test:frontend` | 7 | 0 | 0 | 耗时 219ms |
| `node scripts/verify-build-score-and-profit.mjs` | 5 | 0 | 0 | 全部 PASS |
| `node --test tests/partyLoadoutPresets.test.mjs tests/jigsOptimizer.test.mjs tests/batchProfitAndPricePolicy.test.mjs tests/bridgeAndWorkers.test.mjs` | 14 | 0 | 0 | 耗时 593ms |

注：上述测试均未依赖私人数据或端口 9000 已有服务；Node 既有 `MODULE_TYPELESS_PACKAGE_JSON` 提示未处理。

### 2. 模拟传输与 HTTP 路由证据

- `tests/triggerV31R1Repro.test.mjs`：
  - `R3 attachNativeRoute closes orphan late open session once without affecting parallel active session`：真实 `node:http`（端口 `0`）+ 可控 Promise 屏障，`closedSessions.length === 1`，并行活动会话仍可 `evaluateBatch`。
  - `R4/R5 worker enforces unified wall-clock deadline across info/open/close and keeps cancel/close idempotent`：覆盖 `info` 超时、`open` 超时、`close` 永不返回、过期 `jobId` 取消、双次取消、`NativeBridge.onStdout` 超时 `open` 迟到回收、`cancelSession`/`closeSession` Promise 复用与关闭后短路。

### 3. 真实 Native 验证证据（独立 `NativeBridge`，合成队伍 `tests/fixtures/combat/frontend-request.json`，显式 `testServer: false` / `live`）

| 场景 | 线程 | 预算 / 实测耗时 | requested / evals / valid / failed / hits / dup / retries | `limitedStages` / `budgetStopReason` | 结果 |
|---|---:|---:|---|---|---|
| 星球（`dragon_planet` T0） | 4 | 12s / 11731ms | 140 / 126 / 126 / 0 / 4 / 10 / 0 | `[]` / `null` | 保留 V0（LCB `-0.1088`） |
| 地牢（`chimerical_den` T0） | 4 | 15s / 14658ms | 136 / 112 / 112 / 0 / 10 / 14 / 0 | `["warmup"]` / `null` | 保留 V0（`baseline=0.8`，`meanDiff=0`） |
| 单线程（`dragon_planet` T0） | 1 | 10s / 9605ms | 35 / 35 / 35 / 0 / 0 / 0 / 0 | `["warmup","evolution"]` / `null` | 保留 V0（`probableGain=+0.0764`） |
| 多线程（`dragon_planet` T0） | 8 | 10s / 9595ms | 174 / 170 / 170 / 0 / 0 / 4 / 0 | `["warmup"]` / `null` | 保留 V0（`probableGain=+0.0642`） |
| 预算不足（`overhead=250ms`） | 4 | 250ms / 0ms | 0 / 0 / 0 / 0 / 0 / 0 / 0 | `["pilot"]` / `"budget_exhausted"` | 保留 V0 |
| 主动取消（`12 × 480h`, 15ms 取消） | 4 | — | `cancelledBatchIds: [1]`, 全部 `"cancelled"`, 回收 **37ms** | — | 后续 `5h` 会话立即 `ok` |

- **Lite === Full === WASM 精确对照**（`live`, `seed=2026`）：
  - `dragon_planet` T0（`15h`）：`encounters=199`, `eph=13.266666666666667`
  - `chimerical_den` T0（`30h`）：`encounters=1226`, `dungeonsCompleted=24`, `lastDungeonFinishTimeNs=106484185866231.75`
  - `pirate_cove` T2（`30.00008365341512h`）：`encounters=339`, `dungeonsCompleted=0`, `dungeonsFailed=223`, `wipes=223`

### 4. 临时生产构建与无头 Edge 浏览器证据

- **Webpack 临时目录构建**：`node node_modules/webpack/bin/webpack.js --mode production --output-path $out` → **退出码 0，耗时 5368ms，2 项既有体积阈值警告**，`dist/bundle.js` 修改时间确认未变（`DIST_UNCHANGED=True`），构建产物验证完毕后已清理临时目录。
- **无头 Edge 浏览器验证**（临时构建 + 临时端口 `8685` + 独立 `NativeBridge`，未触碰端口 `9000`）：
  - 页面内加载实际打包后的 `trigger-search-worker.js`，执行 **启动（`edge-j1`）→ 双击取消 → 再启动（`edge-j2`, 6s 预算）**。
  - `exceptions: []`（零页面异常）。
  - `edge-j1` 唯一终态：`cancelled`。
  - `edge-j2` 唯一终态：`done`（`revision: "hybrid_v3.1"`, `threads: 2`, `budgetStopReason: "budget_exhausted"`, `isOriginal: true`）。
  - Bridge 统计：`openCount: 2`, `cancelCount: 2`（每次任务最多 1 次）, `closeCount: 2`（零会话残留）。

---

## 四、未验证项与剩余风险

1. **真实弹窗 DOM 按钮点击 E2E 未完成**：本次无头 Edge 验证直接驱动了打包后的 `trigger-search-worker.js`（完整经过浏览器 Worker → HTTP `/api/v41f/native` → `attachNativeRoute` → 真实 Native）；原脚本查询弹窗选择器误写为 `#partyTriggerOptModal`（实际 ID 为 `#partyTriggerOptimizerModal`），弹窗内按钮点击与 UI 恢复状态尚未完整跑完。
2. **真实 Native 并发孤立 `open` 窗口**：R3 已通过真实 `node:http` + 可控屏障完整证明孤立会话关闭 1 次且并行会话不受影响，未在真实 `mwi-combat-native.exe` 进程上强制制造 `open` 中途断连（Native 解析轻量请求为毫秒级，需人为阻塞才能稳定复现）。
3. **`scripts/serve-portable.cjs` 未同步接入 `attachNativeRoute`**：便携版脚本内仍有独立 `handleNative` 副本，按施工单范围本轮未修改 `serve-portable.cjs`；后续若需便携版同时获得 R3 迟到 `open` 回收，建议统一复用 `attachNativeRoute`。
4. **`triggerSearchV2.js` 总差异仍含第一轮 `runStage` 缩进调整**：`git diff -w` 较精简，全部修改文件均保持 CRLF。

---

## 五、停止声明

R1～R6 补修与报告已完成，停在此处等待 Codex 独立复审；未提交、未推送、未重打包、未修改 `dist/` 或 `rust/`，未启动第二轮研发。

---

## 六、追加修复与新增模块（2026-12-28）

以下 4 项为 R1～R6 之外按用户要求追加完成的内容，保持 `rust/`、`dist/`、既有 `marketPrices.js` / `expectedDrops.js` 及 `testServer.test.mjs` 兼容性不变：

### 1. 修复「候选代数显示为 0」的进度上报 Bug
- **位置**：`src/triggerSearchV2.js`
- **原因**：`completedGenerations` 与 `actualPopSize` 此前在阶段函数中声明，只有每代结束那一次 `report()` 传入了 `completedGenerations`，导致 `pilot`/`screen`/`refine`/`polish`/`review`/`safeguard` 事件触发前端 `p.completedGenerations ?? 0` 将数字重置为 `0`。
- **修复**：将 `completedGenerations` 与 `actualPopSize` 提升到 `report()` 之前并在每次进度事件默认携带。

### 2. 统一 `scripts/serve-portable.cjs` 复用 `attachNativeRoute`
- **位置**：`scripts/serve-portable.cjs`
- **修复**：移除重复的 `handleNative` 实现，改为复用 `scripts/native-bridge.cjs` 的 `attachNativeRoute`，使便携版服务端同步获得 R3 迟到 `open` 回收与 R5 幂等取消/关闭能力。已通过 `node --check scripts/serve-portable.cjs` 语法校验。

### 3. 安全资源调度优化（不破坏既有线程选择器测试）
- **`src/rustWorker.js`**：可视化长时模拟的 `simulation.time_series()` 序列化与回传由每 `100ms` 节流至每 `500ms`（进度条仍保持 `100ms`），降低长时模拟主线程序列化与重绘卡顿。
- **`src/simulationWorkerPool.js`**：新增前台友好推荐函数 `getRecommendedWorkerCount(hardwareConcurrency, deviceMemory)`（≥2 核留 1 核；≤4GB 限 2、≤8GB 限 3、否则限 4），保留原有 `getDefaultWorkerCount`/`getSimulationWorkerCount` 语义以兼容现有测试。
- **`scripts/native-bridge.cjs`**：`os.setPriority(PRIORITY_BELOW_NORMAL)` 失败时改为输出 `stderr` 日志，不再静默吞掉。

### 4. 新增地牢收益计算核心模块 `src/dungeonProfit.js`
- **位置**：`src/dungeonProfit.js`（纯计算模块，尚未接入 UI；保持既有 `src/expectedDrops.js` 与 `src/marketPrices.js` 不变以兼容 `tests/testServer.test.mjs` 与 `c1/main`）
- **能力（对齐 `MWI Sunrishe Toolkit v2.23.0` 并支持真实仿真结果）**：
  - 支持手填 `clearMinutes` 或直接读取 `simResult`（保留真实 `combatDropQuantity`、`consumablesUsed`、`wipes`、`dungeonsFailed`）。
  - 人数 `1..5`、普通箱 `5 / partySize × (1 + dropQty)`、精炼箱（T0=`0`、T1=`0.36`、T2=`1.0`）。
  - 门票（`normalQuantity`，归普通箱成本）+ 开箱钥匙（按 `openableLootDropMap` 递归展开，独立归集普通/精炼开箱钥匙，遇到 `bag_of_10_cowbells` 停止展开）。
  - 自制钥匙（配方 + 工匠茶 + 暴饮之囊 0～20 级折减）vs 成品购买；左买/右买（`ask`/`bid`）× 左卖/右卖（`ask`/`bid`）2×2×2 组合及保守/乐观预设区间。
  - 普通市场税默认 `4%`（可配）、牛铃/牛铃袋特殊税 `18%`、`ask` 缺失按 `Math.ceil(bid / taxMultiplier)` 反推、牛铃袋全缺价兜底 `1,404,339`、不读官方 `marketItemValues`。
  - 7 件背部装备锚定 `/items/mirror_of_protection`；“排除披风”按 `/equipment_types/back`（含 `_refined`），“排除牛铃”同时排除 `cowbell` 与 `bag_of_10_cowbells` 且不记为缺价。
  - 支持 `directRewardScaling: "per_run" | "per_chest"`（默认 `"per_run"` 对齐 Toolkit，可选 `"per_chest"` 对齐旧版 `expectedDrops.js`）；支持传入 `shopItems` 执行 20 轮令牌固定点估值（仓库未自带 `shopItemDetailMap.json`，缺省跳过不报错）。

### 5. 追加验证结果与最新文件指纹

| 验证项 | 结果 |
|---|---|
| `tests/dungeonProfit.test.mjs` | **5 通过 / 0 失败 / 0 跳过**（耗时 229ms，覆盖宝箱/钥匙/工匠茶/牛铃 18% 税/披风镜像/排除开关/simResult/令牌估值/进度上报单调性/`getRecommendedWorkerCount`） |
| `node --check scripts/serve-portable.cjs` | 通过 |
| `tests/triggerAdaptiveGrid.test.mjs` + `triggerChangesReport.test.mjs` + `triggerV31Round1.test.mjs` + `triggerV31R1Repro.test.mjs` | **33 通过 / 0 失败 / 0 跳过** |
| `npm test` / `test:frontend` / `verify-build-score-and-profit.mjs` | **112/112**、**7/7**、**5/5** |
| `partyLoadoutPresets` / `jigsOptimizer` / `batchProfitAndPricePolicy` / `bridgeAndWorkers` / `testServer` | **43 通过 / 0 失败 / 0 跳过** |
| 临时目录 Webpack 生产构建（`dist/` 未变） | 退出码 `0`（6932ms，2 项既有体积阈值警告） |
| `git diff --check` / `git diff c1/main -- rust/` | 退出码 `0` / 空（`RUST_DIFF_LEN=0`） |

- `git diff -w --stat`（tracked 修改）：`9 files changed, 1331 insertions(+), 211 deletions(-)`
- 新增未跟踪文件（本节新增）：`src/dungeonProfit.js`、`tests/dungeonProfit.test.mjs`
- 更新后关键文件 SHA256：
  - `src/triggerSearchV2.js`: `D1C1CB40242081E198D8198F13B880C23EF199E4406998FCB62BD5D782CF00CE`
  - `src/rustWorker.js`: `55036AB23849B76ACF84A5E9F0FB4CF3E263FB35D11B1DE149EE53298E96C476`
  - `src/simulationWorkerPool.js`: `6231574B5FF30343628B601F247221A6FFC5DBB5F9F1AC4611465048C17F02B6`
  - `src/dungeonProfit.js`: `E644538873BE196E2A34DE85E36D8C39CB9D669D8CEE57A92C32906937456F62`
  - `scripts/native-bridge.cjs`: `ED7814A96DC78BD2AD4C5B4FC543967DDABE766FBBEE8AC6A41BBF7CAF2772EE`
  - `scripts/serve-portable.cjs`: `F82C54F7C26FD3EBABB2647D7A04DD6A0FD080B6D374DD235DE4473694DFF69E`
  - `tests/dungeonProfit.test.mjs`: `A5FBA16DC7D31DAF7631D8FA862915FDA57361BF81F3A2B2ED2BB7657AF01E45`

### 6. 尚未接入 / 后续待定
- `src/dungeonProfit.js` 目前为已测试的纯计算核心，尚未挂接到前端 UI 面板，需待确认市场税率口径（普通 4% vs 老 `marketPrices.js` 5%）与 `shopItemDetailMap.json` 来源后再做界面接入。
- 资源调度方面，`getRecommendedWorkerCount` 已导出待 UI 默认/提示接入；共享单一全局 WASM Worker 池留待独立重构。
- 弹窗 DOM 按钮点击 E2E 与真实 Native `open` 中途断连复现仍未执行（见第四节）。

