// A `/** ... */` block directly followed by another one documents nothing: TypeScript attaches only
// the block nearest a declaration, so the first drops out of the published `.d.ts` and the editor
// hover, silently. Three exported functions lost their docs this way. This rule fails a TSDoc block
// with only whitespace between it and the next TSDoc block, unless it opens the file (a module
// header): merge the two, or delete the stale one.
export default {
  meta: {
    type: 'problem',
    docs: {
      description: 'Fail a TSDoc block that a second TSDoc block cuts off from its declaration',
    },
    schema: [],
    messages: {
      dangling:
        'This /** */ block is followed by another one, so it documents nothing and drops out of the .d.ts. Merge the two blocks, or delete the stale one.',
    },
  },
  create(context) {
    const source = context.sourceCode
    const isTsdoc = (c) =>
      c.type === 'Block' && c.value.startsWith('*') && !c.value.startsWith('**')
    return {
      Program() {
        const comments = source.getAllComments()
        for (let i = 0; i + 1 < comments.length; i++) {
          const [a, b] = [comments[i], comments[i + 1]]
          if (!isTsdoc(a) || !isTsdoc(b)) continue
          // A block that opens the file is its header, which TypeScript keeps as a detached comment.
          if (source.text.slice(0, a.range[0]).trim() === '') continue
          if (source.text.slice(a.range[1], b.range[0]).trim() === '') {
            context.report({ loc: a.loc, messageId: 'dangling' })
          }
        }
      },
    }
  },
}
