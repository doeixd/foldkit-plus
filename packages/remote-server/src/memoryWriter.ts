/**
 * `RemoteServer.memoryWriter`: a declared write landed over a memory backend's
 * rows, deciding what `foldkit-remote-drizzle`'s writer decides in its
 * statement, so a first run, a test or a Domain aggregate lands the same
 * writes with no database.
 */
import { Effect, Match, Option, Result } from 'effect'
import {
  Entity,
  Expr,
  Held,
  Operators,
  Query,
  OutOfRangeError,
  QueryEvaluateError,
  Write,
  evaluate,
  supported,
  type AnyEntity,
  type EntityIdentity,
  type EntityMember,
  type EntityRef,
  type HeldRow,
  type Invariant,
  type MemoryOperators,
  type Operation,
  type Row,
} from 'foldkit-entity'
import { entityKey, refParts } from 'foldkit-remote'
import { StoredRow } from './storedRow.js'
import { unstorable } from './unstorable.js'
import {
  DeleteOutcome,
  RemoteInvalid,
  RemoteServerError,
  RemoteTaken,
  RemoteUnmet,
  type EntityWriter,
  type MemoryStore,
  type WriteWhen,
  writtenEntity,
} from './index.js'

/** What `RemoteServer.memoryWriter` is made with. */
export interface MemoryWriterOptions<E extends AnyEntity = AnyEntity> {
  /**
   * How the write's `when`, its computed fields and the Entity's invariants
   * run their primitive operators: the memory backend's own table, as a
   * Drizzle writer names its binding's. `Operators.kernel` when not given.
   */
  readonly operators?: MemoryOperators | undefined
  /**
   * The field holding the row's revision, a number: every update moves it on
   * by one, whatever it `expect`s, and answers it (`EntityWriter.revision`).
   */
  readonly revision?: (keyof E['fields'] & string) | undefined
}

/** What a `when` or a computed value may run: over one row, with no viewer and no time. */
const writeOperations: ReadonlyArray<Operation> = supported.filter(
  operation => operation !== 'viewer' && operation !== 'now',
)
/** What an invariant may: it is judged over the row a write leaves, among the store's others. */
const invariantOperations: ReadonlyArray<Operation> = [...writeOperations, 'next', 'path', 'exists']

/** `keys` of `row` it holds as its own: never `Object`'s of the same name. */
const picked = (
  row: Readonly<Record<string, unknown>>,
  keys: ReadonlyArray<string>,
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(keys.filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]))

/** Each link as the store holds it: its ref key, or null for none. */
const linkRefs = (
  links: Readonly<Record<string, Option.Option<EntityRef>>>,
): Readonly<Record<string, string | null>> =>
  Object.fromEntries(
    Object.entries(links).map(([key, link]) => [
      key,
      Option.getOrNull(Option.map(link, ref => entityKey(ref.entity, ref.id))),
    ]),
  )

/**
 * Row `after` of `entity` among the rows a write leaves: `store`'s, with `after` in the place of
 * row `id`. Each link is its ref key, as the store keeps one.
 */
const leftAmong = (store: MemoryStore, entity: AnyEntity, id: string, after: Row): HeldRow => {
  const rowsOf = (of: EntityIdentity<string>): ReadonlyArray<Row> =>
    of.token === entity.identity.token
      ? [...store.rows(of.name).filter(row => String(row['id']) !== id), after]
      : store.rows(of.name)
  const view = (of: EntityIdentity<string>, row: Row): HeldRow => {
    const read = (key: string): unknown => {
      const value = Object.hasOwn(row, key) ? row[key] : undefined
      return typeof value === 'string' && Held.isLink(of, key)
        ? refParts(value).id
        : (value ?? null)
    }
    return {
      field: key => Held.of(read(key)),
      follow: relation => {
        const target = relation.target().identity
        const link = read(relation.key)
        return Held.of(
          Option.map(
            Option.fromUndefinedOr(
              link === null ? undefined : rowsOf(target).find(each => each['id'] === link),
            ),
            found => view(target, found),
          ),
        )
      },
      pointing: relation => ({
        rows: rowsOf(relation.owner)
          .map(each => view(relation.owner, each))
          .filter(each =>
            Held.match(each.field(relation.key), {
              onHeld: link => link !== null && link === read('id'),
              onUnheld: () => false,
            }),
          ),
        missing: Option.none(),
      }),
    }
  }
  return view(entity.identity, after)
}

/** Each link as an invariant reads it: the id it points at, or null for none. */
const linkIds = (
  links: Readonly<Record<string, Option.Option<EntityRef>>>,
): Readonly<Record<string, string | null>> =>
  Object.fromEntries(
    Object.entries(links).map(([key, link]) => [
      key,
      Option.getOrNull(Option.map(link, ref => ref.id)),
    ]),
  )

/**
 * A writer of `entity`'s rows in `store` (a memory backend's), for
 * `RemoteServer.write`: an update lands while the row is at the revision it
 * `expect`s, holds its `when`, and the row it would leave keeps every
 * invariant, and moves the revision on by one (and the `revision` option's
 * field, on every update, which it answers); an insert lands while its id is
 * free and its row keeps the state invariants; a delete while the row is at
 * its revision and holds its `when`. Each refusal is the writer's own error,
 * which `RemoteServer.write` answers as the mutation's `Conflict`, `Unmet`,
 * `Invalid` or `Taken`. An invariant that reads other rows reads the store's, as
 * the write leaves them. It holds no ledger, judges no guard or `when` that reads
 * another row, and removes, restricts or clears nothing a delete would take with it,
 * so `RemoteServer.write` and `GuardServer.writer` refuse, by name, a write or
 * a rule that needs one of those. A write's postcondition (`ensures`) is
 * judged beside the invariants, and refused the same way. A link through a
 * relation declared `onDelete` is written only while the row it points at is
 * in the store, or is the row written itself, and refused as `Invalid` otherwise.
 *
 * ```ts
 * RemoteServer.memory({
 *   domain,
 *   rows,
 *   mutations: store => [RemoteServer.write(ReserveStock, RemoteServer.memoryWriter(store, Product))],
 * })
 * ```
 */
export const memoryWriter = <P, E extends AnyEntity = AnyEntity>(
  store: MemoryStore,
  entity: E,
  options: MemoryWriterOptions<E> = {},
): EntityWriter<P> => memoryWriterFor(store, entity, options, 'untracked')

/** A ledger can establish that an operation is new even when its values already match. */
export const memoryWriterFor = <P, E extends AnyEntity>(
  store: MemoryStore,
  entity: E,
  options: MemoryWriterOptions<E>,
  delivery: 'fresh' | 'untracked',
): EntityWriter<P> => {
  const operators = options.operators ?? Operators.kernel
  const revisionField = options.revision
  if (revisionField !== undefined && !Object.hasOwn(entity.fields, revisionField)) {
    throw new Error(
      `[foldkit-remote-server] RemoteServer.memoryWriter: ${entity.name} has no field "${revisionField}" for its revision`,
    )
  }
  const ruled = new WeakMap<AnyEntity, ReadonlyArray<Invariant>>()
  /** The invariants a write of `of` is judged by, refused where this writer cannot run one. */
  const invariantsOf = (of: AnyEntity): ReadonlyArray<Invariant> => {
    const known = ruled.get(of)
    if (known !== undefined) return known
    const invariants = Entity.invariants(of)
    const unrun = Expr.unsupported(
      invariants.map(held => held.predicate),
      { operations: invariantOperations, operators },
    )
    if (unrun.length > 0) {
      throw new Error(
        `[foldkit-remote-server] RemoteServer.memoryWriter: ${of.name}'s invariants need ${unrun.join(', ')}, which this writer does not run`,
      )
    }
    ruled.set(of, invariants)
    return invariants
  }
  // Refused where the writer is made when its own Entity's cannot run.
  invariantsOf(entity)
  // The rows keep a link as its ref key; a body and an invariant read the id it points at.
  const relations: Readonly<Record<string, EntityMember>> = entity.relations
  const links = Object.entries(relations)
    .filter(([, member]) => member._tag === 'Relation' && member.cardinality === 'one')
    .map(([key]) => key)
  const judged = (row: Readonly<Record<string, unknown>>): Row => {
    const read: Record<string, unknown> = { ...row }
    for (const key of links) {
      const ref = Object.hasOwn(row, key) ? row[key] : undefined
      if (typeof ref === 'string') read[key] = refParts(ref).id
    }
    return read
  }
  const stored = (id: string): Option.Option<Readonly<Record<string, unknown>>> =>
    Option.fromUndefinedOr(store.rows(entity.name).find(row => String(row['id']) === id))

  // Each relation declared onDelete, by key, with the Entity it points at: its link is
  // written only while that row is there (`EntityWriter.checksTargets`).
  const guarded = Object.entries(relations).flatMap(([key, member]) =>
    Match.value(member).pipe(
      Match.tag('Relation', relation =>
        Option.isSome(relation.onDelete) ? [{ key, target: relation.target().name }] : [],
      ),
      Match.orElse(() => []),
    ),
  )
  /**
   * Refuses the first link of `links` to a row that is not there, named by the relation alone.
   * Row `id` itself is there once written, so its link to itself is not refused.
   */
  const refuseGone = (
    id: string,
    links: Readonly<Record<string, Option.Option<EntityRef>>>,
  ): Effect.Effect<void, RemoteInvalid> => {
    const gone = guarded.find(({ key, target }) => {
      const link = Object.hasOwn(links, key) ? links[key] : undefined
      return (
        link !== undefined &&
        Option.isSome(link) &&
        !(target === entity.name && link.value.id === id) &&
        !store.rows(target).some(row => String(row['id']) === link.value.id)
      )
    })
    return gone === undefined
      ? Effect.void
      : Effect.fail(
          new RemoteInvalid({
            message: `${entity.name} ${id} links "${gone.key}" to a row that is not there`,
            rule: Option.none(),
            path: [gone.key],
          }),
        )
  }

  /** Refuses a row a field's stored Schema refuses, as `transitionOf`'s state Schema does. */
  const refuseUnstorable = (
    id: string,
    row: Readonly<Record<string, unknown>>,
    declared: AnyEntity,
  ): Effect.Effect<void, RemoteInvalid> => {
    const [field] = Entity.refusedFields(declared, row)
    return field === undefined ? Effect.void : Effect.fail(unstorable(entity.name, id, field))
  }

  /** What `run` evaluates; a value the evaluator refuses is the writer's error, said by `message`. */
  const evaluated = <A>(message: string, run: () => A): Effect.Effect<A, RemoteServerError> =>
    Effect.suspend(() => {
      try {
        return Effect.succeed(run())
      } catch (cause) {
        if (!(cause instanceof QueryEvaluateError)) throw cause
        return Effect.fail(new RemoteServerError({ message, cause }))
      }
    })

  /**
   * The first invariant the change breaks, the write's postcondition after the
   * Entity's, as the writer refuses it; none when it keeps them. `left` is the row
   * after as the store would keep it.
   */
  const broken = (
    change: { readonly after: Row; readonly before?: Row },
    left: Row,
    id: string,
    of: AnyEntity,
    ensures: Invariant | undefined,
  ) =>
    evaluated(`${entity.name} ${id}: an invariant could not be judged`, () =>
      Entity.judgeAgainst(
        ensures === undefined ? invariantsOf(of) : [...invariantsOf(of), ensures],
        { ...change, among: leftAmong(store, entity, id, left) },
        operators,
      ),
    ).pipe(
      Effect.flatMap(verdict =>
        Match.value(verdict).pipe(
          Match.tagsExhaustive({
            Valid: () => Effect.succeed(Option.none<RemoteInvalid>()),
            Invalid: ({ failures }) =>
              Effect.succeed(
                Option.map(
                  Option.fromUndefinedOr(failures[0]),
                  held =>
                    new RemoteInvalid({
                      message: held.message,
                      rule: Option.some(held.id),
                      path: held.path,
                    }),
                ),
              ),
            Undecided: ({ fields }) =>
              Effect.fail(
                new RemoteServerError({
                  message: `${entity.name} ${id}: an invariant reads ${fields.join(', ')}, which the row does not hold`,
                }),
              ),
          }),
        ),
      ),
    )

  /** Whether the row holds the write's `when`, judged over it as it is. */
  const holds = (row: Readonly<Record<string, unknown>>, when: Option.Option<WriteWhen>) =>
    Option.match(when, {
      onNone: () => Effect.succeed(true),
      onSome: ({ body, input }) =>
        Effect.try({
          try: () => evaluate(body, input, [judged(row)], { operators }).length > 0,
          catch: cause =>
            new RemoteServerError({
              message: `${entity.name}'s write precondition could not be judged`,
              cause,
            }),
        }),
    })

  /** Whether `row` holds what a write set; a field set from its clock is stamped anew by a retry. */
  const holdsWritten = (
    of: AnyEntity,
    row: Readonly<Record<string, unknown>>,
    written: Readonly<Record<string, unknown>>,
  ): boolean =>
    Object.entries(written).every(
      ([key, value]) =>
        (Object.hasOwn(of.sets, key) && of.sets[key]?.value.term === 'now') ||
        StoredRow.same(row[key], value),
    )

  const unmet = (id: string) =>
    new RemoteUnmet({ message: `${entity.name} ${id} does not hold what the write asks of it` })

  return {
    entity: entity.name,
    preconditions: true,
    increments: true,
    assignments: true,
    invariants: invariantsOf,
    postconditions: true,
    // One synchronous step reads and writes the row: no other write lands between.
    pins: true,
    // The same step reads the row a link through an onDelete relation points at.
    checksTargets: true,
    revision: revisionField,
    // The same step, and one thread: every write runs alone.
    store: {
      name: 'memory',
      isolation: 'serializable',
      isolates: 'transaction',
      parentRowLock: false,
    },
    operators,
    refuses: write => [
      ...Option.match(write.when, {
        onNone: () => [],
        onSome: body => {
          const missing = Query.unsupported(body, writeOperations, operators)
          return missing.length === 0
            ? []
            : [`its precondition needs ${missing.join(', ')}, which a memory writer does not run`]
        },
      }),
      ...write.assignments.flatMap(({ field, expr }) => {
        const missing = Expr.unsupported([expr], { operations: writeOperations, operators })
        return missing.length === 0
          ? []
          : [`its assignment to "${field.key}" needs ${missing.join(', ')}`]
      }),
      ...Option.match(write.ensures, {
        onNone: () => [],
        onSome: held => {
          const missing = Expr.unsupported([held.predicate], {
            operations: [...writeOperations, 'next'],
            operators,
          })
          return missing.length === 0 ? [] : [`its ${held.id} needs ${missing.join(', ')}`]
        },
      }),
    ],
    // Every row is the writer's to read; the answer names its id, as a source's read does.
    read: ({ id, fields, judged }) =>
      Effect.succeed(
        Option.map(stored(id), row => ({
          id,
          values: picked(row, ['id', ...fields]),
          ...(judged === undefined ? {} : { stored: StoredRow.whole(row, judged) }),
        })),
      ),
    judges: true,
    linked: ({ id, relations }) =>
      Effect.succeed(Option.map(stored(id), row => picked(row, relations))),
    update: ({ entity: of, id, values, increments, assignments, links, expect, when, ensures }) =>
      Effect.gen(function* () {
        const declared = yield* writtenEntity({ entity: of, id }, entity.name)
        const found = stored(id)
        if (Option.isNone(found)) return Option.none()
        yield* refuseGone(id, links)
        const row = found.value
        const written = { ...values, ...linkRefs(links) }
        const answer = (from: Readonly<Record<string, unknown>>) =>
          Option.some(
            picked(from, [
              ...Object.keys(values),
              ...Object.keys(increments),
              ...Object.keys(assignments),
              ...Object.keys(links),
              ...Option.match(expect, { onNone: () => [], onSome: ({ field }) => [field] }),
              ...(revisionField === undefined ? [] : [revisionField]),
            ]),
          )
        // A row a revision on could be another's increment or computation: only the
        // write itself says it landed, since neither repeats without effect.
        const mayInferRetry =
          delivery === 'untracked' &&
          Object.keys(increments).length + Object.keys(assignments).length === 0
        if (
          Option.isSome(expect) &&
          !StoredRow.same(row[expect.value.field], expect.value.revision)
        ) {
          // One revision past the expected one and holding these values, this
          // write landed already and its answer was lost: a retry answers the
          // row rather than conflicting with itself.
          const { field, revision } = expect.value
          return mayInferRetry &&
            typeof revision === 'number' &&
            row[field] === revision + 1 &&
            holdsWritten(declared, row, written)
            ? answer(row)
            : Option.none()
        }
        // A row already holding what this write sets is taken for a retry of one
        // that landed, and judged as a row, not as a change: writing it again
        // changes nothing. The Drizzle writer guesses the same.
        const retried =
          Object.keys(written).length > 0 && mayInferRetry && holdsWritten(declared, row, written)
        if (!(yield* holds(row, when))) {
          if (retried) return answer(row)
          return yield* unmet(id)
        }
        const before = judged(row)
        // Amounts and computations read the row before the write, as a statement's do.
        // A sum out of range is refused by its field; any other value the evaluator refuses is the
        // writer's error, whose message is not sent, since an operator may say anything.
        // The revision moves on by an amount too, so every rule reads it as it will be stored.
        const on = [
          ...Option.match(expect, { onNone: () => [], onSome: ({ field }) => [field] }),
          ...(revisionField === undefined ? [] : [revisionField]),
        ].filter(field => typeof row[field] === 'number')
        const change = {
          values: { ...values, ...linkIds(links) },
          increments: { ...increments, ...Object.fromEntries(on.map(field => [field, 1])) },
          assignments,
        }
        const workedOut = Effect.gen(function* () {
          const applied = yield* evaluated(
            `${entity.name} ${id}: the write was refused while working out its row`,
            () => Write.apply(before, change, { operators }),
          ).pipe(
            Effect.mapError(error =>
              error.cause instanceof OutOfRangeError
                ? unstorable(entity.name, id, error.cause.field)
                : error,
            ),
          )
          if (applied.unknown.length > 0) {
            return yield* new RemoteServerError({
              message: `${entity.name} ${id}: the write could not work out ${applied.unknown.join(', ')}`,
            })
          }
          return applied.row
        })
        const moved = [...Object.keys(change.increments), ...Object.keys(assignments)]
        const nextOf = (after: Row): Row => ({ ...written, ...picked(after, moved) })
        const judge = (change: { readonly after: Row; readonly before?: Row }, left: Row) =>
          Effect.gen(function* () {
            yield* refuseUnstorable(id, change.after, declared)
            const breaks = yield* broken(change, left, id, declared, ensures)
            if (Option.isSome(breaks)) yield* breaks.value
          })
        // A retry at the last revision there is has none to move on to: that is refused of the change too.
        const verdict = yield* Effect.result(
          Effect.tap(workedOut, after => judge({ before, after }, { ...row, ...nextOf(after) })),
        )
        if (Result.isFailure(verdict)) {
          if (!retried) return yield* Effect.fail(verdict.failure)
          yield* judge({ after: before }, row)
          return answer(row)
        }
        const next = nextOf(verdict.success)
        const nextId = next['id'] === undefined ? id : String(next['id'])
        if (nextId !== id && Option.isSome(stored(nextId))) {
          return yield* new RemoteServerError({
            message: `${entity.name} ${id}: the id the write gives it is another row's`,
          })
        }
        store.write(entity.name, id, next)
        return answer({ ...row, ...next })
      }),
    insert: ({ entity: of, id, values, links, ensures }) =>
      Effect.gen(function* () {
        const declared = yield* writtenEntity({ entity: of, id }, entity.name)
        yield* refuseUnstorable(id, values, declared)
        // There is no row yet: the row it would make is its values, judged before it is written.
        const breaks = yield* broken(
          { after: { ...values, ...linkIds(links), id } },
          { ...values, ...linkRefs(links), id },
          id,
          declared,
          ensures,
        )
        if (Option.isSome(breaks)) return yield* breaks.value
        if (Option.isSome(stored(id))) {
          return yield* new RemoteTaken({ message: `${entity.name} ${id} is already taken` })
        }
        yield* refuseGone(id, links)
        const row = { ...values, ...linkRefs(links) }
        store.write(entity.name, id, row)
        return row
      }),
    delete: ({ id, expect, when }) =>
      Effect.gen(function* () {
        const found = stored(id)
        if (Option.isNone(found)) return DeleteOutcome.Absent()
        const row = found.value
        if (
          Option.isSome(expect) &&
          !StoredRow.same(row[expect.value.field], expect.value.revision)
        )
          return DeleteOutcome.Moved()
        if (!(yield* holds(row, when))) return yield* unmet(id)
        store.remove(entity.name, id)
        return DeleteOutcome.Deleted({
          cascaded: [],
          cleared: [],
          unseen: { cascaded: [], cleared: [] },
        })
      }),
  }
}
