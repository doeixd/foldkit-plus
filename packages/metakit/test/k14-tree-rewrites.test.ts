import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Eq from '../src/ops/eq.js'
import * as Expr from '../src/expr.js'
import * as Machine from '../src/machine.js'
import * as Node from '../src/node.js'
import * as Num from '../src/ops/num.js'
import * as Ord from '../src/ops/ord.js'
import { anyFold, countFold } from '../src/ops/folds.js'
import * as Path from '../src/path.js'
import * as Relation from '../src/relation.js'
import * as Transition from '../src/transition.js'

const Item = Schema.Struct({ active: Schema.Boolean, weight: Schema.Int })
const Child = Schema.Struct({
  count: Schema.Int,
  minWeight: Schema.Int,
  items: Schema.Array(Item),
})
type Child = typeof Child.Type

const Profile = Schema.Struct({ userId: Schema.String, active: Schema.Boolean })
const UserProfile = Relation.make('Profile.user', Profile, { cardinality: 'one' })

const Bump = Transition.make({
  state: Child,
  input: Schema.Struct({}),
  apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
})

const ChildMachine = Machine.make({
  state: Child,
  transitions: { Bump },
})

describe('K14: tree rewrites preserve metadata, respect binders, and refuse Option lifts', () => {
  it('Node.mapRows preserves Related.cardinality across rewrites and Transition.lift', () => {
    const related = Node.Rows({
      fold: countFold,
      over: Node.RowsOver.Related({
        of: Node.Path({ segments: ['state'], ast: Option.none() }),
        relation: Node.relationRef('Profile.user', 'one'),
      }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    })

    const mapped = Node.mapRows(
      related,
      node => node,
      node => node,
    )
    expect(
      Node.RowsOver.$match(mapped.over, {
        List: () => undefined,
        Related: ({ relation }) => relation.cardinality,
      }),
    ).toBe('one')

    const optionalRelated = Node.Rows({
      fold: anyFold,
      over: Node.RowsOver.Related({
        of: Node.Path({ segments: ['state'], ast: Option.none() }),
        relation: Node.relationRef('Profile.user', 'optional'),
      }),
      where: Option.none(),
      value: Option.none(),
      set: [],
      binder: Node.binder(),
    })
    const mappedOptional = Node.mapRows(
      optionalRelated,
      node => node,
      node => node,
    )
    expect(
      Node.RowsOver.$match(mappedOptional.over, {
        List: () => undefined,
        Related: ({ relation }) => relation.cardinality,
      }),
    ).toBe('optional')

    const WithRelGuard = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: ({ state }) => Eq.is(Relation.count(state, UserProfile), 1),
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })
    const Outer = Schema.Struct({ child: Child })
    const lifted = Transition.lift(Path.from(Outer).child, WithRelGuard)

    const findRelatedCardinality = (node: Node.Node): string | undefined =>
      Node.$match(node, {
        Lit: () => undefined,
        Path: () => undefined,
        Opaque: () => undefined,
        Call: ({ args }) => args.map(findRelatedCardinality).find(c => c !== undefined),
        If: ({ cond, then: t, otherwise }) =>
          findRelatedCardinality(cond) ??
          findRelatedCardinality(t) ??
          findRelatedCardinality(otherwise),
        Match: ({ on, cases, otherwise }) =>
          findRelatedCardinality(on) ??
          cases.map(([, b]) => findRelatedCardinality(b)).find(c => c !== undefined) ??
          Option.match(otherwise, { onNone: () => undefined, onSome: findRelatedCardinality }),
        Rows: rows =>
          Node.RowsOver.$match(rows.over, {
            List: ({ list }) => findRelatedCardinality(list),
            Related: ({ relation }) => relation.cardinality,
          }),
      })

    expect(findRelatedCardinality(Path.nodeOf(lifted.when))).toBe('one')
  })

  it('Transition.lift does not rewrite a read of the element a Rows node binds', () => {
    const binder = Node.binder()
    const anyActiveWithStateBinder = Expr.fromNode<
      Transition.TransitionEnv<Child, Record<string, never>>,
      boolean | null
    >(
      Node.Rows({
        fold: anyFold,
        over: Node.RowsOver.List({
          list: Node.Path({ segments: ['state', 'items'], ast: Option.none() }),
        }),
        where: Option.some(Node.Path({ segments: ['active'], ast: Option.none(), bound: binder })),
        value: Option.none(),
        set: [],
        binder,
      }),
    )

    const GuardedByStateBinder = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: () => anyActiveWithStateBinder,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })

    const Outer = Schema.Struct({ child: Child })
    const lifted = Transition.lift(Path.from(Outer).child, GuardedByStateBinder)

    // An element field named as the transition's slice is the element's, and stays so.
    const elementState = Node.Path({ segments: ['state'], ast: Option.none(), bound: binder })
    const ReadsElementState = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: () =>
        Expr.fromNode<Transition.TransitionEnv<Child, Record<string, never>>, boolean | null>(
          Node.Rows({
            fold: anyFold,
            over: Node.RowsOver.List({
              list: Node.Path({ segments: ['state', 'items'], ast: Option.none() }),
            }),
            where: Option.some(elementState),
            value: Option.none(),
            set: [],
            binder,
          }),
        ),
      apply: () => [],
    })
    expect(
      Node.key(Path.nodeOf(Transition.lift(Path.from(Outer).child, ReadsElementState).when)),
    ).toContain('$["state","child","items"];^0["state"]')

    const next = Transition.run(
      lifted,
      { child: { count: 0, minWeight: 0, items: [{ active: true, weight: 5 }] } },
      {},
    )
    expect(next).toEqual(
      Result.succeed({ child: { count: 1, minWeight: 0, items: [{ active: true, weight: 5 }] } }),
    )

    const refused = Transition.run(
      lifted,
      { child: { count: 0, minWeight: 0, items: [{ active: false, weight: 5 }] } },
      {},
    )
    expect(Result.isFailure(refused)).toBe(true)
  })

  it('Transition.lift still rewrites free "state" reads inside a Rows body', () => {
    const binder = Node.binder()
    const anyHeavy = Expr.fromNode<
      Transition.TransitionEnv<Child, Record<string, never>>,
      boolean | null
    >(
      Node.Rows({
        fold: anyFold,
        over: Node.RowsOver.List({
          list: Node.Path({ segments: ['state', 'items'], ast: Option.none() }),
        }),
        where: Option.some(
          Path.nodeOf(
            Ord.gte(
              Expr.fromNode<unknown, number>(
                Node.Path({ segments: ['weight'], ast: Option.none(), bound: binder }),
              ),
              Expr.fromNode<unknown, number>(
                Node.Path({ segments: ['state', 'minWeight'], ast: Option.none() }),
              ),
            ),
          ),
        ),
        value: Option.none(),
        set: [],
        binder,
      }),
    )

    const Guarded = Transition.make({
      state: Child,
      input: Schema.Struct({}),
      when: () => anyHeavy,
      apply: ({ state }) => [Transition.set(state.count, Num.add(state.count, 1))],
    })

    const Outer = Schema.Struct({ child: Child })
    const lifted = Transition.lift(Path.from(Outer).child, Guarded)

    expect(
      Result.isSuccess(
        Transition.run(
          lifted,
          { child: { count: 0, minWeight: 5, items: [{ active: false, weight: 5 }] } },
          {},
        ),
      ),
    ).toBe(true)
    expect(
      Result.isFailure(
        Transition.run(
          lifted,
          { child: { count: 0, minWeight: 10, items: [{ active: false, weight: 5 }] } },
          {},
        ),
      ),
    ).toBe(true)
  })

  it('Transition.lift and Machine.lift throw at definition time on an Option-held child path', () => {
    const OptOuter = Schema.Struct({ child: Schema.Option(Child) })
    const $opt = Path.from(OptOuter)
    const optPath = Path.make<typeof OptOuter.Type, Child>(['child'], Path.astOf($opt.child))

    expect(() => Transition.lift(optPath, Bump)).toThrow(/nullable/i)
    expect(() => Machine.lift($opt.child, ChildMachine)).toThrow(/nullable/i)

    const OptFromNullOuter = Schema.Struct({ child: Schema.OptionFromNullOr(Child) })
    const $optNull = Path.from(OptFromNullOuter)
    const optNullPath = Path.make<typeof OptFromNullOuter.Type, Child>(
      ['child'],
      Path.astOf($optNull.child),
    )

    expect(() => Transition.lift(optNullPath, Bump)).toThrow(/nullable/i)
    expect(() => Machine.lift($optNull.child, ChildMachine)).toThrow(/nullable/i)

    const OptionalOptOuter = Schema.Struct({ child: Schema.optional(Schema.Option(Child)) })
    const $optionalOpt = Path.from(OptionalOptOuter)
    expect(() => Machine.lift($optionalOpt.child, ChildMachine)).toThrow(/nullable/i)

    const EmptyMachine = Machine.make({ state: Child, transitions: {} })
    expect(() => Machine.lift($opt.child, EmptyMachine)).toThrow(/nullable/i)

    // Nullable (NullOr) remains allowed
    const NullableOuter = Schema.Struct({ child: Schema.NullOr(Child) })
    const $nullable = Path.from(NullableOuter)
    expect(() => Machine.lift($nullable.child, ChildMachine)).not.toThrow()
  })

  it('Transition.lift and Machine.lift throw at definition time on a path under an Option ancestor (K28)', () => {
    const Holder = Schema.Struct({ child: Child })
    const Under = Schema.Struct({
      held: Schema.OptionFromNullOr(Holder),
      plain: Holder,
      optional: Schema.optional(Schema.Option(Holder)),
      deep: Schema.Option(Schema.Struct({ mid: Holder })),
    })
    const $ = Path.from(Under)

    expect(() => Transition.lift($.held.child, Bump)).toThrow(/inside an Option/)
    expect(() => Machine.lift($.held.child, ChildMachine)).toThrow(/inside an Option/)
    expect(() => Transition.lift($.optional.child, Bump)).toThrow(/inside an Option/)
    expect(() => Transition.lift($.deep.mid.child, Bump)).toThrow(/inside an Option/)
    // Composition carries the record: the Option is in the outer path, the child in the inner.
    const inner = Path.make<typeof Holder.Type | null, Child>(['child'], Option.some(Child.ast))
    expect(() => Transition.lift(Path.compose($.held, inner), Bump)).toThrow(/inside an Option/)
    expect(() =>
      Transition.lift(Path.compose(Path.root<typeof Under.Type>(), $.held.child), Bump),
    ).toThrow(/inside an Option/)
    expect(() => Transition.lift(Path.compose($.plain, inner), Bump)).not.toThrow()
    expect(() => Transition.lift($.plain.child, Bump)).not.toThrow()
  })
})
