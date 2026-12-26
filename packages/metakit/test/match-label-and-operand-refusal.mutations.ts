/**
 * SS-M1 and SS-R1 (#866): a NUL case label is refused for the reason every
 * target shares, and an operand SQL does not lower is refused for its own
 * reason. `pnpm mutate packages/metakit/test/match-label-and-operand-refusal.mutations.ts`.
 */
const tests = ['packages/metakit/test/match-label-and-operand-refusal.test.ts']

export default [
  {
    name: 'a NUL case label is blamed on Postgres again',
    edits: [
      {
        file: '../src/exprMatch.ts',
        find: 'holds a NUL character, and a Match refuses a subject holding one, so no value takes this case; remove the case`',
        replace: 'holds a NUL character, which Postgres cannot store`',
      },
    ],
    tests,
  },
  {
    name: 'the kind check refuses before the operand is asked for its own refusal',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: "return operand === undefined || !Node.$is('Call')(operand)",
        replace: 'return true',
      },
    ],
    tests,
  },
  {
    name: 'the operand refused is not the one the kind check named',
    edits: [
      {
        file: '../src/sqlLowering.ts',
        find: 'refused.parts.some(part => Option.exists(part.node, node => node === arg)),',
        replace: 'refused.parts.some(part => Option.exists(part.node, node => node !== arg)),',
      },
    ],
    tests,
  },
]
