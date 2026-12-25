import type { OperationOptions } from './client-options'
import type { FieldSchemaInfo } from './metadata'
import type { FilterOperator, FindOptions, MultiEntityUpdateMode } from './query'
import type { BaseEntity, EntityType } from './schema'
import type { SummaryOptions, SummaryResult, SummaryType } from './summary'

export type DynamicEntity = BaseEntity & Record<string, unknown>
export type DynamicFilterCondition = readonly [string, FilterOperator, unknown, ...unknown[]]
export interface DynamicFilterGroup {
  filter_operator: 'all' | 'any'
  filters: readonly (DynamicFilterCondition | DynamicFilterGroup)[]
}
export type DynamicFilters = DynamicFilterGroup | DynamicFilterGroup['filters']
export interface DynamicFindOptions extends Omit<FindOptions, 'order'> {
  order?: readonly { field_name: string; direction: 'asc' | 'desc' }[]
}

/** Same protocol and methods as the static API, with runtime names and unknown field values. */
export interface DynamicOperations {
  fieldRead(
    entity: string,
    field?: string,
    projectId?: number,
    options?: OperationOptions,
  ): Promise<Record<string, FieldSchemaInfo>>
  find(
    entity: string,
    filters: DynamicFilters,
    fields?: readonly string[],
    options?: DynamicFindOptions,
  ): Promise<DynamicEntity[]>
  findOne(
    entity: string,
    filters: DynamicFilters,
    fields?: readonly string[],
    options?: Omit<DynamicFindOptions, 'page' | 'limit'>,
  ): Promise<DynamicEntity | null>
  iterate(
    entity: string,
    filters: DynamicFilters,
    fields?: readonly string[],
    options?: DynamicFindOptions,
  ): AsyncGenerator<DynamicEntity>
  create(
    entity: string,
    data: Record<string, unknown>,
    returnFields?: readonly string[],
    options?: OperationOptions,
  ): Promise<DynamicEntity>
  update(
    entity: string,
    id: number,
    data: Record<string, unknown>,
    modes?: Record<string, MultiEntityUpdateMode>,
    options?: OperationOptions,
  ): Promise<DynamicEntity>
  delete(entity: string, id: number, options?: OperationOptions): Promise<boolean>
  revive(entity: string, id: number, options?: OperationOptions): Promise<boolean>
  summarize(
    entity: string,
    filters: DynamicFilters,
    summaryFields: readonly { field: string; type: SummaryType }[],
    options?: SummaryOptions<EntityType, string>,
  ): Promise<SummaryResult>
}
