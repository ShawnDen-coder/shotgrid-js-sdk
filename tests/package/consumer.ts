import type { EntityLink, ShotGridClient } from 'shotgrid-js-sdk'
import type { SelectedEntity } from 'shotgrid-js-sdk/types'

declare module 'shotgrid-js-sdk' {
  interface AssetFields {
    sg_consumer_label: string | null
  }
  interface EntitySchema {
    ConsumerEntity: { code: string; asset: EntityLink<'Asset'> | null }
  }
}

export async function consumer(sg: ShotGridClient) {
  const asset = await sg.findOne('Asset', [], ['code', 'sg_consumer_label'])
  if (asset) {
    const code: string = asset.code
    const label: string | null = asset.sg_consumer_label
    void [code, label]
    // @ts-expect-error not selected
    asset.project
  }
  const custom = await sg.find('ConsumerEntity', [], ['asset'])
  const type: 'Asset' | undefined = custom[0].asset?.type
  void type
  // @ts-expect-error published field checking must remain strict
  await sg.find('Asset', [], ['not_a_field'])
  // @ts-expect-error example-only extensions must not leak into the package
  await sg.find('Asset', [], ['sg_pipeline_tag'])
}

export async function fluentConsumer(sg: ShotGridClient) {
  const records = await sg.query('Asset').where('id', 'in', [1, 2]).select('code').all()
  const record: SelectedEntity<'Asset', readonly ['code']> = records[0]
  void record
  // @ts-expect-error published fluent operand inference must remain strict
  sg.query('Asset').where('id', 'is', 'bad-id')
  // @ts-expect-error select narrows the public result
  records[0].project
}

export async function runtimeConsumer(sg: ShotGridClient, entity: string, field: string) {
  const row = await sg.dynamic.findOne(entity, [[field, 'is', false]], [field])
  if (row) {
    const id: number = row.id
    // @ts-expect-error runtime values require narrowing
    const invalid: string = row[field]
    void invalid
    await sg.dynamic.update(entity, id, { [field]: true }, undefined, { authReplay: 'never' })
  }
  // @ts-expect-error dynamic field names do not disable operator checks
  await sg.dynamic.find(entity, [[field, 'typo', 1]])
  const events = await sg.find('EventLogEntry', [], ['event_type', 'meta'])
  const eventType: string = events[0].event_type
  const bytes: Uint8Array = await sg.files.downloadThumbnail('Asset', 1)
  const fields = await sg.schema.fieldRead('Task')
  const targets: string[] | undefined = fields.entity.properties?.valid_types?.value
  void [eventType, bytes, targets]
}
