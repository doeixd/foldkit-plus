/**
 * Compatibility test between `foldkit-entity` and `@doeixd/metakit`'s `Rec`:
 * hands `Rec.make`, `Rec.get`, `Rec.with`, and `Rec.pick` an Entity's `schema`,
 * `Schema.toEncoded` of it, and one case of a variant Entity with no adapter
 * and no cast.
 */
import { Option, Result, Schema, pipe } from 'effect'
import { describe, expect, it } from 'vitest'
import { Expr, Num, Path, Rec } from '@doeixd/metakit'
import { Entity } from '../src/index.js'

const Item = Entity.define(
  'Item',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    price: Schema.Number,
    note: Schema.OptionFromNullOr(Schema.String),
  }),
)

const EncodedItem = Schema.toEncoded(Item.schema)

const Domain = Entity.defineVariants('Domain', {
  Available: {
    id: Schema.String,
    name: Schema.String,
    price: Schema.Number,
    note: Schema.OptionFromNullOr(Schema.String),
  },
  Unconfirmed: {
    id: Schema.String,
    name: Schema.String,
  },
})

const AvailableCase = Domain.variants.cases.Available

describe('Rec compatibility with Entity schemas (no adapter, no cast)', () => {
  it('works with an Entity schema directly', () => {
    const item = Path.from(Item.schema)
    const sample = {
      id: 'item-1',
      title: 'Book',
      price: 20,
      note: Option.some('paperback'),
    }

    const built = Rec.make(Item.schema, {
      id: 'item-2',
      title: 'Lamp',
      price: 35,
      note: null,
    })
    // What a term gives holds the plain value of an Option, at any depth.
    expect(Result.getOrThrow(Expr.evalResult(built, {}))).toEqual({
      id: 'item-2',
      title: 'Lamp',
      price: 35,
      note: null,
    })

    const getTitle = Rec.get(item, i => i.title)
    const getNote = pipe(
      item,
      Rec.get(i => i.note),
    )
    const getBuiltPrice = Rec.get(built, i => i.price)
    expect(Result.getOrThrow(Expr.evalResult(getTitle, sample))).toBe('Book')
    expect(Result.getOrThrow(Expr.evalResult(getNote, sample))).toBe('paperback')
    expect(Result.getOrThrow(Expr.evalResult(getBuiltPrice, {}))).toBe(35)

    const raised = Rec.with(item, { price: Num.add(item.price, 5) })
    const renamed = pipe(item, Rec.with({ title: 'Hardcover', note: null }))
    expect(Result.getOrThrow(Expr.evalResult(raised, sample))).toEqual({
      id: 'item-1',
      title: 'Book',
      price: 25,
      note: 'paperback',
    })
    expect(Result.getOrThrow(Expr.evalResult(renamed, sample))).toEqual({
      id: 'item-1',
      title: 'Hardcover',
      price: 20,
      note: null,
    })

    const summary = Rec.pick(item, i => [i.id, i.price])
    const summaryPiped = pipe(
      item,
      Rec.pick(i => [i.id, i.note]),
    )
    expect(Result.getOrThrow(Expr.evalResult(summary, sample))).toEqual({
      id: 'item-1',
      price: 20,
    })
    expect(Result.getOrThrow(Expr.evalResult(summaryPiped, sample))).toEqual({
      id: 'item-1',
      note: 'paperback',
    })
  })

  it('works with Schema.toEncoded of an Entity schema directly', () => {
    const encoded = Path.from(EncodedItem)
    const sample = {
      id: 'item-1',
      title: 'Book',
      price: 20,
      note: 'paperback',
    }

    const built = Rec.make(EncodedItem, {
      id: 'item-2',
      title: 'Pen',
      price: 3,
      note: null,
    })
    expect(Result.getOrThrow(Expr.evalResult(built, {}))).toEqual({
      id: 'item-2',
      title: 'Pen',
      price: 3,
      note: null,
    })

    const getNote = Rec.get(encoded, e => e.note)
    const getPrice = pipe(
      encoded,
      Rec.get(e => e.price),
    )
    expect(Result.getOrThrow(Expr.evalResult(getNote, sample))).toBe('paperback')
    expect(Result.getOrThrow(Expr.evalResult(getPrice, sample))).toBe(20)

    const updated = Rec.with(encoded, { price: Num.add(encoded.price, 1), note: null })
    expect(Result.getOrThrow(Expr.evalResult(updated, sample))).toEqual({
      id: 'item-1',
      title: 'Book',
      price: 21,
      note: null,
    })

    const picked = Rec.pick(encoded, e => [e.id, e.note])
    expect(Result.getOrThrow(Expr.evalResult(picked, sample))).toEqual({
      id: 'item-1',
      note: 'paperback',
    })
  })

  it('works with one case of a variant Entity directly', () => {
    const avail = Path.from(AvailableCase)
    const sample = AvailableCase.make({
      id: 'd1',
      name: 'example.dev',
      price: 12,
      note: Option.some('featured'),
    })

    const built = Rec.make(AvailableCase, {
      id: 'd2',
      name: 'meta.dev',
      price: 25,
      note: 'new',
    })
    expect(Result.getOrThrow(Expr.evalResult(built, {}))).toEqual({
      _tag: 'Available',
      id: 'd2',
      name: 'meta.dev',
      price: 25,
      note: 'new',
    })

    const getTag = Rec.get(avail, a => a._tag)
    const getPrice = pipe(
      avail,
      Rec.get(a => a.price),
    )
    const getNote = Rec.get(built, a => a.note)
    expect(Result.getOrThrow(Expr.evalResult(getTag, sample))).toBe('Available')
    expect(Result.getOrThrow(Expr.evalResult(getPrice, sample))).toBe(12)
    expect(Result.getOrThrow(Expr.evalResult(getNote, {}))).toBe('new')

    const repriced = Rec.with(avail, { price: Num.add(avail.price, 8) })
    expect(Result.getOrThrow(Expr.evalResult(repriced, sample))).toEqual({
      _tag: 'Available',
      id: 'd1',
      name: 'example.dev',
      price: 20,
      note: 'featured',
    })

    const listing = Rec.pick(avail, a => [a._tag, a.name, a.price])
    expect(Result.getOrThrow(Expr.evalResult(listing, sample))).toEqual({
      _tag: 'Available',
      name: 'example.dev',
      price: 12,
    })
  })
})
