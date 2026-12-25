export interface SchemaProperty<T = unknown> {
  value: T
  editable: boolean
}
export interface EntitySchemaInfo {
  name: SchemaProperty<string>
  visible: SchemaProperty<boolean>
}
export interface FieldSchemaInfo {
  data_type: SchemaProperty<string>
  name: SchemaProperty<string>
  visible?: SchemaProperty<boolean>
  readable?: SchemaProperty<boolean>
  editable?: SchemaProperty<boolean>
  mandatory?: SchemaProperty<boolean>
  properties?: {
    valid_types?: SchemaProperty<string[]>
    valid_values?: SchemaProperty<string[]>
    default_value?: SchemaProperty
    [key: string]: unknown
  }
  [property: string]: unknown
}
