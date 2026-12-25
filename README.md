[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-js-sdk

[Read online](https://shawnden-coder.github.io/shotgrid-js-sdk/en/)

TypeScript SDK for Autodesk Flow Production Tracking (ShotGrid / Shotgun), with typed fluent queries, OAuth token management, and Python-style entity methods. Built for server tools and full-stack TypeScript applications.

The workspace members `shotgrid-js-sdk` and `shotgrid-cli` have sources in `packages/sdk/src/` and `packages/cli/src/`. Both publish independently to GitHub Packages under `@shawnden-coder`. The private `shotgrid-workspace` root is not published.

## Server: initialize once, reuse across routes

```ts
// server/shotgrid.ts — import this provider from your server routes/services
import { ShotGridClient, createClientProvider } from '@shawnden-coder/shotgrid-js-sdk'

export const getShotGrid = createClientProvider(() => new ShotGridClient({
  baseUrl: process.env.SHOTGRID_BASE_URL!,
  auth: {
    type: 'script',
    scriptName: process.env.SHOTGRID_SCRIPT_NAME!,
    scriptKey: process.env.SHOTGRID_SCRIPT_KEY!,
  },
}))
```

```ts
// server/assets.ts
import { getShotGrid } from './shotgrid'

export async function listAssets(projectId: number) {
  return getShotGrid()
    .query('Asset')
    .where('project', 'is', { type: 'Project', id: projectId })
    .select('code', 'sg_status_list')
    .orderBy('code')
    .limit(50)
    .all()
}
```

The provider constructs one client lazily per provider instance. That client shares its in-flight authentication and rotating token pair. Export the provider once; do not create it inside every handler or component. Reuse it only for the same site, identity and permission scope. [Lifecycle and multi-user guidance](packages/sdk/docs/client-lifecycle.md).

## Frontend: call your application API

Keep script credentials on the server. Your authenticated route checks project access and returns a bounded list; a [plain HTTP example](packages/sdk/examples/fullstack/server/http.ts) is included.

```ts
// Browser code — import only the DTO type, not the credential-bearing server module
import type { SelectedEntity } from '@shawnden-coder/shotgrid-js-sdk/types'

type AssetDto = SelectedEntity<'Asset', readonly ['code', 'sg_status_list']>

export async function loadAssets(projectId: number, signal?: AbortSignal): Promise<AssetDto[]> {
  const response = await fetch(`/api/assets?projectId=${projectId}`, { signal })
  if (!response.ok) throw new Error('Could not load assets.')
  return response.json()
}
```

Want end-to-end inferred inputs/results? The [oRPC example](packages/sdk/docs/fullstack.md) includes a validated router, Fetch handler, typed browser client, and React hooks / Vue composables built on TanStack Query. These are application recipes, not required SDK dependencies. SSR can call the same router directly without an HTTP loopback.

## Install

Sign in to GitHub Packages with your GitHub username and a personal access token (classic) with `read:packages`. Enter the token at the password prompt. Scope the registry to `@shawnden-coder` and keep credentials out of Git.

The install commands require a published SDK version on GitHub Packages. If none is available, run `pnpm install --frozen-lockfile`, `pnpm --filter shotgrid-js-sdk build` and `pnpm --filter shotgrid-js-sdk pack` at the repository root. Install the local `.tgz` in your app and import it as `shotgrid-js-sdk` without the scope.

```sh
npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
npm install @shawnden-coder/shotgrid-js-sdk
# or
pnpm add @shawnden-coder/shotgrid-js-sdk
```

The SDK supports Node.js 22+ and provides TypeScript declarations for ESM and CommonJS.

## Query your way

```ts
// Fluent: immutable, lazy builders with selected-field and operand inference
const base = getShotGrid().entity('Asset').query()
  .where('project', 'is', { type: 'Project', id: 123 })

const hero = await base.where('code', 'is', 'Hero').select('code', 'project').first()
const active = await base.where('sg_status_list', 'is', 'ip').select('code').all()

// Python-style calls remain available
const same = await getShotGrid().findOne('Asset', [['code', 'is', 'Hero']], ['code', 'project'])
```

`first()` / `findOne()` return an entity or `null`. `all()` / `find()` return flat entity arrays. No HTTP happens until a terminal call. Builders can be branched; they do not cache results. Use `iterate()` for large result sets and application query libraries for UI result caching.

Typed CRUD, batch operations, summaries and schema reads are also available. `sg.rest` preserves the original REST wire format. Extend the entity registry for your studio's fields.

- [Usage, authentication and fluent API](packages/sdk/docs/usage.md)
- [Client lifecycle, performance and tenant isolation](packages/sdk/docs/client-lifecycle.md)
- [HTTP, oRPC, React, Vue and SSR integration](packages/sdk/docs/fullstack.md)
- [Python compatibility and migration](packages/sdk/docs/python-compatibility.md)
- [Dependencies and runtime validation](packages/sdk/docs/dependencies.md)
- [Typed workflow example](packages/sdk/examples/python-compatible.ts)

## Scope and logging

Core runtime dependencies do not include oRPC, React, Vue, a query cache, or a logging library. Logging is opt-in, defaults to silence, and uses no Node-specific logger or environment lookup. Built-in auth logs omit raw errors and credentials; logger failures do not alter request behavior.

Error causes are retained for debugging but are non-enumerable to avoid accidentally serializing Axios configuration. That does not make whole errors safe to send to browsers: expose application-level messages and selected fields, as the examples do.

`sg.files` supports single-part file and thumbnail transfers. Full Python parity, multipart uploads, text-search compatibility, filter presets, schema writes, and Schema-to-TypeScript generation remain outside the current high-level API. Dates remain API strings. Tests use protocol fixtures rather than a real ShotGrid site.

## Offline CLI (phase A)

Using a coding agent? [Install the `shotgrid-cli` skill from GitHub](https://github.com/ShawnDen-coder/shotgrid-js-sdk/blob/master/docs/cli/install-skill.md).

The CLI is a separate package. After signing in to GitHub Packages as above, run `npm install -g @shawnden-coder/shotgrid-cli`, then `shotgrid --help`. To run from source with Node.js 22+ and the pinned pnpm version, run these commands from the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --dir packages/cli build
pnpm --silent cli --help
pnpm --silent cli commands --json
pnpm --silent cli commands entity --json
pnpm --silent cli describe entity find --json
pnpm --silent cli entity find Task --fields content,due_date --limit 5 --validate --json
```

`commands` lists resources. Search with `--search find` or page with `--effect read --limit 1 --offset 0`. Follow `meta.nextOffset` until null. `describe` supplies input and output JSON Schemas, examples and extra constraints. **Pass --validate** to `entity find`. It returns normalized input and unchecked items only. It loads no credentials, makes no network calls and returns no records. The default limit is 25 (1–500); pages start at 1. Field existence, status values and site permissions remain unchecked.

For complex filters, save this example as UTF-8 in `query.json`:

```json
{
  "entity": "Task",
  "fields": ["content", "task_assignees"],
  "filters": {
    "filter_operator": "all",
    "filters": [
      ["project", "is", {"type": "Project", "id": 91}],
      ["sg_status_list", "in", ["ip", "wtg"]]
    ]
  },
  "limit": 25
}
```

```sh
node packages/cli/dist/main.js entity find --input query.json --validate --json
```

Use `--input -` for piped JSON. Do not mix JSON with an entity positional, fields or pagination flags. Duplicate keys, unknown properties and repeated scalar flags fail validation. JSON limits are 1 MiB, 32 levels and 10000 values including containers. The CLI never prompts. Input waits default to 30 seconds; adjust with `--timeout-ms`.

Scripts should invoke the built entry directly. With `--json`, success writes one JSON document to stdout only; failure writes one to stderr only. Exit 0 means success, 2 command or input error, 6 input timeout and 1 internal error. For example, `--limit 0` returns `INVALID_INPUT`. Correct `error.path` before retrying. Root `pnpm test` includes CLI process tests. See the [design proposal](docs/cli/brief.md) for later phases, which are not implemented.

## Development

[CONTRIBUTING.md](CONTRIBUTING.md) covers Biome, pre-commit checks, type assertions, browser builds and package checks. [Module architecture](packages/sdk/docs/architecture.md) describes the internal boundaries.

References: [Python SDK](https://developers.shotgridsoftware.com/python-api/reference.html), [REST API](https://developers.shotgridsoftware.com/rest-api/).
