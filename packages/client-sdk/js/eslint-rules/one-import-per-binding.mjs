// One import statement per binding, e.g. `import { a } from "x";`.
//
// Also orders adjacent statements that import from the same module. simple-import-sort orders
// same-module statements by kind (`import type` first), then style (namespace < default <
// named), then source position, so this rule orders a run of one kind and style by name,
// comparing the way simple-import-sort compares specifiers. Both rules fix the same
// statements: if their orders disagreed, `--fix` would never settle.
//
// A specifier is copied as written, so an inline `{ type T }` stays inline. Under
// `verbatimModuleSyntax` the inline form keeps the module load and `import type` drops it, so
// the rule leaves that choice to the author.
//
// Other packages carry copies of this file (and its tests), differing only in quote and
// semicolon style, and a parity audit checks they match: change them together.

// simple-import-sort's comparison: case-insensitive and numeric-aware, then exact.
const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true })
const compare = (a, b) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)

const nameOf = (id) => (id.type === 'Literal' ? String(id.value) : id.name)

// Every statement in a run has one style (see sameRun), so this compares names only.
function compareStatements(a, b) {
  const sa = a.specifiers[0]
  const sb = b.specifiers[0]
  return (
    compare(nameOf(sa.imported ?? sa.local), nameOf(sb.imported ?? sb.local)) ||
    compare(nameOf(sa.local), nameOf(sb.local))
  )
}

export default {
  meta: {
    type: 'layout',
    fixable: 'code',
    schema: [],
    messages: {
      split: 'Import one binding per statement.',
      order: 'Sort imports of the same module by binding name.',
    },
  },
  create(context) {
    const src = context.sourceCode

    function render(node, spec) {
      const text = src.getText(node)
      const tail = text.slice(node.source.range[1] - node.range[0]).replace(/;$/, '')
      // Keep the statement's own terminator, so a file without semicolons stays without them.
      const semi = text.endsWith(';') ? ';' : ''
      const kw = node.importKind === 'type' ? 'type ' : ''
      const binding =
        spec.type === 'ImportSpecifier' ? `{ ${src.getText(spec)} }` : src.getText(spec)
      return `import ${kw}${binding} from ${src.getText(node.source)}${tail}${semi}`
    }

    // A comment inside the statement, or after it on the same line, belongs to one binding or
    // to the whole statement, and a split cannot tell which. Report those and leave them to a
    // hand edit.
    function hasOwnComment(node) {
      return (
        src.getCommentsInside(node).length > 0 ||
        src.getCommentsAfter(node).some((c) => c.loc.start.line === node.loc.end.line)
      )
    }

    // A comment on its own line, not one trailing the statement above it.
    const ownLine = (c) => {
      const before = src.getTokenBefore(c, { includeComments: true })
      return !before || before.loc.end.line < c.loc.start.line
    }

    return {
      ImportDeclaration(node) {
        if (node.specifiers.length <= 1) return
        const fix = hasOwnComment(node)
          ? null
          : (fixer) =>
              fixer.replaceText(node, node.specifiers.map((s) => render(node, s)).join('\n'))
        context.report({ node, messageId: 'split', fix })
      },
      'Program:exit'(program) {
        // A run: adjacent single-binding statements of one module, kind and style, with no
        // comment between them.
        const sameRun = (a, b) =>
          a.type === 'ImportDeclaration' &&
          b.type === 'ImportDeclaration' &&
          a.specifiers.length === 1 &&
          b.specifiers.length === 1 &&
          a.source.value === b.source.value &&
          a.importKind === b.importKind &&
          a.specifiers[0].type === b.specifiers[0].type &&
          !src.getCommentsAfter(a).length &&
          !src.getCommentsBefore(b).length
        const body = program.body
        let i = 0
        while (i < body.length) {
          let j = i
          while (j + 1 < body.length && sameRun(body[j], body[j + 1])) j++
          const run = body.slice(i, j + 1)
          const sorted = [...run].sort(compareStatements)
          if (sorted.some((n, k) => n !== run[k])) {
            // A comment on the line above the run or after its last statement belongs to one
            // statement, and the fix moves statements but not comments. Report it unfixed.
            const first = run[0]
            const last = run[run.length - 1]
            const attached =
              src
                .getCommentsBefore(first)
                .some((c) => c.loc.end.line >= first.loc.start.line - 1 && ownLine(c)) ||
              src.getCommentsAfter(last).some((c) => c.loc.start.line === last.loc.end.line)
            context.report({
              node: first,
              messageId: 'order',
              fix: attached
                ? null
                : (fixer) => run.map((n, k) => fixer.replaceText(n, src.getText(sorted[k]))),
            })
          }
          i = j + 1
        }
      },
    }
  },
}
