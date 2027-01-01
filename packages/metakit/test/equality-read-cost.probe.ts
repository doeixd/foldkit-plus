// What `equality-read-cost.test.ts` bundles and runs with `node`: the median
// time (in microseconds) of the row 296 cost operations over keyed lists whose
// rows hold `Option` and nested `Set` fields at 1,000, 10,000 and 100,000 rows,
// printed as JSON on stdout. Not a test file itself.
import { Option, Result, Schema } from 'effect'
import { Arr, Bool, Eq, Expr, Node, Ord, Path, Rec, Sets } from '../src/index.js'
import * as Keyed from '../src/keyed.js'

const Row = Schema.Struct({
  id: Schema.String,
  qty: Schema.Int,
  note: Schema.Option(Schema.String),
  tags: Sets.of(Schema.String),
})
const Lines = Arr.keyed(Row, each => each.id)
const Summary = Schema.Struct({
  tags: Sets.of(Schema.String),
  a: Schema.Option(Schema.Int),
})
const State = Schema.Struct({
  lines: Lines,
  summary: Summary,
})
const Input = Schema.Struct({
  id: Schema.String,
  index: Schema.Int,
  newRow: Row,
  replaceRow: Row,
})

const envSpec = { state: State, input: Input }

/** The same list read by a path that carries no Schema. */
const free = Path.of<{
  readonly state: typeof State.Type
  readonly input: typeof Input.Type
}>()

const exprs = {
  freeCount: Arr.count(free.state.lines),
  freeIndexedAccess: Arr.at(free.state.lines, free.input.index),
  freePinnedLookup: Arr.any(free.state.lines, row => Eq.is(row.id, free.input.id)),
  count: Expr.in(envSpec, ({ state }) => Arr.count(state.lines)),
  indexedAccess: Expr.in(envSpec, ({ state, input }) => Arr.at(state.lines, input.index)),
  pinnedLookup: Expr.in(envSpec, ({ state, input }) =>
    Arr.any(state.lines, row => Bool.and(Eq.is(row.id, input.id), Ord.gt(row.qty, 0))),
  ),
  append: Expr.in(envSpec, ({ state, input }) =>
    Expr.fromNode(
      Node.Call({ op: Arr.appendOp, args: [Path.nodeOf(state.lines), Path.nodeOf(input.newRow)] }),
    ),
  ),
  replacement: Expr.in(envSpec, ({ state, input }) =>
    Arr.with(state.lines, input.index, input.replaceRow),
  ),
  wholeRecordEq: Expr.in(envSpec, ({ state }) => Eq.is(state.summary, state.summary)),
  nestedSet: Expr.in(envSpec, ({ state, input }) =>
    Arr.count(Rec.get(Arr.at(state.lines, input.index), row => row.tags)),
  ),
}

const median = (xs: ReadonlyArray<number>): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!

interface Rounds {
  readonly warm: number
  readonly count: number
  readonly steps: number
}
const short: Rounds = { warm: 300, count: 15, steps: 200 }
// The answer holds every row, so each run reads every row of a list its caller made.
const whole: Rounds = { warm: 0, count: 1, steps: 1 }

const timed = (
  name: string,
  run: (i: number) => Result.Result<unknown, unknown>,
  { warm, count, steps }: Rounds = short,
): number => {
  const first = run(0)
  if (Result.isFailure(first)) {
    throw new Error(`${name} refused: ${JSON.stringify(first.failure)}`)
  }
  for (let i = 0; i < warm; i++) run(i)
  const rounds: Array<number> = []
  for (let round = 0; round < count; round++) {
    const start = process.hrtime.bigint()
    for (let i = 0; i < steps; i++) run(round * steps + i)
    rounds.push(Number(process.hrtime.bigint() - start) / 1000 / steps)
  }
  return median(rounds)
}

const sizes = [1_000, 10_000, 100_000] as const
const out: Record<string, Record<string, number>> = {}

for (const n of sizes) {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: `id${i}`,
    qty: 1 + (i % 50),
    note: i % 2 === 0 ? Option.some(`note-${i}`) : Option.none(),
    tags: new Set([`t${i % 5}`, 'common']),
  }))
  const state = {
    lines: Keyed.make(Lines, rows),
    summary: { tags: new Set(['b', 'a', 'c']), a: Option.some(42) },
  }
  const mid = n >> 1
  const midId = `id${mid}`
  const newRow = {
    id: `new-${n}`,
    qty: 5,
    note: Option.some('added'),
    tags: new Set(['added']),
  }
  const replaceRow = {
    id: midId,
    qty: 99,
    note: Option.some('updated'),
    tags: new Set(['updated', 'common']),
  }
  const env = {
    state,
    input: { id: midId, index: mid, newRow, replaceRow },
  }

  out[n] = {
    count: timed('count', () => Expr.evalResult(exprs.count, env)),
    indexedAccess: timed('indexedAccess', () => Expr.evalResult(exprs.indexedAccess, env)),
    pinnedLookup: timed('pinnedLookup', () => Expr.evalResult(exprs.pinnedLookup, env)),
    append: timed('append', () => Expr.evalResult(exprs.append, env), whole),
    replacement: timed('replacement', () => Expr.evalResult(exprs.replacement, env), whole),
    freeCount: timed('freeCount', () => Expr.evalResult(exprs.freeCount, env)),
    freeIndexedAccess: timed('freeIndexedAccess', () =>
      Expr.evalResult(exprs.freeIndexedAccess, env),
    ),
    freePinnedLookup: timed('freePinnedLookup', () => Expr.evalResult(exprs.freePinnedLookup, env)),
    wholeRecordEq: timed('wholeRecordEq', () => Expr.evalResult(exprs.wholeRecordEq, env)),
    nestedSet: timed('nestedSet', () => Expr.evalResult(exprs.nestedSet, env)),
  }
}

console.log(JSON.stringify(out))
