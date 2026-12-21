# UpgradeSwarm

**A swarm of AI agents that upgrades your dependencies, fixes what breaks, and proves it with your own test suite.**

**▶ Live demo:** [upgradeswarm.vercel.app](https://upgradeswarm.vercel.app/). Watch recorded runs replay in your browser, including on the real [koa](https://github.com/koajs/koa) framework and on my own project [scion](https://github.com/ezekiel6262/scion), which ended in a real pull request.

Every team has a backlog of Dependabot and Renovate PRs that nobody merges. The major versions are breaking, the security patches are stuck behind them, and a human has to read changelogs and rewrite call sites one package at a time.

UpgradeSwarm does that work in parallel. It gives each upgrade its own isolated workspace and its own fix agent, and it only hands you code that your own checks have passed, all together, on one branch.

```
upgradeswarm run ./my-service --ui --pr
```

![UpgradeSwarm dashboard after a real run on the koa web framework: 5 of 9 upgrades landed, 645/645 tests passing, 4 handed to a human](docs/dashboard.png)

```
◆ UpgradeSwarm  10 upgrades · 37 security advisories · 4 parallel workers
  axios        0.21.1 → 1.x    ✓ clean        24 advisories
  lodash       4.17.15 → 4.18  ✓ clean         5 advisories
  uuid         3.4.0 → 14.x    ✓ fixed        require('uuid/v4') → require('uuid').v4
  commander    2.20 → 15.x     ✓ fixed        program.port → program.opts().port
  node-fetch   2.6.1 → 3.x     ✓ fixed        CJS → dynamic import of an ESM-only package
  ...
  MERGE        all upgrades re-verified together → branch upgradeswarm/20261219 → PR
```

## How it works

```
            ┌──────────────┐
 your repo ─▶   baseline   │  isolated copy, install, run your checks: must be green
            └──────┬───────┘
                   ▼
            ┌──────────────┐
            │     scan     │  npm outdated + npm audit → upgrade tasks
            └──────┬───────┘  (security fixes first, @types grouped with their package)
     ┌─────────────┼──────────────┐
     ▼             ▼              ▼            one workspace per upgrade, in parallel
 ┌────────┐   ┌────────┐     ┌────────┐
 │ worker │   │ worker │ ... │ worker │      install new version → run checks
 └───┬────┘   └───┬────┘     └───┬────┘        green?  done, zero tokens spent
     │ red        │              │             red?    fix agent (Nexus) edits code
     ▼            ▼              ▼                     until checks pass, escalating
 fix agent    fix agent      fix agent                 to a stronger model if needed
     └────────────┼──────────────┘
                  ▼
            ┌──────────────┐   apply all green upgrades, one commit each,
            │    merge     │   re-run checks on the combination. If two upgrades
            └──────┬───────┘   collide, a fix agent reconciles them.
                   ▼
           REPORT.md · upgrade.patch · branch · pull request
```

### The fix agent

Each agent is a tool-using loop with a small, sandboxed toolset: `read_file`, `search`, `list_files`, `edit_file`, `write_file`, `delete_file`, `run_command`, `run_checks`, `finish` and `give_up`. It sees the failing output and every import site of the package. It learns the new API from the installed package itself (`node_modules/<pkg>`: exports, types, changelog) rather than from its training data.

Guardrails are enforced in code, not left to the prompt:

- `finish` is only accepted after UpgradeSwarm re-runs the checks itself and they pass.
- The installed version is verified, so an agent cannot "fix" an upgrade by downgrading it.
- `node_modules`, `.git` and the lockfile are read-only to the agent, and its file tools cannot leave the workspace.
- `run_command` refuses package installs, network tools, git, destructive commands, and commands that reference paths outside the workspace (`/…`, `~`, `$HOME`, `..`). This is a check on the command text, not an OS sandbox; for hard isolation, run UpgradeSwarm in CI or a container.
- Test files that a fix edits are listed for review even when no assertion changed.
- If a fix changes what a test *expects*, which usually means the new version behaves differently, the report marks it **⚠️ changed test expectations** and shows the exact before and after assertions. `--strict-tests` rejects test edits outright.
- Your repository is never modified unless you pass `--apply` or `--pr`, and then only on a new branch.

## Why Fireworks Nexus

UpgradeSwarm is a lot of small, mixed-difficulty model calls in parallel. Most upgrades need **zero** calls. Some need a one-line import fix, and a few need real reasoning about a rewritten API. That is exactly the shape Nexus Auto routing is built for.

- **`model: "auto"` by default.** Nexus Auto picks the cheapest model that can handle each turn, so a trivial `require` fix does not pay frontier-model prices.
- **Escalation ladder.** `USWARM_MODELS=auto,<stronger-model>` sends a second attempt to a stronger model only when the first fails.
- **Speed is the product.** With ultra-fast open models, a ten-upgrade backlog clears in minutes, while you watch.
- **Live routing view.** The dashboard shows which model Nexus routed each agent to, and how many calls and tokens each one used.
- **Token discipline.** Clean upgrades never call a model, and old tool output is compacted, so long fixes stay cheap.

## Quickstart

Requires Node.js 22.12 or later and git.

```bash
git clone <this repo> && cd upgradeswarm
npm install && npm run build
export NEXUS_API_KEY=...            # your Fireworks / Nexus API key
node dist/cli.js doctor             # checks the connection and shows which model answered
```

Try it on the included demo, a small invoicing service with three years of dependency debt:

```bash
node dist/cli.js run demo/acme-ledger --ui
# open http://localhost:4317
```

On your own project:

```bash
node dist/cli.js scan ../my-service                 # what would change, no model calls
node dist/cli.js run ../my-service --ui             # upgrade everything
node dist/cli.js run ../my-service --security-only  # only upgrades that close advisories
node dist/cli.js run ../my-service --pr             # land it as a pull request (uses gh)
```

Every run is recorded as `events.jsonl`, and you can replay it in the dashboard:

```bash
node dist/cli.js replay .upgradeswarm/runs/<id>/events.jsonl --speed 4
```

### As a GitHub Action (weekly upgrade PRs)

Add your Nexus key as the repository secret `NEXUS_API_KEY`, then commit [`examples/upgradeswarm.yml`](examples/upgradeswarm.yml) to `.github/workflows/`:

```yaml
on:
  schedule: [{ cron: "17 6 * * 1" }]   # Mondays
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
jobs:
  upgrade:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: ezekiel6262/upgradeswarm@main
        with:
          api-key: ${{ secrets.NEXUS_API_KEY }}
          # security-only: true
          # args: --exclude react,react-dom --strict-tests
```

Every Monday you get one pull request containing only upgrades that passed your checks together, with the report as its description and in the job summary. If your repository restricts Actions from opening PRs, enable it under **Settings → Actions → General → Workflow permissions**.

### Options

| Flag | Default | |
|---|---|---|
| `-c, --concurrency` | 4 | parallel workers |
| `-a, --attempts` | 2 | fix attempts per upgrade, one per model in the ladder |
| `--max-steps` | 30 | tool steps per attempt |
| `--task-timeout` | 15 | minutes per upgrade before giving up |
| `--only a,b` / `--exclude a,b` | | filter packages |
| `--security-only` | | only upgrades that fix advisories |
| `--strict-tests` | | never accept a fix that edits test files |
| `--check "<cmd>"` | build, typecheck and test scripts | repeatable |
| `--ui`, `-p` | port 4317 | live dashboard |
| `--apply` / `--pr` | | create a branch, or a branch plus a PR, in your repo |

| Env | Default |
|---|---|
| `NEXUS_API_KEY` (or `FIREWORKS_API_KEY`, `USWARM_API_KEY`) | |
| `USWARM_BASE_URL` | `https://api.fireworks.ai/inference/v1` |
| `USWARM_MODELS` | `auto` |
| `USWARM_MAX_TOKENS` | 4096 |

The client is plain OpenAI-compatible `fetch` with no SDK. Behind a corporate proxy, run with `NODE_USE_ENV_PROXY=1`.

## Results

| Project | Upgrades | Landed | Fixed by agents | Needs a human | Tests on merged branch | Wall time |
|---|---|---|---|---|---|---|
| `demo/acme-ledger` (included) | 10 (8 major) | **10** | 5 | 0 | 7/7 | 33.0s |
| [koa](https://github.com/koajs/koa) (real framework) | 9 (7 major) | **5** | 3 | 4 | **645/645** | 5m 28s |
| [scion](https://github.com/ezekiel6262/scion) (my own project, opened [a real PR](https://github.com/ezekiel6262/scion/pull/1)) | 12 (8 major) | **12** | 1 | 0 | build + typecheck + 80 tests ✓ | 8m 5s |

All three runs used **Fireworks Nexus** with `model: "auto"`. Nexus routed 42 of 42 demo calls, 297 of 302 koa calls and 51 of 61 scion calls to `deepseek-v4p1-flash-1214-ultrafast`; the rest went to `glm-5p3`. Earlier runs on OpenAI models (gpt-4.1-mini, escalating to gpt-5.4-mini) took 1m 33s on the demo and landed 4 of 9 on koa in 8m 27s; those recordings are kept in [`docs/runs/openai/`](docs/runs/openai/).

On koa, UpgradeSwarm landed the five upgrades it could prove, and stopped on the four where the new major version **changes behaviour**: content-disposition 3, content-type 3, fresh 3 and type-is 3. For each one it wrote a handoff note for the engineer. For example, content-type:

> …that fixes the API break and 644/645 tests pass. The one remaining failure … asserts `req.charset === ''` for `'application/json; application/text; charset=utf-8'` — 2.x threw on that malformed header, but 3.x accepts it … That is a dependency behaviour change…

The agent was one test away from green and did not rewrite the test. In an earlier run (on OpenAI models) an agent *did* make content-type pass by rewriting a test expectation. That led to the **changed test expectations** guard: fixes like that are now flagged with the exact before and after assertions, or rejected with `--strict-tests`. The statuses fix in the Nexus run edited a test's *setup* (a custom status code is now registered through `statuses.message`) without changing any assertion, and the report lists it under "edited test files" for review.

On scion, a live run on my own project, all 12 upgrades landed, 3 security advisories were fixed, and UpgradeSwarm opened [a pull request](https://github.com/ezekiel6262/scion/pull/1). The only agent fix (react-dom 19 broke the Vite build) was redone at merge time: once every upgrade was combined, the merge agent found the workaround was no longer needed and removed it, so the final PR changes only `package.json` and the lockfile. That run also exposed a report bug (the PR description showed the standalone fix instead of the merged one), which is fixed. In the published recording, the react-dom merge event carries the final diff (none), matching the merged commit.

Full reports are in [`docs/runs/`](docs/runs/), and every run can be replayed: `node dist/cli.js replay docs/runs/koa.events.jsonl --speed 8`.

## Outputs

- **REPORT.md** lists each upgrade with its bump type, the advisories it closes, the result, the code changes, the models used, what each agent changed and why, what still needs a human, and model routing stats. It doubles as the PR description.
- **upgrade.patch** and **commits/** hold one commit per upgrade, ready for `git am`.
- **events.jsonl** is the full trace, which you can replay.

## Project layout

```
src/cli.ts        command line, terminal output
src/swarm.ts      orchestration: baseline → scan → parallel workers → merge → land
src/scan.ts       npm outdated + npm audit → upgrade tasks
src/agent.ts      the tool-using fix agent and its guardrails
src/merge.ts      integration branch, conflict reconciliation
src/llm.ts        OpenAI-compatible client for Nexus (retries, routing capture)
src/server.ts     live dashboard (SSE)
web/              live dashboard UI (served by --ui)
docs/             website: landing page, replay dashboard, recorded runs
demo/acme-ledger  demo project with real breaking upgrades
```

Zero runtime dependencies.

## AI assistance disclosure

Under the buildathon rules (section 4), this project discloses material AI assistance:

- **How it was built:** most of the code, tests, demo project and documentation were written with an AI coding assistant (Anthropic's Claude, in Claude Code) working under my direction. I chose the idea and scope, reviewed the output, and verified the results. All of it was built during the buildathon week.
- **How it was tested:** during development, before Nexus access was set up, the fix agents ran on OpenAI models (gpt-4.1-mini, escalating to gpt-5.4-mini) and on an open-weight model through OpenRouter. The recorded runs shown on the website and in the Results table ran on Fireworks Nexus with `model: "auto"`.
- **What the product does:** at runtime UpgradeSwarm is itself an AI system. Its fix agents are LLMs, and every change they make has to pass the project's own checks before it is accepted.

## Limitations and next steps

- It supports npm today. pnpm/yarn, Python (pip/uv) and Go modules fit the same design.
- It is only as safe as your checks. If a project has no tests, UpgradeSwarm can only prove that it builds.
- Next: a GitHub App that picks up stale Dependabot PRs and pushes fixes to them, plus scheduled weekly runs.

MIT license.
