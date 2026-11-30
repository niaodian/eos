// The GitHub hardening tool (ADR-025) — the one command a person runs per repository.
//
// Driven against an in-memory GitHub, so every path — plan, check, apply, refusal, failure — is
// exercised offline and nothing real is ever changed. The real runner and the confirmation prompt are
// covered through their seams (a binary that is not `gh`, streams that are not a terminal).
//
//   node --test .github/eos/harden-github.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from './test-support.mjs';
import {
  main, readState, assess, applyFixes, render, rulesetBodies, environmentBody, ghRunner, askYesNo,
  ghInteractive, execText, ownerSession, acceptInvitation, inspectComputer, parseJsonc,
  MAIN_RULESET, TAG_RULESET,
} from './harden-github.mjs';

/** EOS's own repository on 2026-10-31: classic protection with no approval, nothing else. */
const CLASSIC_TODAY = {
  required_status_checks: { strict: true, contexts: ['verify'], checks: [{ context: 'verify', app_id: 15368 }] },
  required_pull_request_reviews: { required_approving_review_count: 0, require_code_owner_reviews: false, require_last_push_approval: false },
  enforce_admins: { enabled: false },
};

/**
 * A small GitHub: rulesets, an environment, collaborators and invitations, answering GETs and
 * applying writes the way the REST API does. `fail` makes a matching write fail. `as('bot')` and
 * `as('owner')` answer the same repository as the agent's account or as its owner — an account that
 * is not an administrator does not see classic protection, invitations or who may bypass a ruleset.
 */
function fakeGitHub({ admin = true, visibility = 'public', classic = CLASSIC_TODAY, rulesets = [], environment = null, collaborators = {}, invitations = [], fail = null, missing = false, ownerType = 'Organization', keys = [] } = {}) {
  const state = { rulesets: rulesets.map((r) => ({ ...r })), environment, policies: [], collaborators: { ...collaborators }, invitations: [...invitations], writes: [] };
  let nextId = 100;
  const json = (x) => ({ ok: true, out: JSON.stringify(x) });
  const notFound = { ok: false, notFound: true, why: 'not found' };
  const adminOnly = { ok: false, forbidden: true, why: 'gh: Must have admin rights to Repository. (HTTP 404)' };
  const rulesFor = (target) => state.rulesets.filter((r) => r.target === target && r.enforcement === 'active')
    .flatMap((r) => (r.rules || []).map((rule) => ({ ...rule, ruleset_id: r.id })));
  const runAs = (viewer) => (root, args, timeoutMs, input) => {
    const method = args[1] === '--method' ? args[2] : 'GET';
    const path = method === 'GET' ? args[1] : args[3];
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`);
      if (fail && `${method} ${path}`.includes(fail)) return { ok: false, why: 'gh: Validation Failed (HTTP 422)' };
      const accept = path.match(/^user\/repository_invitations\/(\d+)$/);
      if (accept) {
        const at = state.invitations.findIndex((i) => i.id === Number(accept[1]));
        const [invite] = state.invitations.splice(at, 1);
        state.collaborators[invite.invitee.login] = 'write';
        return { ok: true, out: '' };
      }
      const body = JSON.parse(input);
      if (path.endsWith('/rulesets') && method === 'POST') state.rulesets.push({ ...body, id: nextId++ });
      else if (/\/rulesets\/\d+$/.test(path)) Object.assign(state.rulesets.find((r) => path.endsWith(`/${r.id}`)), body);
      else if (path.endsWith('/environments/release')) state.environment = { name: 'release', protection_rules: [{ type: 'required_reviewers', reviewers: body.reviewers.map((r) => ({ type: r.type, reviewer: { login: 'owner', id: r.id } })) }] };
      else if (path.endsWith('/deployment-branch-policies')) state.policies.push(body);
      else if (/\/collaborators\//.test(path)) state.invitations.push({ id: nextId++, invitee: { login: decodeURIComponent(path.split('/').pop()) } });
      return { ok: true, out: '{}' };
    }
    if (path === 'repos/{owner}/{repo}') return missing ? notFound : json({ full_name: 'acme/app', default_branch: 'main', visibility, owner: { login: ownerType === 'User' ? 'owner' : 'acme', type: ownerType }, permissions: { admin: viewer.admin } });
    if (path === 'user') return json({ login: viewer.login, id: viewer.id });
    if (path === 'user/repository_invitations') return json(state.invitations.filter((i) => i.invitee.login.toLowerCase() === viewer.login).map((i) => ({ id: i.id, repository: { full_name: 'acme/app' } })));
    if (/^users\/[^/]+\/keys$/.test(path)) return json(keys.map((key, id) => ({ id, key })));
    if (path === 'apps/github-actions') return json({ id: 15368 });
    if (path.endsWith('/rules/branches/main')) return json(rulesFor('branch'));
    if (path.endsWith('/branches/main/protection')) return !viewer.admin ? adminOnly : classic ? json(classic) : notFound;
    if (path.endsWith('/rulesets')) return json(state.rulesets.map(({ id, name, target, enforcement }) => ({ id, name, target, enforcement })));
    const rs = path.match(/\/rulesets\/(\d+)$/);
    if (rs) {
      const { bypass_actors: hidden, ...seen } = state.rulesets.find((r) => r.id === Number(rs[1]));
      return json(viewer.admin ? { ...seen, bypass_actors: hidden } : { ...seen, current_user_can_bypass: 'never' });
    }
    if (path.endsWith('/environments/release')) return state.environment ? json(state.environment) : notFound;
    if (path.endsWith('/deployment-branch-policies')) return json({ branch_policies: state.policies });
    const perm = path.match(/\/collaborators\/([^/]+)\/permission$/);
    if (perm) return state.collaborators[perm[1]] ? json({ permission: state.collaborators[perm[1]] }) : notFound;
    if (path.endsWith('/invitations')) return viewer.admin ? json(state.invitations) : adminOnly;
    return notFound;
  };
  const OWNER = { login: 'owner', id: 7, admin: true };
  const BOT = { login: 'acme-bot', id: 8, admin: false };
  return { run: runAs(admin ? OWNER : BOT), state, as: (who) => runAs(who === 'bot' ? BOT : OWNER) };
}

const capture = () => { const chunks = []; return { out: (s) => chunks.push(s), text: () => chunks.join('') }; };
/** main() without looking at the computer running the test; the tests below that need it say so. */
const cli = (argv, io = {}) => main(argv, { inspect: () => [], ...io });

test('the rulesets are exactly what the manual promises — and what the REST API accepts', () => {
  const { main: m, tags } = rulesetBodies({ checkName: 'verify', actionsAppId: 15368 });
  assert.equal(m.name, MAIN_RULESET);
  assert.deepEqual(m.bypass_actors, [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'pull_request' }], 'administrators merge a pull request around it, never push');
  assert.deepEqual(m.conditions.ref_name.include, ['~DEFAULT_BRANCH']);
  const pr = m.rules.find((r) => r.type === 'pull_request').parameters;
  for (const k of ['dismiss_stale_reviews_on_push', 'require_code_owner_review', 'require_last_push_approval', 'required_approving_review_count', 'required_review_thread_resolution']) assert.ok(k in pr, `${k} is required by the API`);
  assert.equal(pr.required_approving_review_count, 1);
  assert.deepEqual(m.rules.find((r) => r.type === 'required_status_checks').parameters.required_status_checks, [{ context: 'verify', integration_id: 15368 }]);
  assert.equal(tags.name, TAG_RULESET);
  assert.deepEqual(tags.conditions.ref_name.include, ['refs/tags/v*', 'refs/tags/eos-*']);
  assert.deepEqual(tags.rules.map((r) => r.type), ['creation', 'update', 'deletion']);
  assert.deepEqual(environmentBody(7), { reviewers: [{ type: 'User', id: 7 }], prevent_self_review: false, deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
});

test('the audited repository: three gaps, each with the change that closes it', () => {
  const gh = fakeGitHub();
  const state = readState(gh.run, '.', { bot: 'acme-bot' });
  const items = assess(state);
  assert.deepEqual(items.map((i) => [i.id, i.ok]), [['main-branch', false], ['release-tags', false], ['release-environment', false], ['agent-identity', false]]);
  assert.match(items[0].detail, /only 0 approving review\(s\) required, expected 1; Code Owner review is not required; the most recent push does not need someone else's approval/);
  const plan = render(state, items, { mode: 'plan', bot: 'acme-bot' });
  assert.match(plan, /reading as: owner — an administrator/);
  assert.match(plan, /4 change\(s\)\. Make them in YOUR OWN terminal, not in an agent:\n {4}node \.github\/eos\/harden-github\.mjs --bot acme-bot --apply/);
  assert.equal(gh.state.writes.length, 0, 'reading the state writes nothing');
});

test('plan and check are read-only, and check exits non-zero until the repository is hardened', async () => {
  const gh = fakeGitHub();
  const plan = capture();
  assert.equal(await cli(['--bot', 'acme-bot'], { run: gh.run, out: plan.out }), 0);
  const check = capture();
  assert.equal(await cli(['--check'], { run: gh.run, out: check.out }), 1);
  assert.match(check.text(), /NOT HARDENED — 3 item\(s\) missing/);
  assert.match(check.text(), /agent account: not checked — pass --bot <login>/);
  assert.equal(gh.state.writes.length, 0);
});

test('--apply as the owner makes exactly the missing changes, then verifies them', async () => {
  const gh = fakeGitHub();
  const out = capture();
  const code = await cli(['--bot', 'acme-bot', '--apply'], { run: gh.run, out: out.out, interactive: true, confirm: async () => true });
  assert.equal(code, 0, out.text());
  assert.deepEqual(gh.state.writes, [
    'POST repos/acme/app/rulesets',
    'POST repos/acme/app/rulesets',
    'PUT repos/acme/app/environments/release',
    'POST repos/acme/app/environments/release/deployment-branch-policies',
    'POST repos/acme/app/environments/release/deployment-branch-policies',
    'PUT repos/acme/app/collaborators/acme-bot',
  ]);
  assert.match(out.text(), /✓ main branch/);
  assert.match(out.text(), /\? agent account {5}acme-bot is invited/);
  assert.match(out.text(), /Last step, by hand: sign in to GitHub as acme-bot and accept the invitation/);

  // Once the bot accepted, the same repository checks clean — and a second --apply changes nothing.
  gh.state.collaborators['acme-bot'] = 'write';
  const check = capture();
  assert.equal(await cli(['--check', '--bot', 'acme-bot'], { run: gh.run, out: check.out }), 0, check.text());
  assert.match(check.text(), /\nHARDENED\n/);
  const again = capture();
  assert.equal(await cli(['--bot', 'acme-bot', '--apply', '--yes'], { run: gh.run, out: again.out }), 0);
  assert.match(again.text(), /Nothing to change/);
});

test('a ruleset with EOS\'s name is updated in place, never duplicated', () => {
  const stale = { id: 41, name: MAIN_RULESET, target: 'branch', enforcement: 'disabled', bypass_actors: [], rules: [] };
  const gh = fakeGitHub({ rulesets: [stale] });
  const state = readState(gh.run, '.', {});
  const results = applyFixes(gh.run, '.', state, assess(state));
  assert.ok(results.every((r) => r.ok));
  assert.ok(gh.state.writes.includes('PUT repos/acme/app/rulesets/41'), gh.state.writes.join('\n'));
  assert.equal(gh.state.rulesets.filter((r) => r.name === MAIN_RULESET).length, 1);
});

test('--apply refuses without an owner, without a terminal, or without a yes', async () => {
  const notOwner = capture();
  assert.equal(await cli(['--apply', '--yes'], { run: fakeGitHub({ admin: false }).run, out: notOwner.out, interactive: false }), 1);
  assert.match(notOwner.text(), /can only be changed by an administrator of the repository, and the GitHub CLI here acts as acme-bot/);
  assert.match(notOwner.text(), /Run --apply in your own terminal: it asks you to sign in as the owner, for that run only/);

  const gh = fakeGitHub();
  const headless = capture();
  assert.equal(await cli(['--apply'], { run: gh.run, out: headless.out, interactive: false }), 2);
  assert.match(headless.text(), /asks before it changes anything/);
  const declined = capture();
  assert.equal(await cli(['--apply'], { run: gh.run, out: declined.out, interactive: true, confirm: async () => false }), 2);
  assert.match(declined.text(), /Nothing was changed/);
  assert.equal(gh.state.writes.length, 0);
});

test('a change GitHub refuses is reported, and the run fails', async () => {
  const gh = fakeGitHub({ fail: 'deployment-branch-policies' });
  const out = capture();
  assert.equal(await cli(['--apply', '--yes'], { run: gh.run, out: out.out }), 1);
  assert.match(out.text(), /FAILED release-environment — gh: Validation Failed \(HTTP 422\)/);
});

test('one computer user: --apply signs the owner in for that run only, and the agent accepts its own invitation (ADR-026)', async () => {
  const gh = fakeGitHub({ admin: false }); // the GitHub CLI here is the agent's account
  let closed = 0;
  const prompts = [];
  const out = capture();
  const code = await cli(['--bot', 'acme-bot', '--apply'], {
    run: gh.run, out: out.out, interactive: true,
    confirm: async (question) => { prompts.push(question); return true; },
    session: () => ({ ok: true, run: gh.as('owner'), close: () => { closed += 1; } }),
  });
  assert.equal(code, 0, out.text());
  assert.equal(closed, 1, 'the one-run sign-in is deleted');
  assert.match(prompts[0], /Sign in as the owner for this run\?/);
  assert.match(prompts[1], /Apply these 4 change\(s\) to acme\/app\?/);
  assert.match(out.text(), /reading as: owner — an administrator, signed in for this run only/);
  assert.match(gh.state.writes.at(-1), /^PATCH user\/repository_invitations\/\d+$/, 'the agent accepted with its own credentials');
  assert.match(out.text(), /accepted the invitation as acme-bot/);
  // The closing check is the agent's own view: it cannot see who else may bypass, only that it cannot.
  assert.match(out.text(), /reading as: acme-bot — not an administrator/);
  assert.match(out.text(), /acme-bot cannot get around them \(only an administrator sees who else can\)/);
  assert.match(out.text(), /\nHARDENED\n/);
  assert.deepEqual(acceptInvitation(gh.as('bot'), '.', 'acme/app'), { ok: false, why: 'no invitation to this repository' });
  assert.deepEqual(acceptInvitation(() => ({ ok: false, why: 'offline' }), '.', 'acme/app'), { ok: false, why: 'offline' });

  // GitHub refuses the acceptance: the invitation stays pending, and the last step is said.
  const refused = fakeGitHub({ admin: false, fail: 'repository_invitations' });
  const pending = capture();
  assert.equal(await cli(['--bot', 'acme-bot', '--apply', '--yes'], { run: refused.run, out: pending.out, interactive: true, confirm: async () => true, session: () => ({ ok: true, run: refused.as('owner'), close: () => {} }) }), 0, pending.text());
  assert.match(pending.text(), /Last step, by hand: sign in to GitHub as acme-bot and accept the invitation/);
});

test('one computer user: no terminal, a no, a sign-in that fails or is not the owner — nothing changes, and the sign-in is always deleted', async () => {
  const gh = fakeGitHub({ admin: false });
  let opened = 0;
  let closed = 0;
  const declined = capture();
  assert.equal(await cli(['--apply'], { run: gh.run, out: declined.out, interactive: true, confirm: async () => false, session: () => { opened += 1; } }), 2);
  assert.match(declined.text(), /The GitHub CLI here acts as acme-bot, which cannot change these settings/);
  assert.equal(opened, 0, 'no sign-in without a yes');
  const failed = capture();
  assert.equal(await cli(['--apply'], { run: gh.run, out: failed.out, interactive: true, confirm: async () => true, session: () => ({ ok: false, close: () => { closed += 1; } }) }), 1);
  assert.match(failed.text(), /The sign-in did not finish\. Nothing was changed/);
  const notOwner = capture();
  assert.equal(await cli(['--apply'], { run: gh.run, out: notOwner.out, interactive: true, confirm: async () => true, session: () => ({ ok: true, run: gh.as('bot'), close: () => { closed += 1; } }) }), 1);
  assert.match(notOwner.text(), /acme-bot is not an administrator of acme\/app either/);
  const unreadable = capture();
  assert.equal(await cli(['--apply'], { run: gh.run, out: unreadable.out, interactive: true, confirm: async () => true, session: () => ({ ok: true, run: fakeGitHub({ missing: true }).run, close: () => { closed += 1; } }) }), 3);
  assert.equal(closed, 3, 'every sign-in is deleted, whatever happened');
  assert.deepEqual(gh.state.writes, []);
});

test('one computer user: a rerun accepts an invitation sent earlier, and asks nobody to sign in when nothing else is missing', async () => {
  const gh = fakeGitHub();
  const earlier = readState(gh.run, '.', { bot: 'acme-bot' });
  applyFixes(gh.run, '.', earlier, assess(earlier)); // an earlier run made every change; the acceptance did not happen
  const out = capture();
  const code = await cli(['--bot', 'acme-bot', '--apply'], { run: gh.as('bot'), out: out.out, interactive: false, session: () => assert.fail('nobody is asked to sign in') });
  assert.equal(code, 0, out.text());
  assert.match(out.text(), /accepted the invitation as acme-bot/);
  assert.match(out.text(), /Nothing to change/);
  assert.equal(gh.state.collaborators['acme-bot'], 'write');
  assert.equal(gh.state.writes.filter((w) => w.startsWith('PATCH')).length, 1);
});

test('ownerSession: the owner signs in into a private throwaway folder, which close() deletes', () => {
  const calls = [];
  const session = ownerSession({ interactive: (args, env) => { calls.push({ args, env }); return true; }, tmp: tmpdir(), bin: process.execPath });
  try {
    assert.equal(session.ok, true);
    assert.ok(existsSync(session.dir));
    if (process.platform !== 'win32') assert.equal(statSync(session.dir).mode & 0o777, 0o700, 'only this user can read it');
    assert.deepEqual(calls[0].args, ['auth', 'login', '--hostname', 'github.com', '--web', '--git-protocol', 'ssh', '--skip-ssh-key', '--insecure-storage']);
    assert.equal(calls[0].env.GH_CONFIG_DIR, session.dir);
    // Its runner points gh at that folder, and a token in the environment cannot override it.
    const prior = process.env.GH_TOKEN;
    process.env.GH_TOKEN = 'from-the-environment';
    try {
      const seen = session.run('.', ['-e', 'process.stdout.write(JSON.stringify({ dir: process.env.GH_CONFIG_DIR, token: process.env.GH_TOKEN ?? null }))'], 10000);
      assert.deepEqual(JSON.parse(seen.out), { dir: session.dir, token: null });
    } finally {
      if (prior === undefined) delete process.env.GH_TOKEN; else process.env.GH_TOKEN = prior;
    }
  } finally {
    session.close();
  }
  assert.equal(existsSync(session.dir), false);
  assert.equal(ghInteractive(['-e', 'process.exit(0)'], null, { bin: process.execPath, timeoutMs: 10000 }), true);
  assert.equal(ghInteractive(['-e', 'process.exit(3)'], { GH_CONFIG_DIR: tmpdir() }, { bin: process.execPath, timeoutMs: 10000 }), false);
  assert.deepEqual(execText(process.execPath, ['-e', 'process.stdout.write("hi")']), { code: 0, out: 'hi' });
  assert.equal(execText('eos-no-such-binary', []).code, null);
});

test('this computer: every way the agent could act as you is named, and the computer the manual describes passes (ADR-026)', () => {
  const home = mkdtempSync(join(tmpdir(), 'eos-home-'));
  try {
    const user = join(home, 'Library', 'Application Support', 'Code', 'User');
    mkdirSync(user, { recursive: true });
    writeFileSync(join(user, 'settings.json'), '{\n  // as VS Code writes it\n  "editor.fontSize": 14,\n}\n');
    writeFileSync(join(user, 'mcp.json'), JSON.stringify({ servers: { github: { type: 'http', url: 'https://api.githubcopilot.com/mcp/' }, reader: { type: 'http', url: 'https://api.githubcopilot.com/mcp/readonly' } } }));
    mkdirSync(join(home, '.copilot'));
    writeFileSync(join(home, '.copilot', 'mcp-config.json'), JSON.stringify({ mcpServers: { local: { command: 'github-mcp-server', args: ['stdio'] } } }));
    mkdirSync(join(home, '.ssh'));
    const pub = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeKeyMaterialForThisTestOnly000000000000';
    writeFileSync(join(home, '.ssh', 'id_ed25519.pub'), `${pub} me@laptop\n`);
    writeFileSync(join(home, '.ssh', 'id_ed25519'), 'a private key would be here');
    writeFileSync(join(home, '.git-credentials'), 'https://owner:x@github.com\nhttps://acme-bot:y@github.com\n');
    const gh = fakeGitHub({ ownerType: 'User', keys: [pub] });
    const both = '  ✓ Logged in to github.com account owner (keyring)\n  ✓ Logged in to github.com account acme-bot (keyring)\n';
    const exec = (cmd) => (cmd === 'gh' ? { code: 0, out: both } : { code: 0, out: 'keychain: "/login.keychain-db"\n    "acct"<blob>="owner"\n' });
    const items = inspectComputer(readState(gh.run, '.', {}), { run: gh.run, root: '.', bot: 'acme-bot', home, os: 'darwin', exec });
    assert.deepEqual(items.map((i) => [i.id, i.ok]), [['cli-identity', false], ['vscode-git', false], ['copilot-scope', false], ['github-mcp', false], ['stored-passwords', false], ['ssh-keys', false]]);
    assert.match(items[0].detail, /owner is an administrator of acme\/app.*gh auth logout --user owner/);
    assert.match(items[1].detail, /"git\.terminalAuthentication": false and "github\.gitAuthentication": false/);
    assert.match(items[2].detail, /"github\.copilot\.advanced\.authPermissions": "minimal"/);
    assert.match(items[3].detail, /"github" \(Code\/User\/mcp\.json\), "local" \(~\/\.copilot\/mcp-config\.json\) acts on GitHub as you/);
    assert.doesNotMatch(items[3].detail, /"reader"/, 'a read-only server is fine');
    assert.match(items[4].detail, /keychain keeps a GitHub password for owner.*git credential-osxkeychain erase; ~\/\.git-credentials keeps a GitHub password for owner — delete that line$/);
    assert.match(items[5].detail, /~\/\.ssh\/id_ed25519 is registered to owner on GitHub.*\(SHA256:[\w+/]+\)/);

    // The computer manual D.5 describes: the CLI holds the agent's account only, nothing hands out yours.
    writeFileSync(join(user, 'settings.json'), JSON.stringify({ 'git.terminalAuthentication': false, 'github.gitAuthentication': false, 'github.copilot.advanced': { authPermissions: 'minimal' } }));
    writeFileSync(join(user, 'mcp.json'), JSON.stringify({ servers: { github: { url: 'https://api.githubcopilot.com/mcp/', headers: { 'X-MCP-Readonly': 'true' } } } }));
    writeFileSync(join(home, '.copilot', 'mcp-config.json'), JSON.stringify({ mcpServers: { local: { command: 'docker', args: ['run', 'ghcr.io/github/github-mcp-server'], env: { GITHUB_READ_ONLY: '1' } } } }));
    writeFileSync(join(home, '.git-credentials'), 'https://acme-bot:y@github.com\n');
    rmSync(join(home, '.ssh', 'id_ed25519')); // a public key alone signs nothing
    const agent = gh.as('bot');
    const only = { code: 0, out: '  ✓ Logged in to github.com account acme-bot (keyring)\n' };
    const clean = inspectComputer(readState(agent, '.', {}), { run: agent, root: '.', bot: 'acme-bot', home, os: 'darwin', exec: (cmd) => (cmd === 'gh' ? only : { code: 44, out: 'could not be found' }) });
    assert.deepEqual(clean.filter((i) => !i.ok).map((i) => `${i.id}: ${i.detail}`), []);
    assert.equal(clean.length, 6);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('this computer: the wrong account, a second account, an unreadable setting — and what is not checked', () => {
  const home = mkdtempSync(join(tmpdir(), 'eos-home-'));
  try {
    const user = join(home, '.config', 'Code', 'User');
    mkdirSync(user, { recursive: true });
    writeFileSync(join(user, 'settings.json'), '{ "unfinished": ');
    const gh = fakeGitHub({ admin: false }); // owned by an organization: no single owner's keys to compare
    const state = readState(gh.run, '.', {});
    const on = (bot, accounts) => inspectComputer(state, { run: gh.run, root: '.', bot, home, os: 'linux', exec: () => ({ code: 0, out: accounts.map((a) => `Logged in to github.com account ${a}`).join('\n') }) });
    assert.match(on('someone-else', ['acme-bot'])[0].detail, /^acts as acme-bot, not someone-else/);
    assert.match(on('acme-bot', ['acme-bot', 'owner'])[0].detail, /^owner is also signed in, and gh hands that token to anything running as you: gh auth logout --user owner/);
    const items = on('acme-bot', ['acme-bot']);
    assert.equal(items[0].ok, true);
    assert.deepEqual(items.filter((i) => i.unknown).map((i) => i.id), ['vscode-git', 'copilot-scope']);
    assert.match(items[1].detail, /cannot read Code\/User\/settings\.json/);
    assert.deepEqual(items.map((i) => i.id), ['cli-identity', 'vscode-git', 'copilot-scope', 'github-mcp', 'stored-passwords'], 'no keychain off macOS, no SSH check for an organization');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  assert.deepEqual(parseJsonc('/* a */ { "url": "https://x//y", "list": [1, 2,], } // end'), { url: 'https://x//y', list: [1, 2] });
  assert.throws(() => parseJsonc('{ "a": /* unterminated'));
});

test('--check counts this computer: a hardened repository on a computer that hands out your access is not hardened', async () => {
  const gh = fakeGitHub({ collaborators: { 'acme-bot': 'write' } });
  assert.equal(await cli(['--bot', 'acme-bot', '--apply', '--yes'], { run: gh.run, out: () => {} }), 0);
  const leaking = capture();
  assert.equal(await cli(['--check', '--bot', 'acme-bot'], { run: gh.run, out: leaking.out, inspect: () => [{ id: 'cli-identity', title: 'GitHub CLI', ok: false, detail: 'owner is an administrator' }] }), 1);
  assert.match(leaking.text(), /this computer — the agent runs as you, so it can use whatever is signed in here/);
  assert.match(leaking.text(), /✗ GitHub CLI {8}owner is an administrator/);
  assert.match(leaking.text(), /NOT HARDENED — 1 item\(s\) missing/);
  const json = capture();
  assert.equal(await cli(['--check', '--json', '--bot', 'acme-bot'], { run: gh.run, out: json.out, inspect: () => [{ id: 'x', title: 'x', ok: true, detail: 'fine' }] }), 0);
  assert.deepEqual(JSON.parse(json.text()).computer, [{ id: 'x', title: 'x', ok: true, detail: 'fine', change: null }]);
});

test('what counts as protected release tags — and what does not', () => {
  const tagRuleset = (extra = {}) => ({ id: 9, name: 'tags', target: 'tag', enforcement: 'active', bypass_actors: [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }],
    conditions: { ref_name: { include: ['refs/tags/v*', 'refs/tags/eos-*'] } }, rules: [{ type: 'creation' }, { type: 'update' }, { type: 'deletion' }], ...extra });
  const tags = (rs) => assess(readState(fakeGitHub({ rulesets: [rs] }).run, '.', {})).find((i) => i.id === 'release-tags').ok;
  assert.equal(tags(tagRuleset()), true);
  assert.equal(tags(tagRuleset({ conditions: { ref_name: { include: ['~ALL'] } } })), true);
  assert.equal(tags(tagRuleset({ enforcement: 'evaluate' })), false, 'evaluate mode enforces nothing');
  assert.equal(tags(tagRuleset({ rules: [{ type: 'creation' }] })), false);
  assert.equal(tags(tagRuleset({ bypass_actors: [{ actor_id: 4, actor_type: 'RepositoryRole', bypass_mode: 'always' }] })), false, 'a writer who can bypass is anyone with write');
});

test('the agent account: write is right, admin is refused, an invitation is pending', () => {
  const agent = (collaborators, invitations = []) => assess(readState(fakeGitHub({ collaborators, invitations }).run, '.', { bot: 'acme-bot' })).find((i) => i.id === 'agent-identity');
  assert.equal(agent({ 'acme-bot': 'write' }).ok, true);
  const admin = agent({ 'acme-bot': 'admin' });
  assert.equal(admin.ok, false);
  assert.equal(admin.fix, null, 'demoting an account is done by hand');
  assert.match(admin.detail, /admin rights — an agent's account must have write access only/);
  const pending = agent({}, [{ invitee: { login: 'ACME-BOT' } }]);
  assert.equal(pending.pending, true);
  assert.equal(pending.fix, null);
});

test('a repository that cannot be read is "cannot tell", and the private-repository limit is said up front', async () => {
  const out = capture();
  assert.equal(await cli(['--check'], { run: fakeGitHub({ missing: true }).run, out: out.out }), 3);
  assert.match(out.text(), /this repository was not found on GitHub/);
  const gh = fakeGitHub({ visibility: 'private', classic: null });
  const state = readState(gh.run, '.', {});
  assert.match(render(state, assess(state), { mode: 'check' }), /private repository: on GitHub Free, rulesets and environment reviewers are not enforced/);
  // Nothing readable about the branch: protection cannot be confirmed either way.
  const unreadable = { ...state, rules: [], rulesUnreadable: true };
  assert.equal(assess(unreadable)[0].unknown, true);
});

test('--json and --help are machine- and person-readable; a stray argument is refused', async () => {
  const json = capture();
  assert.equal(await cli(['--check', '--json', '--check-name', 'ci'], { run: fakeGitHub().run, out: json.out }), 1);
  const parsed = JSON.parse(json.text());
  assert.equal(parsed.repository, 'acme/app');
  assert.match(parsed.items[0].detail, /required status check\(s\) not enforced: ci/);
  assert.ok('change' in parsed.items[0] && !('fix' in parsed.items[0]));
  const help = capture();
  assert.equal(await cli(['--help'], { out: help.out }), 0);
  assert.match(help.text(), /run it yourself, once per repository/);
  assert.equal(await cli(['oops'], { out: () => {} }), 3);
});

test('the real runner: a missing binary and a request body are handled, and the answer is asked once', async () => {
  const missing = ghRunner('.', ['api', 'user'], 5000, undefined, { bin: 'eos-no-such-gh-binary' });
  assert.equal(missing.ok, false);
  assert.match(missing.why, /not installed/);
  const echo = ghRunner('.', ['-e', 'process.stdin.pipe(process.stdout)'], 10000, '{"ok":1}', { bin: process.execPath });
  assert.deepEqual(echo, { ok: true, out: '{"ok":1}' });

  for (const [typed, expected] of [['y\n', true], ['yes\n', true], ['\n', false], ['nope\n', false]]) {
    const input = new PassThrough();
    const output = new PassThrough();
    const answer = askYesNo('Apply? ', { input, output });
    input.end(typed);
    assert.equal(await answer, expected, JSON.stringify(typed));
  }
});

test('nothing in EOS\'s engine, its MCP server or its skills runs this tool — a person does (ADR-025)', () => {
  const engine = ['.github/eos/lib', '.github/eos/lib/evaluators', '.github/eos/commands', '.github/eos/adapters'];
  const offenders = [];
  for (const dir of engine) {
    for (const name of readdirSync(join(REPO_ROOT, dir)).filter((n) => n.endsWith('.mjs'))) {
      if (/harden-github/.test(readFileSync(join(REPO_ROOT, dir, name), 'utf8'))) offenders.push(`${dir}/${name}`);
    }
  }
  assert.deepEqual(offenders, [], 'EOS Core and its adapters stay read-only against GitHub (ADR-005 D5)');
  for (const skill of readdirSync(join(REPO_ROOT, '.agents/skills'))) {
    const text = readFileSync(join(REPO_ROOT, '.agents/skills', skill, 'SKILL.md'), 'utf8');
    for (const line of text.split('\n').filter((l) => /harden-github\.mjs[^\n]*--apply/.test(l))) {
      assert.match(line, /(person|human|your own terminal|yourself|they run|the user runs|ask the user|developer runs)/i, `${skill}: an --apply line must hand it to a person: ${line.trim()}`);
    }
  }
});
