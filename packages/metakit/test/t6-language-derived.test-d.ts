import { Schema } from 'effect'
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

const Double = Operation.derived({
  id: 'math.double',
  version: 1,
  definition: Fn.make({ x: Schema.Int }, ({ x }) => Num.mul(x, 2)),
  paramOrder: ['x'] as const,
  returns: Schema.Int,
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

const SeparateFamilies = Language.make({
  base: {
    inc: Inc,
  },
  derived: {
    double: Double,
  },
})

// Positive: derived operation key is omitted from what implement requires.
Mixed.implement('js', {
  math: {
    inc: x => x + 1,
  },
})

// Positive: derived-only language accepts empty object (or empty family).
DerivedOnly.implement('js', {})
DerivedOnly.implement('js', { math: {} })

// Positive: derived-only family may be omitted altogether.
SeparateFamilies.implement('js', {
  base: {
    inc: x => x + 1,
  },
})

// Negative: omitting a non-derived operation still fails to compile.
Mixed.implement('missing', {
  // @ts-expect-error Property 'inc' is missing
  math: {},
})

// Negative: supplying an implementation for a derived op inline is a type error.
Mixed.implement('override-inline', {
  math: {
    inc: x => x + 1,
    // @ts-expect-error derived operation must not be implemented by hand
    double: (x: number) => x * 2,
  },
})

// Negative: supplying an implementation for a derived op via a variable is also a type error.
const overrideObj = {
  math: {
    inc: (x: number) => x + 1,
    double: (x: number) => x * 2,
  },
}
// @ts-expect-error derived operation must not be implemented by hand
Mixed.implement('override-var', overrideObj)

// Negative: supplying an implementation for a derived-only family op is a type error.
DerivedOnly.implement('override-derived-only', {
  math: {
    // @ts-expect-error derived operation must not be implemented by hand
    double: (x: number) => x * 2,
  },
})

// Negative: implementSome also rejects a derived operation override.
Mixed.implementSome('page', {
  math: {
    // @ts-expect-error derived operation must not be implemented by hand
    double: (x: number) => x * 2,
  },
})
