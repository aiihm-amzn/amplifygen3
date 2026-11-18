'use strict'
/**
 * Matches internal references (hosts, package names, tools, npm scopes) against the rules in
 * `oss-export.json`. Shared by the open-source export check and the registry tarball packer.
 *
 * The manifest exists only in the internal build. Without it there is nothing to match, and
 * `loadInternalRefMatcher` returns null; a manifest missing either rule list is an error.
 *
 * `allow` lists literal strings a denylist match may sit inside without being reported: the
 * public AWS security and conduct contacts the open-source boilerplate must carry, and the
 * backend-owned names the SDK still uses. A string entry is matched case-sensitively (the
 * backend-owned names differ only in case, e.g. a header name in its wire and lowercase spellings); an
 * entry `{ "text": ..., "ignoreCase": true }` matches in any case (the contacts). Each matches as a whole
 * word: an entry starting with a word character must not follow one, and an entry ending in one
 * must not be followed by a word character or `-`. So an entry `foo run` allows neither
 * `xfoo run` nor `foo runtime`, while `foo.bar` still allows the `-` in `__Secure-foo.bar`.
 */
const fs = require('fs')
const path = require('path')

const MANIFEST = path.join(__dirname, '..', 'oss-export.json')

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
}

/** `{ find(text) -> [{ match, why }] }`, or null when there is no manifest. */
function loadInternalRefMatcher() {
  if (!fs.existsSync(MANIFEST)) return null
  const { denylist, internalNpmScopes, allow = [] } = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'))
  if (!Array.isArray(allow)) throw new Error(`${MANIFEST}: "allow" must be an array`)
  if (!Array.isArray(denylist) || !Array.isArray(internalNpmScopes)) {
    throw new Error(`${MANIFEST} must define both "denylist" and "internalNpmScopes" arrays`)
  }
  // `g` is added here and `y` dropped, so a rule's own flags cannot make it skip matches.
  const rules = denylist.map((d) => ({
    source: d.pattern,
    flags: d.flags.replace(/[gy]/g, '') + 'g',
    why: d.why,
  }))
  for (const scope of internalNpmScopes) {
    rules.push({
      source: `${escapeRegExp(scope)}[a-z0-9][a-z0-9._-]*`,
      flags: 'g',
      why: 'internal npm scope',
    })
  }
  const allowed = allow.map((entry) => {
    const { text, ignoreCase } = typeof entry === 'string' ? { text: entry, ignoreCase: false } : entry
    if (typeof text !== 'string') throw new Error(`${MANIFEST}: an "allow" entry needs a "text" string`)
    return new RegExp(
      (/^\w/.test(text) ? '(?<!\\w)' : '') +
        escapeRegExp(text) +
        (/\w$/.test(text) ? '(?![\\w-])' : ''),
      ignoreCase ? 'gi' : 'g'
    )
  })
  return {
    find(text) {
      const spans = allowed.flatMap((re) =>
        [...text.matchAll(re)].map((m) => [m.index, m.index + m[0].length])
      )
      const isAllowed = (start, end) => spans.some(([s, e]) => start >= s && end <= e)
      const found = []
      for (const { source, flags, why } of rules) {
        for (const m of text.matchAll(new RegExp(source, flags))) {
          if (!isAllowed(m.index, m.index + m[0].length)) found.push({ match: m[0], why })
        }
      }
      return found
    },
  }
}

module.exports = { loadInternalRefMatcher }
