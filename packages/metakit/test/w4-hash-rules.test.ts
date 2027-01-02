/**
 * W4 unmet hash-rule clauses from `docs/semantics.md` §5 (Audit 2026-12-04):
 * - A unique symbol not made with `Symbol.for` has no hash (`Unhashable('unidentified')`).
 * - `Text.schema`'s representation identity (`metakit/text/noNul`) and `Text.wellFormed`
 *   (`metakit/text/wellFormed`), hashing deterministically across copies and distinctly
 *   across distinct constraints.
 * - The `ev:` prefix of an evidence key (`Artifact.evidenceKey`).
 */
import { Effect, Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Opt } from '../src/index.js'
import * as Artifact from '../src/artifact.js'
import { Text } from '../src/domain.js'

const { Hash } = Artifact

const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect)
const failureOf = <A, E>(effect: Effect.Effect<A, E>): Promise<E> =>
  Effect.runPromise(Effect.flip(effect))

describe('W4 §5: unique symbols not made with Symbol.for have no hash', () => {
  it('fails schemaInterface and schemaFingerprint with Unhashable(unidentified)', async () => {
    const local = Symbol('metakit.local.only')
    const LocalSchema = Schema.UniqueSymbol(local)

    const ifaceError = await failureOf(Artifact.schemaInterface(LocalSchema))
    expect(ifaceError).toBeInstanceOf(Hash.Unhashable)
    expect(ifaceError).toMatchObject({
      _tag: 'Unhashable',
      reason: 'unidentified',
      detail: 'a unique symbol not made with Symbol.for at the root',
    })

    const fpError = await failureOf(Artifact.schemaFingerprint(LocalSchema))
    expect(fpError).toBeInstanceOf(Hash.Unhashable)
    expect(fpError).toMatchObject({
      _tag: 'Unhashable',
      reason: 'unidentified',
      detail: 'a unique symbol not made with Symbol.for at the root',
    })
  })

  it('names the nested field when a local unique symbol appears inside a struct or expression', async () => {
    const local = Symbol('metakit.nested.local')
    const Row = Schema.Struct({
      meta: Schema.Struct({ marker: Schema.UniqueSymbol(local) }),
    })

    const schemaError = await failureOf(Artifact.schemaFingerprint(Row))
    expect(schemaError).toBeInstanceOf(Hash.Unhashable)
    expect(schemaError).toMatchObject({
      _tag: 'Unhashable',
      reason: 'unidentified',
      detail: 'a unique symbol not made with Symbol.for at meta.marker',
    })

    const expr = Expr.in({ row: Row }, ({ row }) => Opt.isNone(row.meta.marker))
    const exprError = await failureOf(Artifact.fingerprint(expr))
    expect(exprError).toBeInstanceOf(Hash.Unhashable)
    expect(exprError).toMatchObject({
      _tag: 'Unhashable',
      reason: 'unidentified',
      detail: 'a unique symbol not made with Symbol.for at row.meta.marker',
    })
  })

  it('hashes a unique symbol made with Symbol.for deterministically and distinctly by key', async () => {
    const symA1 = Symbol.for('metakit.w4.test.symA')
    const symA2 = Symbol.for('metakit.w4.test.symA')
    const symB = Symbol.for('metakit.w4.test.symB')

    const ifaceA = await run(Artifact.schemaInterface(Schema.UniqueSymbol(symA1)))
    expect(ifaceA).toEqual({
      _tag: 'UniqueSymbol',
      checks: [],
      domain: undefined,
      key: 'metakit.w4.test.symA',
    })

    const [fpA1, fpA2, fpB] = await run(
      Effect.all([
        Artifact.schemaFingerprint(Schema.UniqueSymbol(symA1)),
        Artifact.schemaFingerprint(Schema.UniqueSymbol(symA2)),
        Artifact.schemaFingerprint(Schema.UniqueSymbol(symB)),
      ]),
    )
    expect(fpA1).toBe(fpA2)
    expect(fpA1).not.toBe(fpB)
  })

  it('refuses a raw symbol leaf in canonical JSON as Unhashable(leaf)', () => {
    // @ts-expect-error symbols are not Hashable
    const result = Hash.canonical({ s: Symbol('raw') })
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure).toBeInstanceOf(Hash.Unhashable)
      expect(result.failure).toMatchObject({
        reason: 'leaf',
        detail: 'symbol at /s',
      })
    }
  })
})

describe('W4 §5: Text.schema representation identity', () => {
  it('carries metakit/text/noNul identity and text domain metadata', async () => {
    const iface = await run(Artifact.schemaInterface(Text.schema))
    expect(iface).toEqual({
      _tag: 'String',
      domain: undefined,
      checks: [
        {
          id: 'metakit/text/noNul',
          payload: null,
          schemas: undefined,
          domain: { kind: 'text' },
        },
      ],
    })
  })

  it('adds metakit/text/wellFormed on Text.wellFormed', async () => {
    const iface = await run(Artifact.schemaInterface(Text.wellFormed))
    expect(iface).toEqual({
      _tag: 'String',
      domain: undefined,
      checks: [
        {
          id: 'metakit/text/noNul',
          payload: null,
          schemas: undefined,
          domain: { kind: 'text' },
        },
        {
          id: 'metakit/text/wellFormed',
          payload: null,
          schemas: undefined,
          domain: undefined,
        },
      ],
    })
  })

  it('hashes identically across separately constructed copies and documentation annotations', async () => {
    const a = Schema.Struct({ label: Text.schema })
    const b = Schema.Struct({
      label: Text.schema.annotate({ title: 'Label', description: 'Display text' }),
    })
    const [fpA, fpB] = await run(
      Effect.all([Artifact.schemaFingerprint(a), Artifact.schemaFingerprint(b)]),
    )
    expect(fpA).toBe(fpB)
  })

  it('hashes distinctly from Schema.String, Text.wellFormed, and distinct length constraints', async () => {
    const nonEmpty = Text.schema.check(Schema.isMinLength(1))
    const atLeastTwo = Text.schema.check(Schema.isMinLength(2))
    const [fpRaw, fpText, fpWellFormed, fpMin1, fpMin2] = await run(
      Effect.all([
        Artifact.schemaFingerprint(Schema.String),
        Artifact.schemaFingerprint(Text.schema),
        Artifact.schemaFingerprint(Text.wellFormed),
        Artifact.schemaFingerprint(nonEmpty),
        Artifact.schemaFingerprint(atLeastTwo),
      ]),
    )
    const unique = new Set([fpRaw, fpText, fpWellFormed, fpMin1, fpMin2])
    expect(unique.size).toBe(5)

    const exprText = Expr.in({ s: Text.schema }, ({ s }) => Opt.isNone(s))
    const exprString = Expr.in({ s: Schema.String }, ({ s }) => Opt.isNone(s))
    const exprWellFormed = Expr.in({ s: Text.wellFormed }, ({ s }) => Opt.isNone(s))
    const [eText, eString, eWellFormed] = await run(
      Effect.all([
        Artifact.fingerprint(exprText),
        Artifact.fingerprint(exprString),
        Artifact.fingerprint(exprWellFormed),
      ]),
    )
    expect(new Set([eText, eString, eWellFormed]).size).toBe(3)
  })
})

describe('W4 §5: ev: prefix of Artifact.evidenceKey', () => {
  it('prefixes the metakit/evidence@2 sha256 digest with ev:', async () => {
    const expr = Expr.in({ n: Schema.Int }, ({ n }) => Opt.isNone(n))
    const fingerprint = await run(Artifact.fingerprint(expr))
    const schemaFingerprint = await run(
      Artifact.schemaFingerprint(Schema.Struct({ n: Schema.Int })),
    )

    const reader = { id: '@doeixd/metakit/prove', version: '0.1.0+prove@1' }
    const profile = 'z3/nia@4.15'
    const assumptions = { timeoutMs: 5000 }

    const keyOpt = await run(
      Artifact.evidenceKey({
        fingerprint,
        reader,
        profile,
        schemaFingerprint,
        assumptions,
      }),
    )
    expect(Option.isSome(keyOpt)).toBe(true)
    const key = Option.getOrThrow(keyOpt)

    expect(key.startsWith('ev:sha256:')).toBe(true)
    expect(key).toMatch(/^ev:sha256:[0-9a-f]{64}$/)

    const expectedDigest = await run(
      Hash.digest(Hash.domains.evidence, {
        fingerprint,
        reader,
        profile,
        schemaFingerprint,
        foreignIdentities: {},
        assumptions,
      }),
    )
    expect(key).toBe(`ev:${expectedDigest}`)
    expect(key).not.toBe(expectedDigest)
  })

  it('produces distinct ev:-prefixed keys when reader, profile, or assumptions change', async () => {
    const fingerprint = await run(Artifact.fingerprint(Expr.lit(1)))
    const base = { fingerprint, reader: { id: 'metakit/sql', version: '1' } }

    const [k1, k2, k3] = await run(
      Effect.all([
        Artifact.evidenceKey(base),
        Artifact.evidenceKey({ ...base, profile: 'postgres' }),
        Artifact.evidenceKey({ ...base, profile: 'sqlite' }),
      ]),
    )
    const keys = [Option.getOrThrow(k1), Option.getOrThrow(k2), Option.getOrThrow(k3)]
    for (const key of keys) expect(key.startsWith('ev:sha256:')).toBe(true)
    expect(new Set(keys).size).toBe(3)
  })
})
