Rust 战斗内核架构重构实施报告（2026-12-03）

工作分支：`codex/rust-core-architecture-refactor`；起点：`e1c238f2a51a3996392ec064144c2e31c847e325`。未 push、未部署，未修改兄弟仓库或 fastsim 源码。

阶段提交与验证：

| 阶段 | 提交 | 关键改动 | Rust 单测 | clippy / WASM / 32 场景 SHA |
|---|---|---|---:|---|
| Phase 1 | `ed694cd` | Interner、全量强类型结果、JsonNum、紧凑团灭日志、共用直出 writer | 30 通过 | 全通过 |
| Phase 2 | `36b1f6d` | 1 字节枚举、Copy 数值属性、共享怪物模板、buff 实例外移、区域预编译 | 32 通过 | 全通过 |
| Phase 3 | `db26218` | WASM 事件 ≤56B、按值 move、共享消耗品、小容器、可关闭 serial 索引 | 34 通过 | 全通过 |
| Phase 4 | `eca37cb` | 31+17 buff 位图、受控缓存/短路、紧凑伤害桶、RNG、expire 守卫、fat LTO | 46 通过 | 全通过 |
| Phase 2 最终复核补充 | `01286c7` | 经验 rates 在属性缓存构建期准备；数值属性原地覆盖；延迟错误保留 | 47 通过 | 全通过 |

最终验证：47 个 Rust 单测及 clippy 通过；`npm.cmd run build:production`、release CLI 构建通过；25/25 测试文件通过；前端浏览器 10 项检查通过。属性 oracle 3,482 场景 / 7,599 快照；遭遇 oracle 1,192 场景 / 12,989 帧，另有 65 个数学用例；持续模拟 19 场景和 6 组轨迹全部通过。

队列：6 个种子、14,400 步同时匹配 JS heap、冻结基线 WASM 和最终 WASM。五组长场景在 trace 偏移 0/128/512、Probe 分块推进、未完成读取、最终 result/finish 上匹配冻结基线。32 场景完整输出与团灭明细 SHA-256 全部一致；海盗湾保留 **195 次团灭、38,979 条日志**。

三方 24h 性能（同一 Edge Worker 环境；seed=7、完整攻击统计、visualization=false；每图每引擎 2 轮预热后 10 轮交错，统计 core+JSON parse 耗时中位数；初始化与输入编译不计时）：

| 地图 | e1c238f ms | final ms | 相对基线降幅 | fast.wasm ms | final / fast |
|---|---:|---:|---:|---:|---:|
| sea | 1094.15 | 515.35 | 52.90% | 415.45 | 1.240× |
| bear | 1808.70 | 1196.25 | 33.86% | 888.90 | 1.346× |
| pirate | 2388.35 | 1392.95 | 41.68% | 873.30 | 1.595× |
| chimerical | 786.30 | 532.10 | 32.33% | 496.45 | 1.072× |

CPU：13th Gen Intel(R) Core(TM) i9-13900HX；Edge：158.0.4370.45。fastsim 源码提交 `54b632f03c055e8f3633a62e716de5898975a606` 与冻结 fast.wasm 的四组历史输入、完整输出哈希均匹配，无协议补丁或口径调整。fast 引擎与本实现已有轨迹差异，原样保留，不将三方计时视为跨引擎逐字节等价证明。

四图独立内存（每个单元格均使用全新 Worker / WASM 实例；完整结果返回后读取 `memory.buffer.byteLength`，单位 MiB，不是进程 RSS）：

| 地图 | e1c238f | final | 内存降幅 | fast.wasm |
|---|---:|---:|---:|---:|
| sea | 19.12 | 17.56 | 8.17% | 93.06 |
| bear | 20.06 | 18.44 | 8.10% | 48.50 |
| pirate | 186.69 | 88.69 | 52.49% | 16.38 |
| chimerical | 23.94 | 20.56 | 14.10% | 21.56 |

长跑内存（仍为每次全新 Worker；Probe 每 1,000 事件推进，记录第 1 小时后的内存增长；最终完整输出逐字节匹配基线）：

| 地图 / 时长 | e1c238f MiB | final MiB | final 第 1 小时 MiB | 后续增长 MiB | 输出 |
|---|---:|---:|---:|---:|---|
| sea / 24h | 18.88 | 17.56 | 17.56 | 0.00 | SHA 一致 |
| sea / 72h | 20.38 | 18.12 | 17.56 | 0.56 | SHA 一致 |
| crab / 24h | 17.06 | 17.56 | 17.56 | 0.00 | SHA 一致 |
| crab / 72h | 17.06 | 17.56 | 17.56 | 0.00 | SHA 一致 |

未实施 / 新观察：永久 buff 总和预烘焙、广泛增量 update 按计划暂缓；未启用 stacks 事件缓存，因为合法的重复 scheduled 事件不满足唯一事件不变量。expire 仅在完整同步、定义版本匹配且未移除 buff 时跳过重算，通用 AttributeStep::Expire 保留原路径。蟹图的固定开销略高于基线，但 24h/72h 保持稳定；海洋/蟹图均通过第 1 小时后增长 <8 MiB 的验收，蟹图总内存 <64 MiB。

旧 P0 oracle 对冻结 e1c238f 本身存在 5 个场景差异。已使用 `js-reference-e1c238f-architecture-v2`，其 57 个引擎/数据文件均通过 git 对象逐字节审计；旧 P0 未改动。补全冻结清单漏掉的 labyrinthUpgrades.js，并为 oracle 准备工具增加显式版本选择。新版 Worker 会清空迷宫消耗品，raw SimulationInput 保留显式选择；迷宫原始输入仍对照冻结 CombatSimulator，未改输入或预期结果来迁就实现。

产物 SHA-256：

- e1c238f：`31e8691a6d817529f457a968876018fe48831426a18378ea5cf0484bf514f964`
- final：`d2ff372d53ec3e758e3eb75ab36aa9d546fe9f8e37e97390010510139ca6be5d`
- fast：`742d11b63c19e59ff5d1360a3e9ad8abc193b68b197f22b8e506df96111770df`

测试文件清单：

| 文件 | 结果 |
|---|---|
| `abilityPickerData.test.mjs` | PASS |
| `combatAttributes.test.cjs` | PASS |
| `combatEncounters.test.cjs` | PASS |
| `combatFocusTraining.test.cjs` | PASS |
| `combatParityTools.test.mjs` | PASS |
| `combatPerformance.test.mjs` | PASS |
| `combatSimulations.test.cjs` | PASS |
| `experienceLevelCalculator.test.mjs` | PASS |
| `fragmentTimeCost.test.mjs` | PASS |
| `frontendWasmLifecycle.test.cjs` | PASS |
| `guildCombatBuffs.test.mjs` | PASS |
| `ictimeExport.test.mjs` | PASS |
| `labyrinthWasm.test.cjs` | PASS |
| `planInventory.test.mjs` | PASS |
| `playerFormation.test.mjs` | PASS |
| `privateLoadoutBaseline.test.mjs` | PASS |
| `productionPreparation.test.mjs` | PASS |
| `simulationHistory.test.mjs` | PASS |
| `simulationPlan.test.mjs` | PASS |
| `simulationPlanConsumableTransfer.test.mjs` | PASS |
| `simulationWorkerPool.test.mjs` | PASS |
| `teamPresetComparison.test.mjs` | PASS |
| `toolkitConsumableImportUserscript.test.mjs` | PASS |
| `wasmPrototype.test.cjs` | PASS |
| `zoneSelection.test.mjs` | PASS |

32 场景逐字节结果：

| 场景 | 完整输出 SHA-256（与冻结基线相同） |
|---|---|
| `dungeon-seed7` | `b46d9ad2f4be40eed66867db5ef157636d5f721873364bf6df77de20dbe7adc4` |
| `dungeon-hpmp` | `c0864a274e39f102f14055f665950db611ed0b02c8dad7531e7e3f001e4efe39` |
| `dungeon-wipes` | `15f10ac8110fc5f81def3555b4184e3b9adbc88b64df041682db95fe5b79da19` |
| `planet-party` | `2cb5e3952e4285138dc7be4a51b1da3e27c7a97abb742e9690e8ca9bffac379e` |
| `planet-solo` | `80c18776c8b4739b511aa38a61278e0973875242997303c345fdacc03ed0a68e` |
| `labyrinth` | `c3eba33b277aeca0d2018445954a321c9db07760743a9a85a5fe30caa34b61e7` |
| `guild-extra-buffs` | `16abfa0ffcdade9caa6604d15076c12173e736f085587f5253e6e7f5dacd1fb7` |
| `labyrinth-crates` | `58b41a10d255bdb9f491811b5b24d7f71d6cbccbb116470c67cc57fbd748b899` |
| `dungeon-completion` | `a6e8cd3a22dfeb13979ef7d310c468b7b0c5a59d8e8720e5b8652455e38e312b` |
| `/actions/combat/chimerical_den:1` | `775a5253f59d4e35b28a0dc069548b8bb94c4c47bcef6394e64fa331cf4c3867` |
| `/actions/combat/chimerical_den:4294967295` | `614351e5c3ddbffbfb70662f7467d4cceacc0b2286b80d7f61cdedb4e92da271` |
| `/actions/combat/enchanted_fortress:1` | `2fa03fcdb754086de5ca27c9eb0db83512cebb13c6485687ec9ffd2073e26017` |
| `/actions/combat/enchanted_fortress:4294967295` | `c7c8fe2b93c7d2039a36a2d9b7c07885b1ad705c89c4baff53a46ed04cf59069` |
| `/actions/combat/pirate_cove:1` | `1a1804f3f969f134d3eefe9a6bb7efe4231f2256a887a644a67bd919a343d31b` |
| `/actions/combat/pirate_cove:4294967295` | `864878bd9a36936edca6956c4de28eb9b642580eb58447f319430389804d0986` |
| `/actions/combat/sinister_circus:1` | `5ea6235a4005db9c91b2b05dac1256ad8656e4cd9eb65fddca9dd8feb8d114c8` |
| `/actions/combat/sinister_circus:4294967295` | `c38289b28520acf811fd2c278d4451d18e0faa3b584d0481b74aeb4bead664ee` |
| `early-cutoff` | `ea78bba2b0709c7d5140bbcdc65619a73fb0917b6cd118e5278e063dbbde4b23` |
| `normal-map-party-respawn` | `3fd233f38eb9981d371b5a16e196ffe05739763bd3be18c537e179db6036d5d5` |
| `24h-sea` | `cb2ab3f549fcd6608351bf7c84a638f1f9e5cd6feaee44994260c0273829d661` |
| `24h-bear` | `cb6e64b3ee316239400cd19cda571194b004424438fb18f27ba8c41ee0b2eec9` |
| `24h-pirate` | `82912b5676b99bd6de8b4bb1ee285df7725d3f6f5cb207efd1a2cc924663bb91` |
| `24h-chimerical` | `20662bbfd8842b1442c5a22c0ffe0f0ca2fd8535d9eb1fd0c2612fb9180acd16` |
| `promoting-pawn-labyrinth` | `1364200c919abb9338275c3eb9f1a86b05ea5419350a67215795a64253938f5f` |
| `24h-sea-2h-seed0` | `94bf0f8a18f6931d3d2e4e4724a894c074caee1782d9273ea4f50cecf2dff59c` |
| `24h-sea-2h-seed42` | `1208cff5aa040278557cd4db3875122bc64336dbf7f04c5fd5779b86a48e42dd` |
| `24h-bear-2h-seed0` | `5f0bfc26c72c83ebccb8460cc57baa87b6098c91368df9e0ec3d406786b277de` |
| `24h-bear-2h-seed42` | `ca7432bf73ca62d47d2e8ebe48e29808b585be520fa43f444913897d31321003` |
| `24h-pirate-2h-seed0` | `e78d730d37dc1fbf6610b1439bc48ad8a9b8a95cc50d390789af5eb3d0453c61` |
| `24h-pirate-2h-seed42` | `536940a1d1c9ff9537a7a18149114d161f26d73be23b9b2d61d1613b869a0e31` |
| `24h-chimerical-2h-seed0` | `109746c7456d19fc6bab25916cd01413f035b65dd99f9da09e0a5448f89b2dd4` |
| `24h-chimerical-2h-seed42` | `a6e8cd3a22dfeb13979ef7d310c468b7b0c5a59d8e8720e5b8652455e38e312b` |

复现：Node 18.16.1 生成 oracle / 运行回归；设置 `MWI_COMBAT_REFERENCE=js-reference-e1c238f-architecture-v2` 后运行三个 prepare-*-reference.cjs，并逐文件执行 tests。浏览器与 benchmark 使用已安装的 Node 24.22.3；`MWI_FASTSIM_ROOT`、`MWI_PLAYWRIGHT_PATH` 沿用环境配置。三方脚本：`scripts/benchmark-core-refactor.mjs`（参数为只读参考仓库路径）。

原始计时、内存、测试日志及各阶段 SHA 清单位于本仓库 `.bench/architecture-refactor/`；冻结的基线/最终 pkg 位于 `.bench/post-event-1795526486280/{e1c238f,final}/pkg`。可审计的汇总数据同时保存在 `docs/performance/rust-core-architecture-refactor.json`。

???????????????????????`026a5f7`?
