/**
 * What entering a view costs, by counts: a row the caller gives is copied once at each public call,
 * a row of an answer of ours never, and what a copy reads of a Schema it reads once, however many
 * rows there are.
 */
import { Option, Schema, SchemaAST } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Kept from '@doeixd/metakit/kept'

const fields = {
  id: Schema.String,
  n: Schema.Int,
  tags: Schema.Array(Schema.String),
  owner: Schema.Struct({ name: Schema.String }),
}
const Row = Schema.Struct(fields)
type Row = typeof Row.Type
const all = Kept.filter(Row, () => true as never)
const sum = Kept.sum(Row, $ => $.n)
const piped = Kept.pipe(Schema.Array(Row), all)

/** Rows of the caller's, and how often each was read whole: the one trap a copy calls once. */
const hosts = (size: number) => {
  const reads = Array.from({ length: size }, () => 0)
  const rows = reads.map((_, i) => {
    const row: Row = { id: `r${i}`, n: i, tags: ['a'], owner: { name: 'o' } }
    return new Proxy(row, {
      ownKeys: target => {
        reads[i]!++
        return Reflect.ownKeys(target)
      },
    })
  })
  const read = (): ReadonlyArray<number> => reads.splice(0, size, ...reads.map(() => 0))
  return { rows, entries: rows.map(row => [row.id, row] as const), read }
}

const answer = <A>(outcome: { readonly _tag: string }): A =>
  (outcome as unknown as { value: A }).value
type Entries = ReadonlyArray<readonly [string, Row]>

describe('a row the caller gives', () => {
  const once = [1, 1, 1]
  const { rows, entries, read } = hosts(3)

  it('folds the indexed rows even when the caller overrides map', () => {
    const input = hosts(3)
    Object.defineProperty(input.rows, 'map', { value: () => [] })
    expect(Kept.evaluateFold(sum, input.rows)).toEqual({ _tag: 'Value', value: 3 })
    expect(input.read()).toStrictEqual(once)
  })

  it.each<[string, () => unknown]>([
    ['evaluateOperator', () => Kept.evaluateOperator(Schema.Array(Row), all, entries)],
    ['initOperator', () => Kept.initOperator(Schema.Array(Row), all, entries)],
    ['evaluateFold', () => Kept.evaluateFold(sum, rows)],
    ['initFold', () => Kept.initFold(sum, entries)],
    ['evaluatePipeline', () => Kept.evaluatePipeline(piped, entries)],
    ['initPipeline', () => Kept.initPipeline(piped, entries)],
  ])('is copied once by %s, and again at the next call', (_, call) => {
    read()
    call()
    expect(read()).toStrictEqual(once)
    call()
    expect(read()).toStrictEqual(once)
  })

  type Change = ReadonlyArray<Kept.RowDelta<Row, unknown>>
  type Start = ReadonlyArray<readonly [string, Row]>

  it.each<[string, (start: Start, change: Change) => () => unknown]>([
    [
      'stepOperator',
      (start, change) => {
        const state = Kept.initOperator(Schema.Array(Row), all, start)
        return () => Kept.stepOperator(state, change)
      },
    ],
    [
      'stepPipeline',
      (start, change) => {
        const state = Kept.initPipeline(piped, start)
        return () => Kept.stepPipeline(state, change)
      },
    ],
    [
      'stepFold',
      (start, change) => {
        const state = Kept.initFold(sum, start)
        return () => Kept.stepFold(state, change)
      },
    ],
  ])('only the incoming row is copied by %s', (_, started) => {
    const given = hosts(2)
    const step = started(
      [['r0', given.rows[0]!]],
      [Kept.updatedDelta('r0', given.rows[0]!, given.rows[1]!)],
    )
    given.read()
    step()
    expect(given.read()).toStrictEqual([0, 1])
  })
})

describe('a row of an answer of ours', () => {
  const given = hosts(3)
  const ours = answer<Entries>(Kept.evaluateOperator(Schema.Array(Row), all, given.entries))

  it('is taken as it is by every call', () => {
    ours.forEach(([, row], i) => expect(row).not.toBe(given.rows[i]))
    const again = answer<Entries>(Kept.evaluateOperator(Schema.Array(Row), all, ours))
    const state = Kept.initOperator(Schema.Array(Row), all, ours)
    const kept = answer<Entries>(Kept.operatorEntries(state))
    const piece = answer<ReadonlyArray<Row>>(Kept.evaluatePipeline(piped, ours))
    piece.forEach((row, i) => expect(row).toBe(ours[i]![1]))
    for (const out of [again, kept]) out.forEach(([, row], i) => expect(row).toBe(ours[i]![1]))
    const moved = Kept.stepOperator(state, [Kept.updatedDelta('r0', ours[0]![1], ours[1]![1])])
    expect(answer<Entries>(Kept.operatorEntries(moved.state))[0]![1]).toBe(ours[1]![1])
  })
})

/** `schema`'s nodes, each read of a part of one counted. */
const counted = (schema: Schema.Top) => {
  let reads = 0
  const seen = new Set<object>()
  const watch = (ast: SchemaAST.AST): void => {
    if (seen.has(ast)) return
    seen.add(ast)
    for (const part of [
      'propertySignatures',
      'indexSignatures',
      'types',
      'rest',
      'elements',
      'typeParameters',
    ]) {
      const held = Object.getOwnPropertyDescriptor(ast, part)
      if (held === undefined || !Array.isArray(held.value)) continue
      const value = held.value as ReadonlyArray<unknown>
      for (const each of value) {
        if (each instanceof SchemaAST.PropertySignature) watch(each.type)
        else if (typeof each === 'object' && each !== null && '_tag' in each)
          watch(each as SchemaAST.AST)
      }
      Object.defineProperty(ast, part, {
        configurable: true,
        enumerable: true,
        get: () => {
          reads++
          return value
        },
      })
    }
  }
  watch(schema.ast)
  return () => reads
}

describe('what a copy reads of a Schema', () => {
  const read = (size: number, extra: boolean) => {
    const Declared = Schema.Struct({
      ...fields,
      items: Schema.TupleWithRest(Schema.Tuple([fields.owner]), [Schema.Array(Schema.Int)]),
      trailing: Schema.TupleWithRest(Schema.Tuple([fields.owner]), [
        Schema.Array(Schema.Int),
        fields.owner,
      ]),
      either: Schema.Union([
        Schema.Struct({ a: Schema.Array(Schema.Int) }),
        Schema.Struct({ b: Schema.Int }),
      ]),
      ...(extra ? { maybe: Schema.Option(Schema.Int) } : {}),
    })
    const source = Schema.Array(Declared)
    const spec = Kept.filter(Declared, () => true as never)
    const rows = Array.from({ length: size }, (_, i) => ({
      id: `r${i}`,
      n: i,
      tags: ['a'],
      owner: { name: 'o' },
      items: [{ name: 'o' }, [i], [i + 1]],
      trailing: [{ name: 'first' }, ...Array.from({ length: i }, () => [i]), { name: 'last' }],
      either: { a: [1] },
      ...(extra ? { maybe: Option.some(i) } : {}),
    }))
    const reads = counted(source)
    const outcome = Kept.evaluateOperator(
      source,
      spec,
      rows.map(r => [r.id, r] as never),
    )
    expect(answer<Entries>(outcome)).toHaveLength(size)
    return reads()
  }

  it.each([
    ['plain data', false],
    ['a value the walk takes', true],
  ])('does not grow with the rows: %s', (_, extra) => {
    const few = read(3, extra)
    expect(few).toBeGreaterThan(0)
    expect(read(30, extra)).toBe(few)
  })
})
