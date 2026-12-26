/**
 * #907: a rewrite into another operation keeps the place a refusal names.
 *   `pnpm mutate packages/metakit/test/rewrite-place.mutations.ts`
 */
const file = '../src/ops/laws.ts'
const tests = ['packages/metakit/test/rewrite-place.test.ts']

export default [
  {
    name: 'a partial rule that calls another operation is taken whatever that call refuses',
    edits: [
      {
        file,
        find: 'if (Option.isSome(own) && keepsPlace(view, own.value)) return own',
        replace: 'if (Option.isSome(own)) return own',
      },
    ],
    tests,
  },
  {
    name: 'the operand is not asked whether the other operation refuses its value',
    edits: [
      {
        file,
        find: '(view.isPortableRead(made.operand) || view.cannotRefuse(made.operand)) &&',
        replace: '',
      },
    ],
    tests,
  },
  {
    name: 'the literal is not asked whether the other operation refuses it',
    edits: [
      {
        file,
        find: 'Node.refusedForEquality(made.call.id, made.literal) === undefined)',
        replace: 'true)',
      },
    ],
    tests,
  },
  {
    name: 'no partial rule may call another operation',
    edits: [
      {
        file,
        find: "!('call' in made) ||",
        replace: "!('call' in made) || false &&",
      },
    ],
    tests,
  },
]
