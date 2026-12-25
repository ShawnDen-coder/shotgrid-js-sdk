[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-cli

The CLI supports authentication profiles, offline discovery and input validation. Entity queries still validate offline and do not query site records.

## Install and run

Requires Node.js 22+. Sign in to GitHub Packages with your GitHub username and a personal access token (classic) with `read:packages`. Enter the token at the password prompt. Scope the registry to `@shawnden-coder` and keep credentials out of Git.

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install -g @shawnden-coder/shotgrid-cli
shotgrid --help
shotgrid commands --json
shotgrid entity find Task --validate --json
```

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
pnpm --silent cli describe entity find --json
pnpm --silent cli entity find Task --validate --json
pnpm test:cli
```

Using a coding agent? [Install the `shotgrid-cli` skill from GitHub](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.md). The skill and the CLI are installed separately.

[Examples](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/README.md) · [Design and phases](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/brief.md)
