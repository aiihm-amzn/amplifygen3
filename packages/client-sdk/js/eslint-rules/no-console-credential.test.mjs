import assert from 'node:assert/strict'
import { test } from 'node:test'

import { RuleTester } from 'eslint'
import tseslint from 'typescript-eslint'

import rule from './no-console-credential.mjs'
import { isSensitiveName } from './no-console-credential.mjs'

RuleTester.describe = (_name, fn) => fn()
RuleTester.it = (name, fn) => test(name, fn)
const tester = new RuleTester({
  languageOptions: { parser: tseslint.parser, parserOptions: { ecmaFeatures: { jsx: true } } },
})

const error = (name) => ({ messageId: 'credential', data: { name } })

tester.run('no-console-credential', rule, {
  valid: [
    'console.log(event)',
    "console.log('auth event:', event, 'userId:', session?.user?.id ?? null)",
    "console.log('Error verifying token:', error.message)",
    "console.warn('listener threw', e)",
    'console.log(tokenType, sessionId, userId)',
    // A call other than JSON.stringify/String is assumed to redact.
    'console.log(redact(session))',
    // Not the console.
    'logger.info(session)',
    'console.log(data)',
    'console.log(key, publishableKey)',
    'console.log({ event, userId: session.user.id })',
    'console.log({ [token]: 1 })',
    // A comparison prints a boolean, not the value.
    'console.log(session === null, user !== currentUser, tokens.length > 0)',
  ],
  invalid: [
    // The finding: the full Session in an onAuthStateChange listener.
    {
      code: 'auth.onAuthStateChange((event, session) => { console.log(event, session) })',
      errors: [error('session')],
    },
    { code: 'console.log(data.session)', errors: [error('session')] },
    { code: 'console.debug(session.access_token)', errors: [error('access_token')] },
    { code: "console.info(session['refresh_token'])", errors: [error('refresh_token')] },
    { code: 'console.log(session?.user)', errors: [error('user')] },
    { code: 'console.log(user.email)', errors: [error('email')] },
    { code: 'console.log(`jwt=${accessToken}`)', errors: [error('accessToken')] },
    { code: 'console.log({ session })', errors: [error('session')] },
    // A key names the value even when the value's own name does not.
    { code: 'console.log({ token: resp.data })', errors: [error('token')] },
    { code: "console.log({ 'refresh_token': row[0] })", errors: [error('refresh_token')] },
    { code: 'console.log({ ...session })', errors: [error('session')] },
    {
      code: 'console.log({ t: idToken }, [password])',
      errors: [error('idToken'), error('password')],
    },
    { code: 'console.log(JSON.stringify(session, null, 2))', errors: [error('session')] },
    { code: "console.error('x' + apiKey)", errors: [error('apiKey')] },
    { code: 'console.log(ok ? currentSession : null)', errors: [error('currentSession')] },
    { code: 'console.log(session as unknown)', errors: [error('session')] },
    { code: 'window.console.log(secretKey)', errors: [error('secretKey')] },
    { code: 'globalThis.console.table(users)', errors: [error('users')] },
  ],
})

test('isSensitiveName judges a name by its last word', () => {
  for (const name of [
    'session',
    'access_token',
    'refreshToken',
    'ID_TOKEN',
    'cookies',
    'api_key',
  ]) {
    assert.equal(isSensitiveName(name), true, name)
  }
  for (const name of ['event', 'tokenType', 'sessionId', 'userId', 'key', 'publishableKey', '']) {
    assert.equal(isSensitiveName(name), false, name)
  }
})
