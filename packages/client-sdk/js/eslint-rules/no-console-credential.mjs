// No session, token, credential or user record in a `console` call.
//
// A browser console is a sink: extensions, error reporters and shared machines keep what it
// prints, and customers copy the SDK's examples into their apps. So `console.log(session)` hands
// out the bearer JWT and the user's email. The rule judges a value by its name: an identifier,
// or the last property of a member chain, so `session.access_token` is reported and
// `session.user.id` is not. It follows a value into template literals, object literals (keys
// and values), array literals, `JSON.stringify(..)`, `String(..)`, `+` and `??`/`||`/`&&`;
// any other call is assumed to transform its argument (a redactor), and is left alone.

// The last word of a name, which says what the value is (`accessToken` is a token, `tokenType`
// is a type).
const SENSITIVE_LAST_WORDS = new Set([
  'authorization',
  'cookie',
  'cookies',
  'credential',
  'credentials',
  'email',
  'jwt',
  'otp',
  'passwd',
  'password',
  'phone',
  'secret',
  'session',
  'sessions',
  'token',
  'tokens',
  'user',
  'users',
])

// `key` alone is too common to report; these qualifiers make it a credential.
const SENSITIVE_KEY_QUALIFIERS = new Set(['api', 'private', 'role', 'secret', 'signing'])

// Split `accessToken`, `access_token` and `ACCESS-TOKEN` into lower-case words.
function words(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s_\-$]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase())
}

export function isSensitiveName(name) {
  const ws = words(name)
  const last = ws.at(-1)
  if (last === undefined) return false
  if (SENSITIVE_LAST_WORDS.has(last)) return true
  if (last === 'apikey') return true
  return last === 'key' && ws.length > 1 && SENSITIVE_KEY_QUALIFIERS.has(ws.at(-2))
}

function propertyName(member) {
  if (!member.computed && member.property.type === 'Identifier') return member.property.name
  if (member.property.type === 'Literal' && typeof member.property.value === 'string') {
    return member.property.value
  }
  return undefined
}

function propertyKeyName(property) {
  if (!property.computed && property.key.type === 'Identifier') return property.key.name
  if (property.key.type === 'Literal' && typeof property.key.value === 'string') {
    return property.key.value
  }
  return undefined
}

function isConsole(callee) {
  if (callee.type !== 'MemberExpression') return false
  const obj = callee.object
  if (obj.type === 'Identifier') return obj.name === 'console'
  // `window.console.log`, `globalThis.console.log`
  return obj.type === 'MemberExpression' && propertyName(obj) === 'console'
}

// Calls that print their argument as-is.
function isPassThroughCall(callee) {
  if (callee.type === 'Identifier') return callee.name === 'String'
  return (
    callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    callee.object.name === 'JSON' &&
    propertyName(callee) === 'stringify'
  )
}

// The name of each sensitive value the expression prints.
function* sensitiveNames(node) {
  switch (node.type) {
    case 'Identifier':
      if (isSensitiveName(node.name)) yield node.name
      return
    case 'MemberExpression': {
      const name = propertyName(node)
      if (name !== undefined && isSensitiveName(name)) yield name
      return
    }
    case 'ChainExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
    case 'TSSatisfiesExpression':
    case 'SpreadElement':
    case 'AwaitExpression':
      yield* sensitiveNames(node.expression ?? node.argument)
      return
    case 'TemplateLiteral':
      for (const e of node.expressions) yield* sensitiveNames(e)
      return
    case 'ArrayExpression':
      for (const e of node.elements) if (e) yield* sensitiveNames(e)
      return
    case 'ObjectExpression':
      // A key names what its value is (`{ token: resp.data }`), so either one can report.
      for (const p of node.properties) {
        if (p.type !== 'Property') {
          yield* sensitiveNames(p)
          continue
        }
        const key = propertyKeyName(p)
        if (key !== undefined && isSensitiveName(key)) yield key
        // A shorthand's value is its key, already judged.
        if (!p.shorthand) yield* sensitiveNames(p.value)
      }
      return
    case 'LogicalExpression':
      yield* sensitiveNames(node.left)
      yield* sensitiveNames(node.right)
      return
    case 'BinaryExpression':
      // A comparison or arithmetic yields a boolean or number; only `+` carries the value.
      if (node.operator === '+') {
        yield* sensitiveNames(node.left)
        yield* sensitiveNames(node.right)
      }
      return
    case 'ConditionalExpression':
      yield* sensitiveNames(node.consequent)
      yield* sensitiveNames(node.alternate)
      return
    case 'CallExpression':
      if (isPassThroughCall(node.callee) && node.arguments[0]) {
        yield* sensitiveNames(node.arguments[0])
      }
      return
    default:
      return
  }
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      credential:
        "Do not print '{{name}}' to the console: a session, token or user record carries a bearer credential or PII. Log the event name or a non-secret id instead.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isConsole(node.callee)) return
        for (const arg of node.arguments) {
          for (const name of sensitiveNames(arg)) {
            context.report({ node: arg, messageId: 'credential', data: { name } })
          }
        }
      },
    }
  },
}
