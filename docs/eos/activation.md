# EOS Post-instantiation Hardening · Activation Ledger

> **What this is**: after you instantiate a real repo from the template, a few "one-time" things
> **only your org/GitHub account can do** — the template can't do them for you (`【Needs org/GitHub setup】`).
> Once they're done, EOS's 3 CI hard gates change from **"contractually present"** to
> **"merge-blocking technical authority"** — which is exactly **the part you CAN win back** of the
> "9 points you can't get back" from the third-party audit.
>
> **How to use it**:
> - Want a guided, step-by-step run → run **`/eos-init`** in Copilot Chat (it changes what it can for you,
>   and prints the exact steps for what it can't).
> - Want the full rationale and steps → see **Appendix D** of `docs/eos/user-manual.md`.
> - The only maintainer? Branch protection and Code Owners review need someone else who can merge: on a private
>   Free repository waive them with a reason (`- [~] … · Reason: …`). The rest of EOS's "second person" steps have a
>   solo path — declare it with `eos init <pack> --solo --write` (Appendix D.1, ADR-023); `/eos-init` lists which steps
>   need whom before it starts.
> - This file is a **checkable progress ledger**: every run of `eos-doctor` reads it and advisory-reminds you
>   how many items remain; **`/eos-release-gate` (G8)** re-checks it before you ship — **this is the defense against
>   "systematic forgetting".**
>
> **Checkbox syntax** (`eos-doctor` parses this — do not change the line-start format):
> - `- [ ]` not done (pending; will be reminded continuously)
> - `- [x]` done
> - `- [~]` intentionally waived — **you must add the reason on the same line**, e.g.:
>   `- [~] Branch protection · Reason: personal spike repo, one-off`
>
> **The template itself**: the items below are **deliberately left unchecked in the clean template** (honest
> self-report: the template genuinely isn't hardened yet, and cannot open server-side protection for itself).
> After you instantiate from it, check off or waive each item according to your real decisions.

---

## 1. Win back the "enforcement authority" axis (~+4 points) — every real repo should do this

- [ ] Agent account: the agent works as its own GitHub account, without admin rights or the `workflow` scope, and no tool it can use holds yours
  - **Why**: an agent working with *your* credentials can do whatever you can — merge, change the rules, push
    a release tag. The rules below hold it only when it is someone else. (ADR-025, ADR-026; the audit of 2026-10-31.)
  - **Steps**: once per computer — Appendix D.5 (create the account and a token with `repo` and `read:org`, never
    `workflow`; sign `gh` in as the agent and only the agent; turn off the other places that hand out your
    GitHub access — VS Code's git sign-in, a GitHub MCP server with write access, a stored password, an SSH key).
    The agent may run as you; a separate computer user is optional (ADR-026).
  - **Verify**: `gh auth status` names the agent's account only; `node .github/eos/harden-github.mjs --check --bot <agent-login>` shows ✓ agent account and ✓ on every line under *this computer*.

- [ ] Branch protection: default branch requires a PR + the required check `verify` + Code Owner review
  - **Why**: without it, CI is only a "green-light suggestion" — anyone with write access (or an agent granted
    `editFiles`) can merge without review. This is the root cause the audit judged "contractual rather than
    technical authority", and the single biggest point loss.
  - **Steps** (eos-2.8.0): one command, run by you in your own terminal —
    `node .github/eos/harden-github.mjs --bot <agent-login> --apply`. It also protects the release tags and
    sets up the `release` environment. Prefer to click? GitHub repo → Settings → Rules → Rulesets → New branch ruleset; target the default branch, set
    **Enforcement status: `Active`** (a new ruleset defaults to *Disabled*, and a Disabled ruleset enforces
    nothing no matter what else you tick), then enable *Require a pull request before merging* + *Require
    status checks to pass* → select `verify` (the `eos-ci.yml` job) + *Require review from Code Owners*.
    (See Appendix D.1)
  - **Plan limits**: on GitHub Free, a **private** repo does not enforce rulesets at all ("won't be enforced …
    until you upgrade"), and *Require review from Code Owners* is not offered. Make the repo public, upgrade to
    Pro/Team, or waive this line with exactly that reason.
  - **Verify**: `node .github/eos/harden-github.mjs --check` — read-only; it prints HARDENED or what is missing,
    and reads rulesets and classic protection alike. By hand: `gh api repos/<owner>/<repo>/rules/branches/main` — a non-empty array means **Active** rules
    apply; `[]` means nothing is enforced (usually a ruleset left *Disabled*). Using classic protection instead?
    Then `gh api repos/<owner>/<repo>/branches/main/protection` returning 200. The legacy endpoint returns 404
    for a ruleset, so do not read that as "not protected". **A tick here is what a person claims; the check is
    what GitHub says.**

- [ ] CODEOWNERS: replace every `@niaodian` in `.github/CODEOWNERS` with your team handle
  - **Why**: combined with "Require review from Code Owners" above, this stops anyone (including an agent) from
    **changing governance files without review** (instructions / agents / hooks / workflows / skills and
    `docs/eos/`). (Audit E1/H5)
  - **Steps**: edit `.github/CODEOWNERS`, `@niaodian` → e.g. `@your-org/platform-team` (prefer a team over an
    individual, to avoid a single person's leave blocking review). (See Appendix D.2)
  - **Verify**: `grep -n '@niaodian' .github/CODEOWNERS` should print nothing.

- [ ] Approval baseline: `node .github/eos/eos.mjs init --write` (creates `.vscode/settings.json` from the committed example; `eos-doctor` checks its values)
  - **Why**: pins the safe auto-approval baseline to this machine — `chat.tools.global.autoApprove:false`
    (no /yolo) + a terminal dangerous-command denylist (defense-in-depth with `deny-dangerous.js`).
  - **Steps**: run the `cp` above (the active file is git-ignored, so it won't flow back to the template).
    (See Appendix D.3)
  - **Verify**: `.vscode/settings.json` exists and `chat.tools.global.autoApprove` is `false`.

- [ ] Project facts: fill in `.github/instructions/00-workspace.instructions.md` (tech stack / directory layout / conventions)
  - **Why**: this is the anchor for global always-on context; fill it accurately and every step of the Agent's
    output is steadier, with less rework.
  - **Steps**: replace the placeholder content with your project's real stack and layout. (See §3.3)
  - **Verify**: the file no longer contains placeholders like `TODO` / `<replace`.

- [ ] Project declaration: change `.eos/project.json` from `config-only` to your real project (`projectType` / `stacks` / `commands.test`)
  - **Why**: this is the **only entry point of the product-quality gate**. CI will not guess how to test your
    repo — no declaration means fail closed. Historical defect: CI ran tests only when a `package.json` existed,
    so a Python/Go/Java/Rust/.NET project's **failing tests were never executed** and "EOS config green" was
    misread as "product tests green". An LLM/Agentic product must also add `"productParadigms": ["agentic"]`
    plus `commands.eval` — **that declaration, not SDK sniffing, is the authoritative G-EVAL switch**
    (a self-hosted or self-wrapped gateway leaves no fingerprint to detect).
  - **Steps**: copy your stack's block from `docs/eos/stack-presets.md` § `.eos/project.json`; for a non-Node
    stack remember to add the matching toolchain setup step in `.github/workflows/eos-ci.yml`.
  - **Verify**: `node .github/hooks/project-gate.mjs` is PASS **and actually ran** your lint/typecheck/test;
    `node .github/hooks/validate-config.mjs` shows no S12 ERROR. **Never edit the declaration to turn a red gate green.**

- [ ] (Optional — only if you want project-level BMAD customization) Install the BMAD project runtime
  - **Why**: EOS delegates *authoring* to BMAD skills. Each one resolves its customization through a
    **project-local** `_bmad/` runtime that EOS deliberately does not ship or download. Without it the
    skills **still work** — every one documents a fallback to its own `customize.toml`, and "any missing
    file is skipped" — so what you lose is project-level customization: `_bmad/custom/*.toml` team and
    personal overrides, the module config, and session memory. `eos-doctor --deep` reports that as
    **DEGRADED (a warning, exit 0)**, not as a blocker, because a working-but-uncustomized setup is not
    broken. What IS an error is a skill that cannot activate at all, or a mapping to a skill that is
    deprecated upstream. **EOS itself never needs any of this**: no gate, evaluator, transition or
    routing decision calls a skill, and `eos next` names the action, the gate and the done-when either way.
  - **Steps**: nothing, if you are happy with defaults — tick this `[~] waived — defaults are fine`.
    Otherwise install the BMAD project runtime with **its own** installer (EOS will not guess the command
    and will never pipe a remote script into a shell). Rationale: `docs/adr/003-bmad-runtime-boundary.md`.
  - **Verify**: `node .github/hooks/eos-doctor.mjs --deep` shows no `D6 BMAD (BLOCKED)` line. A
    `DEGRADED` warning is expected and fine when you have not installed the runtime.

## 2. Open the "org-compliance" axis (~+2 points) — only **regulated** projects need this

- [ ] (If regulated) Compliance boundary: run `/eos-compliance` to produce `docs/compliance-profile.md` **+ `docs/compliance-profile.json`**, and confirm org standards
  - **Why**: a profile-neutral template can't certify HIPAA/PCI-DSS etc. for you; once you declare a regulated
    regime AND an LLM/agent is present, `eos-doctor`'s **D5 (BLOCKER, deny-by-default)** requires you to first
    record the data boundary (BAA/DPA · self-host · redaction · excluding regulated data).
    **The boundary must be written as structured JSON**: D5 validates enumerated values + control status +
    owner + a non-expired approval, no longer prose keywords (a negation like "no redaction is implemented"
    used to READ AS "boundary recorded" and passed). Template: `docs/eos/examples/compliance-profile.example.json`.
  - **Requires org decisions** (the template won't make them, `【Needs org standard】`): approved secret store,
    CI runner standard, model pin/registry policy, artifact integrity (SBOM / signing / SLSA). (See Appendix D.4)
  - **Verify**: `docs/compliance-profile.md`'s first line `**Regulatory regime:**` is filled in truthfully;
    `docs/compliance-profile.json` validates (`thirdPartyModelPolicy` + an `implemented` control +
    `approval.reviewBy` not in the past); `eos-doctor` shows no D5 ERROR.
  - **Not regulated**? → record it with the waiver syntax:
    `- [~] Compliance profile · Reason: this project handles no regulated data (no PHI/PAN)`.

---

## 3. Points you can't get back (structural ceiling · recorded here for honesty)

These are **not** recoverable by any action you take; they are the template's inherent ceiling under a
profile-neutral / local-first premise, and the audit disclosed them faithfully:

- **Hooks are Preview · per-machine · fail-open on an internal error · not invoked by CI** — local guardrails are a
  "speed bump", not authority; authority is correctly relocated to the CI hard gates + human review
  (see Appendix D.4). Since eos-2.0.1 a payload the hook cannot parse is checked as plain text with every
  rule instead of being let through; only a failure of the hook itself still opens the barrier.
- **The denylist is a finite enumerated blacklist** — the real floor is `autoApprove:false` (deny-by-default);
  the denylist is only defense-in-depth.
- **`bmad-*` user-level, not pinned** — a cross-machine reproducibility gap, the inherent cost of reuse-first
  (see Appendix D.4).

### Beginner version: are these things actually scary? (one-liner, in plain words)

First, the conclusion: **these aren't bugs — they're the inherent cost of the "pure-local + zero-dependency +
still-in-preview official features" premise, and each one has a harder safety net behind it.**

| What you see | Plain-words translation | Why it isn't scary |
|---|---|---|
| Hooks are Preview · fail-open on an internal error | That "automatic speed bump" at the door is beta; if the speed bump itself breaks, it **lifts the barrier and lets you through** rather than locking you out (input it merely can't parse is still checked as plain text) | It's only a speed bump, not a turnstile — what actually stops danger is items 1/3/4 of the "safety net" below |
| Denylist is finite / incomplete | The guard's "dangerous-command list" is inherently incomplete (`shred`, `git clean -fdx`, etc. aren't all listed) | The real floor is that **by default every command needs one click of your approval** (`autoApprove:false`); the list is just an extra automatic helper |
| quality runs in full every time | Every file edit auto-runs a check, a bit slow (already slimmed from "full test suite" to **just the fast checks `lint`+`typecheck`**) | It **only advises, never interrupts you** (always exit 0); the full test suite is run by the cloud CI authority, so correctness is unaffected |
| `bmad-*` not pinned | The bmad skills installed on your machine aren't version-locked; another computer may have different versions | Affects "cross-machine identical", not single-machine correct operation; a team can standardize the version in `docs/` |

**The real "safety net" that stops danger (this is what you should remember):**

1. **Default human approval** (`chat.tools.global.autoApprove:false`) — dangerous operations pop up and ask you once before executing.
2. **CI's 3 hard gates** (`validate-config` / `eos-doctor` / `secret-scan`) — run enforced in the cloud after you push to GitHub; can't be bypassed locally.
3. **Branch protection** (the one `/eos-init` helps you open in section 1) — turns the CI gates from "green-light suggestion" into "no merge unless it passes".
4. **Human code review** (CODEOWNERS) — changes to governance files must be signed off by a person.

> Remember just this: **the local items here are "speed bumps"; the four cloud ones are the "turnstiles".** EOS
> doesn't pretend the speed bump is a turnstile — writing down "what it can't do" honestly is exactly its design
> integrity (and why the audit gave full marks on the honesty/disclosure layer).

> In one line: **finish sections 1 and 2 and you've won back every point the template lets you win back**; the
> ceiling in section 3 depends on the local-first architecture itself, and isn't lost because some developer
> "forgot to do it" — it's honestly labeled "can't do" by design.
