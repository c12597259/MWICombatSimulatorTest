# hybrid_v3.1-R1 补修施工单

交付对象为 Helium。本单中的 R1～R6 是同一补修轮次的六项工作。当前验收状态为 HOLD。完成后提交回执，等待独立复审，停在第一轮。

## 1. 接手与边界

工作目录为 `D:\code\DSH\game\shykai-wasm-sim`，交接时分支为 `feat/trigger-opt-fast`，HEAD 为 `aff3a8a`。实际起点包含未提交的第一轮实现。先读 [第一轮回执](hybrid-v3.1-round1-report.zh-CN.md)、[HANDOFF](../HANDOFF.md)，再用 CodeGraph 和源码核对下列入口。行号以交接时为准。

~~~powershell
git status -sb
git rev-parse --short HEAD
git diff -w aff3a8a --stat
git diff c1/main -- rust/
Get-FileHash -Algorithm SHA256 src/triggerSearchCore.js,src/triggerSearchV2.js,src/triggerOptimizerSearchWorker.js,src/partyTriggerPlaceholder.js,scripts/native-bridge.cjs,tests/triggerAdaptiveGrid.test.mjs,tests/triggerV31Round1.test.mjs
~~~

记录本轮开始前的文件指纹和差异。未跟踪的 `tests/triggerV31Round1.test.mjs` 与原回执要保留。禁止 reset、覆盖他人改动、提交、推送、重新打包或覆盖 dist。保持 Rust、Native 可执行文件、现有 UI、导入导出、线程选择、市场价格逻辑、JIGS 和护符优化不变。允许为 R3～R5 修改 JS Bridge 和前端控制器的内部计时、取消通信。沿用 hybrid_v3 入口和 v3.1 修订标识。

使用仓库合成数据，明确设置每个玩家的 extra.testServer。真实测试仅用独立 NativeBridge 实例和本机临时端口 0，禁止接入或停止 9000 上的服务。禁止读取私人队伍、运行满载长测或进入第二轮算法实验。

## 2. 施工顺序

1. 先补失败测试，保留修复前的输出。区分已经复现的 R1、R2 与需要构造时序验证的 R3～R5。
2. 先完成 R1、R2，再完成 R3、R5，最后将 R4 的统一截止时间接入完整生命周期。R6 随各项同步完成。
3. 每项通过对应测试后再跑整体回归。不得以放宽阈值、跳过失败测试或删除旧断言换取通过。

## R1 · 原始指标校验与最终验证保护（P0）

**入口**　`src/triggerSearchCore.js` 的 normalizeNativeEvalEntry，`src/triggerOptimizerSearchWorker.js` 的 evaluateTasks，`src/triggerSearchV2.js` 的 validTask、evalRaw、validate。

**失败复现**　使用真实标准化函数和完整搜索流程。双方真实成绩均为 100 EPH，候选在训练和锦标赛中能进入最终验证。仅在最终验证中删除 V0 原始 metrics.encounters，原实现会将缺失值转为 0，得到虚假 +100 并采纳。断言测试确实进入 safeguard 并注入故障。

**实现要求**

- 在 Number 转换、默认值填充和缓存写入之前验证原始字段。明确传递 mode，检查所有调用方，避免用 Array.map 的下标误作模式参数。
- Native 成功行必须具备正确的 candidateId、seed、成功状态及 metrics 对象。hours 必须为有限正数，encounters 必须为非负安全整数。地牢额外要求 dungeonsCompleted、dungeonsFailed、wipes 均为非负安全整数。若使用 simulatedTimeNs，核对其与 hours 的一致性。依据真实 Full/Lite 契约区分必要字段和仅展示字段。
- 禁止用 Number(value) || 0、空值合并或隐式类型转换补齐关键字段。拒绝缺失、null、空白、数字字符串、布尔、数组、对象、非有限值、负数及非整数计数。合法数字 0 必须通过。保留当前请求时长容差 [0.999999, 1.001]，不要借此扩大容差。
- 保留可识别失败行的原 candidateId、seed 和具体失败字段。按 candidateId 和 seed 重排，严禁压缩数组后按位置配对。身份明确的失败项只在预算足够时原样重试一次。无法确定身份、重复 ID、结构冲突或重试仍失败时，保留 V0，明确标记验证无效，不能输出有效 LCB 或推荐收益。取消、超时和传输错误保持各自状态。
- 普通阶段的坏行不得进入成功缓存或污染其他候选。缓存读出也要验证。最终验证继续绕开历史缓存。保留零团灭保护。

**验收**　两边分别注入坏行。V0 缺 encounters、挑战者缺 wipes、地牢缺完成数均不得导致错误采纳。单项重试恢复后配对数量完整，其他任务不重跑。全零合法行不可误报。提供原始 Native 行到最终决策的自动化测试，不能只测已标准化的对象。

## R2 · 统一地牢排名与配对统计（P1）

**入口**　`src/triggerSearchV2.js` 的 calcFitnessV2、summarizeEntriesV2、锦标赛 pooledFit、pairedStats 及最终结果组装。

对 hybrid_v3.1 地牢固定时长分支，逐种子计算 completed / 实际有效返回的 hours，再对各个种子等权求算术平均。统一用同一组 perSeedScores 计算排名、复评、合并两轮锦标赛、最终配对和决策摘要。合并时按原始种子重算，禁止直接平均两轮均值。保留原始总小时及总完成数供审计。明确区分总量统计和决策指标，不改星球 EPH、旧连续评分接口或团灭保护。

| 请求均为 10h | 种子 1 完成数 / 实际小时 | 种子 2 完成数 / 实际小时 | 期望分数 |
|---|---:|---:|---:|
| A | 2 / 10 | 4 / 10.009 | 0.29982016185433114 |
| B | 3 / 10.005 | 3 / 10.005 | 0.2998500749625187 |

**验收**　原聚合算法将 A 排在前面。修复后 B 在评分和配对均值中均领先，误差不超过 1e-12。另保留上一轮 0.25 与 0.30 用例。用同一批种子断言 meanDiff 等于双方分数之差。排名领先不代表通过显著性检验，不得为了让 B 被采纳而绕过 LCB。

## R3 · 回收取消时迟到的 open 会话（P1）

**入口**　`scripts/native-bridge.cjs` 的 attachNativeRoute、RPC 等待表，`src/triggerOptimizerSearchWorker.js` 的 handleStart、closeSession。

风险窗口为 Native 已创建会话、Worker 尚未收到 sessionId 时 HTTP 断开。当前 Bridge 按请求体中的 sessionId 取消，open 请求没有该字段，迟到的成功响应可能直接被丢弃。

- Bridge 在发起 open 前监听断连，并检查连接是否已断开。若客户端已离开且 open 迟到成功，使用该响应返回的 sessionId 在原 Bridge 实例上执行 close。覆盖响应已到但尚未完成交付的窗口。检查 RPC 自身超时后迟到响应的处理。
- 区分正常响应完成和异常断开。不要误关已交付的活动会话，不得对无关会话做批量取消或重启 Native。清理操作须幂等，有超时和失败记录。Worker 已获得 ID 时继续承担正常关闭职责。
- 使用可控 Promise 屏障模拟 open 已创建但暂不返回，客户端断开后再放行。用两个并行会话证明只有孤立会话被关闭，另一个仍可正常评估。覆盖 open 失败、正常交付、重复断连及晚响应。

**验收**　真实 HTTP 路由加可控 Bridge 测试必须证明孤立会话关闭一次，活动会话数恢复到测试前；不能只断言 AbortSignal 已触发。另做一次独立真实 Native 短测，说明可观测范围。

## R4 · 整体墙钟预算（P1）

**入口**　`src/partyTriggerPlaceholder.js` 的启动、stopSearchRun 和强制终止计时器，Worker 的 info、open、evaluateBatch、closeSession，搜索核心的 submit 和阶段调度。

- 从用户发起搜索起建立唯一总预算。跨线程传递剩余预算或使用可比较的时间基准，避免直接混用两个上下文的 performance.now()。不重复扣除已发生的初始化耗时。
- info、open、所有评估、重试、验证、结果交付与清理共用截止时间。阶段开始前检查余量。预算用尽时中断在途请求、取消所属批次、停止派发，不能因 info 超时重新启动全额 WASM 搜索。正常 Native 不可用时保留原有回退能力。
- 清理预留计入总预算。不得在预算末尾无条件追加 5 秒等待。必要的迟到清理由 Bridge 接管并记录，不能只靠终止 Worker。预算不足时保留 V0，用户取消不显示为正常推荐，传输失败保留错误码。
- 保留核心阶段耗时和现有字段语义，单列初始化、搜索、清理与端到端耗时。区分阶段裁剪和最终验证中止。若仅 warmup 被裁剪且最终验证成功，允许 limitedStages 非空且 budgetStopReason 为 null。

**验收**　虚拟时钟分别阻塞 info、open、pilot、演化、第二轮锦标赛、最终重试和 close。到期后不得再下发评估、写入迟到缓存或重复发布终态。真实短测记录预算、实际返回、超出量及资源释放时间。不得将 UI 强制终止宽限当作可用搜索时间。

## R5 · 取消幂等（P1）

将同一任务的用户取消、超时、AbortSignal、异常处理与 finally 清理统一到共享的取消和关闭逻辑。按会话复用进行中的 Promise，取消与关闭各自最多发起一次有效操作。检查 HTTP 断连自动取消与 Worker 主动取消的重复路径。取消后迟到的 done、旧任务 cancel 和旧会话 close 不得影响新任务。

**验收**　分别统计 Worker 请求和 Bridge 实际 RPC 次数，覆盖连续点击两次取消、取消与超时同刻、关闭中再次取消、旧消息迟到。断言唯一终态、无重复有效取消、无会话残留、无未处理 Promise rejection。

## R6 · 回归与交付

在现有专项测试中补充上述场景，必要时拆出独立 Bridge 路由测试。测试必须断言故障确实触发、分支确实执行。保留原有 28 项专项测试，并核算每次请求、实际提交、重试、有效、失败、缓存及批内复用数量。检查新增测试本身不依赖私人数据和已运行服务。

~~~powershell
node --test tests/triggerAdaptiveGrid.test.mjs tests/triggerChangesReport.test.mjs tests/triggerV31Round1.test.mjs
npm test
npm run test:frontend
node scripts/verify-build-score-and-profit.mjs
node --test tests/partyLoadoutPresets.test.mjs tests/jigsOptimizer.test.mjs tests/batchProfitAndPricePolicy.test.mjs tests/bridgeAndWorkers.test.mjs
$out = Join-Path $env:TEMP ("hybrid-v31-r1-" + [guid]::NewGuid())
node node_modules/webpack/bin/webpack.js --mode production --output-path $out
git diff --check
git diff c1/main -- rust/
git status -sb
git diff -w --stat
~~~

新增测试文件必须显式执行。运行前检查脚本的数据依赖，触及私人数据的用例改用合成夹具并注明替代范围。通过临时构建和临时端口做一次浏览器启动、取消、再次启动短测，验证终态、弹窗恢复及无残留请求。真实 Native 使用合成队伍覆盖星球、地牢、单线程和多线程。无法验证的项目标记未验证，列出阻塞原因。

新建回执 `docs/hybrid-v3.1-r1-report.zh-CN.md`，不要覆盖原回执。逐项给出修复前后证据、源码位置、测试名与实际命令、通过/失败/跳过数、真实耗时、会话清理证据、变更文件和剩余风险。区分虚拟时钟、模拟传输、真实 Native、浏览器四种证据。特别说明新增未跟踪文件，不能只报 git diff 的统计。

**停止点**　R1～R6 完成后交由 Codex 独立验收。任何关键场景失败或未验证均须如实列出。禁止自行宣布进入第二轮。
