import { Option, Result, Schema } from 'effect'
import { expect, it } from 'vitest'
import { Transition } from '@doeixd/metakit'
import { writePlanOf } from '../src/writeHoldsOf.js'
import { variantChecks } from '../src/variantWrite.js'

const Step = Schema.Union([
  Schema.TaggedStruct('Closed', {}),
  Schema.TaggedStruct('Editing', { draft: Schema.String }),
])
const Broad = Schema.Struct({ _tag: Schema.String, draft: Schema.optionalKey(Schema.String) })
const under = <const P extends string, A extends Schema.Top>(prefix: P, value: A) =>
  Schema.Record(Schema.TemplateLiteral([prefix, Schema.String]), value)
const wide = under('p', Broad)
const specific = under('phase_', Step)
const open = under('p', Schema.Unknown)

it.each([
  { name: 'broad first', phases: Schema.StructWithRest(Schema.Struct({}), [wide, specific]) },
  { name: 'specific first', phases: Schema.StructWithRest(Schema.Struct({}), [specific, wide]) },
])('guards a field under all matching declarations, $name', ({ phases }) => {
  const check = Result.getOrThrow(variantChecks(phases.ast, ['phase_a', 'draft']))
  expect(check.checks).toEqual([
    { at: ['phase_a'], tag: '_tag', field: 'draft', allowed: ['Editing'] },
  ])
  const State = Schema.Struct({ phases })
  // Test the writer independently: the accessor now rejects the overlap before planning the write.
  expect(() => writePlanOf(State.ast, [])).toThrow('the two hold a value in different forms')
  expect(() =>
    Transition.make({
      state: State,
      input: Schema.Struct({}),
      apply: ({ state }) => [Transition.set(state.phases.phase_a!.draft, 'new')],
    }),
  ).toThrow('overlapping field and record declarations')
})

it.each([
  { name: 'open first', phases: Schema.StructWithRest(Schema.Struct({}), [open, specific]) },
  { name: 'specific first', phases: Schema.StructWithRest(Schema.Struct({}), [specific, open]) },
])('preserves the tag through an open signature, $name', ({ phases }) => {
  const State = Schema.Struct({ phases })
  const changing = Transition.make({
    state: State,
    input: Schema.Struct({}),
    apply: ({ state }) => [Transition.set(state.phases.phase_a!._tag, 'Closed')],
  })
  const closed = Schema.decodeUnknownSync(State)({ phases: { phase_a: { _tag: 'Closed' } } })
  expect(Result.getOrThrow(Transition.step(changing, closed, {})).state).toEqual(closed)
  const editing = Schema.decodeUnknownSync(State)({
    phases: { phase_a: { _tag: 'Editing', draft: 'old' } },
  })
  const changed = Transition.step(changing, editing, {})
  expect(Result.isFailure(changed) && changed.failure.why._tag).toBe('Unwritable')
})

it('a named property does not hide a signature that constrains the same key', () => {
  const phases = Schema.StructWithRest(Schema.Struct({ phase_a: Broad }), [specific])
  expect(Result.getOrThrow(variantChecks(phases.ast, ['phase_a', 'draft'])).checks).toEqual([
    { at: ['phase_a'], tag: '_tag', field: 'draft', allowed: ['Editing'] },
  ])
})

const left = under(
  'p',
  Schema.Union([
    Schema.TaggedStruct('One', { draft: Schema.String }),
    Schema.TaggedStruct('Both', { draft: Schema.String }),
    Schema.TaggedStruct('Two', {}),
  ]),
)
const right = under(
  'phase_',
  Schema.Union([
    Schema.TaggedStruct('One', {}),
    Schema.TaggedStruct('Both', { draft: Schema.String }),
    Schema.TaggedStruct('Two', { draft: Schema.String }),
  ]),
)
const overlap = Schema.StructWithRest(Schema.Struct({}), [left, right])
const reversed = Schema.StructWithRest(Schema.Struct({}), [right, left])

it.each([
  { name: 'signature order', outer: Schema.Struct({ phases: overlap }) },
  { name: 'reversed order', outer: Schema.Struct({ phases: reversed }) },
  {
    name: 'an untagged union of records',
    outer: Schema.Struct({ phases: Schema.Union([overlap, reversed]) }),
  },
  {
    name: 'a tagged union of parents',
    outer: Schema.Union([
      Schema.TaggedStruct('A', { phases: overlap }),
      Schema.TaggedStruct('B', { phases: reversed }),
    ]),
  },
])('requires the intersection of allowed variants under $name', ({ outer }) => {
  const at = ['phases', 'phase_a']
  expect(Result.getOrThrow(variantChecks(outer.ast, [...at, 'draft']))).toEqual({
    checks: [{ at, tag: '_tag', field: 'draft', allowed: ['Both'] }],
    tagWrite: Option.none(),
  })
})

it('a tag excluded by another signature is not a conflicting case of the parent', () => {
  const limited = under(
    'phase_',
    Schema.Union([
      Schema.TaggedStruct('Both', { draft: Schema.String }),
      Schema.TaggedStruct('Two', {}),
    ]),
  )
  const outer = Schema.Union([
    Schema.TaggedStruct('A', { phases: Schema.StructWithRest(Schema.Struct({}), [left, limited]) }),
    Schema.TaggedStruct('B', { phases: left }),
  ])
  const result = Result.getOrThrow(variantChecks(outer.ast, ['phases', 'phase_a', 'draft']))
  expect(result.checks.map(check => check.allowed)).toEqual([['Both', 'One']])
})

it('keeps a refusal from any matching declaration', () => {
  const untagged = under(
    'phase_',
    Schema.Union([
      Schema.Struct({ draft: Schema.String }),
      Schema.Struct({ closed: Schema.Boolean }),
    ]),
  )
  const phases = Schema.StructWithRest(Schema.Struct({}), [wide, untagged])
  const result = variantChecks(phases.ast, ['phase_a', 'draft'])
  expect(Result.isFailure(result) && result.failure).toContain('no literal field tells apart')
})

it('refuses an untagged union when only one member declares the target key', () => {
  const phases = Schema.Union([overlap, under('other_', Step)])
  const result = variantChecks(phases.ast, ['phase_a', 'draft'])
  expect(Result.isFailure(result) && result.failure).toContain('no literal field tells apart')
})

it('keeps independent tag requirements from overlapping signatures', () => {
  const other = under(
    'ph',
    Schema.Union([
      Schema.Struct({ mode: Schema.Literal('edit'), draft: Schema.String }),
      Schema.Struct({ mode: Schema.Literal('view') }),
    ]),
  )
  const phases = Schema.StructWithRest(Schema.Struct({}), [specific, other])
  const at = ['phase_a']
  expect(Result.getOrThrow(variantChecks(phases.ast, [...at, 'draft'])).checks).toEqual([
    { at, tag: '_tag', field: 'draft', allowed: ['Editing'] },
    { at, tag: 'mode', field: 'draft', allowed: ['edit'] },
  ])
})
