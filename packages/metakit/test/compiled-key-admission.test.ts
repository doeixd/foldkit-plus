import { rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { testFolder } from './support/testFolder.js'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Option, Result, Schema } from 'effect'
import { beforeAll, describe, expect, it } from 'vitest'
import { Arr, Transition } from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Key from '@doeixd/metakit/key'
import * as Keyed from '@doeixd/metakit/keyed'
import { holdKeyed } from '@doeixd/metakit/lowered'
import { keyedStructured } from '@doeixd/metakit/lowered/observed'
import { printableHoldPlan } from '../src/passes/heldPrinted.js'
import { writePlanOf } from '../src/writeHoldsOf.js'

const Row = Schema.Struct({ id: Schema.Int })
const Rows = Arr.keyed(
  Row,
  Key.by(row => [row.id]),
)
const Positive = Arr.keyed(
  Schema.Struct({ id: Schema.Int.check(Schema.isGreaterThan(0)) }),
  Key.by(row => [row.id]),
)
const State = Schema.Struct({ source: Rows, rows: Positive, later: Rows })
const Input = Schema.Struct({ id: Schema.Finite })
const append = Transition.make({
  state: State,
  input: Input,
  apply: ({ state, input }) => [
    Transition.append(state.rows, { id: input.id }),
    Transition.append(state.later, { id: 1 }),
  ],
})
const assign = Transition.make({
  state: State,
  input: Input,
  apply: ({ state }) => [
    Transition.set(state.rows, state.source),
    Transition.append(state.later, { id: 1 }),
  ],
})

type Page = { readonly [K in keyof typeof State.Type]: Keyed.KeyedTable<typeof Row.Type> }
type Printed = (state: Page, input: typeof Input.Type) => Compile.Outcome<Page, never>
const onPage = (rows: ReadonlyArray<typeof Row.Type>) => keyedStructured({ tuple: ['id'] }, rows)
const refuse = (detail: string): never => {
  throw new Error(detail)
}

it('checks the entire index without a distinct prior destination table', () => {
  const { plan } = Option.getOrThrow(writePlanOf(Positive.ast, []))
  // As a page is sent it: data.
  const printed = JSON.parse(JSON.stringify(printableHoldPlan(plan, refuse, [Positive.ast])))
  const rows = [{ id: 3 }, { id: -2 }]
  const source = onPage(rows)
  expect(holdKeyed(source, printed, undefined, undefined, undefined, 'term')).toEqual(rows)
  // An in-place patch holds its own result as the prior value. Comparing it
  // with itself would report no changes even for a key the place refuses.
  for (const own of [false, true])
    expect(() => holdKeyed(source, printed, undefined, undefined, own)).toThrow(
      expect.objectContaining({ at: 'keyed', reason: 'ill-typed' }),
    )
  const valid = onPage([{ id: 3 }])
  expect(holdKeyed(valid, printed)).toBe(valid)
})

it('refuses to print a structured key without a portable admission check', () => {
  const Even = Schema.Int.check(Schema.makeFilter(n => n % 2 === 0))
  const items = Arr.keyed(
    Schema.Struct({ id: Even }),
    Key.by(row => [row.id]),
  )
  const { plan } = Option.getOrThrow(writePlanOf(items.ast, []))
  expect(() => printableHoldPlan(plan, refuse, [items.ast])).toThrow(
    'a nonportable Key.by admission check',
  )
})

describe.each([
  { name: 'append a finite number to an integer key', transition: append, bad: 1.5, prior: [] },
  { name: 'append to an existing index', transition: append, bad: 1.5, prior: [{ id: 3 }] },
  {
    name: 'assign the same selector under a stricter key schema',
    transition: assign,
    bad: -2,
    prior: [{ id: 3 }],
  },
])('$name', ({ transition, bad, prior }) => {
  const host = Compile.transition(transition)
  let printed: Printed
  beforeAll(async () => {
    const folder = testFolder('.key-admission-')
    const file = join(folder, 'step.mjs')
    writeFileSync(file, Compile.source(host))
    try {
      const module: { readonly default: Printed } = await import(pathToFileURL(file).href)
      printed = module.default
    } finally {
      unlinkSync(file)
      rmdirSync(folder)
    }
  })

  it.each([
    { id: bad, duplicate: false, reason: 'ill-typed' },
    { id: bad, duplicate: true, reason: 'ill-typed' },
    { id: 2, duplicate: true, reason: 'duplicate-key' },
    { id: 2, duplicate: false, reason: 'success' },
  ])('id $id with later duplicate $duplicate gives $reason', ({ id, duplicate, reason }) => {
    const source = transition === assign ? [{ id }] : []
    const later = duplicate ? [{ id: 1 }] : []
    const state = {
      source: Keyed.make(Rows, source),
      rows: Keyed.make(Positive, prior),
      later: Keyed.make(Rows, later),
    }
    const input = { id }
    const reference = Transition.step(transition, state, input)
    const page = { source: onPage(source), rows: onPage(prior), later: onPage(later) }
    const answers = { host: host(state, input), printed: printed(page, input) }
    if (reason !== 'success') {
      const why = { _tag: 'Evaluation', refusal: { at: 'keyed', reason } }
      expect(Result.isFailure(reference) && reference.failure.why).toMatchObject(why)
      for (const [reader, answer] of Object.entries(answers))
        expect.soft(answer, reader).toMatchObject({ ok: false, why })
      return
    }
    const after = Result.getOrThrow(reference).state
    expect(after.rows.toArray()).toEqual(transition === append ? [...prior, { id }] : [{ id }])
    expect(after.later.toArray()).toEqual([{ id: 1 }])
    for (const [reader, answer] of Object.entries(answers)) {
      if (!answer.ok) throw Error(JSON.stringify(answer.why))
      expect(answer.state.rows.toArray(), reader).toEqual(after.rows.toArray())
      expect(answer.state.later.toArray(), reader).toEqual(after.later.toArray())
    }
  })
})
