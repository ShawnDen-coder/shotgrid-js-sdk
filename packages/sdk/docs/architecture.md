[English](architecture.md) · [简体中文](architecture.zh-CN.md)

# Module architecture

The public client composes services. Services own behavior, adapters own REST differences, and the HTTP layer owns authorization/recovery. Generic Axios configuration does not leak into the typed entity API.

Paths below start at the repository root. The monorepo houses three packages: SDK in `packages/sdk/src/`, CLI in `packages/cli/src/`, and Pi plugin in `packages/pi-shotgrid/extensions/`. After installing the npm package, import the SDK from `shotgrid-js-sdk` rather than source files.

| Module | Responsibility |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| `packages/sdk/src/client-provider.ts` | Explicit, lazy ownership of one client per application identity |
| `packages/sdk/src/entities/builder.ts` | Immutable fluent query state and typed terminal operations |
| `packages/sdk/src/logging.ts` | Optional logger boundary; failures do not affect SDK behavior |
| `packages/sdk/src/client.ts` | Construct services and expose the public API |
| `packages/sdk/src/auth/service.ts` | Token endpoint requests and eligible exchange retries |
| `packages/sdk/src/auth/grants.ts` | Public auth configuration and OAuth form encoding |
| `packages/sdk/src/auth/token-manager.ts` | In-memory token pair, expiry, one in-flight acquisition, external provider |
| `packages/sdk/src/auth/tokens.ts`, `packages/sdk/src/auth/errors.ts` | Token payload validation/conversion and auth error translation |
| `packages/sdk/src/http/transport.ts` | Authorized requests, one 401 recovery, signals, timeout inherited from Axios |
| `packages/sdk/src/http/rest-client.ts` | Raw REST verbs and resource helpers preserving response envelopes |
| `packages/sdk/src/http/paths.ts`, `packages/sdk/src/http/errors.ts` | Safe API paths and HTTP error translation |
| `packages/sdk/src/entities/files.ts` | Attachment and thumbnail fields, isolated signed uploads |
| `packages/sdk/src/http/options.ts` | Per-request limits and cancellable waits for shared authentication |
| `packages/sdk/src/entities/service.ts` | Python-compatible entity operations and pagination |
| `packages/sdk/src/entities/filters.ts`, `packages/sdk/src/entities/query.ts` | Filter translation and Python query defaults |
| `packages/sdk/src/entities/records.ts` | Record flattening and numeric IDs |
| `packages/sdk/src/entities/mutations.ts`, `packages/sdk/src/entities/batch.ts` | Multi-entity writes and atomic batch mapping |
| `packages/sdk/src/entities/names.ts` | API type to REST path naming |
| `packages/sdk/src/entities/repository.ts` | Bound-entity convenience calls, delegating to EntityService |
| `packages/sdk/src/entities/summary.ts` | Summary request adaptation |
| `packages/sdk/src/schema/service.ts` | Schema reads and response shape adaptation |
| `packages/sdk/src/types/` | Public configuration, entity registry, selected fields and wire types |

`packages/sdk/src/index.ts` defines the public SDK entry point. `packages/sdk/src/auth.ts` preserves earlier source imports of `AuthService`; it is not an exported npm subpath.

## Request flow

1. A typed method validates local arguments and translates Python-shaped filters/options.
2. RestClient encodes the endpoint operation; Transport requests a cached token from TokenManager.
3. TokenManager shares authentication or refresh across requests. A refresh-only source never falls back to its consumed original token.
4. Transport sends the operation. On 401 it requests recovery once; network/server write errors propagate without replay.
5. The entity/schema adapter removes the REST envelope and normalizes the result.

A query iterates server pages lazily; `find` collects that iterator. `findOne` caps it to one record. Server next links supply only a page number; their host/path never receives site authorization.

## Extension rules

- Add entity operations to their owning service, not the client constructor or transport.
- Keep REST spelling and wire envelopes in the REST layer. Business methods return Python-style entities.
- Extend EntitySchema/field interfaces for studio types; do not weaken all fields to `any` or a string index signature.
- Do not retry a single-use refresh grant, recreate atomic batches as separate writes, or automatically replay ambiguous writes.
- Add protocol fixture tests for behavior, compilation assertions for type contracts, and package-consumer checks for public declarations.

Vite builds the SDK as a library without a browser entry page. Applications can supply a logger. The SDK does not read environment variables or depend on a logging library.

## Full-stack boundary

Application-specific HTTP/oRPC routers and React/Vue recipes live in `packages/sdk/examples/fullstack/`, outside the core entry point. Optional integration packages are dev dependencies used to verify examples. Browser runtime imports do not reach the server SDK; integration build tests enforce that graph boundary. The `shotgrid-js-sdk/types` export maps only TypeScript declarations and has no runtime condition.

Fluent queries delegate terminal operations to EntityService. Their state is structurally immutable and not a result cache. ClientProvider owns one lazily-created SDK instance and never chooses a global/user cache key.
