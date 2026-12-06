import { HashSet, Option, Schema } from 'effect'
import { describe, expectTypeOf, it } from 'vitest'
import { Path, Sets, Transition } from '@doeixd/metakit'
import type { Expression } from '@doeixd/metakit'

const Tag = Schema.Literals(['alpha', 'beta', 'gamma'])
type Tag = typeof Tag.Type

const State = Schema.Struct({
  tags: Schema.ReadonlySet(Tag),
  other: Schema.ReadonlySet(Tag),
  hashTags: Schema.HashSet(Tag),
  maybeTags: Schema.NullOr(Schema.ReadonlySet(Tag)),
  optTags: Schema.Option(Schema.ReadonlySet(Tag)),
  nums: Schema.ReadonlySet(Schema.Int),
  tag: Tag,
  num: Schema.Int,
})
type StateType = typeof State.Type

const $ = Path.forSchema(State)

describe('declared sets types', () => {
  it('maps ReadonlySet and HashSet to ReadonlyArray in Path.Read', () => {
    expectTypeOf<StateType['tags']>().toEqualTypeOf<ReadonlySet<Tag>>()
    expectTypeOf<StateType['hashTags']>().toEqualTypeOf<HashSet.HashSet<Tag>>()
    expectTypeOf<StateType['optTags']>().toEqualTypeOf<Option.Option<ReadonlySet<Tag>>>()

    expectTypeOf<Path.Read<ReadonlySet<Tag>>>().toEqualTypeOf<ReadonlyArray<Tag>>()
    expectTypeOf<Path.Read<HashSet.HashSet<Tag>>>().toEqualTypeOf<ReadonlyArray<Tag>>()
    expectTypeOf<Path.Read<ReadonlySet<Tag> | null>>().toEqualTypeOf<ReadonlyArray<Tag> | null>()
    expectTypeOf<
      Path.Read<Option.Option<ReadonlySet<Tag>>>
    >().toEqualTypeOf<ReadonlyArray<Tag> | null>()
  })

  it('accepts set paths in every Sets operator with no cast', () => {
    expectTypeOf(Sets.has($.tags, 'alpha')).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.has($.tags, $.tag)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf($.tags.pipe(Sets.has('alpha'))).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.has($.hashTags, 'beta')).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.has($.maybeTags, 'alpha')).toEqualTypeOf<
      Expression<StateType, boolean | null>
    >()
    expectTypeOf(Sets.has($.optTags, 'alpha')).toEqualTypeOf<
      Expression<StateType, boolean | null>
    >()

    expectTypeOf(Sets.count($.tags)).toEqualTypeOf<Expression<StateType, number>>()
    expectTypeOf(Sets.isEmpty($.tags)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.nonEmpty($.tags)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.union($.tags, $.other)).toEqualTypeOf<
      Expression<StateType, ReadonlyArray<Tag>>
    >()
    expectTypeOf(Sets.intersect($.tags, ['alpha'])).toEqualTypeOf<
      Expression<StateType, ReadonlyArray<Tag>>
    >()
    expectTypeOf(Sets.difference($.tags, $.other)).toEqualTypeOf<
      Expression<StateType, ReadonlyArray<Tag>>
    >()
    expectTypeOf(Sets.symDiff($.tags, $.other)).toEqualTypeOf<
      Expression<StateType, ReadonlyArray<Tag>>
    >()
    expectTypeOf(Sets.subset($.tags, $.other)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.superset($.tags, $.other)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.properSubset($.tags, $.other)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.equal($.tags, $.other)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.disjoint($.tags, $.other)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.overlaps($.tags, $.other)).toEqualTypeOf<Expression<StateType, boolean>>()
    expectTypeOf(Sets.include($.tags, 'gamma')).toEqualTypeOf<
      Expression<StateType, ReadonlyArray<Tag>>
    >()
    expectTypeOf(Sets.exclude($.tags, $.tag)).toEqualTypeOf<
      Expression<StateType, ReadonlyArray<Tag>>
    >()
  })

  it('rejects wrong element types on the line of the mistake', () => {
    // @ts-expect-error 'unknown' is not in Tag
    Sets.has($.tags, 'unknown')

    // @ts-expect-error number is not assignable to Tag
    Sets.has($.tags, 42)

    // @ts-expect-error number path is not assignable to Tag
    Sets.has($.tags, $.num)

    // @ts-expect-error data-last rejects wrong element type
    $.tags.pipe(Sets.has('unknown'))

    // @ts-expect-error 'unknown' is not in Tag
    Sets.include($.tags, 'unknown')

    // @ts-expect-error number is not assignable to Tag
    Sets.exclude($.tags, 42)

    // @ts-expect-error 'unknown' is not in Tag
    Sets.union($.tags, ['unknown'])

    // @ts-expect-error number set does not match Tag set
    Sets.union($.tags, $.nums)

    // @ts-expect-error number set does not match Tag set
    Sets.intersect($.tags, $.nums)

    // @ts-expect-error number set does not match Tag set
    Sets.difference($.tags, $.nums)

    // @ts-expect-error number set does not match Tag set
    Sets.subset($.tags, $.nums)

    // @ts-expect-error number set does not match Tag set
    Sets.equal($.tags, $.nums)
  })

  it('accepts set paths in Transition writes and rejects wrong element types', () => {
    Transition.make({
      state: State,
      input: Schema.Struct({ tag: Tag, num: Schema.Int }),
      apply: ({ state, input }) => [
        Transition.set(state.tags, ['alpha', 'beta']),
        Transition.set(state.tags, Sets.union(state.tags, state.other)),
        Transition.include(state.tags, input.tag),
        Transition.exclude(state.tags, 'gamma'),
        // @ts-expect-error 'unknown' is not in Tag
        Transition.include(state.tags, 'unknown'),
        // @ts-expect-error number is not assignable to Tag
        Transition.exclude(state.tags, input.num),
        // @ts-expect-error 'unknown' is not in Tag
        Transition.set(state.tags, ['unknown']),
      ],
    })
  })
})
