/**
 * Mutations for the second footprint soundness pass fixes (2026-12-06).
 * `pnpm mutate packages/metakit/test/soundness-footprints2.mutations.ts`.
 */
const tests = ['packages/metakit/test/soundness-footprints2.test.ts']

const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  // H1: machineEachFold.ts & footprint.ts (eachPatchFold write-check ancestor/variant reads in rows.value)
  edit(
    'H1: packEachPatch skips writeCheckReadNodes',
    '../src/machineEachFold.ts',
    'packedNodes.push(...writeCheckReadNodes(writeChecks, rowAst, binder))',
    'void writeCheckReadNodes',
  ),
  edit(
    'H1: writeCheckReadNodes omits uncertainAncestorPrefixes',
    '../src/machineEachFold.ts',
    '    for (const prefix of uncertainAncestorPrefixes(rowAst, check.target)) {\n      add(prefix)\n    }',
    '    void uncertainAncestorPrefixes',
  ),
  edit(
    'H1: writeCheckReadNodes omits bound binder on packed check paths',
    '../src/machineEachFold.ts',
    'nodes.push(Node.Path({ segments, ast: Option.none(), bound: binder }))',
    'nodes.push(Node.Path({ segments, ast: Option.none() }))',
  ),
  edit(
    'H1: uncertainAncestorPrefixes skips absent-capable object property check',
    '../src/footprint.ts',
    '          if (\n            info.declaresAbsence ||\n            info.present.length === 0 ||\n            !info.present.every(isContainerAst)\n          ) {\n            uncertain = true\n          }',
    '          if (info.present.length === 0) {\n            uncertain = true\n          }',
  ),

  // H2: ops/reads.ts (RowsOver.Related source provenance separation)
  edit(
    'H2: Related routes all source reads into bases instead of separating auxiliary reads',
    '../src/ops/reads.ts',
    'Related: ({ of: row }) => visitListSource(row, each => source.push(each), read),',
    'Related: ({ of: row }) => visit(row, each => source.push(each)),',
  ),
  edit(
    'H2: Related drops row provenance and emits direct row Path without relation segment',
    '../src/ops/reads.ts',
    'Related: ({ of: row }) => visitListSource(row, each => source.push(each), read),',
    'Related: ({ of: row }) => visit(row, read),',
  ),

  // H3: loweredStructured.ts & loweredScreen.ts (move validation before null/empty short-circuits)
  edit(
    'H3: loweredStructured.move skips screenMoveKey on raw key',
    '../src/loweredStructured.ts',
    "const badKey = setRefusal('arr.move', raw)",
    'const badKey = undefined',
  ),
  edit(
    'H3: screenMoveKey checks only NaN and allows Infinity in structured key',
    '../src/loweredScreen.ts',
    "    if (within.finite && !isFiniteNumber(value))\n      return new Refusal('non-finite', at, `${value} in a set or list`)",
    "    if (within.finite && objectIs(value, NaN))\n      return new Refusal('non-finite', at, `${value} in a set or list`)",
  ),
  edit(
    'H3: screenMoveKey skips plain object fields on structured-object keys',
    '../src/loweredScreen.ts',
    '  const keys = ownNames(value)\n  for (let each = 0; each < keys.length; each++) {\n    const refused = refusedWithin(at, (value as Record<string, unknown>)[keys[each]!], within)\n    if (refused !== undefined) return refused\n  }',
    '  void ownNames',
  ),
  edit(
    'H3: loweredStructured.move allows unsafe integer index',
    '../src/loweredStructured.ts',
    "    if (isInteger(at) && !isSafeInteger(at)) {\n      throw new Refusal('unsafe-integer', 'arr.move', `index ${at} is outside ±(2^53−1)`)\n    }",
    '',
  ),
  edit(
    'H3: loweredStructured.move reports ill-typed instead of non-finite on NaN index',
    '../src/loweredStructured.ts',
    "    if (!isFiniteNumber(at)) {\n      throw new Refusal('non-finite', 'arr.move', `index is ${at}`)\n    }",
    '',
  ),
  edit(
    'H3: loweredStructured.move short-circuits raw === null before validating index',
    '../src/loweredStructured.ts',
    "  if (raw !== null) {\n    const badKey = setRefusal('arr.move', raw)\n    if (badKey !== undefined) throw badKey\n  }\n  const at = screened('arr.move', index)",
    "  if (raw === null) return source\n  const badKey = setRefusal('arr.move', raw)\n  if (badKey !== undefined) throw badKey\n  const at = screened('arr.move', index)",
  ),

  edit(
    'H4: scalar observation loses the old row when the key changes',
    '../src/transitionObserve.ts',
    'const updated = Option.orElse(next.get(pinned.value), () =>\n      Option.flatMap(previous.indexOf(pinned.value), index => next.at(index)),\n    )',
    'const updated = next.get(pinned.value)',
  ),
  edit(
    'H4: scalar rename changes the key before replaying the other fields',
    '../src/transitionObserve.ts',
    'if (rename !== undefined) changes.push(rename)',
    'if (rename !== undefined) changes.unshift(rename)',
  ),
  edit(
    'H4: structured replay forgets the row removed before insertion',
    '../src/loweredObservedTable.ts',
    'const prior = batch.rows.get(write.index)',
    'const prior = undefined',
  ),
  edit(
    'H4: structured replay indexes removed rows after earlier removals shifted them',
    '../src/loweredObservedTable.ts',
    'const { before, rows } = batch',
    'const { rows } = batch\n      const before = list',
  ),
  edit(
    'H4: interpreter inserts the wire value without restoring the previous held form',
    '../src/transitionObserveReplay.ts',
    'rebuildHeldRowFromList(list, priorRow, revivedInsert)',
    'revivedInsert',
  ),
  edit(
    'H4: lowered replay inserts the wire value without restoring the previous held form',
    '../src/loweredObserved.ts',
    'rebuildRowFromTable(list, priorRow, insertedRaw)',
    'insertedRaw',
  ),

  // The seeded search: a draw by the low bits alternates, so each case drew the refusing row.
  edit(
    'the seeded draws take the low bits of a linear congruential generator',
    './support/keys.ts',
    'return (bound: number): number => Math.floor(random() * bound)',
    'let low = seed >>> 0; return (bound: number): number => { low = (Math.imul(low, 1664525) + 1013904223) >>> 0; return low % bound }',
  ),
  edit(
    'every row the seeded search steps holds a sub, so no read refuses',
    './soundness-footprints2.test.ts',
    'sub: nextInt(2) === 0 ? { x: nextInt(10) } : null,',
    'sub: { x: nextInt(10) },',
  ),
  edit(
    'every list the seeded search boxes repeats a key, so none is boxed',
    './soundness-footprints2.test.ts',
    'const dup = nextInt(2) === 0',
    'const dup = nextInt(2) < 2',
  ),
  edit(
    'no list the seeded search boxes repeats a key, so none is refused',
    './soundness-footprints2.test.ts',
    'const dup = nextInt(2) === 0',
    'const dup = nextInt(2) > 2',
  ),
]
