/**
 * Mutations for H2 of the expression core's round-4 soundness pass
 * (`docs/design/metakit/probes/soundness-expr4-2026-12-11.md`): the prover
 * reads a fold over related rows as evaluation does, null where the row holds
 * no slot and refused where it holds one evaluation refuses.
 *   pnpm mutate packages/metakit/test/prove-related-slot.mutations.ts
 */
const file = '../src/prove/lowerRows.ts'
const tests = ['packages/metakit/test/prove-related-cardinality.test.ts']

export default [
  {
    name: 'the related slot is always held and whole (the count before the fix)',
    edits: [
      { file, find: 'const operands = [ofTerm, slot]', replace: 'const operands = [ofTerm]' },
      {
        file,
        find: 'const slotRefused = flagVar(`relRefused:${slotKey}`)',
        replace: 'const slotRefused = z3.Bool.val(false)',
      },
    ],
    tests,
  },
  {
    name: 'a slot holding some of the rows is read, not refused',
    edits: [
      {
        file,
        find: 'const slotRefused = flagVar(`relRefused:${slotKey}`)',
        replace: 'const slotRefused = z3.Bool.val(false)',
      },
    ],
    tests,
  },
  {
    name: 'a slot the row does not hold is not null',
    edits: [
      {
        file,
        find: 'isNull: flagVar(`relAbsent:${slotKey}`)',
        replace: 'isNull: z3.Bool.val(false)',
      },
    ],
    tests,
    survives:
      'no goal that reads a related fold is true where the slot is refused, so with the refused slot modelled no True verdict turns on the missing one, and the prover names no witness over related rows (it answers Unknown); the null is kept because it is what evaluation gives',
  },
]
