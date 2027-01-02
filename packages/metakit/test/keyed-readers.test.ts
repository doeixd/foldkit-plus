/**
 * A reader that walks a Schema's own AST sees a list declared with
 * `Arr.keyed` as a list, as a reader of a path does. Each case runs the
 * reader on a keyed list and on the same rows as a plain `Schema.Array`.
 */
import { Effect, Option, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Ord, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import { kindOfAst } from '../src/artifactKinds.js'
import { arrayElementAst } from '../src/schemaAt.js'
import { checkOf } from '../src/checkOf.js'
import { valuesForSchema } from '../src/conformanceValues.js'
import { guardPlan, UnstatedCheck } from '../src/fnGuardPlan.js'
import { fieldSpecs } from '../src/inspect.js'
import * as Node from '../src/node.js'
import { describeSchema } from '../src/operationSchema.js'
import { readerAst } from '../src/pathSchema.js'
import * as Path from '../src/path.js'
import * as Prove from '../src/prove.js'
import { shapeOf } from '../src/prove/shape.js'
import { admits } from '../src/valueCheck.js'
import * as Verdict from '../src/verdict.js'
import { under } from './support/witness.js'

const Line = Schema.Struct({ id: Schema.String, qty: Schema.Int })
const Lines = Arr.keyed(Line, each => each.id)
const Plain = Schema.Array(Line)
const Cart = Schema.Struct({ n: Schema.Int, lines: Lines })
const PlainCart = Schema.Struct({ n: Schema.Int, lines: Plain })

describe('conformanceValues draws a Keyed for a keyed Schema', () => {
  const keyed = valuesForSchema(Cart, { seed: 7, count: 16, size: 6 })
  const plain = valuesForSchema(PlainCart, { seed: 7, count: 16, size: 6 })

  it('every value holds a Keyed of unique keys, and the Schema admits it', () => {
    expect(keyed.arbitraryError).toEqual(Option.none())
    expect(keyed.values.length).toBeGreaterThan(0)
    for (const value of keyed.values) {
      expect(Schema.is(Cart)(value)).toBe(true)
      expect(Keyed.isKeyed(value.lines)).toBe(true)
      const keys = Keyed.toArray(value.lines).map(row => row.id)
      expect(new Set(keys).size).toBe(keys.length)
    }
  })

  it('draws the list shapes a plain list draws', () => {
    for (const shape of ['emptyList', 'singletonList']) {
      expect(plain.drawnShapes[shape]).toBeGreaterThan(0)
      expect(keyed.drawnShapes[shape]).toBeGreaterThan(0)
    }
    expect(keyed.values.some(value => Keyed.toArray(value.lines).length === 0)).toBe(true)
    expect(keyed.values.some(value => Keyed.toArray(value.lines).length === 1)).toBe(true)
  })
})

describe('conformanceValues synthesizes a base for a keyed list', () => {
  it('holds an empty Keyed where no draw gives a base', () => {
    const Example = Schema.Struct({
      n: Schema.Int.annotate({ examples: [5] }),
      lines: Lines,
    })
    const { values } = valuesForSchema(Example, { count: 0 })
    expect(values.some(value => value.n === 5 && Keyed.isKeyed(value.lines))).toBe(true)
  })
})

describe('prove/shape reads a keyed list as a list', () => {
  it('holds the path as the list AST, as for a plain Schema.Array', () => {
    for (const schema of [Cart, PlainCart]) {
      const info = shapeOf([[[], schema]]).paths.get('lines')!
      expect(info.sort).toBe('other')
      expect(SchemaAST.isArrays(info.ast)).toBe(true)
    }
  })

  it('reads a nullable keyed list as a list', () => {
    const Maybe = Schema.Struct({ lines: Schema.NullOr(Lines) })
    const info = shapeOf([[[], Maybe]]).paths.get('lines')!
    expect(SchemaAST.isArrays(info.ast)).toBe(true)
    expect(info.absent.null).toBe(true)
  })
})

describe('prove/witness builds a Keyed for a keyed list', () => {
  it('names a state whose list is a Keyed the Schema admits', async () => {
    const s = Path.forSchema(Cart)
    const verdict = await Effect.runPromise(
      Prove.invariant(Cart, Ord.gt(Arr.count(s.lines), 0), { timeoutMs: 20_000 }),
    )
    if (!Verdict.isFalse(verdict) || Option.isNone(verdict.witness)) {
      throw new Error(`expected a False with a witness, got ${verdict._tag}`)
    }
    const witness = Object.fromEntries(
      Object.entries(verdict.witness.value).map(([path, value]) => [`s.${path}`, value]),
    )
    const state = under(witness, 's')
    expect(Schema.is(Cart)(state)).toBe(true)
    expect(Keyed.isKeyed((state as typeof Cart.Type).lines)).toBe(true)
  }, 30_000)
})

describe('the prover knows nothing of the uniqueness of a keyed list', () => {
  it('leaves the insert of a row undecided, as for a list with a check it does not model', async () => {
    const Insert = Transition.make({
      state: Cart,
      input: Line,
      apply: ({ state, input }) => [Transition.insert(state.lines, input)],
    })
    const verdict = await Effect.runPromise(Prove.transition(Cart, Insert, { timeoutMs: 20_000 }))
    expect(verdict._tag).toBe('Unknown')
    // Declined where the solver meets the list's uniqueness fold: a keyed list sets no greatest length to unroll it by.
    expect(Verdict.isUnknown(verdict) ? verdict.reason : '').toMatch(
      /the fold rows\.\w+ over "state\.lines", whose Schema sets no greatest length/,
    )
  }, 30_000)
})

describe('artifactKinds reads a keyed list as a list', () => {
  it.each([
    ['keyed', Lines],
    ['plain', Plain],
  ])('%s: its kind is array and its element is the row', (_, schema) => {
    expect(kindOfAst(schema.ast)).toBe('array')
    expect(Option.getOrUndefined(arrayElementAst(schema.ast))).toBe(Line.ast)
  })

  it('reads a nullable keyed list as a list', () => {
    expect(kindOfAst(Schema.NullOr(Lines).ast)).toBe('array')
  })
})

describe('checkOf reads a keyed list as a list', () => {
  const keyedCheck = checkOf(Lines)
  const plainCheck = checkOf(Plain)

  it('is the plain list check, of a list held as a Keyed by its key', () => {
    expect(keyedCheck).toEqual({ ...plainCheck, keyed: 'id' })
    expect(keyedCheck._tag).toBe('List')
  })

  it('admits what Schema.is admits', () => {
    const held = Keyed.make(Lines, [{ id: 'a', qty: 1 }])
    expect(admits(keyedCheck, held)).toBe(true)
    expect(Schema.is(Lines)(held)).toBe(true)
    // An array is no Keyed, and the Schema refuses it as the check does.
    expect(admits(keyedCheck, [{ id: 'a', qty: 1 }])).toBe(false)
    expect(Schema.is(Lines)([{ id: 'a', qty: 1 }])).toBe(false)
    // A row the element check refuses.
    expect(admits(keyedCheck, Keyed.make(Lines, [{ id: 'a', qty: 1.5 }]))).toBe(false)
    expect(admits(plainCheck, Keyed.make(Lines, [{ id: 'a', qty: 1 }]))).toBe(false)
    // A Keyed of another key is another list.
    const ByQty = Arr.keyed(Line, each => each.qty)
    expect(admits(keyedCheck, Keyed.make(ByQty, [{ id: 'a', qty: 1 }]))).toBe(false)
    expect(Schema.is(Lines)(Keyed.make(ByQty, [{ id: 'a', qty: 1 }]))).toBe(false)
  })

  it('reads a nullable keyed list as a union with a list', () => {
    const check = checkOf(Schema.NullOr(Lines))
    expect(admits(check, null)).toBe(true)
    expect(admits(check, Keyed.empty(Lines))).toBe(true)
    expect(admits(check, [])).toBe(false)
  })
})

describe('operationSchema describes a keyed list as a list', () => {
  it('says what it says of a plain list', () => {
    expect(describeSchema(Plain)).toBe('an array of { id: text, qty: an integer }')
    expect(describeSchema(Lines)).toBe(describeSchema(Plain))
  })
})

describe('fnGuardPlan plans a keyed list as a list', () => {
  const terms = { project: (rule: Node.Node) => rule, integer: () => [] }
  // The target a path to the list is: its Schema read as a path reads it.
  const conditionsOf = (schema: Schema.Top) =>
    guardPlan(schema).conditions(
      Node.Path({ segments: ['lines'], ast: Option.some(readerAst(schema.ast)) }),
      terms,
      [],
    )

  it('states a fold over the rows, as for a plain list, and not the key check', () => {
    expect(() => conditionsOf(Plain)).not.toThrow()
    expect(() => conditionsOf(Lines)).not.toThrow(UnstatedCheck)
    expect(conditionsOf(Lines)).toHaveLength(conditionsOf(Plain).length)
  })
})

describe('inspect reads a keyed list as a list', () => {
  it('gives its field the kind array', () => {
    const kinds = <S extends Schema.Top>(schema: S) =>
      fieldSpecs(Schema.Struct({ lines: schema })).map(field => field.kind)
    expect(kinds(Plain)).toEqual(['array'])
    expect(kinds(Lines)).toEqual(['array'])
  })
})
