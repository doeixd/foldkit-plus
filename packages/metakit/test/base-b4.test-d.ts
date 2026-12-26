import { Option, Schema } from 'effect'
import type { Expression } from '@doeixd/metakit'
import { Node, Num, Path, Transition } from '@doeixd/metakit'
// @ts-expect-error the interval and zone checker moved to `@doeixd/metakit/abstract`
import type { Abstract as RootAbstract } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'
import { Abstract, Interval, ZERO, Zone } from '@doeixd/metakit/abstract'
import {
  applyForeign,
  coreArity,
  coreOps,
  formatValue,
  isCoreOpId,
  matchArm,
  normalizeRead,
  type EnvOfInput,
  type NullOf,
  type ValueOfInput,
} from '@doeixd/metakit/build'

declare const rootAbstract: RootAbstract
declare const match: Node.Match
declare const foreignOp: Node.ForeignOp
declare const id: string
void rootAbstract

// The reference reader's shared rules.
const arm = matchArm(match, 'a')
const taken: Node.Node | null | Node.Refusal = 'arm' in arm ? arm.arm : arm.value
void taken
const read: unknown = normalizeRead(-0)
void read
const shown: string = formatValue(1n)
void shown
const answer: unknown = applyForeign(foreignOp, [1], Operation.implementations('none'))
void answer

// @ts-expect-error a match arm is chosen for a Match node, not a path
matchArm(Path.make<{ a: string }, string>(['a'], Option.none()), 'a')
// @ts-expect-error a foreign call takes the implementations table, not a single function
applyForeign(foreignOp, [1], () => 1)
// @ts-expect-error a formatted value is a string, not a number
const notText: number = formatValue(1)
void notText

// The core operator tables are keyed by the closed id set.
const andOp: Node.Op<'bool.and'> = coreOps['bool.and']
const andArity: number = coreArity['bool.and']
void andOp
void andArity
// @ts-expect-error a foreign id is not a core operator
coreOps['custom.op']
// @ts-expect-error the descriptor of one core operator is not another's
const wrongOp: Node.Op<'bool.or'> = coreOps['bool.and']
void wrongOp
if (isCoreOpId(id)) {
  const known: Node.CoreOpId = id
  void known
}
// @ts-expect-error a string is not a core id until isCoreOpId says so
const unknownId: Node.CoreOpId = id
void unknownId

// The constructor input types.
declare const field: Expression<{ readonly n: number }, number | null>
const env: EnvOfInput<typeof field> = { n: 1 }
const value: ValueOfInput<typeof field> = null
const literalValue: ValueOfInput<number> = 1
const maybeNull: NullOf<typeof field> = null
void [env, value, literalValue, maybeNull]
// @ts-expect-error the environment of an expression is its own, not another's
const wrongEnv: EnvOfInput<typeof field> = { m: 1 }
void wrongEnv
// @ts-expect-error a number is not a nullable value
const notNull: ValueOfInput<number> = null
void notNull
// @ts-expect-error a non-null argument adds no null
const noNull: NullOf<number> = null
void noNull

// The operator helpers of Num.
const shift: unknown = 3
if (Num.isShift(shift)) {
  const n: number = shift
  void n
}
const mode: unknown = 'floor'
if (Num.isRoundingMode(mode)) {
  const m: Num.RoundingMode = mode
  void m
}
const zero: unknown = 'null'
if (Num.isOnZero(zero)) {
  const z: Num.OnZero = zero
  void z
}
const half: bigint = Num.roundHalfEvenBig(5n, 2n)
const product: Node.Op<'num.mulScaled'> = Num.mulScaledOp
void [half, product]
// @ts-expect-error bigints in, not numbers
Num.roundHalfEvenBig(5, 2)
// @ts-expect-error rounding modes are a closed set
const badMode: Num.RoundingMode = 'up'
void badMode

// The lift contract.
Transition.assertLiftablePath(Path.make<{ a: number }, number>(['a'], Option.none()))
// @ts-expect-error a path is needed, not its segments
Transition.assertLiftablePath(['a'])

// The checker's entry holds what a caller asks; MetaKit's own readers take the rest unpublished.
const slices: ReadonlyArray<Abstract.Slice> = [[['state'], Schema.Struct({ n: Schema.Number })]]
const fields: ReadonlyMap<string, Abstract.FieldInfo> = Abstract.fieldsOf(slices)
const bounds: Interval.Interval = Interval.SAFE
const origin: number = ZERO
const zone: Zone = Zone.make(1)
void [fields, bounds, origin, zone]
// @ts-expect-error a slice pairs a path with its Schema
const badSlice: Abstract.Slice = [['state'], 1]
void badSlice
// @ts-expect-error the map `fieldsOf` returns is read-only
Abstract.fieldsOf(slices).clear()
// @ts-expect-error the safe range is an interval, not a number
const notInterval: number = Interval.SAFE
void notInterval
// @ts-expect-error the checker's state is for MetaKit's own readers, not a published name
void Abstract.AbstractState
// @ts-expect-error the fields are read through `fieldsOf`, which writes into no map it is given
void Abstract.collectFields
