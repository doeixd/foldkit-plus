/** `pnpm mutate packages/metakit/test/abstract-equality-kernel.mutations.ts` */
const tests = ['packages/metakit/test/abstract-equality-kernel.test.ts']

export default [
  {
    name: 'a guard compares a stored Schema literal without reading its key',
    edits: [
      {
        file: '../src/abstract/opsDecide.ts',
        find: 'members.some(member => Node.textIdentity(member) === literal)',
        replace: 'members.some(member => member === literal)',
      },
    ],
    tests,
  },
  {
    name: "a written list's canonical order compares raw values, not the kernel's keys",
    edits: [
      // The literal constructor already forms text. Both boundaries must fail for raw text to reach the order.
      {
        file: '../src/literalValue.ts',
        find: "if (typeof value === 'string') return wellFormed(value)",
        replace: "if (typeof value === 'string') return value",
      },
      {
        file: '../src/abstract/afterWrites.ts',
        find: 'compareCanonical(Node.textIdentity(value[i - 1]), Node.textIdentity(value[i]))',
        replace: 'compareCanonical(value[i - 1], value[i])',
      },
    ],
    tests,
  },
  {
    name: "a Match arm's label is compared as raw text",
    edits: [
      {
        file: '../src/abstract/matches.ts',
        find: '    if (Node.textIdentity(k) === held) return Option.some(arm)',
        replace: '    if (k === held) return Option.some(arm)',
      },
    ],
    tests,
  },
  {
    name: 'the kernel key keeps a lone surrogate apart from U+FFFD',
    edits: [
      {
        file: '../src/nodeText.ts',
        find: "export const textIdentity = (value: unknown): unknown => {\n  if (typeof value === 'string') return wellFormed(value)\n",
        replace:
          "export const textIdentity = (value: unknown): unknown => {\n  if (typeof value === 'string') return value\n",
      },
    ],
    tests,
  },
]
