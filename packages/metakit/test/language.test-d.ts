import { Effect, Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import * as Language from '../src/language.js'
import { lit } from '../src/expr.js'
import * as Num from '../src/ops/num.js'
import * as Operation from '../src/operation.js'
import * as Transition from '../src/transition.js'

const Mask = Schema.Int

const flagsOr = Operation.define({
  id: 'flags.or',
  version: 1,
  args: [Mask, Mask] as const,
  returns: Mask,
  nulls: 'strict',
})

const flagsXor = Operation.define({
  id: 'flags.xor',
  version: 1,
  args: [Mask, Mask] as const,
  returns: Mask,
  nulls: 'strict',
})

const Permissions = Language.make({
  flags: {
    or: flagsOr,
    xor: flagsXor,
  },
})

const combined = Language.compose(
  Language.make({ flags: { or: flagsOr } }),
  Language.make({ flags: { xor: flagsXor } }),
)
expectTypeOf(combined.families.flags.or).toEqualTypeOf<typeof flagsOr>()
expectTypeOf(combined.families.flags.xor).toEqualTypeOf<typeof flagsXor>()
// @ts-expect-error composing languages returns the language synchronously
Effect.runSync(combined)

const ready = Language.readiness(lit(true), { _tag: 'portable' })
expectTypeOf(ready).toEqualTypeOf<Language.ReadinessReport>()
// @ts-expect-error readiness returns the report directly
Effect.runSync(ready)

const orBinding = Operation.implement(flagsOr, (a, b) => a | b)
const xorBinding = Operation.implement(flagsXor, (a, b) => a ^ b)
const full = Operation.implementations('server', orBinding, xorBinding)
expectTypeOf(full).toEqualTypeOf<Operation.OperationImplementations<'flags.or@1' | 'flags.xor@1'>>()
expectTypeOf(Language.complete(Permissions, full)).toEqualTypeOf<typeof full>()

const partial = Operation.implementations('page', orBinding)
// @ts-expect-error: flags.xor@1 is missing
Language.complete(Permissions, partial)
// @ts-expect-error: flags.or@1 and flags.xor@1 are missing
Language.complete(Permissions, Operation.implementations('empty'))

const asReader = (table: Operation.OperationImplementations) => table
const widened = asReader(full)
// @ts-expect-error: the reader's table type carries no specific binding keys
Language.complete(Permissions, widened)

// Positive: expression mixing Num and language.families.flags infers its environment and flows into Transition.set.
const State = Schema.Struct({ mask: Mask })
export const Grant = Transition.make({
  state: State,
  input: Schema.Struct({ bit: Mask }),
  when: () => true,
  apply: ({ state, input }) => [
    Transition.set(state.mask, Permissions.families.flags.or(state.mask, Num.add(input.bit, 0))),
  ],
})

// Restrict: the kept members are inferred from the record; a foreign member or a misspelled family is an error at its line.
const kept = Language.restrict(Permissions, { flags: { or: Permissions.families.flags.or } })
expectTypeOf(kept.families.flags.or).toEqualTypeOf<typeof flagsOr>()
// @ts-expect-error xor was not kept
kept.families.flags.xor
// @ts-expect-error a family the language lacks
Language.restrict(Permissions, { flag: { or: flagsOr } })
// @ts-expect-error the member is filed under its own key
Language.restrict(Permissions, { flags: { xor: Permissions.families.flags.or } })
// @ts-expect-error a member of another signature is not a member of the family
Language.restrict(Permissions, { flags: { or: Num.add } })
