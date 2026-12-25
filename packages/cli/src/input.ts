export class InputError extends Error {
  readonly path?: string
  readonly code: string
  constructor(message: string, path?: string, code = 'INVALID_INPUT') {
    super(message)
    this.path = path
    this.code = code
  }
}
