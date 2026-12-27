[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

# Contributing

This repository uses a pnpm workspace to develop and release three independent packages: `shotgrid-js-sdk` (`packages/sdk`), `shotgrid-cli` (`packages/cli`), and `pi-shotgrid` (`packages/pi-shotgrid`).

## Prerequisites and checks

Run all commands from the repository root with Node.js 22 and the pnpm version pinned in root `package.json`:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm docs:check
pnpm lint:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm test:package
```

Run package tests individually when iterating:

```sh
pnpm --filter shotgrid-js-sdk test
pnpm --filter shotgrid-cli test
pnpm --filter pi-shotgrid test
```

Note that `pi-shotgrid`'s test script builds `shotgrid-cli` automatically so it can run real CLI contract tests.

In a source checkout, run formal verification separately with `pnpm formal` (or `pnpm formal:sdk`, `pnpm formal:cli`, `pnpm formal:pi`). See [verification/README.md](verification/README.md) for local tool setup, coverage, and mutation checks.

## What each check enforces

- `docs:check`: verifies English/Chinese heading, code-block, and table parity across root docs, package READMEs, SDK guides, CLI guides, and verification docs. It also enforces uniform language switch lines, checks that `skills/shotgrid-cli/SKILL.md` matches `packages/pi-shotgrid/skills/shotgrid-cli/SKILL.md`, and flags stale command examples in user guides.
- `lint:boundaries`: checks production imports and manifests for `packages/sdk` and `packages/cli` so no reverse or private cross-package imports slip in.
- `typecheck`: typechecks sources, SDK examples, test suites, and compilation assertions in `packages/sdk/tests/types.test-d.ts`.
- `test`: runs SDK protocol tests, offline CLI tests, and Pi plugin contract/policy tests without needing a live ShotGrid site or credentials.
- `test:package`: requires a prior `pnpm build`. Packs each of the three packages into `.tgz` archives, installs them in isolated temporary directories, and verifies exported modules, types, binaries, manifests, and included files.
- `fmt` / `lint` / `lint:fix`: formats and checks supported files with Biome.

## Editing docs and the documentation site

Every package owns its own bilingual README directly in git (`packages/sdk/README*.md`, `packages/cli/README*.md`, `packages/pi-shotgrid/README*.md`). Root `README*.md` stays a concise monorepo portal.

- Edit both English (`.md`) and Chinese (`.zh-CN.md`) files together.
- Edit source Markdown files, never generated output under `docs/site/.generated/` or `docs/site/dist/`.
- Use full GitHub URLs (`https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/...`) when linking across packages inside a publishable package README; the site generator automatically turns those into internal routes on the docs site.
- Add new published pages to `docs/site/pages.mjs` under the right navigation group.

Preview and validate the site locally:

```sh
pnpm docs:dev      # local dev server under /shotgrid-js-sdk/
pnpm docs:build    # generate, build, and check every static link
pnpm docs:preview  # serve docs/site/dist locally
```

Deployment uses GitHub Actions (**Settings → Pages → Build and deployment → Source → GitHub Actions**). Pull requests build and verify the site; pushes to `master` deploy it.

## Coding guidelines

- Keep compatibility changes aligned with [packages/sdk/docs/python-compatibility.md](packages/sdk/docs/python-compatibility.md) and cover observable behavior with protocol fixtures. Never commit real site URLs, credentials, or production data.
- Follow [packages/sdk/docs/architecture.md](packages/sdk/docs/architecture.md) before adding SDK modules.
- Optional SDK integration dependencies (`@orpc/*`, `zod`, `react`, `vue`, `@tanstack/*-query`) are exact-pinned devDependencies for examples only. Never move them into core runtime imports or peerDependencies.
- Browser integration tests build both the core and frontend recipes and reject Node builtin shims or credential-bearing server modules.

## Pre-commit hooks

`pnpm install` runs a prepare script that installs Lefthook in a source checkout (CI and production-only installs skip it). Run `pnpm hooks:install` to reinstall manually.

Pre-commit checks staged files with Biome and runs the full typecheck without rewriting or restaging files. CI checks the full tree so unstaged changes cannot hide errors.

## Independent releases

After a merge to `master`, CI runs quality checks, all three package checks, and formal verification with read-only permissions. Once CI succeeds, the top-level **Publish** workflow (`publish.yml`) runs via `workflow_run` so **both automatic and manual releases share one workflow file and one npmjs.org Trusted Publisher rule (`publish.yml`)**. Cocogitto (`cog.toml`) bumps only the packages affected by Conventional Commits under their paths (`sdk-*`, `cli-*`, `pi-shotgrid-*`).

1. **Preview**: open **Actions → Publish → Run workflow** on `master` and leave `tag` empty. Manual runs compute versions and changelogs only inside the temporary runner without pushing or publishing.
2. **Automatic bump**: after CI passes on `master`, Publish updates only affected package manifests and changelogs, then pushes commits and tags atomically with `GITHUB_TOKEN`.
3. **Unified per-tag publish**: for each tag, Publish verifies the tarball in an isolated `build` job, then runs a single `publish` job that publishes to both registries and creates the GitHub Release (skipping creation if it already exists):
   - **npmjs.org**: publishes the unscoped package (`shotgrid-js-sdk`, `shotgrid-cli`, or `pi-shotgrid`) using **OIDC Trusted Publishing** (Node 24 / npm 11.5.1+, `id-token: write`, `--access public --provenance`, without `registry-url`). No `NPM_TOKEN` secret is required. Because `pi-shotgrid` includes the `pi-package` keyword and `pi` manifest, npmjs.org releases are automatically indexed on [pi.dev/packages](https://pi.dev/packages).
   - **GitHub Packages**: adds the `@shawnden-coder/` scope, rewrites `shotgrid-cli`'s `shotgrid-js-sdk` dependency to `npm:@shawnden-coder/shotgrid-js-sdk@<range>`, and publishes the mirror using `GITHUB_TOKEN` with a step-local `.npmrc`.

Each package on npmjs.com only needs **one Trusted Publisher** configured for **GitHub Actions** (`ShawnDen-coder` / `shotgrid-js-sdk` / `publish.yml`).

Run local release checks without publishing credentials:

```sh
pnpm test:release
pnpm build
pnpm test:package
```

To re-run a single destination or create a missing GitHub Release, open **Actions → Publish → Run workflow** on `master`, enter the original tag (e.g. `sdk-1.2.2`, `cli-0.3.2`, or `pi-shotgrid-0.1.2`), and choose `target`: `all`, `npm`, `gpr`, or `release`. Do not retag.
