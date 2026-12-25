[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

# Contributing

The project builds TypeScript into ESM, CommonJS, and a bundled declaration file. Use Node.js 22 for the same runtime as CI. The packageManager field pins pnpm; pnpm-workspace.yaml explicitly permits the esbuild install script used by the build tools.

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

In a source checkout, run `pnpm formal` separately to check the SDK and CLI models. See `verification/README.md` for prerequisites and shared fixtures.

The private root runs workspace tasks. `packages/sdk` and `packages/cli` own their versions and dependencies. Run `pnpm --filter shotgrid-js-sdk test` or `pnpm --filter shotgrid-cli test` separately. `pnpm lint:boundaries` checks production imports and manifests for reverse or private dependencies. Edit SDK guides in `packages/sdk/docs/`. Only the root README, contributing guides and CLI brief are copied for SDK packaging.

- `docs:check` checks English/Chinese section and code-block parity, table sizes, language switches and local links. Update both languages together.
- `typecheck` checks source/examples, runtime test types, and expected TypeScript failures in `packages/sdk/tests/types.test-d.ts`.
- `test` uses Axios adapter fixtures; it never requires a real ShotGrid site or live credentials.
- `test:package` runs ESM/CommonJS package smoke tests and compiles a consumer against the built declaration file. Run build first.
- `fmt` formats supported files with Biome. `lint` runs Biome formatting, import organization and recommended lint rules; `lint:fix` applies safe fixes.

When changing compatibility behavior, update [the Python contract](packages/sdk/docs/python-compatibility.md) and add a fixture for the observable difference. Protocol fixtures are not live-server parity verification. Keep private site URLs, credentials and returned production data out of fixtures.

See [module architecture](packages/sdk/docs/architecture.md) before adding new code. Environment examples use server-side `SHOTGRID_*` variables; do not put script keys into a bundled browser example.

## Pre-commit

`pnpm install` runs a prepare script that installs Lefthook in a repository checkout. CI and production-only installs skip hook setup. The dependency's own postinstall is disabled; our script controls setup explicitly. `pnpm hooks:install` can reinstall hooks manually.

Pre-commit checks staged files with Biome and runs the full source/example/test typecheck. It only checks: it does not rewrite, restage or stash partially staged files. CI also checks the full tree so unstaged files cannot hide failures. Biome does not format Markdown/YAML here; maintain those files directly. VS Code settings select Biome and tsx.

## Integration and package checks

Optional oRPC, Zod, React/Vue and TanStack Query packages are exact-pinned development dependencies for the examples. They must not appear in the core runtime imports or peer dependencies. Browser integration tests build both the core and frontend recipes, rejecting Node builtin shims or credential-bearing server modules. The RPC tests exercise real Fetch requests in memory and a direct SSR client; no listening server or real credentials are needed. Hooks/composables are typechecked recipes, not mounted UI tests.

`packages/sdk/tests/package/tsconfig.json` intentionally has no source alias. It checks the actual published declaration files, including the type-only subpath. Source/examples use self-reference aliases so examples keep correct public package imports without requiring a preceding build.

## Independent releases

Use Cocogitto 7.0.0 (`cog`). CI checks Conventional Commits on pull requests. Version each member by its changed paths: `fix` bumps the patch and `feat` the minor. Select one package at a time. Do not run a bare `cog bump --auto`. See the root `cog.toml`.

In a clean, full-history master checkout, run `git fetch origin --tags`. For the first SDK transition only, if no `sdk-*` tag exists, run `git tag sdk-1.2.0 v1.2.0` locally to seed the historical version. Do not push this alias or change the old tags. The CLI starts at the placeholder `0.0.0`.

```sh
cog bump --package cli --auto --dry-run
cog bump --package sdk --auto --dry-run
pnpm test:release
pnpm build
pnpm test:package
```

With release approval, omit `--dry-run` for the chosen package. Cocogitto updates its package.json and CHANGELOG and creates a local commit and tag. Inspect `git show --stat HEAD` and `git tag --points-at HEAD`. Only push the approved version and commit, e.g. `git push --atomic origin HEAD:master refs/tags/cli-0.1.0`. If master is protected, use a PR first and verify the version and changelog at the merged release commit before tagging it. Never push all tags.

Publish runs on stable tags such as `sdk-1.2.1` and `cli-0.1.0`. Verify npm package ownership, the repository's `NPM_TOKEN` and GitHub Packages write permission. After both registries succeed, the workflow creates a GitHub Release from the member changelog. For partial failures, verify published versions, retry only the missing `npm` or `github` registry with the original tag, then select `release` separately. Do not retag.
