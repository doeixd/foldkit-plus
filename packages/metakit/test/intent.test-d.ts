import { Schema } from 'effect'
import { Num, Path, Transition } from '@doeixd/metakit'
import * as Machine from '@doeixd/metakit/machine'
import * as Pairs from '@doeixd/metakit/pairs'
import { expectTypeOf } from 'vitest'

const State = Schema.Struct({ total: Schema.Int })
const Add = Transition.make({
  state: State,
  input: Schema.Struct({ amount: Schema.Int }),
  supplied: { limit: Schema.Int },
  when: ({ input, supplied }) => Num.lte(input.amount, supplied.limit),
  apply: ({ state, input }) => [Transition.add(state.total, input.amount)],
})
const Rename = Transition.make({
  state: State,
  input: Schema.Struct({ label: Schema.String }),
  supplied: { user: Schema.String },
  apply: () => [],
})
const child = Machine.make({ state: State, transitions: { Add, Rename } })
const add = Machine.intent(child.transitions.Add)
const message = add.message({ amount: 4 })
expectTypeOf(message).toEqualTypeOf<{
  readonly _tag: 'Add'
  readonly input: { readonly amount: number }
}>()
expectTypeOf(child.transitions.Add.name).toEqualTypeOf<'Add'>()
add.can({ input: { amount: 4 }, supplied: { limit: 5 } })
Machine.dispatch(child, { total: 0 }, { ...message, supplied: { limit: 5 } })

// @ts-expect-error client intent needs host-supplied data before dispatch
Machine.dispatch(child, { total: 0 }, message)
// @ts-expect-error the add arm does not take a label
add.message({ label: 'x' })
// @ts-expect-error the add arm does not accept the rename arm's supplied fields
add.can({ supplied: { user: 'alice' } })
// @ts-expect-error there is no Clear arm
Machine.intent(child.transitions.Clear)
// @ts-expect-error a misspelt arm is an unknown property on its line
void child.transitions.Ad
// @ts-expect-error a Transition no machine named has no tag to send
Machine.intent(Add)
Pairs.walkPair(child, [child.transitions.Add, child.transitions.Rename])
// @ts-expect-error a Transition no machine named is not an arm of the machine walked
Pairs.walkPair(child, [Add, child.transitions.Rename])
// @ts-expect-error a tag is not an arm
Pairs.walkPair(child, ['Add', 'Rename'])

// One transition under two tags gives two arms, each with its own name.
const twice = Machine.make({ state: State, transitions: { Add, Top: Add } })
expectTypeOf(
  Machine.intent(twice.transitions.Top).message({ amount: 1 })._tag,
).toEqualTypeOf<'Top'>()

const Parent = Schema.Struct({ cart: State })
const parent = Machine.compose({
  state: Parent,
  transitions: {},
  children: { Cart: Machine.lift(Path.from(Parent).cart, child) },
})
const nested = Machine.intent(parent.transitions.CartAdd)
const tag: 'CartAdd' = nested.message({ amount: 3 })._tag
void tag
expectTypeOf(parent.transitions.CartAdd.name).toEqualTypeOf<'CartAdd'>()
// @ts-expect-error the lifted arm preserves its original input
nested.message({ label: 'cart' })
