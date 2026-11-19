// Local mode has one rule: `isLocalMode(url, local)` in auth-js `src/lib/helpers.ts` (`local` when
// given, else a loopback host). createClient, createServerAdmin and the database connector each
// grew their own copy of it, and a copy drifts: one entry point missed the `local` override. This
// rule fails a call to `isLoopbackHost`, or a `<x>.local ?? ...` fallback, anywhere but the owner.
const OWNER = /(^|[\\/])auth-js[\\/]src[\\/]lib[\\/]helpers\.ts$/

export default {
  meta: {
    type: 'problem',
    docs: { description: 'Decide local mode only through isLocalMode' },
    schema: [],
    messages: {
      loopback:
        'Decide local mode with isLocalMode(url, local) from @aws-amplifygen3/auth-js, not isLoopbackHost: it is the one rule every entry point applies.',
      fallback:
        'A `local ?? ...` fallback re-implements local mode; call isLocalMode(url, local) from @aws-amplifygen3/auth-js.',
    },
  },
  create(context) {
    if (OWNER.test(context.filename)) return {}
    const named = (node, name) =>
      (node.type === 'ChainExpression' && named(node.expression, name)) ||
      (node.type === 'Identifier' && node.name === name) ||
      (node.type === 'MemberExpression' && !node.computed && node.property.name === name)
    return {
      CallExpression(node) {
        if (named(node.callee, 'isLoopbackHost')) context.report({ node, messageId: 'loopback' })
      },
      LogicalExpression(node) {
        if (node.operator === '??' && named(node.left, 'local')) {
          context.report({ node, messageId: 'fallback' })
        }
      },
    }
  },
}
