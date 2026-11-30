# ADR-026 — One computer user: the agent's tools act as its own account, and the owner's access stays out of reach

- Status: Accepted
- Date: 2026-12-01
- Amends: ADR-025 decision 1 (the agent no longer needs a separate computer user)
- Depends on: ADR-025 (agent-safe setup), ADR-024 (the trust boundary), ADR-005 (the external-authority
  boundary — D5)
- Governs: `.github/eos/harden-github.mjs` (the one-run owner sign-in, the check of this computer),
  `hooks/lib/governance-rules.mjs` (credentials and identity on this computer), the user manual's
  Appendix D.0, D.1, D.5 and D.6, the activation item *Agent account*, `/eos-init` step 5

## Context

ADR-025 made the agent somebody else in two ways: its own GitHub account, and its own computer user.
The second did not survive contact with the maintainer's own computer. GitHub Copilot, which runs the
agent, could be signed in only under the maintainer's own macOS user; under a second user it could
not sign in at all. A setup that needs a second computer user fails for exactly the people most likely
to use EOS alone, so the agent has to be able to run as the person.

That changes what the agent can reach. Running as the person, it can use whatever their computer user
holds. On the maintainer's computer on 2026-12-01 (read-only check, no secret read) that was:

- the GitHub CLI, signed in as the owner, with the `repo` and `workflow` scopes;
- a GitHub password for the owner in the macOS keychain, which `git credential-osxkeychain get` hands
  to any program running as that user;
- `~/.ssh/id_ed25519`, without a passphrase and registered to the owner on GitHub;
- VS Code's GitHub sign-in, which GitHub Copilot Chat requests with the scopes `read:user`,
  `user:email`, `repo` and `workflow` unless `github.copilot.advanced.authPermissions` is `minimal`
  (verified in microsoft/vscode-copilot-chat: in minimal mode the session asks for `user:email` only);
- a GitHub MCP server configured with write access, acting as the owner through that sign-in;
- `git.terminalAuthentication` and `github.gitAuthentication` at their defaults, so VS Code answers git's
  password prompt in its terminals with the owner's sign-in.

Each of those can act as the repository's administrator. Every rule GitHub enforces holds an
administrator only as far as the administrator lets it. The agent's runtime itself passes no token to
the commands it runs (checked: no credential in their environment).

## Decision

1. **The invariant moves from the computer user to the GitHub identity.** On the computer where the
   agent works, no tool acts as an administrator of the repository without the person present at that
   moment. The agent's tools act as its own account (ADR-025's machine account); the owner's account is
   signed in to the browser, and to VS Code only for Copilot, without `repo` or `workflow` access.
   A separate computer user remains the stronger option where Copilot works there (manual D.5).

2. **The manual's D.5 closes each place on the list above.** The GitHub CLI holds the agent's account
   only (`gh auth logout --user <owner>`, then the agent's token); git pushes over HTTPS through it.
   VS Code: `git.terminalAuthentication` and `github.gitAuthentication` off, Copilot in minimal mode,
   then one sign-out and sign-in; no other extension signed in with `repo` access (GitHub Pull Requests
   asks for it, and its tools are the agent's). No GitHub MCP server with write access. No stored git
   password for the owner. No SSH key registered to the owner unless they push over SSH.

3. **The owner signs in for one `--apply` run, not for good.** When the GitHub CLI is the agent's
   account, `harden-github.mjs --apply` asks whether to sign the owner in through the browser into a
   throwaway configuration folder (`GH_CONFIG_DIR`, `--insecure-storage`, so the keychain is not
   touched), makes the changes, and deletes the folder. The agent's account then accepts its own
   invitation with its own token, so nobody has to sign in as the agent in a browser.

4. **`--check` looks at this computer too, and runs as the agent.** Besides the repository it reports
   which account the GitHub CLI acts as and whether another is still signed in, VS Code's two git
   settings and Copilot's permission mode, GitHub MCP servers with write access, GitHub passwords git
   can find, and SSH keys registered to a repository owner who is a user. It reads names, settings and
   public keys, never a secret. Run as the agent's account it cannot see who may bypass a ruleset;
   it can see that the rules apply and that it cannot bypass them (`current_user_can_bypass: never`),
   which is the property an agent's check exists to establish.

5. **The guardrail covers this computer.** Refused everywhere, EOS's own repository included: reading
   where credentials are kept (keychains, `gh`'s token file, `.git-credentials`, private SSH keys,
   browser and VS Code storage), whatever tool asks; `security … -w`, `git credential fill`,
   `gh auth status --show-token`; choosing another identity (`GH_TOKEN=`, `GH_CONFIG_DIR=`,
   `GIT_SSH_COMMAND=`, git settings for credentials, `insteadOf` or the SSH command); reaching GitHub
   over SSH, by URL or by a remote that points there; driving the browser, the desktop or Keychain
   Access through AppleScript; and editing what decides who the tools act as — VS Code's user settings
   and MCP configuration, Copilot's configuration, `gh`'s configuration, `~/.ssh/`, git's global
   configuration.

## Consequences

- One computer user is enough, which is what a single maintainer has. The person's daily work does not
  change: review and merge in the browser, approve the release job; `--apply` once per repository.
- **Weaker than a separate computer user, and stated as such.** The agent runs as the person. Between
  it and the person's browser and keychain stand macOS's own consent prompts — reading another app's
  data, a keychain item that belongs to another program, controlling an application — and the person's
  answer to them. An agent determined to act as the owner can still ask for that consent, or wait for a
  moment the owner is signed in. The guardrail and `--check` make that harder and visible; they do not
  make it impossible. What holds regardless is the server side: nothing reaches the default branch and
  no release is published without the owner's approval on GitHub.
- The agent's own token is within its reach by design; its scopes (`repo`, `read:org`, no `workflow`)
  and the rulesets bound what it can do.
- The guardrail rules on this computer apply in EOS's own repository too: they protect the person, not
  the template. Its tests run against fixtures, never the real home folder.
- Not decided here, still open from ADR-025: approver names the agent types (P1, P3, P4), forged
  evidence (P2), and acknowledgement reuse (F11).
