/**
 * A failed call for database credentials: AWS Sign-In's `CreateOAuth2TokenWithIAM`, for the
 * branch's Postgres relay, or, for a local development stack, the stack's database connection
 * route.
 *
 * `errorType` is the service's wire error type (`AccessDeniedException`, `ValidationException`,
 * `ThrottlingException`, `InternalServerException`, or OAuth's `error`, such as
 * `invalid_target`). A local
 * development stack's refusal is `LocalBackendOutdated` (the stack has no database connection
 * route: it is older than this SDK) or `LocalBackendRefused` (any other refusal, with the stack's
 * own message).
 */
export class DatabaseConnectorError extends Error {
  override readonly name = 'DatabaseConnectorError'
  /**
   * The service's `x-amzn-requestid` for the failed call, when it sent one. Quote it when you
   * report the failure, so the call can be found in the service's logs.
   */
  readonly requestId?: string

  constructor(
    /**
     * The service's wire error type; `InvalidResponse` for a malformed 2xx body; `RequestFailed`
     * when no response arrived (network failure, unresolvable AWS credentials), with the
     * underlying error as `cause`.
     */
    readonly errorType: string,
    /** The HTTP status of the API response, or 0 when there was none. */
    readonly status: number,
    message: string,
    options?: { cause?: unknown; requestId?: string }
  ) {
    super(message, options)
    this.requestId = options?.requestId
  }
}

/** The call an error came from: its name, the fix for each error type, and its 2xx shape. */
export interface CredentialOperation {
  readonly name: string
  readonly resolutions: Readonly<Record<string, string>>
  /** Why a 2xx body was refused; never quotes the body, which may hold a credential. */
  readonly invalidResponse: string
}

export const CREATE_OAUTH2_TOKEN_WITH_IAM: CredentialOperation = {
  name: 'Sign-In CreateOAuth2TokenWithIAM',
  resolutions: {
    AccessDeniedException:
      'The signing principal needs `signin:CreateOAuth2Token` to mint a token for the relay, and ' +
      '`amplifygen3:Connect` on the branch to connect with it.',
  },
  invalidResponse:
    'Sign-In CreateOAuth2TokenWithIAM returned a body without the expected access_token and ' +
    'expires_in fields.',
}

export const LOCAL_DATABASE_CONNECTION: CredentialOperation = {
  name: 'Local database connection',
  resolutions: {},
  invalidResponse:
    'The local development stack returned a database connection without the expected port, ' +
    'user, database and password fields.',
}

/**
 * Build the error for a local development stack's non-2xx answer. A 404 means the stack has no
 * database connection route, so it is older than this SDK. Otherwise the message is the stack's
 * own: the body's `message`, else its `error` (which is a code when `message` is present).
 */
export function localErrorFromResponse(response: Response, body: unknown): DatabaseConnectorError {
  const name = LOCAL_DATABASE_CONNECTION.name
  if (response.status === 404) {
    return answeredError(
      response,
      'LocalBackendOutdated',
      `${name} failed (404): the local development stack is older than this SDK and has no ` +
        'database connection route. Update `aws amplifygen3`, then run `aws amplifygen3 local run` ' +
        'to pull the current release. A backend URL that is not a local development stack answers ' +
        '404 too.'
    )
  }
  const serverMessage = stringField(asRecord(body), 'message', 'error')
  return answeredError(
    response,
    'LocalBackendRefused',
    `${name} failed (${response.status})` + (serverMessage ? `: ${serverMessage}` : '')
  )
}

/** Wrap a failure that produced no response (transport, credential resolution). */
export function requestFailed(
  operation: CredentialOperation,
  origin: string,
  cause: unknown
): DatabaseConnectorError {
  const detail = cause instanceof Error ? cause.message : String(cause)
  return new DatabaseConnectorError(
    'RequestFailed',
    0,
    `${operation.name} request to ${origin} failed: ${detail}`,
    { cause }
  )
}

/**
 * Build the error for a non-2xx response. The message is the body's `message` (API Gateway's
 * `Message`, OAuth's `error_description`); the type is resolved as {@link errorTypeOf} describes.
 */
export function errorFromResponse(
  operation: CredentialOperation,
  response: Response,
  body: unknown
): DatabaseConnectorError {
  const record = asRecord(body)
  const errorType = errorTypeOf(
    response.headers.get('x-amzn-errortype') ?? stringField(record, '__type', 'code', 'error')
  )
  const serverMessage = serverMessageOf(body)
  const resolution = operation.resolutions[errorType]
  return answeredError(
    response,
    errorType,
    `${operation.name} failed (${response.status} ${errorType})` +
      (serverMessage ? `: ${serverMessage}` : '') +
      (resolution ? ` ${resolution}` : '')
  )
}

/** An error body's message: `message`, API Gateway's `Message`, or OAuth's `error_description`. */
function serverMessageOf(body: unknown): string | undefined {
  return stringField(asRecord(body), 'message', 'Message', 'error_description')
}

/** Build the error for a 2xx response whose body is not a token. */
export function invalidResponse(
  operation: CredentialOperation,
  response: Response
): DatabaseConnectorError {
  return answeredError(response, 'InvalidResponse', operation.invalidResponse)
}

/**
 * An error for a call the service answered. It carries the response's `x-amzn-requestid` as
 * `requestId`, and the message ends with it, when the response has one.
 */
function answeredError(
  response: Response,
  errorType: string,
  message: string
): DatabaseConnectorError {
  const requestId = response.headers.get('x-amzn-requestid') || undefined
  return new DatabaseConnectorError(
    errorType,
    response.status,
    requestId ? `${message} (request id: ${requestId})` : message,
    { requestId }
  )
}

/**
 * The restJson1 error type: the `X-Amzn-ErrorType` header, else the body's `__type` / `code` (or
 * OAuth's `error`),
 * keeping only what is before the first `:` and after the first `#` (a shape id such as
 * `com.amazonaws.omega#AccessDeniedException` names `AccessDeniedException`).
 */
function errorTypeOf(raw: string | undefined): string {
  if (!raw) return 'UnknownError'
  const beforeColon = raw.split(':')[0]
  return beforeColon.slice(beforeColon.indexOf('#') + 1) || 'UnknownError'
}

/** `body` as a string-keyed record, or `{}` when it is not an object. */
export function asRecord(body: unknown): Record<string, unknown> {
  return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
}

function stringField(record: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string') return value
  }
  return undefined
}
