/**
 * Every module that makes the node of a record (`rec.make`), or of a row an append is given field by
 * field, and what it does with a field its author gave nothing for. A key given nothing is left out
 * where it is stored, so a new maker that fills the field with null stores a value nobody gave: this
 * list fails until the maker is in it, with the test that draws it.
 */
import { Arr, Path, Transition } from '@doeixd/metakit'
import * as Keyed from '@doeixd/metakit/keyed'
import * as Machine from '@doeixd/metakit/machine'
import { Option, Result, Schema } from 'effect'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

interface Maker {
  /** What it does with a field given nothing. */
  readonly leavesOut: string
  /** The test that draws it, and the text there that shows it does. */
  readonly drawn?: readonly [file: string, text: string]
}
const table = 'left-out-key.test.ts'

const makers: Readonly<Record<string, Maker>> = {
  'keyedTerms.ts': {
    leavesOut: 'a key made of the fields of a row, each read of one that is there',
  },
  'machineEachFold.ts': {
    leavesOut: 'a pack of terms the step takes apart again: no place holds it',
  },
  'machineEachInput.ts': {
    leavesOut: 'a read of the whole input of a child, each declared field a read of its own',
    drawn: ['record-makers.test.ts', 'a child that stores its whole input'],
  },
  'machineEachSubstitute.ts': {
    leavesOut: 'refuses a record with a key that may be left out, by name',
  },
  'migrationCarried.ts': {
    leavesOut: 'marks the migration takes apart again: no place holds them',
  },
  'ops/rec.ts': { leavesOut: 'names it', drawn: [table, "'Rec.make': ("] },
  'ops/recMake.ts': { leavesOut: 'the operator itself' },
  'ops/table.ts': { leavesOut: 'lists the operator' },
  'ops/writtenBeside.ts': { leavesOut: 'names it', drawn: [table, 'const literalWays'] },
  'transitionDestination.ts': {
    leavesOut: 'only given fields belong to the fresh record, including when proof reads it',
    drawn: ['declared-emits-presence.test.ts', 'distinguishes omission from explicit null'],
  },
  'replaceReads.ts': { leavesOut: 'keeps the names the record it rewrites left out' },
  'transitionLists.ts': { leavesOut: 'names it', drawn: [table, 'Transition.append('] },
  'transitionReplace.ts': { leavesOut: 'names it', drawn: [table, 'Transition.replace('] },
}

const src = fileURLToPath(new URL('../src', import.meta.url))
const here = fileURLToPath(new URL('.', import.meta.url))

/** Whether `text` can make the node: it holds the operator, or the arguments of one. */
const makes = (text: string): boolean =>
  text
    .split('\n')
    .some(line => !/^\s*(\*|\/\/|\/\*)/.test(line) && /\b(makeOp\b|fieldArgs\()/.test(line))

describe('a module that makes a record', () => {
  const found = readdirSync(src, { recursive: true, encoding: 'utf8' })
    .map(file => file.replaceAll('\\', '/'))
    .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
    .filter(file => makes(readFileSync(join(src, file), 'utf8')))
    .sort()

  it('has a row in the table, and each row a module', () => {
    expect(found).toEqual(Object.keys(makers).sort())
  })

  it('is found by the operator however the module spells the node', () => {
    // Another way to the node: an operator found by its name in the table of them.
    const others = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(file => file.endsWith('.ts') && !file.endsWith('.d.ts'))
      .filter(file => /\[['"]rec\.make['"]\]/.test(readFileSync(join(src, file), 'utf8')))
    expect(others).toEqual([])
  })

  it.each(Object.entries(makers).flatMap(([file, { drawn }]) => (drawn ? [[file, ...drawn]] : [])))(
    '%s is drawn in %s',
    (_, file, text) => {
      expect(readFileSync(join(here, file), 'utf8')).toContain(text)
    },
  )
})

describe('a child that stores its whole input', () => {
  const { Int, NullOr, Struct, optional, optionalKey } = Schema
  // Each fits every value of the others' Schemas it is given; the types see the widest.
  const Note = Struct({ to: Int, n: optional(NullOr(Int)) })
  const Key = Struct({ to: Int, n: optionalKey(NullOr(Int)) })
  const Maybe = Struct({ to: Int, n: optionalKey(Schema.Option(Int)) })
  const Plain = Struct({ to: Int, n: optionalKey(Int) })

  const stores = <S extends typeof Note | typeof Key | typeof Maybe | typeof Plain>(
    Input: S,
    input: NoInfer<S['Type']>,
  ) => {
    const Item = Struct({ id: Schema.String, last: NullOr(Input) })
    const Items = Arr.keyed(Item, item => item.id)
    const Root = Struct({ items: Items })
    const Keep = Transition.make({
      state: Item,
      input: Input,
      apply: ({ state, input: given }) => [Transition.set(state.last, given as never)],
    })
    const placed = Machine.each(
      Path.from(Root).items,
      Machine.make({ state: Item, transitions: { Keep } }),
    ).transitions.Keep
    const alone = Transition.step(Keep, { id: 'p', last: null } as never, input as never)
    const there = Transition.step(
      placed,
      { items: Keyed.make(Items, [{ id: 'p', last: null }] as never) } as never,
      { id: 'p', ...input } as never,
    )
    return [
      Result.getOrThrow(alone).state.last,
      Keyed.toArray(Result.getOrThrow(there).state.items as never).map(
        row => (row as { readonly last: unknown }).last,
      )[0],
    ]
  }

  it('stores the same placed over a list as by itself, and no value nobody gave', () => {
    expect(stores(Note, { to: 1 })).toStrictEqual([{ to: 1 }, { to: 1 }])
    expect(stores(Note, { to: 1, n: null })).toStrictEqual([
      { to: 1, n: null },
      { to: 1, n: null },
    ])
    expect(stores(Key, { to: 1 })).toStrictEqual([{ to: 1 }, { to: 1 }])
    expect(stores(Maybe, { to: 1 })).toStrictEqual([{ to: 1 }, { to: 1 }])
    expect(stores(Maybe, { to: 1, n: Option.none() })).toStrictEqual([
      { to: 1, n: Option.none() },
      { to: 1, n: Option.none() },
    ])
    expect(stores(Plain, { to: 1 })).toStrictEqual([{ to: 1 }, { to: 1 }])
  })
})
