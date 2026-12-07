// Finance-OS oxlint JS plugin. Rules encode DESIGN.md decisions that are mechanical
// enough to check, so a taste correction is never repeated by hand.
//
// ui-copy-punctuation: DESIGN.md "Forbidden characters in user-facing UI copy" — no
// middle dot, em dash, or semicolon in rendered text. Checked in JSX text, in
// user-facing attributes, and in string literals rendered as JSX children. Code,
// comments, class names, and non-UI strings are not inspected.

const FORBIDDEN = [
  ['·', 'middle dot'],
  ['—', 'em dash'],
  [';', 'semicolon'],
]
const UI_ATTRIBUTES = new Set([
  'title',
  'aria-label',
  'alt',
  'placeholder',
  'label',
  'aria-description',
])
// HTML entities (&nbsp;, &#8217;) end with a semicolon that is not punctuation.
const ENTITY = /&(?:#\d+|#x[\da-f]+|[a-z]+);/gi

export const forbiddenIn = text => {
  const visible = text.replace(ENTITY, '')
  return FORBIDDEN.filter(([character]) => visible.includes(character)).map(([, name]) => name)
}

const report = (context, node, text) => {
  for (const name of forbiddenIn(text)) {
    context.report({
      node,
      message: `UI copy must not contain a ${name} (DESIGN.md: use spacing, columns, separate labels, commas, colons or parentheses).`,
    })
  }
}

const stringValue = node => {
  if (!node) return null
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value
  if (node.type === 'TemplateLiteral')
    return node.quasis.map(quasi => quasi.value.cooked ?? '').join('')
  return null
}

export default {
  meta: { name: 'finance-os' },
  rules: {
    'ui-copy-punctuation': {
      meta: { type: 'suggestion', docs: { description: 'Forbidden punctuation in UI copy' } },
      create(context) {
        return {
          JSXText(node) {
            report(context, node, node.value)
          },
          JSXAttribute(node) {
            const name = typeof node.name?.name === 'string' ? node.name.name : null
            if (!name || !UI_ATTRIBUTES.has(name)) return
            const value =
              node.value?.type === 'JSXExpressionContainer' ? node.value.expression : node.value
            const text = stringValue(value)
            if (text !== null) report(context, node, text)
          },
          JSXExpressionContainer(node) {
            if (node.parent?.type !== 'JSXElement' && node.parent?.type !== 'JSXFragment') return
            const text = stringValue(node.expression)
            if (text !== null) report(context, node, text)
          },
        }
      },
    },
  },
}
