/**
 * The language a client asks the backend's auth server for: its emails and error messages are
 * then in that language. The client sends it in {@link LOCALE_HEADER} on every auth request.
 *
 * The client checks only that it is a language tag (`es`, `pt-BR`, `zh-Hans`). Which languages
 * the backend serves is the backend's to say: `getMethods()` lists them in `locales`, and the
 * backend refuses a request naming any other with a 400 `UNSUPPORTED_LOCALE`.
 */

type Fetch = typeof fetch

/** The request header that names the language (the backend's `request-locale.ts`). */
export const LOCALE_HEADER = 'X-AmplifyGen3-Locale'

/** A BCP 47 language tag, loosely: a 2-3 letter language, then 1-8 character subtags. */
const LANGUAGE_TAG = /^[a-z]{2,3}(-[a-z0-9]{1,8})*$/i

/** Throws unless `locale` is a language tag, so a typo fails at construction, not on a request. */
function checkLocale(locale: unknown): asserts locale is string {
  if (typeof locale !== 'string' || !LANGUAGE_TAG.test(locale)) {
    throw new TypeError(
      `locale ${JSON.stringify(locale)} is not a language tag, such as "es" or "pt-BR"`
    )
  }
}

/**
 * `headers` without {@link LOCALE_HEADER} under any letter case when `locale` is set, so the
 * `locale` option wins over the same header in `headers`; `headers` unchanged when it is unset.
 * A `locale` that is no language tag throws.
 */
export function withoutConfiguredLocale(
  headers: Record<string, string>,
  locale: string | undefined
): Record<string, string> {
  if (locale === undefined) return headers
  checkLocale(locale)
  const name = LOCALE_HEADER.toLowerCase()
  return Object.fromEntries(Object.entries(headers).filter(([key]) => key.toLowerCase() !== name))
}

/**
 * `fetch` sending `locale` in {@link LOCALE_HEADER} on every request that does not name a
 * language itself (an empty value names none): a per-call header, in any letter case, wins and
 * is sent alone. Setting it in
 * the client's default headers instead would let a per-call header under another spelling be
 * joined to it (`es, zh`), which the backend refuses. `fetch` unchanged when `locale` is unset.
 */
export function withDefaultLocale(fetch: Fetch, locale: string | undefined): Fetch {
  if (locale === undefined) return fetch
  checkLocale(locale)
  return (input, init) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (headers.get(LOCALE_HEADER)) return fetch(input, init)
    headers.set(LOCALE_HEADER, locale)
    return fetch(input, { ...init, headers })
  }
}
