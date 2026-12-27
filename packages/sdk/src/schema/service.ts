import { snakeCase } from '../entities/names'
import type { RestClient } from '../http/rest-client'
import type { EntityType, JsonApiResponse, OperationOptions } from '../types'

import type { EntitySchemaInfo, FieldSchemaInfo } from '../types/metadata'

export class SchemaService {
  private readonly rest: RestClient
  constructor(rest: RestClient) {
    this.rest = rest
  }

  async entityRead(
    projectId?: number,
    options?: OperationOptions,
  ): Promise<Record<string, EntitySchemaInfo>> {
    const response = await this.rest.schema<JsonApiResponse<Record<string, EntitySchemaInfo>>>(
      undefined,
      projectId,
      options,
    )
    return response.data
  }

  async fieldRead(
    entity: EntityType,
    field?: string,
    projectId?: number,
    options?: OperationOptions,
  ): Promise<Record<string, FieldSchemaInfo>> {
    const base = `/schema/${encodeURIComponent(snakeCase(entity))}/fields`
    const params = projectId === undefined ? undefined : { project_id: projectId }
    if (field) {
      // A single field endpoint returns that field's schema directly.
      const response = await this.rest.get<JsonApiResponse<FieldSchemaInfo>>(
        `${base}/${encodeURIComponent(field)}`,
        params,
        options,
      )
      return { [field]: response.data }
    }
    const response = await this.rest.get<JsonApiResponse<Record<string, FieldSchemaInfo>>>(
      base,
      params,
      options,
    )
    return response.data
  }
}
