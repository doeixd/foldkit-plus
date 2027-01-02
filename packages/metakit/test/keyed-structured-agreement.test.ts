import { rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Arr, Bool, Eq, Path, Transition } from '@doeixd/metakit'
import { evalNode } from '@doeixd/metakit/build'
import * as Compile from '@doeixd/metakit/compile'
import { Text } from '@doeixd/metakit/domain'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'

const Row = Schema.Struct({ tenant: Text.wellFormed, product: Schema.Int, qty: Schema.Int })
const Rows = Arr.keyed(
  Row,
  Key.by(each => [each.tenant, each.product]),
)
const State = Schema.Struct({ rows: Rows })
const KeyInput = Schema.Tuple([Text.wellFormed, Schema.Int])
const Input = Schema.Struct({ key: KeyInput, row: Row })
const Patch = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [
    Transition.patch(state.rows, input.key, () => ({
      product: input.row.product,
      qty: input.row.qty,
    })),
  ],
})
const Append = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.append(state.rows, input.row)],
})
const Remove = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.remove(state.rows, input.key)],
})
const Insert = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.insert(state.rows, input.row)],
})
const Move = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.move(state.rows, input.key, 0)],
})
const SetAt = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [Transition.setAt(state.rows, 0, input.row)],
})

it('array and held lists agree on complete pins and on scans', () => {
  const context = Schema.Struct({ rows: Rows, key: KeyInput })
  const $ = Path.forSchema(context)
  const where = (each: Arr.Each<typeof Row.Type>) =>
    Bool.and(Eq.is(each.product, $.key[1]), Eq.is(each.tenant, $.key[0]))
  const region = (each: Arr.Each<typeof Row.Type>) => Eq.is(each.tenant, $.key[0])
  const reads = [
    Arr.any($.rows, where),
    Arr.every($.rows, where),
    Arr.count($.rows, where),
    Arr.find($.rows, where),
    Arr.sum($.rows, each => each.qty, where),
    Arr.find($.rows, region),
    Arr.count($.rows, region),
    Arr.byKey($.rows, $.key),
  ]
  const rows = [
    { tenant: 'a,b', product: 1, qty: 9 },
    { tenant: 'a,b', product: 2, qty: 3 },
  ]
  const held = Keyed.make(Rows, rows)
  for (const key of [
    ['a,b', 1],
    ['a,b', 2],
    ['a,b', 3],
    ['', 1],
  ]) {
    for (const read of reads) {
      expect(evalNode(Path.nodeOf(read), { rows: held, key })).toEqual(
        evalNode(Path.nodeOf(read), { rows, key }),
      )
    }
  }
})

it.each([
  ['patch', Patch],
  ['append', Append],
  ['remove', Remove],
  ['insert', Insert],
  ['move', Move],
  ['setAt', SetAt],
] as const)(
  'the printed %s agrees with the step on distinct, duplicate and absent keys',
  async (_name, definition) => {
    const compiled = Compile.transition(definition)
    const folder = testFolder('.keyed-structured-')
    const file = join(folder, 'step.mjs')
    writeFileSync(file, Compile.source(compiled))
    try {
      const { default: lowered }: { readonly default: typeof compiled } = await import(
        pathToFileURL(file).href
      )
      const first = { tenant: 'a,b', product: 1, qty: 9 }
      const second = { tenant: 'a,b', product: 2, qty: 3 }
      const rows = [first, second]
      const before = { rows: Keyed.make(Rows, rows) }
      for (const tenant of ['a,b', '', 'b/1', 'a\u0000b', '\uD800']) {
        for (const product of [1, 2, 3]) {
          for (const next of [1, 2, 3]) {
            const input = {
              key: [tenant, product] as const,
              row: { tenant, product: next, qty: 7 },
            }
            const stepped = Transition.step(definition, before, input)
            const printed = lowered(before, input)
            if (Result.isSuccess(stepped)) {
              if (!printed.ok) throw new Error(`printed step refused ${JSON.stringify(input)}`)
              expect(printed.state.rows.toArray()).toEqual(
                Keyed.toArray(stepped.success.state.rows),
              )
              expect(Keyed.toArray(stepped.success.state.rows)).toEqual(
                evalNode(Path.nodeOf(definition.writes[0]!.value), { state: { rows }, input }),
              )
            } else {
              const why = stepped.failure.why
              expect(printed).toMatchObject({
                ok: false,
                why: {
                  _tag: why._tag,
                  ...(Transition.Why.$is('Evaluation')(why)
                    ? { refusal: { reason: why.refusal.reason } }
                    : {}),
                },
              })
            }
            expect(Keyed.toArray(before.rows)).toEqual([first, second])
          }
        }
      }
    } finally {
      unlinkSync(file)
      rmdirSync(folder)
    }
  },
)
