[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

A `kubectl`-inspired CLI for Autodesk Flow Production Tracking (ShotGrid), built for both human terminal workflows and AI agents. Inspect live site schemas, query and summarize records, preview field-level diffs, and execute safe single-dispatch mutations.

## Install and run

Requires Node.js 22+. Sign in to GitHub Packages with your GitHub username and a personal access token (classic) with `read:packages`. Enter the token at the password prompt. Scope the registry to `@shawnden-coder` and keep credentials out of Git.

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
shotgrid --version
shotgrid --help
shotgrid commands --json
```

## Five-rule quick start

| Rule | Syntax | Example |
| --- | --- | --- |
| Verb-first sentence | `shotgrid <verb> <target> [flags]` | `shotgrid get Task/123` |
| Unified record reference | `Type/ID` everywhere (targets, links, `-o name`) | `Task/123`, `HumanUser/456` |
| Schema-driven `=` | Plain `=` coerces types from site schema (`010` stays text on `code`) | `--set code=010 --set sg_cut_in=1001` |
| Four mutation flags | `--set`, `--add`, `--remove`, `--clear` | `--add task_assignees=HumanUser/456` |
| Dual human / agent surface | Human tables/cards by default; `-f` and `--json` for agents | `shotgrid inspect update --json` |

## Common workflows

```sh
# 1. Inspect site entities and field constraints (like kubectl api-resources / explain)
shotgrid entities -p 91 --custom
shotgrid explain Task -p 91
shotgrid explain Task.task_assignees -p 91

# 2. Read one record, filter a list, or summarize on the server
shotgrid get Task/123
shotgrid find Task -p 91 -w step=Step/12 -w "sg_status_list in rdy,ip" --fields content,due_date
shotgrid summarize Task -p 91 --by sg_status_list --agg id:count --agg duration:sum

# 3. Preview online diff before writing, then apply safely
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -n --diff
shotgrid update Task/123 --set sg_status_list=ip --add task_assignees=HumanUser/456 -y

# 4. Create, retire (soft-delete) and revive records
shotgrid create Shot --set project=Project/91 --set code=010 --set sg_cut_in=1001 -q -y
shotgrid delete Task/199 -y
shotgrid revive Task/199 -y
```

Use `-o table | card | tsv | name | json`, `--no-headers`, `-q / --quiet`, `--color auto|always|never` (honoring `NO_COLOR` and `TERM=dumb`), and `--read-only` (or `SHOTGRID_READ_ONLY=1`). Complex nested `any/all` queries or agent payloads pass UTF-8 JSON via `-f query.json` or `-f -`.

Writes are never replayed automatically. If a connection drops after dispatch, the CLI exits with code `7` (`WRITE_OUTCOME_UNKNOWN`) and provides a read-only `get` or `find` verification command in `error.recovery`.

## Sign in and select a profile

In an interactive Windows terminal, run:

```sh
shotgrid auth login
shotgrid auth list
shotgrid auth use studio
shotgrid auth status
shotgrid auth logout
```

`auth login` asks for a profile name, an HTTPS site and an authentication method. Use a username and password (with an optional two-factor code), a script name and key, or an existing session token. The CLI does not echo secrets. After a successful sign-in, the CLI protects tokens with Windows user-scoped DPAPI. It does not store passwords, two-factor codes, or the original script key. The local session expires seven days after sign-in; renewal does not extend this limit. Use environment credentials on other platforms.

`auth list` and `auth use` do not contact ShotGrid. Give `auth use` the name selected during sign-in. `auth status` renews the access token when necessary. It does not verify a valid cached token remotely (`verified` is `false` in JSON). Run `auth login` again if the local session expires, renewal is rejected, or the result of a renewal is unknown. `auth logout` removes the current local profile and credentials. It does not revoke server tokens or clear environment variables.

For CI, set `SHOTGRID_BASE_URL` and **one** of these credential groups, then run `shotgrid auth status --json`:

- `SHOTGRID_SCRIPT_NAME` and `SHOTGRID_SCRIPT_KEY`
- `SHOTGRID_USERNAME` and `SHOTGRID_PASSWORD`, with optional `SHOTGRID_AUTH_TOKEN`
- `SHOTGRID_SESSION_TOKEN`

Environment credentials take precedence and do not mix with a local profile. The CLI does not load `.env` files automatically. An incomplete environment configuration does not fall back to a personal account.

## Run from source

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter shotgrid-cli build
pnpm --silent cli commands --json
pnpm --silent cli inspect find --json
pnpm --silent cli find Task --validate --json
pnpm test:cli
```

Using a coding agent? [Install the `shotgrid-cli` skill from GitHub](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.md). The skill and the CLI are installed separately.

[Examples](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.md) · [Design and phases](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.md)
