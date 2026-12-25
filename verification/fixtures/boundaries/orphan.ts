// Deliberate cross-package edges. Both must fail even without an entry point.
import type { ShotGridClient } from '../../../packages/sdk/src/index'

export * from '../../../packages/cli/src/find.js'
export type Client = ShotGridClient
