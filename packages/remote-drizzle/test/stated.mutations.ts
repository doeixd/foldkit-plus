/**
 * What a write's statement makes of a value, broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/stated.mutations.ts`.
 */
const tests = ['packages/remote-drizzle/test/stated.test.ts']
const server = '../src/index.ts'
const rewrites = '../src/rewrites.ts'
const render = '../src/render.ts'
const edit = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file, find, replace }],
  tests,
})

export default [
  {
    name: 'a sum out of range is the database writer’s own error',
    edits: [
      {
        file: '../src/index.ts',
        find: 'if (error instanceof OutOfRangeError)',
        replace: 'if (false)',
      },
    ],
    tests: ['packages/remote-drizzle/test/stated.test.ts'],
  },
  {
    name: 'any refusal of the evaluator is told as a sum out of range',
    edits: [
      {
        file: '../../entity/src/queryErrors.ts',
        find: "refusal.reason === 'unsafe-integer'",
        replace: 'true',
      },
    ],
    tests: ['packages/guard/test/compute.test.ts'],
  },
  edit(
    'an increment is a sum of its own',
    server,
    'sql`(${movedSql(field, amount, target, named(field))})`',
    'sql`(${binding.columns[field]} + ${amount})`',
  ),
  edit(
    'a sum evaluation refuses is stored as null where a null may be',
    server,
    'inMemory.push(field)\n            continue',
    'continue',
  ),
  edit('a null a computation gives is refused', server, 'if (nullable) {', 'if (false) {'),
  edit(
    'a value set takes the type of what it meets',
    server,
    'return sql`(case when true then ${held} else ${column} end)`',
    'return held',
  ),
  edit(
    'a number past the range is cast to an integer on SQLite',
    server,
    'return Number.isSafeInteger(value) &&',
    'return Number.isInteger(value) &&',
  ),
  edit(
    'a number beside an integer is not typed',
    rewrites,
    'NUMERIC.test(node.op.id) ? typedCall(node) : node',
    'node',
  ),
  edit(
    'a number past the range is not typed',
    rewrites,
    'Number.isFinite(value) && !Number.isSafeInteger(value)',
    'Number.isFinite(value) && !Number.isInteger(value)',
  ),
  edit(
    'a number no integer is, in a list, is left there',
    rewrites,
    'if (rest.length === listed.length) return node',
    'return node',
  ),
  edit(
    'a comparison under a collation is refused beside another',
    render,
    'inCollation === read ? Result.fail(refused)',
    'true ? Result.fail(refused)',
  ),
  edit(
    'a precondition is not compiled where the write is registered',
    server,
    "return compileProblems(() => compileWhere(body, binding, nothing, 'its precondition'))",
    'return []',
  ),
  edit(
    'a delete whose precondition is refused is answered as unmet',
    server,
    'if (yield* meets(when, judged.value))',
    'if (false)',
  ),
  edit(
    'a delete the statement cannot say is a failure before the row is asked',
    server,
    'const stated = yield* Effect.result(rowOf(id, expect, when))',
    'const stated = Result.succeed(yield* rowOf(id, expect, when))',
  ),
]
