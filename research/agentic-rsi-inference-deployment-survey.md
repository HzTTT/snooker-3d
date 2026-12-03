# 开源调研：给定「硬件 + 模型」，由 Agent 自动调优、自证、直到产出部署系统（含 RSI）

调研时间 2026-11-19。证据分级：`[核实]` 已读仓库/文档/论文原文；`[声明]` 厂商或作者自述未独立复现；`[推断]` 由证据推演。

---

## 0. 一句话结论

**端到端方向已经有 4 个能跑通的开放系统（InferCrane、ServingStudio、AMD Hyperloom/GEAK、llm-autotune），但"RSI"目前只做到"外部知识库会随运行变强"这一层，没有任何一个开源项目让 harness 自己改写自己。** 真 RSI（替代码、替评测器、替搜索算子）散落在 STOP / DGM / ADAS / Self-Harness 这些通用 agent 研究里，与推理栈没有接上。

所以可以直接抄的工程件很多，可以直接用的完整产品为零 —— 因为"完整"这件事在这个领域恰恰是**评测门 + 预算 + 知识库治理**，而不是又一个调参脚本。

---

## 1. 生态分层（先看清哪一层在解决什么）

| 层 | 代表性开放项目 | 事实与成熟度 | 对本次目标的价值 |
|---|---|---|---|
| **端到端：模型+硬件 → 测量过、可发布的端点** | **InferCrane** `[核实]` github.com/infercrane/infercrane，32★，Apache-2.0，v1.0.0-rc.1 | 稳定 OpenAI 端点 + 隔离候选 + Release Guard（ACCEPT/REJECT/WAIT）+ benchmark/replay/quality/cost 证据；单个 H200 上 Qwen3.8-27B 实测 810→1393 tok/s（1.72×），证据 JSON 可查 | 控制面与发布门可直接借鉴；不含内核合成 |
| | **ServingStudio** `[核实]` github.com/SyFI-ServingStudio/ServingStudio，18★，UW SyFI，组件各自许可 | 仿真器（真实 GPU kernel 计时标定）+ Agent + UI；闭环：定基线→仿真扫配置→改 vLLM/SGLang 源码→profile→比对预测→端到端验收；B200/GLM-5.2 有完整实验记录 | 最接近"先算后测"的正确顺序，省机器；仿真偏差可被 agent 归因 |
| | **AMD Hyperloom** `[核实]` 282★，MIT（双许可），仅 MI300X/MI325X/MI355X | PRELUDE→ENABLEMENT→FRAMEWORK→KERNEL→SWEEP→CLOSE；Coordinator 跑基准、Critic 每次 keep/revert 裁决、Recipe KB；26 条优化被 vLLM/SGLang 上游合并 | 当前**工程质量最高**的 loop 契约；AMD 限定 |
| | **GEAK** `[核实]` 211★，Apache-2.0 | `e2e_workflow` 直接优化整模型服务吞吐，按 Amdahl 分诊热 kernel 并递归调用 `kernel_workflow`；接受门为交错 A/B、0.5% 带 + 输出一致性；支持 AgentX 真 trace 回放 | 内核层与端到端层的"递归合并"做法值得抄 |
| | **llm-autotune** `[核实]` 3★，Apache-2.0 | campaign/search space/policy 容器；**平台自测**（policy 不能自评）、Postgres 断点续跑、生产流量回放、redline 拒收、最优配置重测 | 测量权与搜索权分离，是防作弊的标准答案 |
| | **aevyra-forge** `[核实]` Apache-2.0，pip 可装 | 三层（serving 参数→量化→kernel override）单变异爬山；workload JSONL 回放；accuracy floor；全量 audit trail | 一晚出 recipe 的最小实现，适合当骨架改 |
| | **novitalabs/autotuner** `[核实]` 14★，MIT | grid/Bayesian、SLO 指数罚分、docker/OME 两种执行、genai-bench | 传统 AutoML 部分齐全，LLM agent 只是助手 |
| | **autoinference** `[声明]` autoinference.org，MIT，v0.0.1-alpha | 宣称 5 阶段（硬件探针→引擎选型→内核合成→配置调优→验证）一条龙，`pip install autoinference` | 定位与你的目标一字不差；**未见到公开仓库/可核对产物**，按 alpha 处理 |
| | **Tandemn Koi** `[核实]` 8★，Apache-2.0，arXiv 2610.24355 | 机队级规划：代理模型 + Tchebycheff 打分 + DRO 机会约束 + EIG 探索 + CUSUM/ICP 自校准 + C0–C7 校验器；planner 只提议，确定性代码执行 | 多目标/不确定性下的"提议-校验"分离；需外部执行器 |
| | **llm-d-planner** `[核实]` 33★，Apache-2.0 | 业务意图→SLO→基准库→容量→KServe/vLLM YAML→部署 | 需求到清单的编译链 |
| **内核/算子级 agent（能改代码并自证）** | **meta-pytorch/KernelAgent** `[核实]` | NCU 指标→瓶颈诊断→处方→并行探索→测量；100 个 L1 任务 1.56× 于 torch.compile、89% roofline；无硬件反馈的裸 prompt 3.19ms vs 有反馈 1.95ms | 证明"反馈结构 > 模型能力" |
| | **alibaba/atrex-kernel-agent** `[核实]` 216★，Apache-2.0 | Supervisor + ABBA 同分配对比 + GPU Wiki + SSH GPU 后端 + 会话证据留存 | 晋级协议与知识库形态最完整 |
| | **OpenBMB/ForgeKernel** `[核实]` 337★，Apache-2.0 | 自进化：每个被接受的 kernel 成为下一轮 reference；milestone 课程表；hw_kb 按架构沉淀；27 算子中 18/22 打赢专家库 | "接受即新基线"的写法 |
| | **NVlabs/KernelBlaster** `[核实]` 66★，Apache-2.0 | MAIC-RL：profile 状态→KB 检索→候选→replay buffer 更新策略 | 检索 + 记忆，而非每次从零 |
| | **CudaForge** 95★ MIT / **cuda-evolve-oss** 32★ MIT / **AMD KernelForge** | 训练-free 多 agent、MEMORY.md 日志、PMC 计数器门 | 轻量可读，适合二次开发 |
| **评测基础设施（决定"自证"是否可信）** | KernelBench 1.3k★、NVIDIA SOL-ExecBench、FlashInfer-Bench、CANN-Bench、MultiKernelBench/NPUKernelBench | 统一 reference、fast_p 指标、H100/B200/gfx942 基线、公开榜 | 手工造 eval 前先用现成的 |
| **RSI / 自改写脚手架（与推理栈未接）** | STOP（microsoft/stop）、DGM（jennyzzt/dgm）、Gödel Agent、ADAS、Self-Harness、Ouroboros、HyperAgents；清单 Awesome-RSI | DGM/STOP 让 agent 改写自己的 scaffold；Self-Harness 让 harness 自我改进 | 外层 meta-loop 的现成骨架 |
| **底座（非 agent）** | aiconfigurator→AISimulate（469★，已转维护态）、bentoml/llm-optimizer（205★）、TensorRT-LLM AutoDeploy（编译器式）+ TRT-LLM 自带 `.claude/agents`（kernel-cuda-specialist、perf-profiling-specialist、exec-*）与 `agent-flow`（agent 当 forward 层） | 离线估计 / 网格 / 图变换 / agent 编排件 | 拼装材料，别当产品 |

> 注：星数为 2026-11-19 读取值。若干仓库许可为 "Other" 或组件分许可（ServingStudio、Hyperloom），商用前逐仓核对。

---

## 2. 关键判断：什么才算 RSI，现有系统到哪一步

把"自改进"拆成四档，现有系统的真实位置：

| 档 | 定义 | 谁做到了 |
|---|---|---|
| L0 无记忆 | 每次从零搜 | 大多数调参脚本 |
| L1 运行内记忆 | replay buffer / MEMORY.md | KernelBlaster、cuda-evolve、CudaForge |
| L2 跨运行知识库 | 严格准入的 recipe/KB，检索后再用 | Hyperloom、AKA（GPU Wiki）、ForgeKernel（hw_kb）、GEAK |
| L3 接受即抬基线 | 被接受的产物成为下轮起点，链式不回头 | ForgeKernel、Hyperloom cycle、GEAK overlay |
| **L4 harness 自改** | 改 program.md / 评测器 / 搜索算子本身，且用冻结评测集验证 | **通用研究里有（STOP、DGM、Self-Harness、ADAS），推理栈里没有开源实现** |

也就是说：市面上的"自我进化"营销词，实际是 L1–L3。要 L4，只能自己在外层接一条 meta-loop，并解决"改了什么算变好"的判定（冻结 lane + 冻结基线 + 冻结 harness 快照）。

---

## 3. 公开的失败模式（比成功案例更值钱）

1. **合成负载上的胜利会在真流量下崩塌。** T-Systems 用 autoresearch 类 agent 在 B200 上调 GLM-5.2：26 轮吞吐 +110%（153→320 tok/s/GPU），换成 anonymized 生产 trace 回放后 p50 TTFT 飙到 **246 秒**。人补上 `max_running_requests=256` + HiCache 才回到 13.3s（18×）。根因是 agent 只被喂了饱和合成流量，隐含目标写成了"吞吐"。`[核实]` fparisio.substack.com/p/an-ai-agent-cold-tuned-our-glm-52
2. **知识库会过头泛化，永久封死一族解。** 同一案例里，FP8 在 TP=4 OOM 一次后，agent 把"FP8 需 TP≥8"写死，后续 20 多轮再不尝试，直到人意识到 NVFP4 更小才解套。
3. **噪声被当成收益。** pitcany/vllm-autoresearch 的核心交付不是冠军参数，而是 `variance_probe.py`：先量出同配置的自然波动 $\sigma$，于是网上大部分"tuning 收益"落在噪声内；结论是 vLLM V1 默认值已经很好，真正有效的只有 `kv_cache_dtype=fp8` 这类单点。`[核实]`
4. **全自主不如"人给方向 + agent 执行"。** AgentX 赛题论文里，Agent-Assisted 变体全面优于 Full-Agent：专家给参考实现、优化方向、晋级规则，agent 在约束内做苦工。`[核实]` arXiv:2607.17979
5. **没有硬件反馈就会困在局部最优。** KernelAgent 的裸 prompt 基线在同一 kernel 上 3.19ms，NCU 反馈 + 并行探索到 1.95ms；LLM 的"更大 tile 更快"先验在没有计数器时是负收益。`[核实]`
6. **模型自报的加速比不可信。** Hyperloom 明文规定：agent 预测的增益只进校准记录，永不决定 keep；kernel 后端声称的 speedup 在协调器复测前一律算未验证。`[核实]`

以上六条直接决定架构：**真 trace 回放是默认项、噪声地板先测、门在 agent 之外、知识条目要可复核可失效**。

---

## 4. 没有一个项目满足的部分（真正的空白）

- **收敛判据**：只有 Hyperloom（cycle 上限）、Tensorant（trial 预算）、ForgeKernel/forge（噪声地板停）有明确终止；多数项目会无限跑。
- **跨硬件迁移**：除 Hyperloom/GEAK 的 AMD 线与 KernelBench 的 gfx942 支持外，几乎全部绑 NVIDIA；sm_120、gfx942 之外的正确性差异基本无覆盖。
- **知识库污染治理**：只有 Hyperloom 有"准入严格"的书面规则；没有项目做条目级失效/复测过期。
- **质量门**：内核层有 reference 对照，端到端层普遍只有延迟/吞吐；GSM8K、needle、tool-call 这类质量证据仅在 InferCrane 作为可选证据、在你本地 skill 的门禁表里是硬条件。
- **成本与多目标**：只有 Koi（DRO/Tchebycheff）与 llm-autotune（redline）认真处理；其余单指标最大化，正是第 3 节第 1 条的成因。
- **L4 自改 harness**：开源为空。

---

## 5. 如果要自己搭：拼装方案（不自研轮子）

```mermaid
flowchart TB
    subgraph OUTER["L4 meta-loop（每周，冻结评测集）"]
      H[harness 快照<br/>program.md / skills / 搜索算子] --> EV[冻结 lane + 固定 harness 评分]
      EV -->|胜出才替换| H
    end
    subgraph INNER["单次 campaign（有预算、可中断续跑）"]
      A[propose 一个变异<br/>config / 量化 / 源码 patch] --> B[predict<br/>ServingStudio Sim 或 AISimulate]
      B --> C[隔离部署<br/>vLLM / SGLang 容器]
      C --> D{门}
      D -->|correctness: reference 对照| E[ABBA 同卡交错测量<br/>先测噪声地板 σ]
      D -->|quality: GSM8K / needle / tool-call| E
      E -->|超 3σ 且 Pareto 不劣化| F[Critic 裁决 + 晋级为新基线]
      E -->|否| G[回滚 + 负面知识入库]
      F --> K[(Recipe KB<br/>严格准入 / 带 provenance / 可复测失效)]
      G --> K
      K --> A
    end
    INNER -->|端点| RG[Release Guard: ACCEPT / REJECT / WAIT]
    RG --> P[生产 flow 切换]
    TR[(真 trace 回放<br/>Qwen-Bailian 匿名集)] --> E
```

可直接复用的件与替换关系：

| 需要 | 拿来用 | 自己只写 |
|---|---|---|
| 配置候选项预测 | ServingStudio Sim / AISimulate | 候选生成策略（读 KB + 历史） |
| 部署与回滚 | InferCrane 控制面，或 llm-autotune 的 campaign/supervisor | 变异语法（哪些字段能动） |
| 热 kernel | AKA（ABBA + GPU Wiki）或 KernelForge | 分诊规则（Amdahl 阈值） |
| 门与预算 | llm-autotune redline + Hyperloom Critic + Release Guard | 你硬编码的质量门与 lane 定义 |
| 知识库 | 参考 Hyperloom Recipe KB 与 AKA GPU Wiki 的字段 | 失效/复测/冲突解析 |
| meta 层 | STOP/DGM 的 scaffold 变异骨架 | 冻结评测集与"改 harness 也算实验"的记账 |

必须自己钉死、且写在 harness 而不是提示词里的三件事：

1. **lane 定义**：c1 延迟 / c8–c256 吞吐 / 长上下文 / 生产可靠性四条，不同 `max_model_len`、不同口径不拼一张表。
2. **噪声地板**：每 lane 同配置先跑 ≥10 次，得出 $\sigma$；晋级要求 $\Delta > 3\sigma$ 且非目标指标不破 guard。3% 这类固定阈值只在 $\sigma$ 很小时成立。
3. **回放语料**：默认合成 + 真 trace 双跑；只有合成通过不算赢（第 3 节第 1 条）。

两周最小可行版本：

- 第 1–2 天：冻结 lane、基线、$\sigma$、回放集；把"当前生产配置"作为必须打赢的 baseline。
- 第 3–5 天：接 aevyra-forge 或 llm-autotune 的 loop（只动 8 个左右的开放 knob），先跑纯 config，跑满 2 晚。
- 第 6–8 天：加 quality 门与 ABBA；把首次失败沉淀成负面条目并验证"下次不再试"。
- 第 9–10 天：接 AKA 只做 top-3 热 kernel，测端到端是否有感（局部改善但端到端不动 → 拒绝晋级）。
- 第 11–14 天：跑一次 meta 轮：拿 2–3 个 harness 变体（候选排序策略、门参数），在同一冻结集上比。

Kill 条件：连续 2 个 campaign 的曲线在 $\sigma$ 内、且无新负面知识 → 停，别烧卡。

---

## 6. 选型速查

| 你的处境 | 起步项目 | 理由 |
|---|---|---|
| NVIDIA，要一套能发版的完整链路 | InferCrane + ServingStudio | 控制面 + 预测器都在，缺的只是你的策略 |
| AMD MI300X/MI355X | Hyperloom | 唯一在生产级 AMD 上验证过、且上游合并 26 条 |
| 已有 vLLM，只想一晚出 recipe | aevyra-forge | 最小闭环 + audit trail，改造成本低 |
| 要卡死"谁测"的合规性 | llm-autotune | 平台自测、policy 容器、redline |
| 只差热 kernel | AKA / KernelForge / ForgeKernel | 晋级协议与知识库齐全，可单独嵌 |
| 多租户机队规划 | Tandemn Koi / llm-d-planner | 这是 placement 问题，不是单模型调优 |
| 追求 L4 | 外接 STOP / Self-Harness 的 meta-loop | 没有现成推理栈实现 |

---

## 7. 参考链接

- InferCrane https://github.com/infercrane/infercrane · https://docs.infercrane.com/
- ServingStudio https://github.com/SyFI-ServingStudio/ServingStudio · https://servingstudio.cs.washington.edu/
- Hyperloom https://github.com/AMD-AGI/Hyperloom · GEAK https://github.com/AMD-AGI/GEAK
- llm-autotune https://github.com/modelsphere/llm-autotune · aevyra/forge https://github.com/aevyraai/forge
- novitalabs/autotuner https://github.com/novitalabs/autotuner · llm-optimizer https://github.com/bentoml/llm-optimizer
- KernelAgent https://github.com/meta-pytorch/KernelAgent · AKA https://github.com/alibaba/atrex-kernel-agent · ForgeKernel https://github.com/OpenBMB/ForgeKernel · KernelBlaster https://github.com/NVlabs/KernelBlaster
- KernelBench https://github.com/ScalingIntelligence/KernelBench · SOL-ExecBench https://research.nvidia.com/benchmarks/sol-execbench
- RSI：DGM https://github.com/jennyzzt/dgm · STOP https://github.com/microsoft/stop · Awesome-RSI https://github.com/Omni-Scientist/Awesome-RSI
- 现场报告（失败模式）https://fparisio.substack.com/p/an-ai-agent-cold-tuned-our-glm-52
- 噪声地板实践 https://github.com/pitcany/vllm-autoresearch · AgentX harness 论文 https://arxiv.org/abs/2607.17979
- TensorRT-LLM AutoDeploy https://nvidia.github.io/TensorRT-LLM/torch/auto_deploy/auto-deploy.html · https://github.com/NVIDIA/TensorRT-LLM/tree/main/.claude/agents
- 内核 agent 全景（188 个，含评测完整性章节）https://github.com/youyve/awesome-kernel-agent
