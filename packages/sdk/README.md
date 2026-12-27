[English](README.md) · [简体中文](README.zh-CN.md)

# shotgrid-js-sdk

TypeScript SDK for **Autodesk Flow Production Tracking (ShotGrid / Shotgun)** with typed fluent queries, OAuth token management, and Python-style entity methods. Built for Node.js 22+ server tools, pipelines, and full-stack TypeScript applications.

- Dual **ESM + CommonJS** builds with bundled TypeScript declarations
- **Immutable, lazy** fluent queries with selected-field type inference
- **Single runtime dependency** (`axios`) — no oRPC, React, Vue, Zod, or logging library bundled
- **Type-only subpath** `shotgrid-js-sdk/types` for safe browser DTO sharing

## Install

Install directly from **npmjs.org** (no login required):

```sh
npm install shotgrid-js-sdk
# or
pnpm add shotgrid-js-sdk
```

> **GitHub Packages mirror:** Also published as `@shawnden-coder/shotgrid-js-sdk`. Note that GitHub Packages' npm registry requires authentication (a classic PAT with `read:packages`) even for public packages:
>
> ```sh
> npm login --scope=@shawnden-coder --auth-type=legacy --registry=https://npm.pkg.github.com
> npm install @shawnden-coder/shotgrid-js-sdk
> ```

> **Building from source?** Run `pnpm install --frozen-lockfile`, `pnpm --filter shotgrid-js-sdk build`, and `pnpm --filter shotgrid-js-sdk pack` at the repository root, then install the local `.tgz`.

## Quick start (server)

Create one client provider per site/identity and reuse it across routes, services, and jobs so concurrent requests share authentication and rotating tokens:

```ts
// server/shotgrid.ts
import { ShotGridClient, createClientProvider } from 'shotgrid-js-sdk'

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

Never instantiate `createClientProvider(...)` inside a route handler or React/Vue component. Reuse it only when the site, identity, and permission scope match. See [Client lifecycle and tenant isolation](docs/client-lifecycle.md).

## Keep credentials out of browsers

Keep ShotGrid credentials on your server and expose a bounded application endpoint to browser code. Import only types via the `/types` subpath:

```ts
// Browser code — erased at runtime, zero SDK code bundled
import type { SelectedEntity } from 'shotgrid-js-sdk/types'

type AssetDto = SelectedEntity<'Asset', readonly ['code', 'sg_status_list']>

export async function loadAssets(projectId: number, signal?: AbortSignal): Promise<AssetDto[]> {
  const response = await fetch(`/api/assets?projectId=${projectId}`, { signal })
  if (!response.ok) throw new Error('Could not load assets.')
  return response.json()
}
```

The repository includes runnable recipes for plain HTTP, **oRPC**, **React Query**, **Vue Query**, and **SSR** under [`examples/fullstack/`](examples/fullstack). See [Full-stack integration](docs/fullstack.md).

## Core APIs at a glance

| Capability | Example | Notes |
| --- | --- | --- |
| Fluent query | `sg.query('Asset').where('code', 'is', 'Hero').select('code').first()` | Immutable, lazy, no implicit caching |
| Python-style read | `sg.findOne('Asset', [['code', 'is', 'Hero']], ['code'])` | `find`, `findOne`, `iterate` |
| Mutations | `sg.create(...)`, `sg.update(..., modes?)`, `sg.delete(...)`, `sg.revive(...)` | Multi-entity `set` / `add` / `remove` modes |
| Batch & summary | `sg.batch(requests)`, `sg.summarize(entity, filters, fields, options)` | Atomic REST batch, server-side aggregation |
| Schema | `sg.schema.entityRead()`, `sg.schema.fieldRead('Asset')` | Unwraps REST envelopes |
| Dynamic entities | `sg.dynamic.findOne(entityName, filters, fields)` | For runtime/custom entity names |
| Single-part files | `sg.files.upload(...)`, `sg.files.downloadThumbnail(...)` | Isolated signed upload without site token |
| Raw REST | `sg.rest.search('assets', { filters: [] })` | Preserves original wire envelope & endpoint names |

```ts
// Branch reusable fluent queries without mutating the base builder
const projectAssets = getShotGrid()
  .query('Asset')
  .where('project', 'is', { type: 'Project', id: 123 })

const hero = await projectAssets.where('code', 'is', 'Hero').select('code', 'project').first()
const inProgress = await projectAssets.where('sg_status_list', 'is', 'ip').select('code').all()
```

- `first()` / `findOne()` return one flat entity or `null`.
- `all()` / `find()` return flat entity arrays.
- Nothing is sent over HTTP until you call a terminal method (`all`, `first`, or `iterate`).
- Use `iterate()` for large datasets and TanStack Query (or similar) for UI caching.

## Error handling, logging, and scope

- **Errors**: HTTP and auth failures throw `ShotGridClientError` (`kind: 'http_error' | 'auth_failed' | 'unexpected'`). Standalone token exchanges throw `AuthServiceError`. Error `cause` is non-enumerable to avoid accidental JSON serialization, but never pass raw SDK errors to browsers.
- **Logging**: Opt-in via `logger` and silent by default. No Node logger library or environment variable lookup is used; auth logs omit raw errors and secrets, and logger errors never break requests.
- **Replay safety**: Default `authReplay` is `'always'` (one recovery attempt on 401). Set `'read-only'` or `'never'` for single-attempt writes. Network/server write failures are never automatically replayed.
- **Current boundaries**: `sg.files` covers single-part attachments and thumbnails only. Multipart uploads, text-search compatibility, filter presets, schema writes, and schema-to-TypeScript generation are not included in the high-level API. Dates stay API strings. Tests use protocol fixtures rather than a live ShotGrid site.

## Documentation

- [Usage, authentication, and fluent queries](docs/usage.md)
- [Client lifecycle, performance, and tenant isolation](docs/client-lifecycle.md)
- [Full-stack integration (HTTP, oRPC, React, Vue, SSR)](docs/fullstack.md)
- [Python compatibility and migration guide](docs/python-compatibility.md)
- [Dependencies and runtime validation](docs/dependencies.md)
- [Module architecture](docs/architecture.md)
- [Typed workflow example](examples/python-compatible.ts)

Looking for the terminal CLI or Pi coding agent plugin? Visit the [monorepo overview](https://github.com/ShawnDen-coder/shotgrid-js-sdk#readme).
