/**
 * A term reads a text as its characters: half of a surrogate pair is U+FFFD (semantics.md). Every
 * reader of a term must say so, in a value it moves and in a row it leaves alone. A `patch` used to
 * give an untouched row's text as it was stored, evaluated and compiled, and read once evaluated in part.
 */
import { Option, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Eq, Expr, Node, patchFold, Path } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Keyed from '@doeixd/metakit/keyed'

/** mulberry32: a failing case can be drawn again. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const Row = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  more: Schema.Option(Schema.String),
})
const Rows = Arr.keyed(Row, each => each.id)
const State = Schema.Struct({ s: Schema.String, list: Schema.Array(Row), keyed: Rows })
const state = Path.from(State)

const TEXTS = [
  '\uD800',
  '\uDC00',
  'a\uD800b',
  '\uDC00\uD800',
  '\uD83D\uDE00',
  '\uD800\uD83D\uDE00',
  '\uFFFD',
  'plain',
  '',
]

/** `list` with `text` set in the row of id `id`, as an expression. */
const patched = (list: Node.Node, id: number, text: Node.Node): Node.Node => {
  const binder = Node.binder()
  const field = Node.Path({ segments: ['id'], ast: Option.none(), bound: binder })
  return Node.Rows({
    fold: patchFold,
    over: Node.RowsOver.List({ list }),
    where: Option.some(Path.nodeOf(Eq.is(Expr.fromNode(field), Expr.lit(id)))),
    value: Option.none(),
    set: [['text', text]],
    binder,
  })
}

const terms = (id: number, text: string): Record<string, Node.Node> => ({
  patchList: patched(Path.nodeOf(state.list), id, Path.nodeOf(state.s)),
  patchKeyed: patched(Path.nodeOf(state.keyed), id, Path.nodeOf(state.s)),
  patchLiteral: patched(Path.nodeOf(state.list), id, Node.Lit({ value: 'ok' })),
  keepList: Path.nodeOf(Arr.keep(state.list, each => Eq.isNot(each.id, id))),
  keepKeyed: Path.nodeOf(Arr.keep(state.keyed, each => Eq.isNot(each.id, id))),
  findWhole: Path.nodeOf(Arr.find(state.list, each => Eq.is(each.id, id))),
  findKeyed: Path.nodeOf(Arr.find(state.keyed, each => Eq.is(each.id, id))),
  findText: Path.nodeOf(
    Arr.find(
      state.list,
      each => Eq.is(each.id, id),
      each => each.text,
    ),
  ),
  at: Path.nodeOf(Arr.at(state.keyed, 0)),
  whole: Path.nodeOf(state),
  match: Path.nodeOf(Expr.matchOrElse(state.s, { [text]: Expr.lit(1) }, Expr.lit(0))),
})

/** Every text a value holds, its fields' names too, and whether a stored form shows. */
const told = (value: unknown): string =>
  JSON.stringify(value, (_key, each: unknown) =>
    Option.isOption(each) ? 'an Option' : Keyed.isKeyed(each) ? 'a keyed list' : each,
  )

it('evaluation, a page and partial evaluation read one text, of every row', () => {
  const random = seeded(20261229)
  const pick = () => TEXTS[Math.floor(random() * TEXTS.length)]!
  const apart: Array<string> = []
  let cells = 0
  for (let round = 0; round < 40; round++) {
    const rows = [0, 1, 2].map(id => ({
      id,
      text: pick(),
      more: random() < 0.5 ? Option.none<string>() : Option.some(pick()),
    }))
    const env = { s: pick(), list: rows, keyed: Keyed.make(Rows, rows) }
    // Of no row, so that a patch gives the list it was given, and of one.
    for (const id of [1, 9])
      for (const [name, node] of Object.entries(terms(id, pick()))) {
        const term = Expr.fromNode(node)
        const evaluated = told(Expr.evaluate(term, env))
        // A page has no code for `Arr.at`.
        const page = name === 'at' ? undefined : Compile.expr(term)(env)
        const partial = told(Expr.evaluate(Expr.residualize(term, env), env))
        cells++
        for (const [reader, text] of [
          [
            'the page',
            page === undefined ? evaluated : page.ok ? told(page.value) : page.refusal.reason,
          ],
          ['partial evaluation', partial],
          // `JSON.stringify` spells half a pair as an escape.
          ['the characters', evaluated.replace(/\\ud[89a-f][0-9a-f]{2}/g, '\uFFFD')],
        ] as const)
          if (text !== evaluated)
            apart.push(`${name} ${id}, ${reader}: ${text} beside ${evaluated}`)
      }
  }
  expect(apart.slice(0, 8)).toEqual([])
  expect(cells).toBe(880)
})
