/**
 * K38 (#745): two operations of one `id@version` with different signatures.
 * An implementation, a lowering or a completeness check bound to one never
 * answers for the other, and a table given both refuses by name.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Bool, Eq, Expr, Node, Ord, Path } from '../src/index.js'
import { call } from '../src/build.js'
import * as Conformance from '../src/conformance.js'
import * as Fn from '../src/fn.js'
import * as Language from '../src/language.js'
import { sql as languageSql } from '../src/language/sql.js'
import * as Operation from '../src/operation.js'
import { lowering, lowerings, piece } from '../src/operationSql.js'
import * as Sql from '../src/sql.js'

/** One `pick.first@1` per Schema, as a function calling `define` makes them. */
const firstOver = <S extends Schema.Codec<number> | Schema.Codec<string>>(of: S) =>
  Operation.define({ id: 'pick.first', args: [of, of], returns: of })

const atInt = firstOver(Schema.Int)
const atText = firstOver(Schema.String)

const intJs = Operation.implementations(
  'int',
  Operation.implement(atInt, x => x),
)
const textJs = Operation.implementations(
  'text',
  Operation.implement(atText, x => x),
)

const intSql = lowerings(lowering(atInt, { sqlite: (a, b) => piece`coalesce(${a}, ${b})` }))
const textSql = lowerings(lowering(atText, { sqlite: (a, b) => piece`min(${a}, ${b})` }))

const State = Schema.Struct({ n: Schema.Int, m: Schema.Int, s: Schema.String, t: Schema.String })
const $ = Path.from(State)
const state = { n: 1, m: 2, s: 'a', t: 'b' }

const refusalOf = <A>(result: Result.Result<A, Node.Refusal>): Node.Refusal =>
  Result.match(result, {
    onFailure: refusal => refusal,
    onSuccess: value => {
      throw new Error(`expected a refusal, got ${String(value)}`)
    },
  })

const { row } = Path.forEnv({ row: State })

describe('two operations of one id and version, each with its own table', () => {
  it('each gets its own implementation', () => {
    expect(Expr.evaluate(atInt($.n, $.m), state, { foreign: intJs })).toBe(1)
    expect(Expr.evaluate(atText($.s, $.t), state, { foreign: textJs })).toBe('a')
  })

  it("refuses a call of one with the other's implementation, naming how they differ", () => {
    const refused = refusalOf(Expr.evalResult(atText($.s, $.t), state, { foreign: intJs }))
    expect(refused.reason).toBe('unsupported')
    expect(refused.detail).toBe(
      'pick.first@1: the implementation given under this name was bound to another operation of it (argument 1 is another Schema)',
    )
  })

  it('each gets its own lowering, and one is never emitted for the other', () => {
    const intWhere = Sql.toWhere(Ord.gt(atInt(row.n, 5), 6), { dialect: 'sqlite', foreign: intSql })
    expect(Result.getOrThrow(intWhere).text).toContain('coalesce(("n" + 0), ')
    const textValue = Sql.toValue(atText(row.s, 'm'), { dialect: 'sqlite', foreign: textSql })
    expect(Result.getOrThrow(textValue).text).toContain('min("s", ')
    const stood = Sql.toValue(atText(row.s, 'm'), { dialect: 'sqlite', foreign: intSql })
    expect(Result.isFailure(stood) && stood.failure.message).toContain(
      'the lowering of "pick.first@1" was declared for another operation of it (argument 1 is another Schema)',
    )
  })

  it('refuses an aggregate lowering declared for the other', () => {
    const sum = lowerings(lowering(atInt, { aggregate: { sqlite: a => piece`sum(${a})` } }))
    expect(Result.isSuccess(sum.aggregateForDialect('sqlite', atInt.descriptor))).toBe(true)
    expect(Result.isFailure(sum.aggregateForDialect('sqlite', atText.descriptor))).toBe(true)
  })

  it("Language.complete refuses the other's table", () => {
    const language = Language.make({ pick: { first: atText } })
    expect(Language.complete(language, textJs)).toBe(textJs)
    expect(() => Language.complete(language, intJs)).toThrow(
      'Language.complete("int"): implementations bound to another operation of one id and version: "pick.first@1" as (text, text) => text (argument 1 is another Schema).',
    )
  })

  it("the language's SQL check and its default lowerings refuse the other's lowering", () => {
    const language = Language.make({ pick: { first: atText } })
    expect(languageSql(language, 'sqlite', textSql)).toBe(textSql)
    expect(() => languageSql(language, 'sqlite', intSql)).toThrow(
      'the lowering of "pick.first@1" was declared for another operation of it (argument 1 is another Schema)',
    )
    expect(() => Language.make({ pick: { first: atText } }, { lowerings: intSql })).toThrow(
      'the default lowering of "pick.first@1" was declared for another operation of it (argument 1 is another Schema), not for (text, text) => text',
    )
  })

  it("checkOperation reports the other's implementation, and no claim held", () => {
    const report = Conformance.checkOperation(atText, intJs)
    expect(report.ok).toBe(false)
    expect(report.failures[0]).toBe(
      '[metakit] pick.first@1: the implementation in "int" was bound to another operation of it (argument 1 is another Schema); every call of this one is refused.',
    )
    expect(Conformance.checkOperation(atText, textJs).ok).toBe(true)
  })
})

describe('two operations of one id and version given to one table', () => {
  it('Operation.implementations refuses them, naming how they differ', () => {
    expect(() =>
      Operation.implementations(
        'both',
        Operation.implement(atInt, x => x),
        Operation.implement(atText, x => x),
      ),
    ).toThrow(
      '[metakit] Operation.implementations: "pick.first@1" is bound for two operations of one id and version (argument 1 is another Schema)',
    )
  })

  it('lowerings refuses them, naming how they differ', () => {
    expect(() =>
      lowerings(lowering(atInt, { sqlite: a => a }), lowering(atText, { sqlite: a => a })),
    ).toThrow(
      '[metakit/sql] lowerings: "pick.first@1" is bound for two operations of one id and version (argument 1 is another Schema)',
    )
  })

  it('Language.make refuses them, naming both signatures', () => {
    expect(() => Language.make({ pick: { int: atInt, text: atText } })).toThrow(
      'operation "pick.first@1" appears more than once in the language, as (an integer, an integer) => an integer and as (text, text) => text.',
    )
  })

  it('one operation given twice is still refused as given twice', () => {
    expect(() =>
      Operation.implementations(
        'twice',
        Operation.implement(atInt, x => x),
        Operation.implement(atInt, (_, y) => y),
      ),
    ).toThrow('"pick.first@1" is implemented twice in "twice"')
  })
})

describe('what a binding serves', () => {
  const larger = Operation.define({
    id: 'pick.larger',
    over: <S extends Schema.Codec<number>>(of: S) => ({ args: [of, of], returns: of }),
  })
  const fixed = Operation.define({
    id: 'pick.larger',
    args: [Schema.Number, Schema.Number],
    returns: Schema.Number,
  })
  const js = Operation.implementations(
    'js',
    Operation.implement(larger, (x, y) => Math.max(x, y)),
  )

  it("a generic's implementation serves every instantiation, and no fixed operation of its id", () => {
    expect(Expr.evaluate(larger(Schema.Int)($.n, $.m), state, { foreign: js })).toBe(2)
    expect(Expr.evaluate(larger(Schema.Number)($.n, $.m), state, { foreign: js })).toBe(2)
    const refused = refusalOf(Expr.evalResult(fixed($.n, $.m), state, { foreign: js }))
    expect(refused.detail).toContain(
      'it is declared at fixed Schemas, and the binding is for a generic operation',
    )
  })

  it('an operation redefined over the same Schema values is the same operation', () => {
    const again = firstOver(Schema.Int)
    expect(again).not.toBe(atInt)
    expect(Expr.evaluate(again($.n, $.m), state, { foreign: intJs })).toBe(1)
  })

  it('tells a different null rule, result, arity and definition apart', () => {
    const own = Operation.define({
      id: 'pick.first',
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'own',
    })
    const toText = Operation.define({
      id: 'pick.first',
      args: [Schema.Int, Schema.Int],
      returns: Schema.String,
    })
    const one = Operation.define({ id: 'pick.first', args: [Schema.Int], returns: Schema.Int })
    const derivedA = Operation.derived({
      id: 'pick.first',
      definition: Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a }) => a).returns(Schema.Int),
      args: p => [p.a, p.b],
    })
    const derivedB = Operation.derived({
      id: 'pick.first',
      definition: Fn.make({ a: Schema.Int, b: Schema.Int }, ({ b }) => b).returns(Schema.Int),
      args: p => [p.a, p.b],
    })
    const detail = (op: { readonly descriptor: Node.ForeignOp }) =>
      Option.getOrUndefined(intJs['pick.first@1']!.mismatch!(op.descriptor))
    expect(detail(own)).toBe('its null rule differs')
    expect(detail(toText)).toBe('its result is another Schema')
    expect(detail(one)).toBe('it takes 1 arguments, not 2')
    expect(detail(derivedA)).toBe('its definition differs')
    expect(
      Option.getOrUndefined(derivedA.implementation.entry.mismatch!(derivedB.descriptor)),
    ).toBe('its definition differs')
    expect(Option.isNone(derivedA.implementation.entry.mismatch!(derivedA.descriptor))).toBe(true)
  })
})

describe('plain-record implementation tables (#775 part 1)', () => {
  it('serves one operation (and a redefinition over the same Schemas), and refuses a second of the same id@version', () => {
    const plain: Node.ForeignImplementations = { 'pick.first@1': { run: ([x]) => x } }
    expect(Expr.evaluate(atInt($.n, $.m), state, { foreign: plain })).toBe(1)
    const again = firstOver(Schema.Int)
    expect(Expr.evaluate(again($.n, $.m), state, { foreign: plain })).toBe(1)
    const refused = refusalOf(Expr.evalResult(atText($.s, $.t), state, { foreign: plain }))
    expect(refused.reason).toBe('unsupported')
    expect(refused.detail).toBe(
      'pick.first@1: the implementation given under this name was bound to another operation of it (argument 1 is another Schema)',
    )
  })

  it('refuses a single expression that calls two operations of one id@version against a plain-record entry', () => {
    const plain: Node.ForeignImplementations = { 'pick.first@1': { run: ([x]) => x } }
    const both = Bool.and(Eq.is(atInt($.n, $.m), 1), Eq.is(atText($.s, $.t), 'a'))
    const refused = refusalOf(Expr.evalResult(both, state, { foreign: plain }))
    expect(refused.reason).toBe('unsupported')
    expect(refused.detail).toContain('argument 1 is another Schema')
  })

  it('tells bare ForeignOp descriptors (without Schemas) apart from typed and differing bare ones', () => {
    const bareNumber: Node.ForeignOp = {
      _tag: 'Foreign',
      id: 'pick.bare',
      version: 1,
      returns: 'number',
      nulls: 'strict',
      claims: {},
    }
    const bareNumberAgain: Node.ForeignOp = { ...bareNumber }
    const bareText: Node.ForeignOp = { ...bareNumber, returns: 'text' }
    const bareOwn: Node.ForeignOp = { ...bareNumber, nulls: 'own' }
    const typed = Operation.define({
      id: 'pick.bare',
      args: [Schema.Int],
      returns: Schema.Int,
    })

    const plain: Node.ForeignImplementations = { 'pick.bare@1': { run: ([x]) => x } }
    expect(Expr.evaluate(call(bareNumber, [$.n]), state, { foreign: plain })).toBe(1)
    expect(Expr.evaluate(call(bareNumberAgain, [$.n]), state, { foreign: plain })).toBe(1)
    expect(
      refusalOf(Expr.evalResult(call(bareText, [$.s]), state, { foreign: plain })).reason,
    ).toBe('unsupported')
    expect(refusalOf(Expr.evalResult(call(bareOwn, [$.n]), state, { foreign: plain })).reason).toBe(
      'unsupported',
    )
    expect(refusalOf(Expr.evalResult(typed($.n), state, { foreign: plain })).reason).toBe(
      'unsupported',
    )

    const typedFirst: Node.ForeignImplementations = { 'pick.bare@1': { run: ([x]) => x } }
    expect(Expr.evaluate(typed($.n), state, { foreign: typedFirst })).toBe(1)
    const bareAfterTyped = refusalOf(
      Expr.evalResult(call(bareNumber, [$.n]), state, { foreign: typedFirst }),
    )
    expect(bareAfterTyped.reason).toBe('unsupported')
    expect(bareAfterTyped.detail).toContain('it declares no Schemas')
  })

  it('plain-record entry distinguishes result, arity, null rule, definition, and a shared entry under two names', () => {
    const shared: Node.ForeignImplementation = { run: ([x]) => x }
    const plain: Node.ForeignImplementations = {
      'pick.first@1': shared,
      'pick.other@1': shared,
    }
    const own = Operation.define({
      id: 'pick.first',
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
      nulls: 'own',
    })
    const toText = Operation.define({
      id: 'pick.first',
      args: [Schema.Int, Schema.Int],
      returns: Schema.String,
    })
    const one = Operation.define({ id: 'pick.first', args: [Schema.Int], returns: Schema.Int })
    const other = Operation.define({
      id: 'pick.other',
      args: [Schema.Int, Schema.Int],
      returns: Schema.Int,
    })
    const derivedOp = Operation.derived({
      id: 'pick.first',
      definition: Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a }) => a).returns(Schema.Int),
      args: p => [p.a, p.b],
    })

    expect(Expr.evaluate(atInt($.n, $.m), state, { foreign: plain })).toBe(1)
    expect(refusalOf(Expr.evalResult(own($.n, $.m), state, { foreign: plain })).detail).toContain(
      'its null rule differs',
    )
    expect(
      refusalOf(Expr.evalResult(toText($.n, $.m), state, { foreign: plain })).detail,
    ).toContain('its result is another Schema')
    expect(refusalOf(Expr.evalResult(one($.n), state, { foreign: plain })).detail).toContain(
      'it takes 1 arguments, not 2',
    )
    expect(
      refusalOf(Expr.evalResult(derivedOp($.n, $.m), state, { foreign: plain })).detail,
    ).toContain('its definition differs')
    expect(refusalOf(Expr.evalResult(other($.n, $.m), state, { foreign: plain })).detail).toContain(
      'it is pick.other@1, not pick.first@1',
    )
  })

  it('Language.complete and Language.readiness refuse an unbound plain-record entry carried in a table', () => {
    const viaInt = Operation.derived({
      id: 'pick.viaInt',
      definition: Fn.make({ a: Schema.Int, b: Schema.Int }, ({ a, b }) => atInt(a, b)).returns(
        Schema.Int,
      ),
      args: p => [p.a, p.b],
      foreign: { 'pick.first@1': { run: ([x]) => x } },
    })
    const fromPlain = Operation.implementations('from-plain', viaInt.implementation)
    const language = Language.make({ pick: { first: atText, viaInt } })
    expect(() =>
      // @ts-expect-error: pick.first@1 was brought from a plain record, not listed in implementations
      Language.complete(language, fromPlain),
    ).toThrow(
      'Language.complete("from-plain"): implementations bound to another operation of one id and version: "pick.first@1" as (text, text) => text (not bound to an operation; use Operation.implement).',
    )
    const ready = Language.readiness(atText($.s, $.t), { _tag: 'js', foreign: fromPlain })
    expect(ready.supported).toBe(false)
    expect(ready.unsupportedNodes).toEqual([
      {
        path: '$',
        kind: 'missing-foreign',
        detail:
          'JS implementation for "pick.first@1" is not bound to an operation; use Operation.implement',
      },
    ])
  })
})

describe('Language.readiness bound checks (#775 part 2)', () => {
  it("refuses the other operation's SQL lowering, while reporting missing dialect for the bound one", () => {
    expect(
      Language.readiness(atText(row.s, 'm'), {
        _tag: 'sql',
        dialect: 'sqlite',
        lowerings: textSql,
      }).supported,
    ).toBe(true)

    const misbound = Language.readiness(atText(row.s, 'm'), {
      _tag: 'sql',
      dialect: 'sqlite',
      lowerings: intSql,
    })
    expect(misbound.supported).toBe(false)
    expect(misbound.unsupportedNodes).toEqual([
      {
        path: '$',
        kind: 'missing-foreign',
        detail:
          'sqlite SQL lowering for "pick.first@1" was declared for another operation of it (argument 1 is another Schema)',
      },
    ])

    const wrongDialect = Language.readiness(atInt(row.n, 5), {
      _tag: 'sql',
      dialect: 'postgres',
      lowerings: intSql,
    })
    expect(wrongDialect.supported).toBe(false)
    expect(wrongDialect.unsupportedNodes).toEqual([
      {
        path: '$',
        kind: 'missing-foreign',
        detail: 'missing postgres SQL lowering for "pick.first@1"',
      },
    ])
  })

  it("refuses the other operation's JS implementation", () => {
    expect(Language.readiness(atText($.s, $.t), { _tag: 'js', foreign: textJs }).supported).toBe(
      true,
    )
    const misbound = Language.readiness(atText($.s, $.t), { _tag: 'js', foreign: intJs })
    expect(misbound.supported).toBe(false)
    expect(misbound.unsupportedNodes).toEqual([
      {
        path: '$',
        kind: 'missing-foreign',
        detail:
          'JS implementation for "pick.first@1" was bound to another operation of it (argument 1 is another Schema)',
      },
    ])
  })

  it('checks generic lowerings against instantiations and refuses fixed operations of the same id', () => {
    const larger = Operation.define({
      id: 'pick.larger',
      over: <S extends Schema.Codec<number>>(of: S) => ({ args: [of, of], returns: of }),
    })
    const fixed = Operation.define({
      id: 'pick.larger',
      args: [Schema.Number, Schema.Number],
      returns: Schema.Number,
    })
    const largerSql = lowerings(lowering(larger, { sqlite: (a, b) => piece`max(${a}, ${b})` }))

    expect(
      Language.readiness(larger(Schema.Int)(row.n, row.m), {
        _tag: 'sql',
        dialect: 'sqlite',
        lowerings: largerSql,
      }).supported,
    ).toBe(true)

    const refused = Language.readiness(fixed(row.n, row.m), {
      _tag: 'sql',
      dialect: 'sqlite',
      lowerings: largerSql,
    })
    expect(refused.supported).toBe(false)
    expect(refused.unsupportedNodes[0]?.kind).toBe('missing-foreign')
    expect(refused.unsupportedNodes[0]?.detail).toContain(
      'it is declared at fixed Schemas, and the binding is for a generic operation',
    )
  })
})
