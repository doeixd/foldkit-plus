const delta = '../src/keptDelta.ts'
const ingress = '../src/keptIngress.ts'
const change = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests: ['packages/metakit/test/kept-row-change.test.ts'],
})

export default [
  change(
    'accept an obsolete fourth move argument',
    delta,
    'if (arguments.length > 3) throw new TypeError(moveError)',
    '',
  ),
  change(
    'discard a legacy move payload silently',
    delta,
    "if ('row' in move) throw new TypeError(moveError)",
    '',
  ),
  change(
    'compose with caller-owned updates still live',
    delta,
    'pushComposed(out, takeDelta(second[i]!))',
    'pushComposed(out, second[i]!)',
  ),
  change(
    'let the batch iterator choose what a table applies',
    delta,
    'for (let i = 0; i < count; i++) current = applyOne(current, deltas[i]!)',
    'for (const change of deltas) current = applyOne(current, change)',
  ),
  change(
    'trust the caller batch map at view entry',
    ingress,
    'filled(deltas.length, i =>',
    'deltas.map((_, i) =>',
  ),
  change(
    'emit the new row in place of the held row',
    '../src/keptOperators.ts',
    'updatedDelta(k, prevRow, after)',
    'updatedDelta(k, after, after)',
  ),
]
