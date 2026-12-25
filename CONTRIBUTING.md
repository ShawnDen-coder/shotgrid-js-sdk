[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-CN.md)

# Contributing

Run the commands below from the repository root. Use Node.js 22 as in CI and the pnpm version in the root `package.json` `packageManager` field. The SDK builds ESM, CommonJS and bundled declarations. The CLI builds the `shotgrid` executable.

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
- `typecheck` checks both packages’ sources, SDK examples and tests, and type assertions in `packages/sdk/tests/types.test-d.ts`.
- `test` runs SDK protocol tests and offline CLI tests without a site or credentials. The SDK HTTP timeout test uses a local loopback port.
- Run `pnpm build` before `pnpm test:package`. Package checks install both archives separately and verify SDK ESM, CommonJS and types, plus the CLI executable and exit codes.
- `fmt` formats supported files with Biome. `lint` runs Biome formatting, import organization and recommended lint rules; `lint:fix` applies safe fixes.

When changing compatibility behavior, update [the Python contract](packages/sdk/docs/python-compatibility.md) and add a fixture for the observable difference. Protocol fixtures are not live-server parity verification. Keep private site URLs, credentials and returned production data out of fixtures.

See [module architecture](packages/sdk/docs/architecture.md) before adding new code. Environment examples use server-side `SHOTGRID_*` variables; do not put script keys into a bundled browser example.

## Documentation site

Run `pnpm docs:dev` from the repository root to preview the bilingual site at the printed local URL under `/shotgrid-js-sdk/`. Run `pnpm docs:build` to check the production site and `pnpm docs:preview` to serve the built files. Edit the existing Markdown sources, not the generated files under `docs/site/.generated` or `docs/site/dist`. Add new published pages to `docs/site/pages.mjs` in both languages.

To enable deployment, select **Settings → Pages → Build and deployment → Source → GitHub Actions**. The Documentation workflow builds on pull requests and deploys only from `master`. Use **Actions → Documentation → Run workflow** on `master` to redeploy manually.

## Pre-commit

`pnpm install` runs a prepare script that installs Lefthook in a repository checkout. CI and production-only installs skip hook setup. The dependency's own postinstall is disabled; our script controls setup explicitly. `pnpm hooks:install` can reinstall hooks manually.

Pre-commit checks staged files with Biome and runs the full source/example/test typecheck. It only checks: it does not rewrite, restage or stash partially staged files. CI also checks the full tree so unstaged files cannot hide failures. Biome does not format Markdown/YAML here; maintain those files directly. VS Code settings select Biome and tsx.

## Integration and package checks

Optional oRPC, Zod, React/Vue and TanStack Query packages are exact-pinned development dependencies for the examples. They must not appear in the core runtime imports or peer dependencies. Browser integration tests build both the core and frontend recipes, rejecting Node builtin shims or credential-bearing server modules. The RPC tests exercise real Fetch requests in memory and a direct SSR client; no listening server or real credentials are needed. Hooks/composables are typechecked recipes, not mounted UI tests.

`packages/sdk/tests/package/tsconfig.json` intentionally has no source alias. It checks the actual published declaration files, including the type-only subpath. Source/examples use self-reference aliases so examples keep correct public package imports without requiring a preceding build.

## Independent releases

After a merge to `master`, CI waits for quality, both package checks and formal verification before calling Release. Cocogitto 7.0.0 determines each version from changed paths and Conventional Commits. For example, a `fix` affecting only SDK code bumps only the SDK patch version. Members without qualifying commits are skipped.

1. Preview: select `master` in **Actions → Release → Run workflow**. The default previews automatic bumps for both members. You can also select one member or try `patch`, `minor` or `major`. Manual runs generate versions and changelogs only in the temporary checkout. Review the run summary. Nothing is pushed or published.
2. Automatic bump: the runner maps the legacy `v1.2.0` to a local `sdk-1.2.0` for the first SDK bump. It never pushes that alias. Release changes only each affected member's `package.json` and changelog. It pushes the version commits and new tags atomically with the built-in `GITHUB_TOKEN`, without another PR. If branch or tag rules reject the push, nothing is published.
3. Automatic publication: Release calls Publish directly for each new tag. Before merging, verify that Actions can update `master`, create tags and GitHub Releases, and publish as described below.

Local checks require no publishing credentials:

```sh
pnpm test:release
pnpm build
pnpm test:package
```

Publish uses only the built-in `GITHUB_TOKEN` with `packages: write` and `contents: write`. It adds the `@shawnden-coder/` scope, publishes to GitHub Packages, then creates a GitHub Release. A maintainer pushing a stable tag such as `sdk-1.2.1` or `cli-0.1.0` also triggers Publish. If the package exists but its release is missing, select `master` in **Actions → Publish → Run workflow**, enter the original tag and choose `target: release`. Use `both` only if the package version has not been uploaded. Do not retag.
