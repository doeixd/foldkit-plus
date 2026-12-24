/** Each part of what stood at a place, taken away in turn, in the reference step and in a page's. */
const tests = ['packages/metakit/test/place-before.test.ts']

const mutation = (name: string, file: string, find: string, replace: string, by = tests) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests: by,
})

export default [
  mutation(
    'a null the Schema of the value takes is no form it is stored in',
    'mayHold.ts',
    'null: holds(takes(ast, null), forms.null),',
    'null: forms.null,',
  ),
  mutation(
    'an undefined the Schema of the value takes is no form it is stored in',
    'mayHold.ts',
    'undefined: holds(takes(ast, undefined), forms.undefined),',
    'undefined: forms.undefined,',
    ['packages/metakit/test/written-null-forms.test.ts'],
  ),
  mutation(
    'a none stored over a Some that holds null is the Some it was',
    'writeHolds.ts',
    'if (Option.isNone(value)) return held !== undefined && Option.isNone(held) ? held : value',
    'if (Option.isNone(value)) return held !== undefined && readable(held) === null ? held : value',
  ),
  mutation(
    'a page stores the Some that holds null over a none as the none',
    'loweredHold.ts',
    "if (given?.read === 'none') return",
    "if (given?.read === 'none' || (given !== undefined && heldOf('keyed', given) === null && stood?.read === 'none')) return",
  ),
  mutation(
    'an element is held against the one that stood at its index',
    'placeBefore.ts',
    'return held.has(element) ? heldBefore(element) : NothingStood',
    'return at < earlier.length ? heldBefore(earlier[at]) : NothingStood',
  ),
  mutation(
    'a new row is held against the one that stood at its index',
    'writeHolds.ts',
    'return eachHeld(rows, row => applyHoldPlan(row, rowPlan.value, rowBefore(row), state, phase))',
    `return eachHeld(rows, (row, at) =>
      applyHoldPlan(
        row,
        rowPlan.value,
        isHeldList(held) && at < held.length ? heldBefore(held.toArray()[at]) : rowBefore(row),
        state,phase,
      ),
    )`,
  ),
  mutation(
    'what a body leaves is held as a written term',
    'writeHoldRun.ts',
    '  if (givesStored(node)) return heldBefore(value)\n',
    '',
  ),
  mutation(
    'a patched list is held against the list before it',
    'writeHoldRun.ts',
    'return plan !== undefined && patchesInPlace(node) ? heldBefore(value) : before',
    'return before',
  ),
  mutation(
    'a compiled step holds a patched list against the list before it',
    'compileLower.ts',
    'patchesInPlace(write.value.node) && !rowLocal(holdPlan)',
    'false',
  ),
  mutation(
    'a union of Options holds a value as no member said',
    'writeHoldsOf.ts',
    'planAt(insides.length === 1 ? insides[0]! : new SchemaAST.Union(insides), nextAncestors)',
    'insides.length === 1 ? planAt(insides[0]!, nextAncestors) : Option.none()',
    ['packages/metakit/test/place-before.test.ts', 'packages/metakit/test/option-beside.test.ts'],
  ),
  mutation(
    'a body may add or drop an own undefined outside its writes',
    'transitionOpaque.ts',
    'Object.hasOwn(after, key) ? after[key] : Absent',
    'after[key]',
  ),
  mutation(
    'text a term reads is left with a lone surrogate',
    'nodeText.ts',
    "  if (typeof value === 'string') return wellFormed(value)\n  if (value === undefined) return null\n",
    '  if (value === undefined) return null\n',
  ),
]
