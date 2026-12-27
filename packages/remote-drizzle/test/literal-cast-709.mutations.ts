/**
 * An integer literal is cast where its driver would bind it as REAL or Postgres
 * would type it by its neighbour (metakit #709), broken in turn:
 * `pnpm mutate packages/remote-drizzle/test/literal-cast-709.mutations.ts`.
 */
const tests = [
  'packages/remote-drizzle/test/literal-cast-709.test.ts',
  'packages/remote-drizzle/test/checks.test.ts',
]
const render = '../src/render.ts'

export default [
  {
    name: 'an integer literal is bound as REAL on SQLite',
    edits: [
      {
        file: render,
        find: "if (cast === 'operand' && Number.isInteger(value) && dialectOf(frame.target) === 'sqlite') {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'an operator’s integer is bound as REAL on SQLite',
    edits: [
      { file: render, find: "takesIntegers(schema) ? 'operand' : undefined", replace: 'undefined' },
    ],
    tests,
  },
  {
    name: 'an operator’s number that may hold a fraction is cast to an integer on SQLite',
    edits: [
      { file: render, find: "takesIntegers(schema) ? 'operand' : undefined", replace: "'operand'" },
    ],
    tests,
  },
  {
    name: 'a literal past int4 is typed by its column on Postgres',
    edits: [
      {
        file: render,
        find: "if (cast === 'operand' && !frame.castNumbers && dialectOf(frame.target) === 'postgres') {",
        replace: 'if (false) {',
      },
    ],
    tests,
  },
  {
    name: 'a literal in a CHECK is cast',
    edits: [{ file: render, find: 'if (frame.inline) return sql`${bound}`', replace: '' }],
    tests,
  },
]
