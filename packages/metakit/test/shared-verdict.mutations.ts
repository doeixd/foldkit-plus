const mutation = (
  name: string,
  find: string,
  replace: string,
  file = '../src/footprintReceipt.ts',
) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/shared-verdict.test.ts'],
})
const solver = '../src/prove/refute.ts'
export default [
  mutation(
    'let the published overlap change later plans',
    'freeze(Verdict.False<never>())',
    'Verdict.False<never>()',
  ),
  mutation(
    'share a writable verdict for no writes',
    'freeze(Verdict.True(concrete))',
    'Verdict.True(concrete)',
  ),
  mutation(
    'share a replaceable concrete proof',
    "freeze(Option.some(freeze(Verdict.Proved('concrete'))))",
    "Option.some(freeze(Verdict.Proved('concrete')))",
  ),
  mutation(
    'share a writable proof tier',
    "freeze(Verdict.Proved('concrete'))",
    "Verdict.Proved('concrete')",
  ),
  mutation('allow filling the empty lists in a receipt', 'freeze([])', '[]'),
  mutation(
    'allow a plan to replace an empty receipt field',
    'emptyReceipt: Receipt = /* @__PURE__ */ freeze(',
    'emptyReceipt: Receipt = (',
  ),
  mutation(
    'a replay failure can authorize another change plan',
    'const unreproduced: Proof = freeze(',
    'const unreproduced: Proof = Object.assign(',
    solver,
  ),
  mutation(
    'a replay failure can lose its obligation',
    'freeze(Option.some(unreplayed))',
    'Option.some(unreplayed)',
    solver,
  ),
  mutation(
    'a replay failure can change its shared cause',
    'const unreplayed = freeze(',
    'const unreplayed = (',
    solver,
  ),
]
