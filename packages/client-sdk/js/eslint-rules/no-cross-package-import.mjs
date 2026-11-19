// A relative import must stay inside the importing file's own package (the nearest directory with
// a package.json). Reaching into another package's files by path bypasses its published entry
// points, so import it by name instead.
import { existsSync } from 'node:fs'
import { dirname } from 'node:path'
import { join } from 'node:path'
import { relative } from 'node:path'
import { resolve } from 'node:path'
import { sep } from 'node:path'

/** @param {string} dir */
function packageRoot(dir) {
  for (let d = dir; ; d = dirname(d)) {
    if (existsSync(join(d, 'package.json'))) return d
    if (dirname(d) === d) return null
  }
}

/** @type {import('eslint').Rule.RuleModule} */
export default {
  meta: {
    type: 'problem',
    docs: { description: "Forbid relative imports that leave the importing file's package" },
    schema: [],
    messages: {
      escapes:
        "'{{source}}' leaves this package ({{root}}). Import the other package by its name, not by path.",
    },
  },
  create(context) {
    const filename = context.filename
    const root = packageRoot(dirname(filename))
    if (!root) return {}

    /** @param {import('estree').Node | null | undefined} node */
    function check(node) {
      if (!node || node.type !== 'Literal' || typeof node.value !== 'string') return
      const source = node.value
      if (!source.startsWith('.')) return
      const target = resolve(dirname(filename), source)
      const rel = relative(root, target)
      if (rel === '..' || rel.startsWith(`..${sep}`)) {
        context.report({
          node,
          messageId: 'escapes',
          data: { source, root: relative(process.cwd(), root) || '.' },
        })
      }
    }

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportEqualsDeclaration(node) {
        if (node.moduleReference.type === 'TSExternalModuleReference') {
          check(node.moduleReference.expression)
        }
      },
      TSImportType: (node) => check(node.argument?.literal ?? node.argument),
      CallExpression(node) {
        if (
          node.callee.type === 'Identifier' &&
          node.callee.name === 'require' &&
          node.arguments.length === 1
        ) {
          check(node.arguments[0])
        }
      },
    }
  },
}
