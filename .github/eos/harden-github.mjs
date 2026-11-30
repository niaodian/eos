#!/usr/bin/env node
// EOS GitHub hardening — the one command a person runs, once per repository, so the gates hold
// against an agent (manual Appendix D, ADR-025, ADR-026).
//
// NOT PART OF EOS'S ENGINE. EOS Core and its adapters stay read-only against GitHub (ADR-005 D5):
// nothing in .github/eos/lib, commands or adapters, no MCP tool and no skill runs this file, and the
// guardrail refuses an agent that tries `--apply`. It exists because the alternative — a person
// clicking through a dozen settings in every repository — demonstrably fails: the audit found EOS's
// own repository requiring no approval at all. A person reads the plan, confirms, and the changes are
// made with THEIR credentials; anyone, an agent included, can then verify the result read-only.
//
//   node .github/eos/harden-github.mjs [--bot <login>]            what is in place, what --apply would change (read-only)
//   node .github/eos/harden-github.mjs --bot <login> --apply      make the changes, after you confirm
//   node .github/eos/harden-github.mjs --check [--bot <login>]    verify, read-only: exit 0 hardened, 1 not, 3 cannot tell
//
// What it sets up:
//   1. the default branch: a ruleset requiring a pull request, one approval from a Code Owner, the
//      latest push approved by someone else, and the `verify` check. Administrators may merge a pull
//      request around it (recorded in the audit log) but never push directly.
//   2. release tags (v*, eos-*): only administrators create, move or delete them — a tag starts the
//      release workflow.
//   3. environment "release": a person approves every release job before it can attest or publish.
//   4. the agent's account (--bot): a collaborator with write access, never an administrator. When
//      the GitHub CLI here is signed in as that account, its invitation is accepted for it.
//
// ONE COMPUTER USER (ADR-026). The agent usually runs as the person — GitHub Copilot is signed in
// there — so whatever that computer user can reach, the agent can. Two consequences:
//   - --apply never needs the owner's token to live on the computer. When the CLI is signed in as the
//     agent's account, --apply signs the owner in through the browser into a throwaway configuration
//     folder, makes the changes and deletes the folder (ownerSession).
//   - --check also looks at this computer (inspectComputer): which account the GitHub CLI acts as,
//     whether another account is still signed in, whether VS Code or a GitHub MCP server hands out the
//     person's GitHub access, whether git can find their stored password or SSH key.
// This program reads no secret: it lists account names, setting values and public keys only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { homedir, platform as osPlatform, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { evaluateBranchProtection, classifyGh, getJson } from './adapters/github-governance.mjs';

export const MAIN_RULESET = 'eos-main-protection';
export const TAG_RULESET = 'eos-release-tags';
export const RELEASE_ENVIRONMENT = 'release';
export const TAG_PATTERNS = ['v*', 'eos-*'];
/** The built-in "Repository admin" role, as GitHub's own provisioning scripts write it. */
const ADMIN_ROLE = 5;
/** GitHub Actions' app id, used when /apps/github-actions cannot be read. */
const GITHUB_ACTIONS_APP = 15368;
const TIMEOUT_MS = 20000;
/** A browser sign-in waits for a person; it still must not hang forever. */
const SIGN_IN_TIMEOUT_MS = 10 * 60 * 1000;
const CLI = 'node .github/eos/harden-github.mjs';
/** Variables that make gh ignore its configuration folder. A one-run sign-in clears them. */
const TOKEN_VARIABLES = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN'];

function childEnv(extra) {
  if (!extra) return process.env;
  const env = { ...process.env };
  if (extra.GH_CONFIG_DIR) for (const name of TOKEN_VARIABLES) delete env[name];
  return { ...env, ...extra };
}

/** Run `gh` (or `bin`); `input` is sent on stdin as the request body, `env` adds to the environment. */
export function ghRunner(root, args, timeoutMs, input, { bin = 'gh', env = null } = {}) {
  const r = spawnSync(bin, args, { cwd: root, encoding: 'utf8', timeout: timeoutMs, input, env: childEnv(env) });
  if (r.error) {
    return { ok: false, why: r.error.code === 'ENOENT' ? 'the GitHub CLI (`gh`) is not installed' : r.error.message, transient: r.error.code === 'ETIMEDOUT' };
  }
  return classifyGh(r.status, (r.stdout || '') + (r.stderr || ''), r.stdout || '');
}

/** Run `gh` with the terminal attached, for a step a person completes. True when it succeeded. */
export function ghInteractive(args, env, { bin = 'gh', timeoutMs = SIGN_IN_TIMEOUT_MS } = {}) {
  const r = spawnSync(bin, args, { stdio: 'inherit', env: childEnv(env), timeout: timeoutMs });
  return !r.error && r.status === 0;
}

/** Run a local command for its text; never throws. */
export function execText(cmd, args, { timeoutMs = TIMEOUT_MS } = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs });
  return { code: r.error ? null : r.status, out: `${r.stdout || ''}${r.stderr || ''}` };
}

/**
 * Sign the repository's owner in for ONE --apply run (ADR-026). On a computer where the agent works as
 * the person, an owner's token kept in gh's store is the agent's too — `gh auth token --user` hands it
 * out. So the owner signs in through the browser into a throwaway configuration folder, in plain text
 * there and nowhere else (`--insecure-storage` leaves the keychain alone), and close() deletes the
 * folder. `--git-protocol ssh --skip-ssh-key` keep the sign-in from touching the person's git
 * configuration or uploading a key; this run only talks to the API.
 */
export function ownerSession({ interactive = ghInteractive, tmp = tmpdir(), bin = 'gh' } = {}) {
  const dir = mkdtempSync(join(tmp, 'eos-owner-'));
  const env = { GH_CONFIG_DIR: dir };
  const ok = interactive(['auth', 'login', '--hostname', 'github.com', '--web', '--git-protocol', 'ssh', '--skip-ssh-key', '--insecure-storage'], env, { bin });
  return {
    ok,
    dir,
    run: (root, args, timeoutMs, input) => ghRunner(root, args, timeoutMs, input, { bin, env }),
    close: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** Ask a yes/no question on a terminal. Anything but "y"/"yes" is a no. */
export function askYesNo(question, { input = process.stdin, output = process.stdout } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input, output });
    rl.question(question, (answer) => { rl.close(); resolve(/^y(es)?$/i.test(String(answer).trim())); });
  });
}

/** The two rulesets, exactly as they are sent. */
export function rulesetBodies({ checkName = 'verify', actionsAppId = GITHUB_ACTIONS_APP } = {}) {
  return {
    main: {
      name: MAIN_RULESET,
      target: 'branch',
      enforcement: 'active',
      bypass_actors: [{ actor_id: ADMIN_ROLE, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' }],
      conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
      rules: [
        { type: 'deletion' },
        { type: 'non_fast_forward' },
        {
          type: 'pull_request',
          parameters: {
            required_approving_review_count: 1,
            dismiss_stale_reviews_on_push: true,
            require_code_owner_review: true,
            require_last_push_approval: true,
            required_review_thread_resolution: false,
          },
        },
        {
          type: 'required_status_checks',
          parameters: { strict_required_status_checks_policy: true, required_status_checks: [{ context: checkName, integration_id: actionsAppId }] },
        },
      ],
    },
    tags: {
      name: TAG_RULESET,
      target: 'tag',
      enforcement: 'active',
      bypass_actors: [{ actor_id: ADMIN_ROLE, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
      conditions: { ref_name: { include: TAG_PATTERNS.map((p) => `refs/tags/${p}`), exclude: [] } },
      rules: [{ type: 'creation' }, { type: 'update' }, { type: 'deletion' }],
    },
  };
}

/** Who approves release jobs: the person running --apply. */
export const environmentBody = (reviewerId) => ({
  reviewers: [{ type: 'User', id: reviewerId }],
  prevent_self_review: false,
  deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
});

/** Everything the assessment needs, read with GETs only. */
export function readState(run, root, { bot = null, checkName = 'verify' } = {}) {
  const get = (path) => getJson(run, root, path, TIMEOUT_MS);
  const repo = get('repos/{owner}/{repo}');
  if (!repo.ok) return { ok: false, why: repo.notFound ? 'this repository was not found on GitHub' : repo.why };
  const slug = repo.json.full_name;
  const base = `repos/${slug}`;
  const branch = repo.json.default_branch || 'main';
  const user = get('user');
  const rules = get(`${base}/rules/branches/${encodeURIComponent(branch)}`);
  const classic = get(`${base}/branches/${encodeURIComponent(branch)}/protection`);
  const list = get(`${base}/rulesets`);
  const rulesets = (list.ok && Array.isArray(list.json) ? list.json : []).map((rs) => {
    const detail = get(`${base}/rulesets/${rs.id}`);
    return detail.ok ? detail.json : rs;
  });
  const env = get(`${base}/environments/${RELEASE_ENVIRONMENT}`);
  const policies = env.ok ? get(`${base}/environments/${RELEASE_ENVIRONMENT}/deployment-branch-policies`) : null;
  const app = get('apps/github-actions');
  let agent = null;
  if (bot) {
    const perm = get(`${base}/collaborators/${encodeURIComponent(bot)}/permission`);
    const permission = perm.ok ? perm.json.permission : null;
    const invites = ['write', 'admin', 'maintain'].includes(permission) ? null : get(`${base}/invitations`);
    agent = {
      login: bot,
      permission,
      invited: !!(invites?.ok && Array.isArray(invites.json) && invites.json.some((i) => String(i.invitee?.login || '').toLowerCase() === bot.toLowerCase())),
    };
  }
  return {
    ok: true,
    slug,
    base,
    branch,
    visibility: repo.json.visibility || (repo.json.private ? 'private' : 'public'),
    owner: { login: repo.json.owner?.login || slug.split('/')[0], type: repo.json.owner?.type || null },
    viewer: { login: user.ok ? user.json.login : null, id: user.ok ? user.json.id : null, admin: !!repo.json.permissions?.admin },
    rules: rules.ok && Array.isArray(rules.json) ? rules.json : [],
    rulesUnreadable: !rules.ok,
    classic: classic.ok ? classic.json : null,
    classicHidden: !!classic.forbidden,
    rulesets,
    environment: env.ok ? env.json : null,
    environmentPolicies: policies?.ok ? (policies.json.branch_policies || []) : [],
    actionsAppId: app.ok && Number.isInteger(app.json.id) ? app.json.id : GITHUB_ACTIONS_APP,
    agent,
    checkName,
  };
}

/**
 * Does an active tag ruleset stop everyone but administrators from creating, moving or deleting
 * release tags? An account that is not an administrator is not shown the bypass list; for it, the
 * question is whether IT can bypass (`current_user_can_bypass`).
 */
function protectsReleaseTags(rs) {
  if (rs?.target !== 'tag' || rs.enforcement !== 'active') return false;
  const include = rs.conditions?.ref_name?.include || [];
  const covers = (p) => include.includes('~ALL') || include.includes(`refs/tags/${p}`) || include.includes(p);
  const types = new Set((rs.rules || []).map((r) => r.type));
  const others = Array.isArray(rs.bypass_actors)
    ? rs.bypass_actors.some((a) => !(a.actor_type === 'RepositoryRole' && a.actor_id === ADMIN_ROLE))
    : rs.current_user_can_bypass !== 'never';
  return TAG_PATTERNS.every(covers) && ['creation', 'update', 'deletion'].every((t) => types.has(t)) && !others;
}

/**
 * What is in place, and what --apply would do about what is not.
 * @returns {{id:string, title:string, ok:boolean, unknown?:boolean, detail:string, fix:object|null}[]}
 */
export function assess(state) {
  const bodies = rulesetBodies({ checkName: state.checkName, actionsAppId: state.actionsAppId });
  const items = [];

  const applying = new Set(state.rules.map((r) => r.ruleset_id));
  const verdict = evaluateBranchProtection({
    rules: state.rules,
    classic: state.classic,
    classicHidden: state.classicHidden,
    rulesets: state.rulesets.filter((rs) => applying.has(rs.id)),
    requiredChecks: [state.checkName],
    requireCodeOwnerReview: true,
    minApprovals: 1,
    requireLastPushApproval: true,
  });
  // The agent's own account is not shown who else may bypass the rules. What it can establish is
  // that the rules apply and that IT cannot get around them — the property an agent's check is for.
  const ownView = verdict.status === 'UNVERIFIED' && !verdict.problems.length && verdict.bypass.hidden
    && verdict.bypass.currentUser === 'never' && !state.viewer.admin && !state.rulesUnreadable;
  items.push({
    id: 'main-branch',
    title: `${state.branch} branch`,
    ok: (verdict.status === 'PASS' || ownView) && !state.rulesUnreadable,
    unknown: (verdict.status === 'UNVERIFIED' && !ownView) || state.rulesUnreadable,
    detail: verdict.status === 'PASS'
      ? `a pull request, a Code Owner's approval, approval of the latest push and the ${state.checkName} check are required, and nobody can push around them`
      : ownView
        ? `a pull request, a Code Owner's approval, approval of the latest push and the ${state.checkName} check are required, and ${state.viewer.login} cannot get around them (only an administrator sees who else can)`
        : [...verdict.problems, ...verdict.notes].join('; '),
    fix: { kind: 'ruleset', body: bodies.main, summary: `ruleset "${MAIN_RULESET}": a pull request, 1 approval from a Code Owner, the latest push approved by someone else, the ${state.checkName} check — administrators may merge a pull request around it, never push directly` },
  });

  const tagsOk = state.rulesets.some(protectsReleaseTags);
  items.push({
    id: 'release-tags',
    title: 'release tags',
    ok: tagsOk,
    detail: tagsOk
      ? `only administrators create, move or delete ${TAG_PATTERNS.join(', ')} tags`
      : `anyone who can push can create ${TAG_PATTERNS.join(', ')} tags, and a tag starts the release workflow`,
    fix: { kind: 'ruleset', body: bodies.tags, summary: `ruleset "${TAG_RULESET}": only administrators create, move or delete ${TAG_PATTERNS.join(', ')} tags` },
  });

  const reviewers = (state.environment?.protection_rules || [])
    .filter((r) => r.type === 'required_reviewers')
    .flatMap((r) => r.reviewers || [])
    .map((r) => r.reviewer?.login || r.reviewer?.name || r.reviewer?.slug || r.type);
  const have = new Set(state.environmentPolicies.filter((p) => p.type === 'tag').map((p) => p.name));
  const patterns = TAG_PATTERNS.filter((p) => !have.has(p));
  items.push({
    id: 'release-environment',
    title: 'release approval',
    ok: reviewers.length > 0,
    detail: reviewers.length
      ? `environment "${RELEASE_ENVIRONMENT}": ${reviewers.join(', ')} approve(s) every release job`
      : state.environment ? `environment "${RELEASE_ENVIRONMENT}" exists, but nobody has to approve a release job` : `environment "${RELEASE_ENVIRONMENT}" does not exist, so release jobs run without anyone approving them`,
    fix: state.viewer.id
      ? { kind: 'environment', body: environmentBody(state.viewer.id), patterns, summary: `environment "${RELEASE_ENVIRONMENT}": ${state.viewer.login} approves every release job; only ${TAG_PATTERNS.join(', ')} tags may use it` }
      : null,
  });

  if (state.agent) {
    const { login, permission, invited } = state.agent;
    const tooMuch = permission === 'admin' || permission === 'maintain';
    items.push({
      id: 'agent-identity',
      title: 'agent account',
      ok: permission === 'write',
      pending: !tooMuch && permission !== 'write' && invited,
      detail: tooMuch
        ? `${login} has ${permission} rights — an agent's account must have write access only (change it under Settings → Collaborators)`
        : permission === 'write'
          ? `${login} can push branches and open pull requests, and nothing more`
          : invited ? `${login} is invited — sign in as ${login} and accept it: https://github.com/${state.slug}/invitations` : `${login} is not a collaborator`,
      fix: tooMuch || permission === 'write' || invited ? null : { kind: 'invite', summary: `invite ${login} as a collaborator (write access, never admin)` },
    });
  }
  return items;
}

/** Make the changes the assessment proposed. Only what is missing is touched; rulesets are updated in place. */
export function applyFixes(run, root, state, items) {
  const send = (method, path, body) => run(root, ['api', '--method', method, path, '--input', '-'], TIMEOUT_MS, JSON.stringify(body));
  const results = [];
  for (const item of items) {
    if (item.ok || !item.fix) continue;
    let r;
    if (item.fix.kind === 'ruleset') {
      const existing = state.rulesets.find((rs) => rs.name === item.fix.body.name);
      r = existing ? send('PUT', `${state.base}/rulesets/${existing.id}`, item.fix.body) : send('POST', `${state.base}/rulesets`, item.fix.body);
    } else if (item.fix.kind === 'environment') {
      r = send('PUT', `${state.base}/environments/${RELEASE_ENVIRONMENT}`, item.fix.body);
      for (const name of item.fix.patterns) {
        if (!r.ok) break;
        r = send('POST', `${state.base}/environments/${RELEASE_ENVIRONMENT}/deployment-branch-policies`, { name, type: 'tag' });
      }
    } else {
      r = send('PUT', `${state.base}/collaborators/${encodeURIComponent(state.agent.login)}`, {});
    }
    results.push({ id: item.id, ok: !!r.ok, why: r.ok ? null : r.why });
  }
  return results;
}

/** Accept the agent's invitation to `slug` — with the agent's own credentials, when the CLI is signed in as it. */
export function acceptInvitation(run, root, slug) {
  const list = getJson(run, root, 'user/repository_invitations', TIMEOUT_MS);
  const invite = list.ok && Array.isArray(list.json)
    ? list.json.find((i) => String(i.repository?.full_name || '').toLowerCase() === String(slug).toLowerCase())
    : null;
  if (!invite) return { ok: false, why: list.ok ? 'no invitation to this repository' : list.why };
  const r = run(root, ['api', '--method', 'PATCH', `user/repository_invitations/${invite.id}`], TIMEOUT_MS);
  return { ok: !!r.ok, why: r.ok ? null : r.why };
}

/** JSON with comments and trailing commas, the way VS Code writes its settings. Throws on anything else. */
export function parseJsonc(text) {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"') {
      const start = i;
      for (i += 1; i < text.length && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
      out += text.slice(start, i + 1);
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i += 1;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2);
      if (i === -1) break;
      i += 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1') || '{}');
}

/** The VS Code user folders on this computer that exist. */
function vscodeUserDirs(home, os) {
  const base = os === 'darwin' ? join(home, 'Library', 'Application Support') : os === 'win32' ? join(home, 'AppData', 'Roaming') : join(home, '.config');
  return ['Code', 'Code - Insiders'].map((name) => ({ name, dir: join(base, name, 'User') })).filter((d) => existsSync(d.dir));
}

/** A JSONC file as an object: {} when it does not exist, null when it cannot be read. */
function readJsonc(path) {
  if (!existsSync(path)) return {};
  try { return parseJsonc(readFileSync(path, 'utf8')); } catch { return null; }
}

const FALSE_HEADER = /^\s*(?:|false|f|no|n|0|off)\s*$/i;
/** MCP servers that act on GitHub as the signed-in person and may write: the remote server without /readonly, or a local one without --read-only. */
function writableGitHubServers(config) {
  const servers = config?.servers || config?.mcpServers || config?.mcp?.servers || {};
  return Object.entries(servers).filter(([, s]) => {
    if (!s || typeof s !== 'object') return false;
    if (typeof s.url === 'string' && /api\.githubcopilot\.com\/mcp/i.test(s.url)) {
      const header = Object.entries(s.headers || {}).find(([k]) => /^x-mcp-readonly$/i.test(k));
      return !/\/readonly\/?$/i.test(s.url) && !(header && !FALSE_HEADER.test(String(header[1])));
    }
    const command = [s.command, ...(Array.isArray(s.args) ? s.args : [])].join(' ');
    if (!/github-mcp-server|server-github/i.test(command)) return false;
    return !/(?:^|\s)--read-only(?:\s|=true|$)/.test(command) && FALSE_HEADER.test(String(s.env?.GITHUB_READ_ONLY ?? ''));
  }).map(([name]) => name);
}

/** The GitHub accounts `gh auth status` lists for github.com. */
function cliAccounts(text) {
  return [...String(text).matchAll(/github\.com account (\S+)/g)].map((m) => m[1]);
}

const fingerprint = (key) => `SHA256:${createHash('sha256').update(Buffer.from(String(key).trim().split(/\s+/)[1] || '', 'base64')).digest('base64').replace(/=+$/, '')}`;
const sameUser = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

/**
 * What on THIS computer acts as someone on GitHub (ADR-026). The agent runs as the person, so each of
 * these is within its reach. Reads account names, settings and public keys only — never a secret.
 * @returns {{id:string, title:string, ok:boolean, unknown?:boolean, detail:string}[]}
 */
export function inspectComputer(state, { run, root, bot = null, home = homedir(), os = osPlatform(), exec = execText } = {}) {
  const items = [];
  const who = state.viewer.login;

  const accounts = cliAccounts(exec('gh', ['auth', 'status', '--hostname', 'github.com']).out);
  const others = accounts.filter((a) => !sameUser(a, who));
  let cli;
  if (state.viewer.admin) cli = `${who} is an administrator of ${state.slug}, so anything running as you, an agent included, can merge, change these rules and push release tags with it. Sign the CLI in as the agent's account only (manual D.5): gh auth logout --user ${who}`;
  else if (bot && !sameUser(who, bot)) cli = `acts as ${who || 'nobody'}, not ${bot} (manual D.5)`;
  else if (others.length) cli = `${others.join(', ')} ${others.length > 1 ? 'are' : 'is'} also signed in, and gh hands that token to anything running as you: gh auth logout --user ${others[0]}`;
  items.push({ id: 'cli-identity', title: 'GitHub CLI', ok: !cli, detail: cli || `acts as ${who}, which is not an administrator, and no other account is signed in` });

  const editors = vscodeUserDirs(home, os);
  const settings = editors.map((e) => ({ ...e, json: readJsonc(join(e.dir, 'settings.json')) }));
  const unreadable = settings.filter((s) => s.json === null).map((s) => `${s.name}/User/settings.json`);
  if (editors.length) {
    const readable = settings.filter((s) => s.json);
    const gitOk = readable.every((s) => s.json['git.terminalAuthentication'] === false && s.json['github.gitAuthentication'] === false);
    items.push({
      id: 'vscode-git', title: 'VS Code git', ok: gitOk && !unreadable.length, unknown: !!unreadable.length,
      detail: unreadable.length ? `cannot read ${unreadable.join(', ')}`
        : gitOk ? 'VS Code does not sign git in with your GitHub account'
          : 'VS Code answers git\'s sign-in prompts in its terminals with your GitHub account — add "git.terminalAuthentication": false and "github.gitAuthentication": false to your user settings',
    });
    const minimal = readable.every((s) => s.json['github.copilot.advanced.authPermissions'] === 'minimal' || s.json['github.copilot.advanced']?.authPermissions === 'minimal');
    items.push({
      id: 'copilot-scope', title: 'Copilot sign-in', ok: minimal && !unreadable.length, unknown: !!unreadable.length,
      detail: unreadable.length ? `cannot read ${unreadable.join(', ')}`
        : minimal ? 'Copilot does not ask for repo or workflow access to your account ("authPermissions": "minimal")'
          : 'Copilot asks VS Code for repo and workflow access to your GitHub account — add "github.copilot.advanced.authPermissions": "minimal", then sign out of GitHub in VS Code (Accounts menu) and sign in again when Copilot asks',
    });
  }

  const configs = [
    ...settings.filter((s) => s.json).map((s) => ({ label: `${s.name}/User/settings.json`, json: s.json })),
    ...editors.map((e) => ({ label: `${e.name}/User/mcp.json`, json: readJsonc(join(e.dir, 'mcp.json')) })),
    { label: '~/.copilot/mcp-config.json', json: readJsonc(join(home, '.copilot', 'mcp-config.json')) },
  ];
  const writable = configs.flatMap((c) => writableGitHubServers(c.json).map((name) => `"${name}" (${c.label})`));
  items.push({
    id: 'github-mcp', title: 'GitHub MCP', ok: !writable.length,
    detail: writable.length
      ? `${writable.join(', ')} acts on GitHub as you, with write access — remove it, or end its url with /readonly`
      : 'no GitHub MCP server with write access is configured',
  });

  const stored = [];
  if (os === 'darwin') {
    const found = exec('security', ['find-internet-password', '-s', 'github.com']);
    const account = /"acct"<blob>="([^"]*)"/.exec(found.out)?.[1];
    if (found.code === 0 && account && !sameUser(account, bot)) {
      stored.push(`the macOS keychain keeps a GitHub password for ${account}, and git hands it to anything running as you — remove it: printf 'protocol=https\\nhost=github.com\\nusername=${account}\\n\\n' | git credential-osxkeychain erase`);
    }
  }
  const credentialFile = join(home, '.git-credentials');
  if (existsSync(credentialFile)) {
    for (const line of readFileSync(credentialFile, 'utf8').split(/\r?\n/)) {
      const m = /^https?:\/\/([^:@/\s]+)(?::[^@/\s]*)?@github\.com/i.exec(line.trim());
      if (m && !sameUser(decodeURIComponent(m[1]), bot)) stored.push(`~/.git-credentials keeps a GitHub password for ${decodeURIComponent(m[1])} — delete that line`);
    }
  }
  items.push({ id: 'stored-passwords', title: 'stored passwords', ok: !stored.length, detail: stored.length ? stored.join('; ') : 'git finds no other GitHub password on this computer' });

  if (state.owner?.type === 'User') {
    const listed = getJson(run, root, `users/${encodeURIComponent(state.owner.login)}/keys`, TIMEOUT_MS);
    const theirs = new Set(listed.ok && Array.isArray(listed.json) ? listed.json.map((k) => fingerprint(k.key)) : []);
    const sshDir = join(home, '.ssh');
    const local = existsSync(sshDir) ? readdirSync(sshDir).filter((f) => f.endsWith('.pub') && existsSync(join(sshDir, f.slice(0, -4)))) : [];
    const registered = local.map((f) => ({ name: f.slice(0, -4), fp: fingerprint(readFileSync(join(sshDir, f), 'utf8')) })).filter((k) => theirs.has(k.fp));
    items.push({
      id: 'ssh-keys', title: 'SSH keys', ok: listed.ok && !registered.length, unknown: !listed.ok,
      detail: !listed.ok ? `cannot list ${state.owner.login}'s public keys: ${listed.why}`
        : registered.length
          ? registered.map((k) => `~/.ssh/${k.name} is registered to ${state.owner.login} on GitHub, so anything running as you can push as ${state.owner.login} over SSH — delete it at https://github.com/settings/keys (${k.fp}) unless you need it for GitHub`).join('; ')
          : `no key in ~/.ssh is registered to ${state.owner.login}`,
    });
  }
  return items;
}

/** The report a person reads. `computer` is what inspectComputer found; `session` marks a one-run sign-in. */
export function render(state, items, { mode = 'plan', bot = null, computer = [], session = false } = {}) {
  const mark = (i) => (i.ok ? '✓' : i.unknown || i.pending ? '?' : '✗');
  const lines = [`EOS GitHub hardening · ${state.slug} (${state.visibility}, default branch ${state.branch})`];
  lines.push(session
    ? `  reading as: ${state.viewer.login} — an administrator, signed in for this run only; the sign-in is deleted when it ends.`
    : state.viewer.admin
      ? `  reading as: ${state.viewer.login} — an administrator, so --apply can change these settings.`
      : `  reading as: ${state.viewer.login || 'unknown'} — not an administrator. Right for an agent's account; --apply signs the owner in for that one run.`);
  if (state.visibility === 'private') lines.push('  private repository: on GitHub Free, rulesets and environment reviewers are not enforced here (manual D.1).');
  lines.push('');
  for (const i of items) {
    lines.push(`  ${mark(i)} ${i.title.padEnd(17)} ${i.detail}`);
    if (mode !== 'check' && !i.ok && i.fix) lines.push(`    → --apply: ${i.fix.summary}`);
  }
  if (!bot) lines.push('', '  agent account: not checked — pass --bot <login> for the account your agent works as (manual D.5).');
  if (computer.length) {
    lines.push('', '  this computer — the agent runs as you, so it can use whatever is signed in here (manual D.5):');
    for (const i of computer) lines.push(`  ${mark(i)} ${i.title.padEnd(17)} ${i.detail}`);
  }
  const todo = items.filter((i) => !i.ok && i.fix);
  lines.push('');
  if (mode === 'check') {
    const all = [...items, ...computer];
    const failing = all.filter((i) => !i.ok && !i.unknown && !i.pending);
    lines.push(failing.length ? `NOT HARDENED — ${failing.length} item(s) missing` : all.every((i) => i.ok) ? 'HARDENED' : 'CANNOT CONFIRM — see the ? lines');
  } else if (mode === 'plan') {
    lines.push(todo.length
      ? `  ${todo.length} change(s). Make them in YOUR OWN terminal, not in an agent:\n    ${CLI}${bot ? ` --bot ${bot}` : ''} --apply${state.viewer.admin ? '' : '\n  It asks you to sign in as the owner in your browser, for that run only.'}`
      : '  Nothing to change.');
  }
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  const flags = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { flags._.push(a); continue; }
    const key = a.slice(2);
    const next = argv[i + 1];
    if (['bot', 'check-name'].includes(key) && next !== undefined && !next.startsWith('--')) { flags[key] = next; i++; } else flags[key] = true;
  }
  return flags;
}

const USAGE = `EOS GitHub hardening (run it yourself, once per repository — manual Appendix D)

  ${CLI} [--bot <login>]             what is in place, and what --apply would change (read-only)
  ${CLI} --bot <login> --apply       make the changes, after you confirm (--yes skips the question);
                                     signs you in as the owner for that run if the CLI here is the agent's
  ${CLI} --check [--bot <login>]     verify GitHub and this computer, read-only: exit 0 hardened, 1 not, 3 cannot tell
  --check-name <name>   the required CI check (default: verify)   --json   machine-readable output
`;

const failing = (i) => !i.ok && !i.unknown && !i.pending;

/**
 * Exit codes: 0 done/hardened · 1 not hardened or a change failed · 2 not confirmed · 3 cannot read GitHub.
 * `io.session` opens a one-run owner sign-in (ownerSession); `io.inspect` checks this computer
 * (inspectComputer) — both replaceable, so a test never reads the real computer or opens a browser.
 */
export async function main(argv = process.argv.slice(2), io = {}) {
  const {
    run = ghRunner, root = process.cwd(), out = (s) => process.stdout.write(s), confirm = askYesNo,
    interactive = !!process.stdin.isTTY, session: openSession = ownerSession, inspect = inspectComputer,
  } = io;
  const flags = parseArgs(argv);
  if (flags.help || flags._.length) { out(USAGE); return flags.help ? 0 : 3; }
  const bot = typeof flags.bot === 'string' ? flags.bot : null;
  const checkName = typeof flags['check-name'] === 'string' ? flags['check-name'] : 'verify';
  const mode = flags.check ? 'check' : flags.apply ? 'apply' : 'plan';

  const state = readState(run, root, { bot, checkName });
  if (!state.ok) {
    out(`EOS GitHub hardening · cannot read this repository: ${state.why}\n  Run it inside a clone of your GitHub repository, after \`gh auth login\`.\n`);
    return 3;
  }
  const computer = inspect ? inspect(state, { run, root, bot }) : [];
  if (mode !== 'apply') {
    const items = assess(state);
    if (flags.json) {
      const strip = (list) => list.map(({ fix, ...rest }) => ({ ...rest, change: fix?.summary || null }));
      out(`${JSON.stringify({ repository: state.slug, viewer: state.viewer, items: strip(items), computer: strip(computer) }, null, 2)}\n`);
    } else {
      out(render(state, items, { mode, bot, computer }));
    }
    if (mode === 'plan') return 0;
    const all = [...items, ...computer];
    if (all.some(failing)) return 1;
    return all.every((i) => i.ok) ? 0 : 3;
  }

  // --apply. When the CLI here is the agent's account, it first accepts an invitation sent earlier; the
  // owner then signs in for this run only, and only if anything is still missing.
  const asBot = !!bot && sameUser(state.viewer.login, bot);
  let accepted = false;
  let session = null;
  let applyRun = run;
  let current = state;
  let results = [];
  try {
    if (asBot && !state.viewer.admin && acceptInvitation(run, root, state.slug).ok) {
      accepted = true;
      out(`  accepted the invitation as ${bot}\n`);
      current = readState(run, root, { bot, checkName });
      if (!current.ok) { out(`  cannot read this repository: ${current.why}\n`); return 3; }
    }
    if (!current.viewer.admin && !assess(current).every((i) => i.ok)) {
      if (!interactive) {
        out(`  These settings can only be changed by an administrator of the repository, and the GitHub CLI here acts as ${state.viewer.login || 'nobody'}.\n  Run --apply in your own terminal: it asks you to sign in as the owner, for that run only.\n`);
        return 1;
      }
      out(`  The GitHub CLI here acts as ${state.viewer.login || 'nobody'}, which cannot change these settings.\n  --apply can sign you in as the repository's owner for this one run: your browser asks you to\n  confirm, and the sign-in is deleted when the run ends, so your token never stays where an agent works.\n`);
      if (!(await confirm('  Sign in as the owner for this run? [y/N] '))) { out('  Nothing was changed.\n'); return 2; }
      session = openSession();
      if (!session.ok) { out('  The sign-in did not finish. Nothing was changed.\n'); return 1; }
      applyRun = session.run;
      current = readState(applyRun, root, { bot, checkName });
      if (!current.ok) { out(`  cannot read this repository as the owner: ${current.why}\n`); return 3; }
      if (!current.viewer.admin) { out(`  ${current.viewer.login || 'That account'} is not an administrator of ${state.slug} either. Nothing was changed.\n`); return 1; }
    }
    const items = assess(current);
    out(render(current, items, { mode, bot, session: !!session }));
    const todo = items.filter((i) => !i.ok && i.fix);
    if (todo.length) {
      if (!flags.yes) {
        if (!interactive) { out('  --apply asks before it changes anything. Run it in your own terminal, or pass --yes.\n'); return 2; }
        if (!(await confirm(`  Apply these ${todo.length} change(s) to ${current.slug}? [y/N] `))) { out('  Nothing was changed.\n'); return 2; }
      }
      results = applyFixes(applyRun, root, current, items);
      for (const r of results) out(`  ${r.ok ? 'done  ' : 'FAILED'} ${r.id}${r.ok ? '' : ` — ${r.why}`}\n`);
    } else if (!items.some((i) => i.pending)) {
      out('  Nothing to change.\n');
      return 0;
    }
  } finally {
    session?.close();
  }

  // The agent's own account accepts the invitation this run sent, when the CLI here is signed in as it.
  if (asBot && !accepted) {
    accepted = acceptInvitation(run, root, state.slug).ok;
    if (accepted) out(`  accepted the invitation as ${bot}\n`);
  }
  const after = readState(run, root, { bot, checkName });
  const again = after.ok ? assess(after) : [];
  // The agent's account cannot see invitations; one sent in this run is pending, not missing.
  const invitedNow = results.some((r) => r.id === 'agent-identity' && r.ok);
  for (const i of again) {
    if (i.id === 'agent-identity' && !i.ok && invitedNow && !accepted) Object.assign(i, { pending: true, detail: `${bot} is invited — sign in as ${bot} and accept it: https://github.com/${state.slug}/invitations` });
  }
  if (after.ok) out(`\n${render(after, again, { mode: 'check', bot, computer })}`);
  if (results.some((r) => !r.ok) || !after.ok) return 1;
  if (again.some((i) => i.pending)) out(`  Last step, by hand: sign in to GitHub as ${bot} and accept the invitation (https://github.com/${after.slug}/invitations).\n`);
  return again.every((i) => i.ok || i.pending) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code; });
}
