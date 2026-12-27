# MWI `hybrid_v3.1` 第一轮（A1～A7）修复与验证报告

- **日期**：2026-12-27
- **仓库**：`D:\code\DSH\game\shykai-wasm-sim`
- **分支**：`feat/trigger-opt-fast`
- **基准 HEAD**：`aff3a8a`（当前改动未提交、未推送、未重打包）
- **状态**：已完成第一轮 A1～A7 修复与验证，停止等待 Codex 独立审查（未启动 hybrid_v4 第二轮研发）

---

## 一、修改文件清单

| 文件 | 状态 | 说明 |
|---|---|---|
| `src/triggerSearchV2.js` | 修改 | 核心 A1～A7 修复（保留 `runStage` 结构与现有导出，恢复 CRLF） |
| `src/triggerOptimizerSearchWorker.js` | 修改 | 批级 `AbortController`、超时/取消联动 Native `cancel` 与 `done` 前 `close`、预算/开销校验、`info`/`open` 阶段取消 |
| `src/triggerSearchCore.js` | 修改 | `buildEvaluationCacheKey` 支持排序后的 `extra` 环境键，重导出 `InvalidEvaluationError` |
| `src/partyTriggerPlaceholder.js` | 修改 | `compactSearchResult` 保留新增 v3.1 诊断字段（无 UI/交互变更） |
| `tests/triggerAdaptiveGrid.test.mjs` | 修改 | 保留既有专项测试并恢复 CRLF |
| `tests/triggerV31Round1.test.mjs` | 新增 | A1～A7 专项强断言回归测试（14 项） |

- `git diff --stat`：`5 files changed, 1435 insertions(+), 755 deletions(-)`
- `git diff -w --stat`：`5 files changed, 776 insertions(+), 96 deletions(-)`
- 行尾检查：上述 6 个文件均为纯 CRLF（`LF=0`），与 `HEAD` 一致。

---

## 二、A1～A7 逐项完成状态

| 编号 | 目标 | 状态 | 核心修复与说明 |
|---|---|---|---|
| A1 | 严格修复最终验证种子配对 | 已完成 | 无碰撞键 `JSON.stringify([candidateId, seed])`、严格 `seed`/`hours`/`encounters`/地牢字段校验、修复 `[cItem, bItem]` 索引错位、单次原始任务重试受预算限制、区分 `InvalidEvaluationError` 与编程错误/`SearchCancelledError`、`safeguard` 绕过历史缓存读写 |
| A2 | 统一地牢评价目标 | 已完成 | `evalMatrix` 对 `hybrid_v3` 强制 `continuousDungeon: false`（覆盖全部 8 个阶段），`summarizeEntriesV2` 统一使用 `completed ?? dungeonsCompleted`；保留旧连续评分作为默认/对照能力；普通星球 EPH 含义不变 |
| A3 | 消除批次重复任务 | 已完成 | `evalRaw` 先规划历史命中与批内唯一化（规范化 `batchKey`），仅提交唯一 miss，映射回全部原始槽位并还原 `candidateId`；失败结果不入缓存；重复失败按原始 `candidateId` 传播；`cacheKeyBase` 额外键隔离；`evolve`/`ils_v2` 补齐小空间耗尽退出保护 |
| A4 | 严格预算管理与取消回收 | 已完成 | 按波次对齐估算 `estimateMs`/`estimateBatchMs`（支持混合时长）并动态更新 `msPerSimHour`；修复 `evolve`/`rescore`/`polish` 估算未对齐问题；`review` r2 预算不足先缩减 finalist 并保住 `safeguard` 预留预算；`submit()` 增加 `budgetTimedOut` 与 `inFlightBatch` 锁，消除 `Promise.race` 后未取消后台计算及 `evalPromise.finally` 的 `unhandledRejection`；Worker 超时/取消中止 `fetch`、发送 `cancel` 并在 `done` 前完成 `closeSession()` |
| A5 | 真实线程数与调度规模匹配 | 已完成 | `W` 支持 `1..16` 并使用 Native `open` 实际返回线程数；`pilot/phase1/screen/refine >= 2`、`popSize >= 4`、`guardN >= 4`；DE 增加 `popSize >= 3` 防死循环保护 |
| A6 | 修复并加强测试覆盖 | 已完成 | 新增 `tests/triggerV31Round1.test.mjs`（14 项），覆盖正/零/负收益、噪声、地牢评分反转与团灭/零通关、配对异常、重试三种分支、异常分类、缓存/去重/耗尽、低吞吐预算、超时晚返回、1～16 线程、Worker 生命周期、旧策略兼容性 |
| A7 | 完善可核算诊断指标 | 已完成 | `result.search` 输出全部 16 项字段：`revision`（`"hybrid_v3.1"`）、`requestedTasks`、`evaluations`、`validEvaluations`、`cacheHits`、`duplicateTasks`、`duplicateHours`、`uniqueEvaluatedVectors`、`retries`、`failedEvaluations`、`simHours`、`actualElapsedMs`、`stageMs`、`limitedStages`、`budgetStopReason`、`actualThreads`，并严格满足守恒关系 |

### 诊断守恒关系

在所有单测与真实 Native 测试中均已断言通过：

- `requestedTasks === cacheHits + duplicateTasks + (evaluations - retries)`
- `evaluations === validEvaluations + failedEvaluations`
- `sum(stageMs) === actualElapsedMs`
- `actualThreads === config.threads`

---

## 三、修复中发现并解决的关键问题

1. **真实 Native 事件边界时长微超**：实测 `30h` 地牢（`pirate_cove` T2）在 Native 返回 `30.00008025816752h`（约 `+0.289s`，超出此前对称 `1e-6` 上限）。已将 `validTask` 与 `calcFitnessV2` 的时长容差调整为 `[0.999999, 1.001]`，仍严格拦截提前终止与异常膨胀时长，并补充回归测试。
2. **`safeguard` 完整性校验顺序错误**：`guardRes` 顺序为 `[challenger, v0]`（对应 `c0`、`c1`），此前误按 `[bItem, cItem]` 校验导致严格 `candidateId` 检查全部拒绝。已修正为 `[cItem, bItem]`。
3. **`evalPromise.finally(...)` 引发未处理 Rejection**：超时后 `evalPromise.finally(() => { inFlightBatch = false; })` 会派生一个重新 reject 的 Promise 导致 Node 22 报 `unhandledRejection`。已改为 `evalPromise?.then(..., ...)`。
4. **`InvalidEvaluationError` 丢失底层错误码**：此前统一覆写为 `invalid_evaluation`，导致 Worker 侧 `native_exited` 等传输错误码丢失。已改为 `options?.cause?.code || "invalid_evaluation"`。
5. **`ils_v2` 在小搜索空间上的缓存全命中死循环**：当所有 1D / 2-opt 邻居命中缓存后，虚拟时钟不再推进导致 `while (now() < mainSearchEnd)` 死循环。已增加 `zeroMissIters` 与 `iter < 120` 退出保护。
6. **A2 地牢评分反转已通过**：
   - 方案 A：`(10h, 1 clear, lastFinish=6h)` + `(10h, 4 clears)` → 固定时长 `0.25`（旧连续口径 `0.3125`）。
   - 方案 B：`(10h, 3 clears)` + `(10h, 3 clears)` → 固定时长 `0.30`（旧连续口径 `0.30`）。
   - 端到端 `hybrid_v3` 稳定采纳方案 B（`[3]`），普通星球仍保持 `encounters / hours`。

---

## 四、测试与构建验证结果

### 1. 单元测试（Layer 1～3）

| 测试套件 | 通过 | 失败 | 跳过 |
|---|---:|---:|---:|
| `npm test` | 112 | 0 | 0 |
| `npm run test:frontend` | 7 | 0 | 0 |
| `node scripts/verify-build-score-and-profit.mjs` | 5 | 0 | 0 |
| 触发器专项（`triggerAdaptiveGrid`、`triggerChangesReport`、`triggerV31Round1`） | 28 | 0 | 0 |
| 相关功能回归（`partyLoadoutPresets`、`jigsOptimizer`、`batchProfitAndPricePolicy`、`bridgeAndWorkers`） | 14 | 0 | 0 |

注：Node 运行时输出既有 `MODULE_TYPELESS_PACKAGE_JSON` 提示（未改动 `package.json`）。

### 2. 临时目录生产构建（Layer 4）

- 命令：`npx webpack --mode production --output-path $tmp`
- 结果：**成功（退出码 0，耗时 5858ms）**，`dist/bundle.js` 修改时间确认未变（`DIST_UNCHANGED=True`），临时目录已清理。
- 警告（2 项，均为 Webpack 默认 244 KiB 性能阈值警告）：
  1. `asset size limit`：`bundle.js` (2.87 MiB)、WASM (1.13 MiB)、两份战斗数据 JSON (各 2.32 MiB)、SVG 图集与 worker bundle 等。
  2. `entrypoint size limit`：`main`、`labyrinth`、`rustWorker`、`triggerSearchWorker`。

---

## 五、真实 Native 小规模端到端验证（Layer 5）

使用仓库合成队伍 `tests/fixtures/combat/frontend-request.json` 与独立 `NativeBridge` 实例，显式指定正式服（`players[0].extra.testServer = false` / `server = "live"`），未干扰端口 9000 与用户进程，未读取私人队伍文件。

| 场景 | 服务器 | 线程 | 预算 / 实测耗时 | requested / evals / valid / failed / hits / dup / retries | safeguard | 结果与原因 |
|---|---|---:|---:|---|---:|---|
| 星球完整搜索（`dragon_planet` T0） | `live` | 4 | 12s / **11630ms** | 136 / 124 / 124 / 0 / 2 / 10 / 0 | n=4 | 采纳（LCB `+0.0011 > 0`），`limitedStages: ["warmup"]` |
| 地牢完整搜索（`chimerical_den` T0） | `live` | 4 | 15s / **14499ms** | 112 / 100 / 100 / 0 / 4 / 8 / 0 | n=4 | 保留 V0（`baseline=0.8` 稳定 24/30h，`meanDiff=0`） |
| 单线程搜索（`dragon_planet` T0） | `live` | 1 | 10s / **9395ms** | 37 / 37 / 37 / 0 / 0 / 0 / 0 | n=4 | 保留 V0（`probableGain=+0.1146, LCB=-0.0705`），`limitedStages: ["warmup","evolution"]` |
| 多线程搜索（`dragon_planet` T0） | `live` | 8 | 10s / **9728ms** | 202 / 192 / 192 / 0 / 4 / 6 / 0 | n=8 | 采纳（LCB `+0.0314 > 0`） |
| 预算不足安全退出 | `live` | 4 | 250ms (`overhead=250ms`) / **0ms** | 0 / 0 / 0 / 0 / 0 / 0 / 0 | 无 | 保留 V0，`budgetStopReason="budget_exhausted"` |

### 主动取消与资源回收证据

- **真实 Native 取消与恢复**（`dragon_planet` T0、`12 × 480h`、`15ms` 后发起 `cancel`；注意 Native 服务端 `MAX_HOURS = 720.0`）：
  - `cancelledBatchIds: [1]`，`evalCancelledFlag: true`，全部 12 项任务返回 `"cancelled"`，总耗时 **`36ms`** 完成回收。
  - 随后 `close` 返回 `ok: true`；新建会话提交 `5h` 任务立即返回 `status: "ok"`。
- **Worker 层验证**（`triggerV31Round1.test.mjs`）：
  - 超时中止 `fetch`、发送 `cancel`、并在 `post({ type: "done" })` 前完成 `close`。
  - 晚返回结果不污染 `evalCache` 且无 `unhandledRejection`。
  - 用户取消返回 `"cancelled"`，服务异常（`native_exited`）返回 `"error"` 且保留原始错误码。
- **未验证项**：未在真实浏览器 UI 中通过手动点击取消按钮执行 Edge/Playwright E2E。

### Lite vs Full 与同种子 WASM vs Native 精确对照（`live`，`seed=2026`）

| 场景 | 时长 (`hours`) | `encounters` | `dungeonsCompleted` | `dungeonsFailed` / `wipes` | `eph` | `lastDungeonFinishTimeNs` | 一致性 |
|---|---:|---:|---:|---:|---:|---:|---|
| `dragon_planet` T0 | 15 | 199 | 0 | 0 / 0 | 13.266666666666667 | 0 | Lite === Full === WASM |
| `chimerical_den` T0 | 30 | 1226 | 24 | 0 / 0 | 40.86666666666667 | 106484185866231.75 | Lite === Full === WASM |
| `pirate_cove` T2 | 30.00008365341512 | 339 | 0 | 223 / 223 | 11.299968490634834 | 0 | Lite === Full === WASM |

---

## 六、修复前后合成对照（`HEAD` vs `v3.1`，12T，60s 预算）

### 1. 任务重复率对照

| 场景 | HEAD 批内重复 / 提交数 (重复率) | v3.1 批内重复 / 提交数 (重复率) | v3.1 计账 `duplicateTasks` / `duplicateHours` |
|---|---:|---:|---:|
| 1D (`rate=0.5`) | 524 / 1022 (**51.27%**) | 0 / 178 (**0.00%**) | 106 / 3570h（虚拟耗时 `24570ms → 4230ms`） |
| 3D (`rate=0.5`) | 110 / 1642 (**6.70%**) | 0 / 864 (**0.00%**) | 50 / 1290h（虚拟耗时 `43380ms → 19710ms`） |
| 9D (`rate=10`) | 6 / 276 (**2.17%**) | 0 / 228 (**0.00%**) | 6 / 270h |
| 18D (`rate=10`) | 6 / 384 (**1.56%**) | 0 / 230 (**0.00%**) | 4 / 180h |
| 18D 高开销 (`rate=25`) | 6 / 384 (**1.56%**) | 0 / 88 (**0.00%**) | 0 / 0h |

### 2. 相同 60s 预算下虚拟耗时对照

| 场景 | HEAD 耗时（偏差） | v3.1 耗时（偏差） | safeguard |
|---|---:|---:|---|
| 9D (`rate=10`) | 59400ms (-600ms) | 59040ms (-960ms) | 双方完成 |
| 18D (`rate=10`) | **75600ms (+15600ms)** | **59040ms (-960ms)** | 双方完成 |
| 18D (`rate=25`) | **189000ms (+129000ms)** | **58800ms (-1200ms)** | 双方完成 |

### 3. 不同线程数调度结果（2D，`rate=0.25`，60s 预算）

| 线程 | `actualClockMs` | 提交数 / 批内重复 | `cacheHits` / `duplicateTasks` | safeguard |
|---:|---:|---:|---:|---|
| 1 | 1759 | 191 / 0 | 102 / 4 | 完整 |
| 2 | 1958 | 210 / 0 | 104 / 6 | 完整 |
| 3 | 2464 | 249 / 0 | 142 / 17 | 完整 |
| 4 | 3675 | 358 / 0 | 286 / 36 | 完整 |
| 6 | 3735 | 344 / 0 | 314 / 36 | 完整 |
| 8 | 3540 | 336 / 0 | 248 / 40 | 完整 |
| 12 | 4320 | 372 / 0 | 470 / 62 | 完整 |
| 16 | 5520 | 400 / 0 | 1132 / 96 | 完整 |

---

## 七、仓库完整性与硬约束证明

- `git diff c1/main -- rust/`：**输出为空（`RUST_DIFF_LEN=0`）**。
- `git diff --check`：**退出码 0**。
- 未修改 `scripts/native-bridge.cjs`、`native/`、`dist/`、市场价格获取策略、JIGS、护符优化器。
- `git status --short` 仅包含上述 5 个修改文件、1 个新增测试文件及原有未跟踪本地目录/文件（`.workbuddy/`、`Test/`、`native/combat-native/target*`、`native/rust/`、`启动本地模拟器.bat`）。

---

## 八、待关注风险与独立审查建议

### 尚未解决的问题与风险

1. 短预算下前置阶段被裁剪（如 `limitedStages: ["warmup"]`、`truncatedByBudget: true`）但最终 `safeguard` 正常完成时，`budgetStopReason` 当前为 `null`；需确认是否符合前端展示与排查预期。
2. 未执行真实浏览器弹窗 + 手动点击取消按钮的 Edge/Playwright E2E（已在 Worker 单测与真实 `NativeBridge` 层完成验证）。
3. `src/triggerSearchV2.js` 因保留并整理了既有的 `runStage`/`warmup`/`evolve`/`polish`/`validate` 缩进封装，`git diff` 总行数为 1916 行，实际语义变更（`git diff -w`）为 612 行。
4. `validTask` 与 `calcFitnessV2` 的时长上限当前为 `1.001`（`30h` 允许最多 `+108s` 离散事件越界，实测 Native 约 `+0.289s`），如希望更紧上限可进一步确认。

### 独立审查重点建议

1. `triggerSearchV2.js` 中 `submit()` 的 `timedOut` / `inFlightBatch` / `failedEvaluations` 计账边界与异常分类。
2. `evalRaw` 中 `safeguard` 首次失败 → 单次重试 → 再次失败或预算不足跳过各分支的状态与 `fallbackReason` / `budgetStopReason` 组合。
3. `validTask` / `calcFitnessV2` 时长上限容差是否收紧。
4. `limitedStages` 非空但 `safeguard` 完成时 `budgetStopReason` 是否保持 `null`。
5. `triggerOptimizerSearchWorker.js` 中 `closeSession()` 5s 超时与 `nativeRpc("cancel")` 并发竞态（尤其 `info`/`open` 阶段取消）。
6. 视需要补充一次无头 Edge 浏览器弹窗启动/取消短测（绑定端口 `0`，不干扰端口 `9000`）。
