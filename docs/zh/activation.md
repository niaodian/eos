> 🌐 **与英文版同步 · 英文为参照语言 (in sync with English · English is the reference language).**
> 本文与英文权威版 [`../eos/activation.md`](../eos/activation.md) **内容对等、同步维护**；若翻译出现歧义，以英文为准（EOS 的配置与门禁均以英文实现）。

---

# EOS 实例化后硬化 · 激活清单（Activation Ledger）

> **这是什么**：从模板实例化一个真实仓库后，有几件"一次性"的事**只有你的组织/GitHub 账户能做**，
> 模板替不了（`【需组织/GitHub 设置】`）。做完它们，EOS 的 3 道 CI 硬门才从**"契约性存在"**变成
> **"合并阻断的技术权威"**——这正是第三方审计里"拿不回的 9 分"中**你能拿回的部分**。
>
> **怎么用**：
> - 想要引导式逐步执行 → 在 Copilot Chat 里跑 **`/eos-init`**（它会尽量替你改、改不了的打印确切步骤）。
> - 想要完整原理与步骤 → 见 `docs/eos/user-manual.md` **附录 D**。
> - 你是唯一的维护者？分支保护与 Code Owners 评审需要另一个能合并的人：在私有的 Free 仓库里请带理由地豁免它们
>   （`- [~] … · Reason: …`）。EOS 其余需要"第二个人"的步骤都有 solo 路径——用 `eos init <pack> --solo --write` 声明
>   （附录 D.1、ADR-023）；`/eos-init` 开始之前会列出哪些步骤需要谁。
> - 本文件是**可勾选的进度台账**：`eos-doctor` 每次运行都会读它并 advisory 提示还剩几项；
>   `/eos-release-gate`（G8）发布前会再核一次——**这就是"系统性遗忘"的防线**。
>
> **勾选语法**（`eos-doctor` 按此解析，请勿改变行首格式）：
> - `- [ ]` 未做（pending，会被持续提示）
> - `- [x]` 已完成
> - `- [~]` 有意豁免——**必须在同一行补上原因**，例如：`- [~] 分支保护 · 原因：个人试验仓，一次性 spike`
>
> **模板自身**：以下项在**纯净模板里故意保持未勾选**（诚实自陈：模板确实还没硬化，也无法自开服务端保护）。
> 你从模板实例化后，请按你的真实决定逐项勾掉或豁免。

---

## 一、拿回"强制权威"轴（约 +4 分）——每个真实仓库都应做

- [ ] Agent 账户：Agent 以它自己的 GitHub 账户工作，没有管理员权限、没有 `workflow` 范围，而且它能用的任何工具都不持有你的权限
  - **为什么**：用*你的*凭据工作的 Agent 能做你能做的一切——合并、改规则、推送发布 tag。只有当它是"另一个人"时，
    下面的规则才约束得住它。（ADR-025、ADR-026；2026-10-31 的审计。）
  - **步骤**：每台电脑一次——见附录 D.5（创建账户和含 `repo`、`read:org` 的令牌，绝不含 `workflow`；让 `gh` 以 Agent 身份登录，且只以它的身份；
    关掉其他会交出你的 GitHub 权限的地方——VS Code 的 git 登录、有写权限的 GitHub MCP 服务器、保存的密码、SSH 密钥）。
    Agent 可以用你的电脑用户运行；单独的电脑用户是可选项（ADR-026）。
  - **验证**：`gh auth status` 只显示 Agent 的账户；`node .github/eos/harden-github.mjs --check --bot <agent-login>` 显示 ✓ agent account，且 *this computer* 下每一行都是 ✓。

- [ ] Branch protection: default branch 要求 PR + 必需检查 `verify` + Code Owner 评审
  - **为什么**：没有它，CI 只是"绿灯建议"，任何写权限者（或获 `editFiles` 的 agent）可不评审直接合并——
    审计判定"契约性而非技术权威"的根因，也是失分最大的一项。
  - **步骤**（eos-2.8.0）：一条命令，由你在自己的终端里运行——
    `node .github/eos/harden-github.mjs --bot <agent-login> --apply`。它还会保护发布 tag，并配置 `release`
    环境。更喜欢手动点击？GitHub 仓库 → Settings → Rules → Rulesets → New branch ruleset，对默认分支先把
    **Enforcement status 设为 `Active`**（新建 ruleset 默认是 *Disabled*，处于 Disabled 时无论勾选什么都
    不会生效），再勾选 *Require a pull request before merging* + *Require status checks to pass* →
    选中 `verify`（`eos-ci.yml` 的 job）+ *Require review from Code Owners*。
    （详见附录 D.1）
  - **计划限制**：GitHub Free 下**私有**仓库根本不会强制执行 ruleset（提示 "won't be enforced … until you
    upgrade"），且不提供 *Require review from Code Owners*。请改为公开仓库、升级到 Pro/Team，
    或以该理由豁免此项。
  - **验证**：`node .github/eos/harden-github.mjs --check` —— 只读；它会输出 HARDENED 或缺少什么，
    规则集与经典保护都会读取。手工验证：`gh api repos/<owner>/<repo>/rules/branches/main` —— 返回非空数组表示 **Active** 规则已生效；
    返回 `[]` 表示没有任何强制（多半是 ruleset 仍为 *Disabled*）。若使用的是经典分支保护，
    则用 `gh api repos/<owner>/<repo>/branches/main/protection` 返回 200。旧端点对 ruleset 会返回 404，
    不要据此判断"未受保护"。**这里打勾是人的声称；检查结果才是 GitHub 的说法。**

- [ ] CODEOWNERS: 把 `.github/CODEOWNERS` 里的 `@niaodian` 全部换成你的团队 handle
  - **为什么**：配合上面的 "Require review from Code Owners"，阻止任何人（含 agent）**免评审改动治理文件**
    （instructions / agents / hooks / workflows / skills 与 `docs/eos/`）。（审计 E1/H5）
  - **步骤**：编辑 `.github/CODEOWNERS`，`@niaodian` → 例如 `@your-org/platform-team`（推荐团队而非个人，
    避免单人休假阻塞评审）。（详见附录 D.2）
  - **验证**：`grep -n '@niaodian' .github/CODEOWNERS` 应无输出。

- [ ] 审批基线: `node .github/eos/eos.mjs init --write`（从已提交的示例生成 `.vscode/settings.json`；`eos-doctor` 会检查其中的值）
  - **为什么**：把安全的自动审批基线固定到本机——`chat.tools.global.autoApprove:false`（不开 /yolo）+
    终端危险命令 denylist（与 `deny-dangerous.js` 纵深防御）。
  - **步骤**：执行上面的 `cp`（活跃文件是 git-ignored，不会回流模板）。（详见附录 D.3）
  - **验证**：`.vscode/settings.json` 存在且 `chat.tools.global.autoApprove` 为 `false`。

- [ ] 项目事实: 填 `.github/instructions/00-workspace.instructions.md`（技术栈 / 目录结构 / 约定）
  - **为什么**：这是全局 always-on 上下文的锚点；填得准，Agent 的每一步输出都更稳、更少返工。
  - **步骤**：把占位内容替换为你项目的真实栈与布局。（见 §3.3）
  - **验证**：文件内不再含 `TODO` / `<替换` 一类占位符。

- [ ] 项目声明: 把 `.eos/project.json` 从 `config-only` 改成真实项目（`projectType` / `stacks` / `commands.test`）
  - **为什么**：这是**产品质量门禁的唯一入口**。CI 不会去猜怎么测你的仓库——没有声明就 fail closed。
    历史缺陷：CI 曾只在有 `package.json` 时跑测试，于是 Python/Go/Java/Rust/.NET 项目里**失败的测试
    根本不会被执行**，"EOS 配置绿"被误读成"产品测试绿"。LLM/Agentic 产品还要加
    `"productParadigms": ["agentic"]` + `commands.eval`——**这条声明才是 G-EVAL 的权威开关**
    （自封装 gateway / 私有 SDK 包裹探测不到）。
  - **步骤**：从 `docs/eos/stack-presets.md` § `.eos/project.json` 拷你那个栈的块；非 Node 栈记得在
    `.github/workflows/eos-ci.yml` 里加对应的 toolchain setup step。
  - **验证**：`node .github/hooks/project-gate.mjs` 为 PASS 且**真的执行了**你的 lint/typecheck/test；
    `node .github/hooks/validate-config.mjs` 无 S12 ERROR。**不要靠改声明来把红灯改绿。**

- [ ] （可选——仅当你想要项目级 BMAD 定制时）安装 BMAD 项目运行时
  - **Why**：EOS 把*撰写*工作委托给 BMAD 技能。每个技能都通过**项目级**的 `_bmad/` 运行时解析自身定制，
    而 EOS 刻意既不附带也不下载它。没有它时技能**仍然可用**——每个都写明了回退到自带 `customize.toml`，
    且"缺失的文件直接跳过"——因此你失去的是项目级定制：`_bmad/custom/*.toml` 的团队与个人覆盖、
    模块配置、会话记忆。`eos-doctor --deep` 会把这种情况报为 **DEGRADED（告警，exit 0）**，而不是阻塞项，
    因为"能用但没定制"并不等于坏掉。真正算错误的是：技能**根本无法激活**，或映射到上游已废弃的技能。
    **EOS 自身完全不需要它**：任何门禁、求值器、迁移或路由决策都不调用技能，`eos next` 无论如何都会
    给出动作、门禁与完成判据。
  - **Steps**：若你接受默认值，则无需任何操作——把本条勾成 `[~] waived — 默认值够用`。
    否则用 BMAD **自己的**安装器安装项目运行时（EOS 不会猜命令，也绝不把远程脚本管道进 shell）。
    依据：`docs/adr/003-bmad-runtime-boundary.md`。
  - **Verify**：`node .github/hooks/eos-doctor.mjs --deep` 不再出现 `D6 BMAD (BLOCKED)` 行。
    未安装运行时时出现 `DEGRADED` 告警是预期内的，没有问题。

## 二、打开"组织合规"轴（约 +2 分）——仅**受监管**项目需要

- [ ] （若受监管）合规边界: 跑 `/eos-compliance` 产出 `docs/compliance-profile.md` **+ `docs/compliance-profile.json`**，并确认组织标准
  - **为什么**：profile-neutral 模板无法替你认证 HIPAA/PCI-DSS 等；一旦声明受监管 regime 且存在 LLM/agent，
    `eos-doctor` 的 **D5（BLOCKER，deny-by-default）** 会要求先记录数据边界（BAA/DPA · 自托管 · 脱敏 · 排除受监管数据）。
    **边界必须写成结构化 JSON**：D5 校验枚举值 + 控制项状态 + owner + 未过期审批，不再靠散文关键词
    （"no redaction is implemented" 这类否定句曾被当成"已记录边界"放行）。模板：
    `docs/eos/examples/compliance-profile.example.json`。
  - **须组织决策**（模板不代做，`【需组织标准】`）：批准的密钥库、CI runner 标准、模型 pin/注册策略、
    制品完整性（SBOM / 签名 / SLSA）。（详见附录 D.4）
  - **验证**：`docs/compliance-profile.md` 首行 `**Regulatory regime:**` 已如实填写；
    `docs/compliance-profile.json` 通过校验（`thirdPartyModelPolicy` + `implemented` 的控制项 +
    `approval.reviewBy` 未过期）；`eos-doctor` 无 D5 ERROR。
  - **不受监管**？→ 用豁免语法记为：`- [~] 合规档案 · 原因：本项目不处理受监管数据（无 PHI/PAN）`。

---

## 三、拿不回的分数（结构性上限 · 记录在此以示诚实）

这些**不是**你能靠动作拿回的，它们是模板在 profile-neutral / local-first 前提下的固有上限，审计已如实披露：

- **hooks 是 Preview · 逐机器 · 自身出错时放行 · CI 不调用**——本地护栏是"减速带"非权威；权威已正确重定位到
  CI 硬门 + 人工评审（见附录 D.4）。自 eos-2.0.1 起，读不懂的输入会按纯文本套用全部规则检查，而不再直接放行；
  只有钩子自身出错时才会抬杆。
- **denylist 是有限枚举黑名单**——真正的地板是 `autoApprove:false`（deny-by-default），denylist 仅纵深防御。
- **`bmad-*` 用户级未 pin**——跨机可复现性缺口，reuse-first 的固有成本（见附录 D.4）。

### 小白版：上面这些到底可不可怕？（一句话人话）

先记住结论：**这些不是 bug，是"纯本地 + 零依赖 + 官方还在预览的功能"这个前提的固有代价，而且每一条背后都有更硬的安全网兜着。**

| 你看到的说法 | 人话翻译 | 为什么不可怕 |
|---|---|---|
| hooks 是 Preview · 自身出错时放行 | 门口那条"自动减速带"是测试版；减速带自己坏了时会**抬杆放行**而不是把你锁死（只是读不懂的输入仍会按纯文本检查） | 它只是减速带、不是闸机——真正拦危险的是下面"安全网"的第 1/3/4 条 |
| denylist 有限枚举、不完备 | 保安手里那张"危险命令名单"天然写不全（`shred`、`git clean -fdx` 等没列全） | 真正的地板是**默认任何命令都要你点一次同意**（`autoApprove:false`）；名单只是额外的自动帮手 |
| quality 每次全量 | 每改一次文件就自动跑一次检查、偏慢（已从"含全套测试"瘦身为**只跑快检 `lint`+`typecheck`**） | 它**只提示、永不打断你**（恒 exit 0）；完整测试交给云端 CI 权威跑，正确性不受影响 |
| `bmad-*` 未 pin | 你机器上装的 bmad 技能没锁版本，换台电脑可能版本不同 | 影响"跨机完全一致"，不影响单机正确运行；团队可在 `docs/` 里统一版本号 |

**真正拦住危险的"安全网"（这才是你该记住的）：**

1. **默认人工审批**（`chat.tools.global.autoApprove:false`）——危险操作执行前会先弹出来问你一次。
2. **CI 三道硬门**（`validate-config` / `eos-doctor` / `secret-scan`）——提交到 GitHub 后在云端强制跑，本地绕不过。
3. **分支保护**（第一节 `/eos-init` 帮你开的那个）——让 CI 门从"绿灯建议"变成"不过就不许合并"。
4. **人工代码评审**（CODEOWNERS）——治理文件的改动必须有人签字。

> 记住这一句就够：**本地这几条是"减速带"，云端那四道才是"闸机"。** EOS 没有假装减速带是闸机——把"做不到的"如实写出来，正是它的设计诚实（也是审计给"诚实/披露层"打满分的原因）。

> 一句话：**第一、二节做完，你就拿回了模板允许你拿回的全部分数**；第三节的上限取决于 local-first 架构本身，
> 不因为哪个开发者"忘了做"而失分——它从设计上就被如实标注为"做不到"。
