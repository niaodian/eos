<div align="center">

# EOS —— 工程操作系统（Engineering Operating System）

**为 AI 协作团队打造的证据门控交付体系 —— 离线优先、零依赖，从想法一路走到签名发布。**

[![Release](https://img.shields.io/github/v/release/niaodian/eos?display_name=tag&label=release)](https://github.com/niaodian/eos/releases/latest)
[![EOS CI](https://github.com/niaodian/eos/actions/workflows/eos-ci.yml/badge.svg?branch=main)](https://github.com/niaodian/eos/actions/workflows/eos-ci.yml)
[![CI platforms](https://img.shields.io/badge/CI-Linux%20%7C%20macOS%20%7C%20Windows-informational)](.github/workflows/eos-ci.yml)
[![Provenance](https://img.shields.io/badge/provenance-SLSA%20v1%20attested-2ea44f)](https://github.com/niaodian/eos/attestations)
[![Node](https://img.shields.io/badge/node-20%20%7C%2022%20%7C%2024-339933?logo=node.js&logoColor=white)](package.json)
[![Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

[English](README.md) · 简体中文（与英文版同步维护 · 英文为参照语言，如有歧义以英文为准）

</div>

AI 助手写代码的速度，已经远超任何团队的评审能力。EOS 让这份速度保持诚实：交付的每个阶段 ——
问题、需求、设计、架构、故事、代码、发布 —— 都要通过一道机器校验的门；每个结论都绑定到它所评判的
那个确切提交；每次发布都能证明自己包含什么、在哪里构建。它完全运行在你的机器上：在 VS Code 的
GitHub Copilot、Claude Code、OpenAI Codex 或 Google Antigravity 里用，或在任意终端里用，不需要服务、
不需要账号，也没有任何依赖。

## 信任边界 —— 请先读这一节

EOS 是一套交付纪律和证据记录。它**不是针对"能写入你仓库的角色"的安全边界**——开发者或 AI agent 可以修改
引擎、证据、账本，以及批准所记录的姓名（`EOS_ACTOR`）。本地的门是指引与记录。真正能阻止绕过的是你的
平台：分支保护、CODEOWNERS、经平台认证的评审、不持有管理员凭据的 agent，以及被评审的变更无法修改的
CI。EOS 无法验证的字段——批准人姓名、策略锁或豁免中的 `approver`、CI 产出方声明——都是自我声明：
`independent` 表示"以另一个名字记录"，而不是"已验证的另一个人"。在信任根移到仓库之外以前，Regulated
轨道无法证明职责分离，EOS 的输出只是辅助证据，不能作为唯一的审计证据。EOS 已封版为参考实现：只做安全修复
与缺陷修复（[ADR-024](docs/adr/024-trust-boundary-and-seal.md)）。自 eos-2.8.0 起，平台一侧的设置只需由人运行
一条命令——`node .github/eos/harden-github.mjs`——而 agent 以它自己的 GitHub 账户工作，不持有管理员权限
（[ADR-025](docs/adr/025-agent-safe-setup-and-trust-anchors.md)，用户手册附录 D）。自 eos-2.9.0 起，它可以
在你自己的电脑用户下运行，而你的 GitHub 权限不留在它使用的工具里（[ADR-026](docs/adr/026-one-computer-user.md)）。

## 为什么需要 EOS

| 问题 | EOS 的应对 |
|---|---|
| **AI 代码垃圾（AI code slop）** —— 看似合理、却没有规格也没有测试的代码，因为"看起来没问题"就被合并 | 工作只凭证据前进。门会在该提交上执行你真实的测试命令，并连同每个输入的哈希一起记录结论。缺失或过期的证据会被拒绝；工具缺失是 BLOCKED，工具崩溃是 ERROR —— 永远不会是 PASS。 |
| **看不见的治理退化** —— 某道门被悄悄放宽，某个提示词引用了一条早已不存在的规则 | 策略是锁定的：放宽任何一道门都需要书面理由和第二个人，否则 CI 失败。你的 AI 读到的提示词和 Agent，只能引用真实存在的门、命令和状态迁移。 |
| **供应链篡改** —— 发布出去的东西，并不是评审过的那个 | 发布清单（release manifest）绑定制品、SBOM 和账本头。它可以用 Ed25519 签名，并与 GitHub 制品证明（artifact attestation）或 SLSA 来源证明绑定，二者都在离线状态下验证。 |

一个引擎，两条轨道：初创团队拿到零摩擦的默认值，受监管团队把同样的检查变成硬性要求。不用分叉、
不用第二套工具，团队成长时也不需要迁移。

## 与众不同之处

- **天生离线优先。** EOS 核心从不访问网络：每个检查、每道门、每次验证都只靠本地的 Node 运行。
  对外的通道只有两条，而且都是显式、可选的 —— `eos policy sync` 拉取中心基线；你声明的 provider
  通过你自己的 `gh` 登录去问 GitHub 那些笔记本电脑无从知晓的事。这条边界由测试强制保证。
- **防篡改账本。** 每次晋级都是一条只追加、哈希链接的事件，跨分支、跨合并依然成立。
  `eos ledger --verify` 证明没有任何记录被改写。
- **策略锁。** `.eos/policy.lock.json` 锁定每一道门和每一条工作流规则。没有附理由、未经批准的放宽
  会让 CI 失败；组织还可以分发一份签名基线，由每个仓库在本地强制执行。
- **杜绝提示词与门禁漂移。** 你的 AI 所遵循的指令会与机器策略逐一核对，提示词永远无法承诺一道
  不存在的门、命令或状态迁移。
- **可审计的证据。** 每个结论都记录提交、门的版本和输入哈希。`eos report` 把账本变成一份治理报告，
  可以针对单个仓库，也可以覆盖整个组织。
- **就在你已经在用的 agent 里工作。** 工作流、护栏和 MCP 服务只写一次，再为每个 agent 生成：
  GitHub Copilot、Claude Code 和 Google Antigravity 开箱即用；OpenAI Codex、Cursor 和 Gemini CLI 只需一条命令。
  在任何 agent 里，批准、豁免和推进工作都仍是由人运行的命令。
- **任意技术栈，两种范式。** Node、Python、Go、Java、Rust、.NET；确定性的 SaaS 与概率性的
  LLM / Agent 产品（以评测驱动门禁）—— 二者显式隔离。

## 两条轨道，一个引擎

|  | **Standard**（默认） | **Regulated** |
|---|---|---|
| 适用于 | 开源项目、初创团队、内部产品 | 金融、医疗、公共部门、需要审计的软件 |
| 如何选择 | `eos init <pack>` | `eos init <pack> --track regulated` |
| 接入成本 | 零 —— 无密钥、无机密、无服务 | 一把发布签名密钥 + 由 CI 产出的证据 |
| 门禁与证据 | 全部 SDLC 门；证据可在本地记录 | 同样的门；发布证据必须来自 CI |
| 签名的发布清单 | 存在时验证，从不强制 | 必需 —— 未签名或被篡改会阻断发布 |
| 构建来源证明 | GitHub 制品证明，存在时验证 | 每个制品都必需；SLSA Build Level 3 生成器 |
| 放宽一道门 | 需要书面理由和第二个人 | 同左，另可叠加中心基线（`eos policy sync`） |
| 发布时缺少签名 | NOT_APPLICABLE，并给出补上它的命令 | FAIL —— 发布被阻断 |

日后切换只需一条命令。降回 Standard 本身就是一次策略放宽，所以 `eos next` 会直接指出它，并给出
确认它所需的确切命令 `eos policy lock --write --reason "<why>"`。

## 快速开始

你需要 Node.js 22.10+（推荐 24 —— `.nvmrc` 写明了）和 Git。
AI agent 是可选的 —— CLI 在任何终端里都能用。

```bash
# 1. 从一个固定的发布版本开始，并把它变成你的仓库
npx degit niaodian/eos#eos-2.8.0 my-app && cd my-app && git init

# 2. 声明项目 —— 还没有代码，技术栈留到架构阶段再定
npx --offline eos init config-only --write        # 想走严格轨道就加上 --track regulated
git add -A && git commit -m "chore: start from eos"   # 声明，连同它自己的策略锁与 SBOM

# 3. 询问唯一的下一步：做什么、为什么、怎么开始
npx --offline eos next

# 4. 日常循环
npx --offline eos status                          # 工作进展到哪里、处在哪条轨道
npx --offline eos check --gate discovery-ready    # 运行一道门并记录它的证据
npx --offline eos verify                          # 重跑你的改动可能影响到的每一道门
```

- **`npx --offline eos` 这个快捷方式需要 npm 10.9+**（Node 22 自带）。更老的 npm 请用
  `npm run -s eos -- <command>` 或 `node .github/eos/eos.mjs <command>` —— 三者完全等价。务必保留
  `--offline`：公共 npm 仓库里有一个同名但毫不相干的 `eos` 包，这个参数保证只运行当前检出的代码。
- **已经有代码了？** `npx --offline eos init` 会列出所有起步包（`node-service`、`python-service`、
  `go-service`、`java-service`、`rag-app`、`agentic-app`、`data-pipeline`、`library`、
  `regulated-app`），并指出与它所发现的代码相匹配的那些。
- **首次推送即为绿。** `eos init --write` 用你的声明替换模板自身的声明，并建立你自己的策略锁与 SBOM，
  模板自带的那两份描述的是 EOS（[ADR-022](docs/adr/022-first-declaration-starts-the-policy.md)）。
  之后 CI 在你的项目上运行治理门禁，而不是 EOS 自己的测试套件（[ADR-021](docs/adr/021-eos-tests-run-only-in-eos.md)）。
- **在你的 agent 里**，同样的循环只需一条斜杠命令。各 agent 的一次性配置见
  [用户手册第 6.6 章](docs/zh/user-manual.md#第-66-章-在-claude-code、codex-和-antigravity-中使用-eos)：
  - **GitHub Copilot（VS Code）：** 使用 **eos-guide** Agent，或 `/eos-next` · `/eos-resume` · `/eos-status`。
    请把项目文件夹本身作为工作区根目录打开，否则这些 Agent 不会生效。
  - **Claude Code：** 在项目文件夹中运行 `claude`，批准一次 `eos` MCP 服务，然后输入 `/eos-next`。
  - **OpenAI Codex：** 运行一次 `npx --offline eos agents sync --platform codex --write` 并提交，信任该项目，
    用 `/hooks` 批准护栏，然后输入 `$eos-next`。
  - **Google Antigravity：** 打开项目文件夹，输入 `/eos-next`，或选择一个阶段 agent（例如 `eos-architecture`）。

## 工作原理

```mermaid
flowchart LR
  subgraph Specify["规格 —— 文档是唯一事实来源"]
    D["探索<br/>G1"] --> Q["需求<br/>G2"] --> P["PRD<br/>G3"] --> U["UX<br/>G-UX"] --> A["架构<br/>G4"]
  end
  subgraph Build["构建 —— 一次一个故事"]
    S["故事就绪<br/>G5"] --> C["代码与测试"] --> V["已验证<br/>G7"]
  end
  subgraph Ship["发布 —— 证明你发布了什么"]
    M["发布清单<br/>制品 · SBOM · 账本头"] --> SG["签名与证明"] --> R["可发布<br/>G8"]
  end
  A --> S
  V --> M
  R --> O["观测<br/>G9"] --> I["迭代<br/>G10"] --> D
  V -. 证据 .-> L[("哈希链账本")]
  R -. 证据 .-> L
  PL["策略锁"] -. 约束每一道门 .-> V
```

- **门** —— 每个阶段都有一道（`eos explain <gate>` 打印它的规则）。门会运行真实的检查 —— 你的测试
  命令、规格对齐、Schema —— 并写下绑定到提交、门版本和每个输入哈希的证据。
- **状态迁移** —— `eos transition` 会拒绝非法跳转、缺失的批准和过期的证据；批准必须来自第二个人，
  而不是请求者本人。
- **账本** —— 每次晋级都是只追加、哈希链接的日志中的一条事件，可以跨分支干净地合并。
- **发布** —— `eos release bind` 把制品、SBOM 和账本头固定进发布清单；`eos release sign` 为它签名；
  CI 为构建出具证明；`eos verify-release` 在候选提交上把这一切全部核验一遍。

## 命令一览

| 命令 | 作用 |
|---|---|
| `eos next` | 唯一推荐的下一步 —— 做什么、为什么、怎么开始 |
| `eos status` | 产品、当前故事和发布进展到哪里，以及所在的治理轨道 |
| `eos check --gate <id>` | 真实运行一道门并记录它的证据 |
| `eos verify` | 重跑你的改动可能影响到的门（`--full` 运行全部） |
| `eos transition` · `eos approve` | 推进工作 —— 没有证据或第二位批准者就会被拒绝 |
| `eos release bind` · `sign` · `verify` | 绑定制品、SBOM 和账本头；签名；验证签名与来源证明 |
| `eos verify-release --release <id>` | 发布门，在候选提交上重新运行 |
| `eos policy check` · `lock` · `sync` | 发现、批准并分发治理变更 |
| `eos report --format markdown` | 治理报告：门、豁免、证据、SBOM 与签名 |
| `eos health` · `eos doctor` | 一屏看清项目健康度；检查 EOS 自身是否接线正确 |
| `eos upgrade --from <新版> --base <旧版>` | 升级到新的 EOS 版本——逐文件三方比较，绝不覆盖你的修改 |
| `eos agents sync --platform <名称>` | 生成某个 agent 需要读取的内容：技能、`eos` MCP 条目、护栏钩子与阶段 agent |
| `eos mcp` | 把读取与验证类命令作为 MCP 工具提供给你的 agent；批准与豁免仍是 CLI 命令 |
| `eos init <pack> --brownfield` | 让已在运行的系统在交付门禁处接入 EOS |
| `eos stage init <阶段>` | 根据 schema 生成阶段记录骨架；每个答案都填写之前，没有门禁会通过 |

加上 `--json` 即可得到机器可读的输出；退出码与诊断遵循同一份成文契约：
[docs/zh/developer-experience.md](docs/zh/developer-experience.md)。

## 验证一个 EOS 发布

EOS 的发布在 GitHub Actions 中构建并出具证明 —— 正是 EOS 要求你的发布所采用的方式。采用之前，
你可以亲自核验：

```bash
gh release download eos-2.8.0 --repo niaodian/eos --pattern 'eos-2.8.0.tar.gz'
gh attestation verify eos-2.8.0.tar.gz --repo niaodian/eos --signer-workflow niaodian/eos/.github/workflows/eos-release.yml
```

每个发布还附带它的 SBOM 和一个 `SHA256SUMS` 文件。

## 仓库里有什么

```
.eos/               策略（门、工作流、Agent 映射）、你的项目声明、Schema、
                    证据、豁免、账本、策略锁和发布清单
.github/eos/        CLI 及其确定性引擎（零依赖），以及它的测试
.github/hooks/      校验器与护栏：配置、文档对齐、机密扫描、产品质量门
.github/agents/     eos-guide 以及各阶段的编排 Agent（供 Copilot 使用；也为 Codex 和 Antigravity 生成）
.github/instructions/ 按文件范围生效的编码规则
.agents/skills/     斜杠命令工作流，形式为 Agent Skills（/eos-next、/eos-spec 等）；
                    .claude/skills/ 是为 Claude Code 生成的副本
.mcp.json、.claude/settings.json、.agents/hooks.json、.agents/mcp_config.json、.agents/agents/
                    由 `eos agents sync` 为每个已声明的 agent 平台生成——不要手工编辑
.github/workflows/  eos-ci.yml（治理门禁；EOS 自己的测试矩阵只在 EOS 自身运行）与
                    eos-release.yml（带证明的发布）
docs/               你的规格与 ADR；docs/eos/ 是 EOS 手册（中文版在 docs/zh/）
```

## 文档

- [快速开始](docs/zh/quickstart.md) —— 前置条件与你的第一天。
- [用户手册](docs/zh/user-manual.md) —— 从想法到上线再到迭代，含分步的 SaaS 与 Agentic 路线。
- [在 Claude Code、Codex 和 Antigravity 中使用 EOS](docs/zh/user-manual.md#第-66-章-在-claude-code、codex-和-antigravity-中使用-eos) —— 各 agent 的一次性配置与日常开发流程。
- [升级到 eos-2.0.0](docs/zh/user-manual.md#105-从-eos-122x-升级到-eos-200) —— 改变了什么、你需要做什么。
- [升级到 eos-2.0.1](docs/zh/user-manual.md#107-从-eos-200-升级到-eos-201) —— 密钥检测安全补丁。
- [升级到 eos-2.5.0](docs/zh/user-manual.md#1012-从-eos-24x-升级到-eos-250) —— 你的 CI 运行你的项目而不是 EOS 的测试套件，首次声明会建立你自己的策略锁与 SBOM，每次变更只运行一次 CI。
- [升级到 eos-2.6.0](docs/zh/user-manual.md#1013-从-eos-25x-升级到-eos-260) —— **Node 20 已移除（22.10+）**，有界的 `DEFERRED` 可以发布，单人维护者有带标签的自批准，单向决策需要人来确认。
- [升级到 eos-2.7.0](docs/zh/user-manual.md#1014-从-eos-26x-升级到-eos-270) —— 信任边界已成文，账本事件对所有字段求哈希（请让所有人一起升到 2.7.0），并修复了四个审计缺陷。
- [升级到 eos-2.8.0](docs/zh/user-manual.md#1015-从-eos-27x-升级到-eos-280) —— **对 Agent 安全的设置**：Agent 以自己的账户工作，一条命令加固一个仓库，信任锚纳入策略，护栏覆盖治理面。
- [工作流契约](docs/zh/developer-experience.md) —— CLI、退出码、JSON 与诊断。
- [技术栈预设与轨道](docs/zh/stack-presets.md) —— 所有受支持的技术栈，以及如何选择轨道。
- [设计原理](docs/zh/blueprint.md) 与 [架构决策记录](docs/adr/)。

## 环境要求与说明

- **Node.js 22.10+ 和 Git** —— 别无其他。Node 20 已于 2026-04-30 停止维护，并已在 eos-2.6.0 中移除。
  `.nvmrc` 写明了 CI 与你的开发者共用的 Node 主版本（24）。EOS 自己的 CI 在每次合并、每个 tag 和每周一次的运行中，
  于 Linux、macOS 和 Windows 上测试 Node 22 与 24；PR 只在每个平台上用 Node 24 各跑一次。
  Node 26 本地验证通过（26.10），尚未纳入 CI 矩阵。
- **你的 CI。** [eos-ci.yml](.github/workflows/eos-ci.yml) 随模板一起提供。在你的仓库里，它运行治理门禁和你在声明中
  写明的命令。EOS 自己的测试套件、覆盖率与跨平台矩阵测试的是 EOS，所以只在 `.eos/project.json` 仍是模板自身的
  声明时运行，执行 `eos init` 之后即被跳过（见[手册 §8.4](docs/zh/user-manual.md#84-你的仓库里-ci-运行什么)、
  [ADR-021](docs/adr/021-eos-tests-run-only-in-eos.md)）。
- **永远不需要 API key。** EOS 从不调用模型。每一项附加（Copilot、BMAD、BMAD 运行时）带来什么，以及已知局限，
  见 [快速开始](docs/zh/quickstart.md#能力与依赖)。
- **AI agent 是可选的。** GitHub Copilot（VS Code）、Claude Code、OpenAI Codex 和 Google Antigravity 都有分步指导；
  Cursor、Gemini CLI 和五个第二梯队 agent 用 `eos agents sync --platform` 加入。请在项目文件夹本身启动 agent，
  否则找不到它的技能和钩子。钩子是本地减速带；CI 才是最终权威。
- **一次性加固。** 真正的仓库建好后，在你的 agent 中运行 `/eos-init`（Codex 中为 `$eos-init`）：分支保护、CODEOWNERS 与
  审批，进度记录在 [docs/zh/activation.md](docs/zh/activation.md)。
- **本地 CI。** `act push -W .github/workflows/eos-ci.yml` 在 Docker 中运行 [eos-ci.yml](.github/workflows/eos-ci.yml)；没有 Docker 时，
  `npm run verify` 会运行核心检查。
- **BMAD。** 安装了 `bmad-*` 技能时，EOS 会编排它们完成探索、PRD、架构与故事拆分；参见
  [docs/zh/agent-map.md](docs/zh/agent-map.md)。

## 许可证

[MIT](LICENSE) © 2026 Xavier Zhang.
