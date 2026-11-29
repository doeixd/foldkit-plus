import { Schema } from 'effect'
import { expectTypeOf } from 'vitest'
import { Num } from '../src/index.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import * as Operation from '../src/operation.js'

const Inc = Operation.define({
  id: 'math.inc',
  version: 1,
  args: [Schema.Int] as const,
  returns: Schema.Int,
  nulls: 'strict',
})

const doubleDefinition = Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)).returns(Schema.Int)
const Double = Operation.derived({
  id: 'math.double',
  version: 1,
  definition: doubleDefinition,
  args: p => [p.x],
})

const Mixed = Language.make({
  math: {
    inc: Inc,
    double: Double,
  },
})

const DerivedOnly = Language.make({
  math: {
    double: Double,
  },
})

const inc = Operation.implement(Inc, x => x + 1)
const table = Operation.implementations('js', inc, Double.implementation)
expectTypeOf(Language.complete(Mixed, table)).toEqualTypeOf<typeof table>()
Language.complete(DerivedOnly, table)

const manualOnly = Operation.implementations('manual', inc)
// @ts-expect-error: math.double@1 is missing
Language.complete(Mixed, manualOnly)

const derivedOnly = Operation.implementations('derived', Double.implementation)
Language.complete(DerivedOnly, derivedOnly)
// @ts-expect-error: math.inc@1 is missing
Language.complete(Mixed, derivedOnly)

// @ts-expect-error: derived operations must use their own implementation
Operation.implement(Double, x => x * 2)
