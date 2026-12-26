/**
 * A computed member copies what it reads (#946): a field the server does not
 * serve reaches whoever may read the member it is computed into, so the server
 * refuses the write unless its author says so (`discloses`).
 */
import { Effect, Option, Schema } from 'effect'
import { Entity, Expr, Operators, Write } from 'foldkit-entity'
import { Mutation } from 'foldkit-remote'
import { describe, expect, it } from 'vitest'
import {
  RemoteServer,
  type EntitySource,
  type MemoryStore,
  type MutationSource,
} from '../src/index.js'

const Part = Entity.define(
  'Part',
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    label: Schema.String,
    secret: Schema.String,
    note: Schema.String,
    revision: Schema.Int,
  }),
)
const Other = Entity.define('Other', Schema.Struct({ id: Schema.String, secret: Schema.String }))
const larger = Expr.operator('acme.larger', {
  input: [Schema.String, Schema.String],
  output: Schema.String,
})
const operators = Operators.memory(
  Operators.implement(larger, (left, right) => (left > right ? left : right)),
)

const Named = Entity.input(Part, Schema.Struct({ id: Schema.String, revision: Schema.Int }))
const at = { id: 'id', expect: 'revision' } as const
const Copy = Mutation.write(
  'Copy',
  Write.update(Named, { ...at, compute: { label: ({ row }) => row.secret } }),
)
/** The secret decides the label without being it: which of two names is the larger. */
const Mixed = Mutation.write(
  'Mixed',
  Write.update(Named, {
    ...at,
    compute: { label: ({ row }) => larger(row.name, larger(row.name, row.secret)) },
  }),
)
const CopyName = Mutation.write(
  'CopyName',
  Write.update(Named, { ...at, compute: { label: ({ row }) => row.name } }),
)
/** Into a field nobody is served. */
const Keep = Mutation.write(
  'Keep',
  Write.update(Named, { ...at, compute: { note: ({ row }) => row.secret } }),
)
/** Over itself: whoever is not served it is not served what it becomes. */
const Raise = Mutation.write(
  'Raise',
  Write.update(Named, { ...at, compute: { secret: ({ row }) => larger(row.secret, row.secret) } }),
)

const stored = () => {
  const rows = new Map<string, Record<string, unknown>>([
    ['p1', { id: 'p1', name: 'a', label: 'b', secret: 'HIDDEN', note: 'n', revision: 1 }],
  ])
  const store: MemoryStore = {
    rows: () => [...rows.values()],
    write: (_, id, values) => void rows.set(id, { ...rows.get(id), id, ...values }),
    remove: (_, id) => void rows.delete(id),
  }
  return { rows, store, writer: RemoteServer.memoryWriter<string>(store, Part, { operators }) }
}

/** A source of the stored rows that serves `fields`, with whatever rule of its own. */
const serving = (
  store: MemoryStore,
  fields: ReadonlyArray<string>,
  rule: Partial<EntitySource<string>> = {},
): EntitySource<string> => ({
  ...RemoteServer.entity<string>(Part, {
    read: ({ fields: asked }) =>
      Effect.sync(() =>
        store.rows('Part').map(row => ({
          id: String(row['id']),
          values: Object.fromEntries(asked.map(field => [field, row[field]])),
        })),
      ),
  }),
  fields: new Set(fields),
  ...rule,
})
const open = ['id', 'name', 'label', 'revision']

const send = (
  entities: ReadonlyArray<EntitySource<string>>,
  mutation: MutationSource<string>,
  principal = 'visitor',
) =>
  Effect.runPromise(
    RemoteServer.handlers(RemoteServer.make({ entities, mutations: [mutation] }), principal)
      .FoldkitRemoteMutate({
        requestId: 'r',
        mutation: mutation.mutation,
        input: { id: 'p1', revision: 1 },
      })
      .pipe(Effect.result),
  )

describe('a write computing a served member from one the server does not serve', () => {
  it.each([
    ['copied whole', Copy],
    ['read inside another call', Mixed],
  ])('is refused where the server is made: %s', (_, mutation) => {
    const { store, writer } = stored()
    expect(() =>
      RemoteServer.make({
        entities: [serving(store, open)],
        mutations: [RemoteServer.write(mutation, writer)],
      }),
    ).toThrow(/computes "label" from "secret", which .* does not serve/)
  })

  it('is served when its author says it discloses the field', async () => {
    const { store, writer } = stored()
    const answer = await send(
      [serving(store, open)],
      RemoteServer.write(Copy, writer, { discloses: [Part.fields.secret] }),
    )
    expect(answer).toMatchObject({
      _tag: 'Success',
      success: { entities: [{ values: { label: 'HIDDEN' } }] },
    })
  })

  it.each([
    ['a field no computed member reads', Part.fields.name],
    ['the field it computes', Part.fields.label],
  ])('is refused when it says it discloses %s', (_, field) => {
    const { writer } = stored()
    expect(() => RemoteServer.write(Copy, writer, { discloses: [field] })).toThrow(
      `discloses "${field.key}", which no member it computes is computed from`,
    )
  })

  it('takes a field of the Entity it writes, and no other', () => {
    const { writer } = stored()
    expect(() =>
      // @ts-expect-error a field of another Entity
      RemoteServer.write(Copy, writer, { discloses: [Other.fields.secret] }),
    ).toThrow('discloses "secret", which no member it computes is computed from')
  })

  it('is refused where the server serves the value under another name', () => {
    const { store, writer } = stored()
    const sharing = {
      ...writer,
      storedWith: (member: string) => (member === 'note' ? ['label'] : []),
    }
    const entities = [serving(store, open)]
    expect(() =>
      RemoteServer.make({ entities, mutations: [RemoteServer.write(Keep, sharing)] }),
    ).toThrow(/computes "label" from "secret", which .* does not serve/)
  })

  it('needs no word where the server serves what it reads, or not what it computes', () => {
    const { store, writer } = stored()
    const made = (mutation: MutationSource<string>, fields: ReadonlyArray<string>) => () =>
      RemoteServer.make({ entities: [serving(store, fields)], mutations: [mutation] })
    expect(made(RemoteServer.write(CopyName, writer), open)).not.toThrow()
    expect(made(RemoteServer.write(Keep, writer), open)).not.toThrow()
    expect(made(RemoteServer.write(Raise, writer), open)).not.toThrow()
    expect(made(RemoteServer.write(Copy, writer), [...open, 'secret'])).not.toThrow()
  })
})

describe('a write computing from a field only some callers are served', () => {
  const staffOnly = (principal: string, fields: ReadonlyArray<string>) =>
    fields.filter(field => field !== 'secret' || principal === 'staff')
  const all = [...open, 'secret']

  it('is forbidden to the others, alike whether the row is there, before it is read', async () => {
    const { rows, store, writer } = stored()
    const source = serving(store, all, { authorize: staffOnly })
    const touched: Array<string> = []
    const watched: MutationSource<string> = RemoteServer.write(Copy, {
      ...writer,
      update: context => {
        touched.push(context.id)
        return writer.update(context)
      },
    })
    const there = await send([source], watched)
    rows.delete('p1')
    const gone = await send([source], watched)
    expect(there).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'Forbidden', message: 'Forbidden' },
    })
    expect(gone).toEqual(there)
    expect(touched).toEqual([])
  })

  it('lets a caller move a field they are not shown over itself, as an increment would', async () => {
    const { rows, store, writer } = stored()
    const answer = await send(
      [serving(store, all, { authorize: staffOnly })],
      RemoteServer.write(Raise, writer),
    )
    expect(answer).toMatchObject({ _tag: 'Success' })
    expect(JSON.stringify(answer)).not.toContain('HIDDEN')
    expect(rows.get('p1')).toMatchObject({ secret: 'HIDDEN' })
  })

  it('lands for a caller who is served it, and for all once disclosed', async () => {
    const { store, writer } = stored()
    const source = serving(store, all, { authorize: staffOnly })
    expect(await send([source], RemoteServer.write(Copy, writer), 'staff')).toMatchObject({
      _tag: 'Success',
    })
    const again = stored()
    expect(
      await send(
        [serving(again.store, all, { authorize: staffOnly })],
        RemoteServer.write(Copy, again.writer, { discloses: [Part.fields.secret] }),
      ),
    ).toMatchObject({ _tag: 'Success' })
  })
})

describe('a write computing over a source whose filter decides per row', () => {
  const hiding = (hides: ReadonlyArray<string>): Partial<EntitySource<string>> => ({
    filter: (_, fields) => Effect.succeed({ fields, apply: record => record, hides }),
  })
  const all = [...open, 'secret']

  it('is forbidden to whom the filter may hide the field, and lands for the others', async () => {
    const { rows, store, writer } = stored()
    const copy = RemoteServer.write(Copy, writer)
    expect(await send([serving(store, all, hiding(['secret']))], copy)).toMatchObject({
      _tag: 'Failure',
      failure: { _tag: 'Forbidden', message: 'Forbidden' },
    })
    expect(rows.get('p1')).toMatchObject({ label: 'b' })
    expect(await send([serving(store, all, hiding(['name']))], copy)).toMatchObject({
      _tag: 'Success',
    })
  })
})
