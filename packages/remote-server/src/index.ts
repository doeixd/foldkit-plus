/**
 * `foldkit-remote-server` — server-side Sources and handler compilation.
 *
 * Owns entity/query Sources, **selection authorization**, normalization, and
 * turning them into Effect RPC handlers. It does not own HTTP, serialization, or
 * auth protocol; `principal` is resolved outside, and passed in or provided.
 */
import {
  Cause,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Equal,
  Layer,
  Match,
  Option,
  Queue,
  Result,
  Schema,
  Stream,
} from 'effect'
import {
  Derivation,
  Entity,
  Held,
  Operators,
  SchemaShape,
  Write,
  assertSupported,
  evaluate,
  Query,
  type AnyEntity,
  type AnyQuery,
  type ExprContext,
  type MemoryOperators,
  type AnyWrite,
  type Cardinality,
  type BoundWrite,
  type Computation,
  type Computed,
  type EntityField,
  type EntityMember,
  type EntityRef,
  type EntityRelation,
  type Invariant,
  type Row,
  type Unwritable,
  type WriteAssignment,
} from 'foldkit-entity'
import {
  // One default for both ends, so a client cuts its reads to what the server takes.
  DEFAULT_MAX_IDS_PER_ENTITY,
  Diagnostics,
  EdgeCache,
  REMOTE_PROTOCOL_VERSION,
  Remote,
  RemoteClient,
  RemoteForbidden,
  RemotePrincipalChanged,
  RemoteUnauthenticated,
  RemoteLiveError,
  RemoteLiveRefused,
  RemoteMutationError,
  RemoteProtocolError,
  RemoteQueryError,
  RemoteReadError,
  Refusal,
  connectionIdentity,
  entityKey,
  refParts,
  refsIn,
  relationShape,
  queryIdentity,
  stableStringify,
  type Boundary,
  type ConnectionChangeSchema,
  type ConnectionSpec,
  type ConnectionIdentity,
  type LiveChange,
  type LiveRequirement,
  type MutationDescriptor,
  type NormalizedPatch,
  type QueryDescriptor,
  type QueryWindow,
  type RelationRequirement,
  type RemoteDescriptor,
  Requirement,
  type RemoteRpcClient,
  AnswerList,
  AnswerRead,
  MutationRequest,
  MutationResult,
  NormalizedEntity,
  QueryRequest,
  QueryResult,
  ReadBatch,
  ReadBatchResult,
  RemoteJsonAnswer,
  RemoteJsonRequest,
  RELATION_ALIAS,
  aliasedField,
  type CachePolicy,
} from 'foldkit-remote'
import {
  answerUnread,
  answerUnsent,
  clockSkewed,
  internalFailure,
  publishFailed,
  type InternalFailure,
} from './diagnostics.js'
import { isEffectCause } from '@doeixd/metakit/build'
import {
  gives,
  mount,
  type Judged,
  type Requirement as StoreRequirement,
  type StoreCapabilities,
} from '@doeixd/metakit/store'
import { unauthenticatedAnswer } from './refusal.js'
import { memoryWriter } from './memoryWriter.js'
import { unstorable } from './unstorable.js'
import {
  authorizedFields,
  memberKey,
  memberNames,
  sharedMembers,
  type SharedMemberRefs,
  type SharedMembers,
} from './sharedMembers.js'
import { StoredRow } from './storedRow.js'
import { queryAsks, relationAsks, type Asked, type QueryAsks } from './asks.js'

export type { Asked, Disclosed, QueryAsks } from './asks.js'

/**
 * An answer as the wire holds it. One no wire can hold is a bug on this side, and not
 * the caller's request, so it fails as `during` does. Over Effect RPC the group's
 * `defect` Schema does the same.
 */
const asJson =
  <A, F>(
    Answer: Schema.Codec<A, unknown>,
    during: (answer: A) => string,
    fail: (said: Said) => F,
  ) =>
  (answer: A): Effect.Effect<unknown, F> =>
    Effect.catchCause(Schema.encodeEffect(Answer)(answer), cause =>
      failingAs(during(answer), fail).internal(cause),
    )

/** What a call `RemoteServer.answer` makes can fail with, before the answer says so. */
type AnswerError =
  | Schema.SchemaError
  | RemoteUnauthenticated
  | RemoteReadError
  | RemoteQueryError
  | RemoteMutationError
  | RemoteForbidden
  | RemotePrincipalChanged
  | RemoteProtocolError

/**
 * A Source's failure. Its `message` and `cause` stay on this side: the server
 * reports them as a `ServerDefect` and answers "Internal error" with the id it
 * reported them under, so a driver's words, a thrown error's or a rule's
 * internals reach no caller. Only `RemoteServer.tell` makes one whose message
 * the caller reads.
 */
export class RemoteServerError extends Schema.TaggedError<RemoteServerError>()(
  'RemoteServerError',
  {
    message: Schema.String,
    /** What was caught, for the report; never sent. */
    cause: Schema.optional(Schema.Unknown),
    /** Set by `RemoteServer.tell` alone: `message` was written for the caller, who reads it as it is. */
    told: Schema.optional(Schema.Literal(true)),
  },
) {}

/** A failure as `answer`'s body: its message, and the id it was reported under when it has one. */
const failureBody = (failure: Said) => ({
  error: failure.message,
  ...(failure.incident === undefined ? {} : { incident: failure.incident }),
})

/** A failure for a report of what it left unanswered: its message, and the incident that holds its cause. */
const reasonOf = (failure: Said): string =>
  failure.incident === undefined
    ? failure.message
    : `${failure.message}, incident ${failure.incident}`

/** See `RemoteServer.tell`. */
const tell = (message: string): RemoteServerError => new RemoteServerError({ message, told: true })

/** What a caller reads of a failure: its words, and the id it was reported under when it was this side's. */
interface Said {
  readonly message: string
  readonly incident?: string | undefined
}

/**
 * How a handler fails for its caller, as `fail` builds its error: a Source's
 * failure in the Source's own words only where it wrote them for the caller
 * (`tell`), and anything else, a defect included, reported and answered with
 * nothing of it.
 */
const failingAs = <F>(during: string, fail: (said: Said) => F) => {
  const internal = (cause: Cause.Cause<unknown>): Effect.Effect<never, F> =>
    Effect.flatMap(internalFailure(during, cause), said => Effect.fail(fail(said)))
  return {
    source: (error: RemoteServerError): Effect.Effect<never, F> =>
      error.told === true
        ? Effect.fail(fail({ message: error.message }))
        : internal(Cause.fail(error)),
    internal,
  }
}

/** The names of `asked` the server serves, for a report: a name it does not serve is the caller's text. */
const servedOf = (served: ReadonlyMap<string, unknown>, asked: Iterable<string>): string =>
  [...new Set(asked)].filter(name => served.has(name)).join(', ')

/**
 * A writer's word that the row does not hold what the write's `when` asks of
 * it, where the write would commit: `RemoteServer.write` answers it as the
 * mutation's `Unmet` refusal.
 */
export class RemoteUnmet extends Schema.TaggedError<RemoteUnmet>()('RemoteUnmet', {
  message: Schema.String,
}) {}

/**
 * A writer's word that a row already holds the id an insert names, and its
 * ledger records no insert of this operation that made it: `RemoteServer.write`
 * answers it as the mutation's `Taken` refusal. It says nothing of the row,
 * which may be hidden from whoever asked.
 */
export class RemoteTaken extends Schema.TaggedError<RemoteTaken>()('RemoteTaken', {
  message: Schema.String,
}) {}

/**
 * A writer's word that the row a write would leave breaks one of its Entity's
 * invariants: `RemoteServer.write` answers it as the mutation's `Invalid`
 * refusal. The row is always the one the write is declared on. `rule` or
 * `path` says what the message rests on, and only where the caller may be told
 * of that are the three sent (`RemoteServer.invalid`).
 */
export class RemoteInvalid extends Schema.TaggedError<RemoteInvalid>()('RemoteInvalid', {
  message: Schema.String,
  rule: Schema.Option(Schema.String),
  path: Schema.Array(Schema.String),
}) {}

/** A write's precondition as a writer is handed it: the body, and the input encoded. */
export interface WriteWhen {
  readonly body: AnyQuery
  readonly input: Readonly<Record<string, unknown>>
}

/**
 * A mutation Source's refusal, as the value its descriptor's `Refusal`
 * declares: made with `RemoteServer.refuse`, which checks the value's type
 * against the mutation, and sent to the client encoded, beside a message.
 */
export class MutationRefused extends Schema.TaggedError<MutationRefused>()('MutationRefused', {
  /** The mutation the refusal was made for: a Source refusing as another is a bug. */
  mutation: Schema.String,
  refusal: Schema.Unknown,
  /** What a person reads: the error's message beside the refusal. */
  message: Schema.String,
}) {}

export interface EntityRecord {
  readonly id: string
  readonly values: Readonly<Record<string, unknown>>
  /**
   * The row's revision, when the source keeps one: sent with the row, and a
   * client never lets a lower revision over a higher one it holds.
   */
  readonly revision?: number | undefined
  /**
   * The row as its store holds it, for the members the read was asked to judge
   * by (`EntitySourceContext.judged`), read together with `values`. It is for a
   * rule, and no part of an answer.
   */
  readonly stored?: StoredRow | undefined
}

export interface EntitySourceContext<P> {
  readonly ids: readonly string[]
  readonly fields: readonly string[]
  /**
   * The members a rule will be judged over, answered in `EntityRecord.stored`
   * whatever `principal` may see of them: read in the statement that reads
   * `fields`, or the row judged would be another than the row shown. One that is
   * not among `fields` is not in `values`.
   */
  readonly judged?: readonly string[] | undefined
  /** A pagination window per requested relation field. */
  readonly windows?: Readonly<Record<string, QueryWindow>> | undefined
  readonly principal: P
  /**
   * Who asks, as a row: the server's `viewer` of the principal, none for a
   * visitor. Given by the server a source is mounted in; a read made outside
   * one (a test, a tool) gives none, and a source refuses it a member that
   * depends on who reads it.
   */
  readonly viewer?: Option.Option<EntityRef> | undefined
}

/** A member of an Entity, by both names: what a check reads of one that `through` names. */
export interface MemberRef {
  readonly entity: string
  readonly key: string
}

export interface EntitySource<P, R = never> {
  readonly entity: string
  /**
   * Whether `read` answers `EntityRecord.stored` where it is asked to judge by
   * some members. A guard's rules are judged over nothing else, so it refuses to
   * be set up over a source without it.
   */
  readonly judges?: true | undefined
  /** The fields the entity declares; a request for any other never reaches `read`. */
  readonly fields?: ReadonlySet<string> | undefined
  /** The rows of `ids` it finds, in any order: the server answers them in the order asked. */
  readonly read: (
    context: EntitySourceContext<P>,
  ) => Effect.Effect<ReadonlyArray<EntityRecord>, RemoteServerError, R>
  /** Returns the fields this principal may read; omitted means all requested. */
  readonly authorize?: (principal: P, fields: readonly string[]) => readonly string[]
  /**
   * Decides, per record, what a principal sees of the fields `authorize`
   * allowed: run once per read, before `read`. A member it drops from a
   * record is settled unread, as one the source did not return. It is given the
   * source's `sharedMembers`: one that holds `code` back must hold back every
   * other name of its value, asked for or not.
   */
  readonly filter?: (
    principal: P,
    fields: readonly string[],
    shared: SharedMembers,
  ) => Effect.Effect<ReadPlan, RemoteServerError, R>
  /**
   * The members this source reads as one value: a field and the relation whose
   * column it is, or two fields of one column. A rule about who reads one name is
   * then asked of each. A source written by hand must say its own: left out, every
   * member is taken for a value apart, and one hidden as `code` is sent as `label`.
   */
  readonly sharedMembers?: SharedMembers | undefined
  /**
   * The members of other Entities that a member of this one is answered from, by
   * member: a list `notes`, or a count of them, from the link `Note.project`. A
   * declared write that moves the link tells a live hub of each such member, and a
   * check at startup, such as `GuardServer.validate`, says by it that a member tells
   * what a rule hides under another name. A source written by hand says its own; what its Entity declares
   * (`Derived.count`, `Derived.exists`) is known without it.
   */
  readonly through?: ReadonlyMap<string, ReadonlyArray<MemberRef>> | undefined
  /**
   * The Entities whose rows a member of this one tells of, by member: the target of a
   * relation, what a derived member counts or looks for, and none (`[]`) for a value of
   * the row itself. Where one of them is read under a rule about who asks, so is the
   * member. `serveFetch` keeps no answer holding such a member, nor one holding a member
   * that is not here, of which nothing is known. `RemoteServer.entity` reads them from the
   * Entity and from `through`, which is how a member made with `Derived.make` gets one.
   */
  readonly tellsOf?: ReadonlyMap<string, ReadonlyArray<string>> | undefined
  /**
   * The rule that decides which rows this source returns, as it was given one
   * (a Drizzle binding's `visible`, `RemoteServer.memory`'s `readable`). The
   * server never runs it: it is here so a check at startup, such as
   * `GuardServer.validate`, can confirm a source applies the rule its Entity
   * requires.
   */
  readonly visible?: unknown
  /**
   * The fields every principal reads alike, of every row: no rule about who
   * is asking hides the row or the field, or changes its value. A promise the
   * server keeps by trusting it: the live hub sends a declared write's value
   * of one as it is, with no read per principal, to every subscriber
   * `fields` and `authorize` let have it.
   */
  readonly shared?: ReadonlySet<string> | undefined
  /**
   * The members answered for whoever reads them (a `Derived.exists`): a
   * server mounting this source must have a `viewer`, and refuses to be made
   * without one.
   */
  readonly perViewer?: ReadonlyArray<string> | undefined
  /**
   * What a list of a relation tells beyond the rows it names, by relation: the
   * members its order reads (`RemoteServer.relationAsks`). `make` refuses one no
   * source serves, and a reader who may not read one is not shown the
   * relation: it is settled unread, as a field `authorize` denies.
   */
  readonly asks?: ReadonlyMap<string, ReadonlyArray<Asked>> | undefined
  /**
   * How long a read of these rows stays fresh, from the Entity's declaration
   * (`EdgeCache.of`). It never makes a read public: `serveFetch` caches one
   * only where nothing about it depends on who asks.
   */
  readonly cache?: CachePolicy | undefined
}

/** What `EntitySource.filter` decides for one read. */
export interface ReadPlan {
  /** The fields to read, to be shown: those allowed. */
  readonly fields: readonly string[]
  /** The members the decision itself is made by, which `apply` finds in `EntityRecord.stored`. */
  readonly judged?: readonly string[] | undefined
  /** One record as the principal sees it: a member dropped, or its value replaced. */
  readonly apply: (record: EntityRecord) => EntityRecord
  /**
   * The fields asked for that `apply` may drop or replace on some row, for
   * this principal: known before any row is read. A write that computes a
   * member from one of them is refused, and an `Invalid` never names one.
   */
  readonly hides: ReadonlyArray<string>
}

/**
 * The fields of `fields` this principal is shown of every row as stored:
 * those the source serves and its `authorize` allows, less those its `filter`
 * may hide. Reads no row, so what is decided by it says nothing of one.
 */
const shownFields = <P, R>(
  source: EntitySource<P, R>,
  principal: P,
  fields: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, RemoteServerError, R> => {
  const allowed = allowedFields(source, principal, fields)
  return source.filter === undefined || allowed.length === 0
    ? Effect.succeed(allowed)
    : Effect.map(source.filter(principal, allowed, source.sharedMembers ?? []), ({ hides }) => {
        const hidden = new Set(hides)
        return allowed.filter(field => !hidden.has(field))
      })
}

/**
 * Whether `principal` may be told of each member `asked`: whether it is one
 * they are shown of every row. Reads no row, so a refusal says nothing of one.
 */
const mayBeTold = <P, R>(
  server: ServerDefinition<P, R>,
  asked: ReadonlyArray<Asked>,
  principal: P,
): Effect.Effect<boolean, RemoteServerError, R> => {
  const entities = [...new Set(asked.map(({ entity }) => entity))]
  return Effect.map(
    Effect.forEach(entities, entity => {
      const from = server.entities.get(entity)
      const keys = [...new Set(asked.filter(each => each.entity === entity).map(({ key }) => key))]
      return from === undefined
        ? Effect.succeed(false)
        : Effect.map(shownFields(from, principal, keys), shown => shown.length === keys.length)
    }),
    each => each.every(Boolean),
  )
}

/** Whether `principal` may be told what this request orders by, and compares with its input. */
const mayAsk = <P, R>(
  server: ServerDefinition<P, R>,
  source: QuerySource<P, R>,
  input: unknown,
  principal: P,
): Effect.Effect<boolean, RemoteServerError, R> =>
  mayBeTold(server, source.asks?.of(input, principal) ?? [], principal)

/** The relations of `entity` whose order would tell `principal` of a member they may not read. */
const withheld = <P, R>(
  server: ServerDefinition<P, R>,
  entity: string,
  principal: P,
): Effect.Effect<ReadonlySet<string>, RemoteServerError, R> =>
  Effect.map(
    Effect.forEach(server.entities.get(entity)?.asks ?? [], ([relation, asked]) =>
      Effect.map(mayBeTold(server, asked, principal), may => (may ? [] : [relation])),
    ),
    relations => new Set(relations.flat()),
  )

/**
 * A live subscription's slice without the relations `withheld` from
 * `principal`, at any depth, so nothing that serves it reads one.
 */
const withoutWithheld = <P, R, Slice extends RelationRequirement>(
  server: ServerDefinition<P, R>,
  slice: Slice,
  principal: P,
): Effect.Effect<Slice, RemoteServerError, R> =>
  Effect.gen(function* () {
    const hidden = yield* withheld(server, slice.entity, principal)
    const kept = (name: string) => !hidden.has(aliasedField(name))
    const relations = Object.entries(slice.relations ?? {}).filter(([name]) => kept(name))
    const reached = yield* Effect.forEach(relations, ([name, relation]) =>
      Effect.map(withoutWithheld(server, relation, principal), slice => [name, slice] as const),
    )
    return {
      ...slice,
      fields: slice.fields.filter(kept),
      ...(slice.windows === undefined
        ? {}
        : {
            windows: Object.fromEntries(
              Object.entries(slice.windows).filter(([name]) => kept(name)),
            ),
          }),
      ...(slice.relations === undefined ? {} : { relations: Object.fromEntries(reached) }),
    }
  })

/** `records` in the order `ids` asks for them, each once, and none that was not asked for. */
const inOrder = <Read extends { readonly id: string }>(
  ids: ReadonlyArray<string>,
  records: ReadonlyArray<Read>,
): ReadonlyArray<Read> => {
  const found = new Map(records.map(record => [record.id, record]))
  return [...new Set(ids)].flatMap(id => Option.toArray(Option.fromUndefinedOr(found.get(id))))
}

/**
 * `source.read` of `fields`, through the source's `filter` when it has one,
 * answered in the order of `ids` whatever order the source keeps.
 */
const readFiltered = <P, R>(
  source: EntitySource<P, R>,
  principal: P,
  ids: ReadonlyArray<string>,
  fields: readonly string[],
  read: (asked: {
    readonly fields: readonly string[]
    readonly judged?: readonly string[] | undefined
  }) => Effect.Effect<ReadonlyArray<EntityRecord>, RemoteServerError, R>,
): Effect.Effect<ReadonlyArray<EntityRecord>, RemoteServerError, R> =>
  (source.filter === undefined
    ? read({ fields })
    : Effect.flatMap(source.filter(principal, fields, source.sharedMembers ?? []), plan =>
        Effect.map(read({ fields: plan.fields, judged: plan.judged }), records =>
          records.map(plan.apply),
        ),
      )
  ).pipe(Effect.map(records => inOrder(ids, records)))

/**
 * A read as the handlers make it for `context.principal`: the asked fields the
 * source declares and `authorize` allows, through `filter`, each record holding
 * no other field. None when the principal may read none of the fields asked,
 * so a caller can tell nothing to read from a row that is gone.
 */
const readAs = <P, R>(
  source: EntitySource<P, R>,
  context: EntitySourceContext<P>,
): Effect.Effect<Option.Option<ReadonlyArray<EntityRecord>>, RemoteServerError, R> => {
  const { ids, principal, viewer } = context
  const allowed = allowedFields(source, principal, context.fields)
  if (allowed.length === 0) return Effect.succeed(Option.none())
  return readFiltered(source, principal, ids, allowed, asked =>
    source.read({ ids, ...asked, principal, viewer, ...windowsOf(context.windows, allowed) }),
  ).pipe(
    Effect.map(records =>
      Option.some(
        records.map(record => {
          const values: Record<string, unknown> = Object.create(null)
          for (const field of allowed) {
            if (Object.hasOwn(record.values, field)) values[field] = record.values[field]
          }
          return {
            id: record.id,
            values,
            ...(record.revision === undefined ? {} : { revision: record.revision }),
          }
        }),
      ),
    ),
  )
}

/**
 * Where a declared write lands: one row's new values, encoded as the store holds
 * them. With `expect`, the row is written only while its revision is still that
 * value, and the revision moves on with the write. With `when`, only while the
 * row holds its body, checked in the statement that writes it; a row there at
 * the expected revision that does not hold it fails with `RemoteUnmet`. The row
 * as written answers; none when no row matched.
 */
/**
 * What the row an update or a delete finds must hold for it to land, judged
 * in the statement that writes it: a guard's rule that reads another row (a
 * path, an exists), against what that row holds as the statement runs.
 */
export type RowRequirement = Data.TaggedEnum<{
  /** A body over the row, with its input and what its context terms read. */
  Body: {
    readonly query: AnyQuery
    readonly input: Readonly<Record<string, unknown>>
    readonly context: ExprContext
  }
  All: { readonly of: ReadonlyArray<RowRequirement> }
  Any: { readonly of: ReadonlyArray<RowRequirement> }
}>
export const RowRequirement = Data.taggedEnum<RowRequirement>()

/** A row requirement, and the words a refusal of it gives, when its rule explains itself. */
export interface WriteRequirement {
  readonly holds: RowRequirement
  readonly reason: Option.Option<string>
}

/**
 * What an update requires, each half where it has one: `before` of the row and
 * all it reaches as they are when the statement writes, `after` of the same rows
 * once it has written, whatever way the requirement comes back to the row
 * written. A write whose row does not hold `after` is undone whole and
 * answered as one refused `before` is.
 */
export interface UpdateRequirement {
  readonly before: Option.Option<WriteRequirement>
  readonly after: Option.Option<WriteRequirement>
}

/**
 * What each row of `entity` a cascading delete would take must hold (#348):
 * that Entity's `Delete` rule for the person deleting. A writer with
 * `cascades` refuses the whole delete as `Forbidden` when any such row does
 * not, and removes nothing. Only rows reached through a relation whose
 * `authorizedBy` is `child` are held to it.
 */
export interface CascadeRequirement {
  readonly entity: string
  readonly requires: WriteRequirement
}

/**
 * What each row of `entity` whose link a delete clears must hold (#467), as an
 * update that unlinks it must: `before` over the rows as they are when the
 * delete is judged, `after` over those it leaves. A writer with `clears`
 * refuses the whole delete as `Forbidden` when any such row does not, and
 * changes nothing. Only links whose `authorizedBy` is `child` are held to it.
 */
export interface ClearRequirement {
  readonly entity: string
  readonly requires: UpdateRequirement
  /**
   * What the row must hold with every link of its the delete clears cleared but
   * that of `relation`: the rule of a field stored with the link, which an
   * update asks of the row it leaves with that field as it was. It is asked over
   * the rows as they are when the delete is judged. Where the delete clears no
   * other link of the row, that is the row as it is, which `requires.before`
   * already asks.
   */
  readonly kept?:
    | ReadonlyArray<{ readonly relation: string; readonly requires: WriteRequirement }>
    | undefined
}

/** A row a delete removed with the row it was asked to delete (`onDelete: 'cascade'`). */
export interface CascadedRow {
  readonly entity: string
  readonly id: string
  /** Each `one` relation it pointed, by key: what the answer re-reads (the counts it moved). */
  readonly links: Readonly<Record<string, Option.Option<EntityRef>>>
}

/**
 * What a writer's `delete` did. `Deleted`: the row is gone, with `cascaded`,
 * the rows declared to go with it (`Relation.one(…, { onDelete: 'cascade' })`)
 * that the principal may see, and `cleared`, those whose link to it was
 * cleared (`onDelete: 'setNull'`), which stay. `unseen` holds those of both that the
 * principal may not see: a live hub is told of them, and the answer never is. `Absent`: no row, so nothing to delete (a
 * retry's case). `Moved`: the row is there at another revision, and stays.
 * `Referenced`: other rows still point at it through `relation` (`Like.post`),
 * declared `onDelete: 'restrict'`, so it stays; which rows is not said.
 */
export type DeleteOutcome = Data.TaggedEnum<{
  Deleted: {
    readonly cascaded: ReadonlyArray<CascadedRow>
    readonly cleared: ReadonlyArray<EntityRef>
    readonly unseen: {
      readonly cascaded: ReadonlyArray<CascadedRow>
      readonly cleared: ReadonlyArray<EntityRef>
    }
  }
  Absent: {}
  Moved: {}
  Referenced: { readonly entity: string; readonly relation: string }
}>
export const DeleteOutcome = Data.taggedEnum<DeleteOutcome>()

/** A `one` relation: what a row links through, and what a delete may act through. */
export type LinkRelation = EntityRelation<string, string, AnyEntity, 'one', boolean>

/**
 * The Entity a writer was handed, or a refusal naming the writer when it was
 * handed none: a wrapper written in JavaScript, or through a cast, may drop it,
 * and a write judged by no Entity would land whatever it holds. It is known by
 * its name and not by reference, on purpose: a module loaded twice declares one
 * Entity as two objects, and the write is judged by the one it is declared on.
 */
export const writtenEntity = (
  context: { readonly entity: AnyEntity; readonly id: string },
  writes: string,
): Effect.Effect<AnyEntity, RemoteServerError> =>
  Entity.is(context.entity) && context.entity.name === writes
    ? Effect.succeed(context.entity)
    : Effect.fail(
        new RemoteServerError({
          message: `${writes} ${context.id}: its writer was not handed the write's Entity (\`entity\`), so nothing says what its fields accept; a wrapping writer passes its context on whole`,
        }),
      )

export interface EntityWriter<P, R = never> {
  readonly entity: string
  /**
   * Whether `update` and `delete` hold the row to their `requires`, and refuse
   * one that does not with `Forbidden`: what is required before in the statement
   * that writes, and what is required after an update by judging the rows it
   * left and undoing it where they do not hold it. A guard hands such a writer
   * the rules it cannot judge over one row, and refuses to wrap a writer without it.
   */
  readonly requires?: 'before-and-after'
  /**
   * Why this writer could not hold a row to a rule it would be handed in
   * `requires`, each a sentence; none where it can. Asked where a server is made,
   * so a rule the writer cannot judge is refused there and not by a write.
   */
  readonly refusesRule?: (rule: {
    readonly name: string
    readonly body: AnyQuery
  }) => ReadonlyArray<string>
  /**
   * Why a rule this writer is handed in `requires`, which reads other rows, may be made false by
   * another write before a write of this kind commits, each a sentence; none where the writer keeps
   * it true until then, as one does that locks the rows the rule read. Such a rule needs nothing of
   * `store`. Without it, `store` alone says which rules hold. A rule is a guard's, or an invariant.
   */
  readonly mayLapse?: (
    rule: AnyQuery,
    write: 'insert' | 'update' | 'delete',
  ) => ReadonlyArray<string>
  /**
   * Whether `update` and `delete` honour `when`. `RemoteServer.write` refuses
   * a write with a precondition over a writer without it, which would write
   * whatever the row held.
   */
  readonly preconditions?: true
  /**
   * Whether `update` adds `increments` to their fields where it writes.
   * `RemoteServer.write` refuses a write with an increment over a writer
   * without it, which would leave the fields where they were.
   */
  readonly increments?: true
  /**
   * Whether `update` computes `assignments` where it writes, over the row it
   * writes. `RemoteServer.write` refuses a write computing a field over a
   * writer without it.
   */
  readonly assignments?: true
  /**
   * The memory table this writer works out the row a write leaves by
   * (`Write.apply`'s), where its own statement computes it: what a wrapping
   * writer (a guard) judges by, so it judges the value the database writes.
   */
  readonly operators?: MemoryOperators | undefined
  /**
   * Whether `update` writes only the row it read, at the revision it read it,
   * whatever the write `expect`s: what a guard does so its rules judge the row
   * written. Concurrent writes then cannot interleave, so an increment of a
   * real number, or any computed assignment, needs no `expect` of its own.
   */
  readonly pins?: true
  /**
   * The field holding the row's revision, which every `update` this writer
   * lands moves on by one (the writer itself, or a database trigger such as
   * `foldkit-remote-drizzle`'s `revisionTrigger`). `update` answers it with
   * what it wrote, and `RemoteServer.write` sends it as the answered row's
   * revision, so a client tells a write that landed right after the row it
   * held from one another change came between.
   */
  readonly revision?: string | undefined
  /**
   * Whether `assignment`, landed without `expect`, gives one result whatever
   * order concurrent writes land in: its operator `op(field, amount)`, with
   * commutativity and associativity tested for the implementations this
   * writer runs. `RemoteServer.write` asks of each computed assignment a
   * write lands without a revision.
   */
  readonly commutes?: (assignment: WriteAssignment) => boolean
  /**
   * The members of `entity` its store keeps as one value (a link's column kept
   * as a field too): of the Entity written, and of each whose links its deletes
   * clear. Writing one writes them all, so a guard asks the rules of every name.
   * A writer that leaves this out stores every member apart: one written by hand
   * over a column with two names must say so, or the rules of the name a write
   * does not use are not asked.
   */
  readonly sharedMembers?: ((entity: string) => SharedMembers) | undefined
  /**
   * Whether `update` and `insert` record each write they land under its
   * `operation`, in the transaction that writes, and answer a retry of it from
   * that record rather than writing again. An increment that expects no
   * revision needs one, and so does a create a client may send again.
   */
  readonly ledger?: true
  /**
   * The invariants `update` and `insert` hold a write of `entity` to: each
   * refuses, with `RemoteInvalid`, a row or a change that would break one,
   * judged over the rows it writes; an insert judges the state invariants
   * alone. Answer the list they read, never one worked out beside it.
   * `RemoteServer.write` refuses a write whose Entity holds an invariant
   * (`Entity.invariants`, compared by reference) that is not in it, so a writer
   * that took its rules from another descriptor is caught where the write is
   * served. It cannot catch a writer written by hand that names an invariant
   * and does not judge it.
   */
  readonly invariants?: (entity: AnyEntity) => ReadonlyArray<Invariant>
  /**
   * Whether `update` and `insert` refuse a row they would leave that breaks
   * the write's own postcondition (`ensures`, a `becomes` enumeration could
   * not decide), with `RemoteInvalid`, judged as they judge the Entity's
   * invariants. `RemoteServer.write` refuses a write with one through a
   * writer without it, which would land a row outside the state.
   */
  readonly postconditions?: true
  /**
   * Whether `delete` removes, in the transaction that deletes the row, every
   * row declared to go with it (`Entity.cascading`), and answers them as
   * `cascaded`; and holds those rows to the `cascading` requirements it is
   * given, judged before anything is removed, refusing the whole delete
   * where one fails. `RemoteServer.write` refuses a delete of an Entity that
   * cascades through a writer without it.
   */
  readonly cascades?: true
  /**
   * Whether `delete` refuses, in the statement that deletes, a row that other
   * rows point at through a relation declared `onDelete: 'restrict'`
   * (`Entity.restricting`), answering `Referenced`. The row's own link to
   * itself goes with it, and refuses nothing. `RemoteServer.write`
   * refuses a delete of an Entity something restricts through a writer
   * without it.
   */
  readonly restricts?: true
  /**
   * Whether `delete` clears, in the transaction that deletes the row, the link
   * of every row pointing at it through a relation declared `onDelete:
   * 'setNull'` (`Entity.clearing`), answers the rows the principal may see as
   * `cleared`, and holds them to the `clearing` requirements it is given,
   * before the clear and over the rows the delete leaves, refusing the whole
   * delete, with nothing changed, where one fails. `RemoteServer.write` refuses a
   * delete of an Entity something clears through a writer without it.
   */
  readonly clears?: true
  /**
   * Whether `insert` and `update` refuse, in the same atomic step or
   * transaction that writes, a link through a relation declared `onDelete`
   * (`restrict`, `cascade` or `setNull`) to a row that is not there, answering
   * `Invalid` with the relation's key as its path: such a relation promises
   * that no row points at a row that is gone. A row that points at itself is there
   * once written, so its insert is not refused. `RemoteServer.write` refuses a
   * write setting one through a writer without it, unless the database's own
   * foreign key holds that link (`foreignKey`).
   */
  readonly checksTargets?: true
  /**
   * Whether the database holds the links of `relation` by a foreign key it
   * enforces, which locks the row pointed at against its deleters at any
   * isolation. What a delete or a link through `relation` needs of `store` is
   * then held by that constraint (`@doeixd/metakit/store`'s `constraint`).
   */
  readonly foreignKey?: (relation: LinkRelation) => boolean
  /**
   * Why this writer cannot land `write`, each a sentence; none when it can.
   * `RemoteServer.write` asks once, where the write is registered, for what
   * only the store knows: a column's type, say, which the Entity does not say.
   */
  readonly refuses?: (write: AnyWrite) => ReadonlyArray<string>
  /**
   * How the store this writer writes to runs concurrent writes
   * (`@doeixd/metakit/store`'s vocabulary). Every writer says: `RemoteServer.write`
   * refuses a writer that names none. A rule that reads other rows (a `when`
   * or an invariant with a path or an exists) holds only where the writers of
   * those rows run one at a time, so it is refused through a store that
   * cannot.
   */
  readonly store: StoreCapabilities
  /**
   * Whether every rule `update`, `insert` and `delete` are handed (`when`,
   * `requires`, invariants, a postcondition, cascading and clearing
   * requirements) is judged inside the statement, or the one batch, that
   * writes, never from a row read before it (an insert's invariants may be
   * judged over its own values, which reads no row). A rule over other rows then
   * holds on a store whose isolation reaches one statement (D1, `isolates:
   * 'statement'`); `RemoteServer.write` refuses one there through a writer
   * without it.
   */
  readonly judgesInStatement?: true
  /**
   * What this writer's own rules need of `store` for `write`, beyond the
   * write's: a guard's rules over other rows. `RemoteServer.write` holds the
   * store to them with the write's own, and refuses the write where it cannot.
   */
  readonly needs?: (write: AnyWrite) => ReadonlyArray<StoreRequirement>
  /**
   * The answer recorded for `operation`, when this writer has a ledger and
   * holds one: what a wrapping writer (a guard) answers a retry with, without
   * deciding again over a row that has moved since. One recorded for another
   * `request` fails.
   */
  readonly recorded?: (context: {
    readonly operation: string
    /**
     * What was asked: the mutation's name, the keys it writes and its input,
     * encoded, as one text. Every retry of `operation` asks the same, so a
     * ledger holding the operation for another request refuses this one.
     */
    readonly request: string
    /** The row the operation writes: one operation may write several rows. */
    readonly id: string
    readonly principal: P
  }) => Effect.Effect<Option.Option<Readonly<Record<string, unknown>>>, RemoteServerError, R>
  readonly update: (context: {
    /**
     * The Entity the write is declared on, itself: what says what each field
     * accepts, however the write sets it. A wrapping writer passes it on.
     */
    readonly entity: AnyEntity
    readonly id: string
    /** The operation's identity across clients, when the client sent one: a ledger's key. */
    readonly operation: Option.Option<string>
    /**
     * What was asked: the mutation's name, the keys it writes and its input,
     * encoded, as one text. Every retry of `operation` asks the same, so a
     * ledger holding the operation for another request refuses this one.
     */
    readonly request: string
    readonly values: Readonly<Record<string, unknown>>
    /**
     * Each field to move, by the amount, encoded: added to the stored value in
     * the statement that writes, never computed from a value read before it.
     */
    readonly increments: Readonly<Record<string, number>>
    /**
     * Each field to compute, as data (`Write.bind`'s): run in the statement
     * that writes, over the row as it is there.
     */
    readonly assignments: Readonly<Record<string, Computation>>
    /** Each `one` relation it points, by the relation's key: the row, or none. */
    readonly links: Readonly<Record<string, Option.Option<EntityRef>>>
    readonly expect: Option.Option<{ readonly field: string; readonly revision: unknown }>
    readonly when: Option.Option<WriteWhen>
    /** What must hold before and after the write; only a writer with `requires` is given one. */
    readonly requires?: UpdateRequirement | undefined
    /**
     * The write's postcondition, judged over the row it leaves as an
     * invariant is; only a writer with `postconditions` is given one.
     */
    readonly ensures?: Invariant | undefined
    readonly principal: P
  }) => Effect.Effect<
    Option.Option<Readonly<Record<string, unknown>>>,
    RemoteServerError | RemoteForbidden | RemoteUnauthenticated | RemoteUnmet | RemoteInvalid,
    R
  >
  /**
   * Inserts the row and answers it. An id already taken fails with
   * `RemoteTaken`, whatever the row there holds and whether its asker may see
   * it, so a create never tells what it may not read; unless the writer's
   * ledger records `operation` as the insert that made it (a retry), answered
   * with the row as it now is.
   */
  readonly insert: (context: {
    /**
     * The Entity the write is declared on, itself: what says what each field
     * accepts, however the write sets it. A wrapping writer passes it on.
     */
    readonly entity: AnyEntity
    readonly id: string
    /** The operation's identity across clients, when the client sent one: a ledger's key. */
    readonly operation: Option.Option<string>
    /**
     * What was asked: the mutation's name, the keys it writes and its input,
     * encoded, as one text. Every retry of `operation` asks the same, so a
     * ledger holding the operation for another request refuses this one.
     */
    readonly request: string
    readonly values: Readonly<Record<string, unknown>>
    readonly links: Readonly<Record<string, Option.Option<EntityRef>>>
    /**
     * The write's postcondition, judged over the row it would make as a
     * state invariant is; only a writer with `postconditions` is given one.
     */
    readonly ensures?: Invariant | undefined
    readonly principal: P
  }) => Effect.Effect<
    Readonly<Record<string, unknown>>,
    RemoteServerError | RemoteForbidden | RemoteUnauthenticated | RemoteInvalid | RemoteTaken,
    R
  >
  /**
   * Deletes the row, while it is still at the revision when one is expected,
   * and, when it `cascades`, the rows declared to go with it, in the same
   * transaction: a `DeleteOutcome`.
   */
  readonly delete: (context: {
    readonly id: string
    readonly expect: Option.Option<{ readonly field: string; readonly revision: unknown }>
    readonly when: Option.Option<WriteWhen>
    /** What the row must hold, judged where it is deleted; only a writer with `requires` is given one. */
    readonly requires?: WriteRequirement | undefined
    /**
     * What the rows a cascade takes must hold, by Entity; only a writer with
     * `cascades` is given them.
     */
    readonly cascading?: ReadonlyArray<CascadeRequirement> | undefined
    /**
     * What each row whose link the delete clears must hold, by Entity: its
     * `Update` rules over the link, before the delete and after it. Only a writer
     * with `clears` is given them.
     */
    readonly clearing?: ReadonlyArray<ClearRequirement> | undefined
    readonly principal: P
  }) => Effect.Effect<
    DeleteOutcome,
    RemoteServerError | RemoteForbidden | RemoteUnauthenticated | RemoteUnmet,
    R
  >
  /**
   * The row as `principal` may see it, under the read rule its Source applies:
   * none when there is no such row, or it is hidden. Given, a write's answer
   * is read back through it, so an answer never shows its writer a row it may
   * not read, and a row the write hid from them answers as deleted.
   */
  readonly read?: (context: {
    readonly id: string
    readonly fields: ReadonlyArray<string>
    /** The members a rule will be judged over: see `EntitySourceContext.judged`. */
    readonly judged?: ReadonlyArray<string> | undefined
    readonly principal: P
  }) => Effect.Effect<Option.Option<EntityRecord>, RemoteServerError, R>
  /** Whether `read` answers `EntityRecord.stored`: see `EntitySource.judges`. */
  readonly judges?: true | undefined
  /**
   * Each of `relations`' links as stored, by ref key (`'Project:p1'`) or
   * `null`; none when there is no such row, whoever asks: a live hub is told by it of
   * the rows a write moved, and no answer is. A writer without it has the links its
   * `read` answers told instead, so one moved under a link its principal may not read
   * reaches no subscriber. A writer with no `read`, and so no rule of who may see the
   * row, has the rows its answer reads back named by it too.
   */
  readonly linked?: (context: {
    readonly id: string
    readonly relations: ReadonlyArray<string>
  }) => Effect.Effect<Option.Option<Readonly<Record<string, unknown>>>, RemoteServerError, R>
}

/** A connection change a mutation made, as the wire carries it. */
export type ConnectionChange = Schema.Schema.Type<typeof ConnectionChangeSchema>

const connectionChange = (
  connection: ConnectionIdentity,
  ref: { readonly entity: string; readonly id: string },
  position: 'prepend' | 'append' | 'remove',
): ConnectionChange => {
  const edge = { entity: ref.entity, id: ref.id, key: entityKey(ref.entity, ref.id) }
  return position === 'remove'
    ? { _tag: 'Remove', connection: connectionIdentity(connection), edge }
    : { _tag: 'Insert', connection: connectionIdentity(connection), position, edge }
}

/** The requested fields the source declares, whoever asks. */
const servedFields = <P, R>(
  source: EntitySource<P, R>,
  requested: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  source.fields === undefined ? requested : requested.filter(field => source.fields!.has(field))

/**
 * The requested fields, in request order, that the source declares and the
 * principal may read, under every name its value has. Never a field the client did
 * not request, even if a permissive `authorize` returns more.
 */
const allowedFields = <P, R>(
  source: EntitySource<P, R>,
  principal: P,
  requested: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  const declared = servedFields(source, requested)
  return declared.length === 0 ? [] : authorizedFields(source, principal, declared)
}

/** The windows of the fields being read; only a field being read carries its window. */
const windowsOf = (
  windows: Readonly<Record<string, QueryWindow>> | undefined,
  fields: ReadonlyArray<string>,
): { readonly windows?: Readonly<Record<string, QueryWindow>> } => {
  if (windows === undefined) return {}
  const kept = Object.fromEntries(
    fields.flatMap(field =>
      Object.hasOwn(windows, field) ? [[field, windows[field]!] as const] : [],
    ),
  )
  return Object.keys(kept).length === 0 ? {} : { windows: kept }
}

export interface MutationOutcome<Output> {
  readonly output: Output
  readonly entities?: ReadonlyArray<NormalizedPatch>
  /** Connection changes the mutation made; the client settles them with its patches. */
  readonly connections?: ReadonlyArray<ConnectionChange>
  /**
   * Entities the mutation deleted. The client knows them absent from then on:
   * they leave every connection and read `NotFound`, with no connection to name.
   */
  readonly deleted?: ReadonlyArray<{ readonly entity: string; readonly id: string }>
}

/**
 * A mutation declared by `Mutation.write`. Its `Refusal` is the one derived from
 * the write's kind, and each refusal `RemoteServer.write` makes is one that kind
 * declares. Left `any`, with its input, so a list of writes of every kind, each
 * refused its own way, maps through it.
 */
type WriteDescriptor = MutationDescriptor<string, any, {}, any> & { readonly write: AnyWrite }

/**
 * A field of the Entity a write writes, told from another's by its owner: a
 * `Mutation.write`'s own `fields` are `any` through the descriptor it extends.
 */
type FieldOf<W extends AnyWrite> = EntityField<
  W['input']['entity']['name'],
  string,
  Schema.Constraint
>

/** A member a query's `discloses` names: a field, or a relation, of any Entity it reads. */
export type Discloses =
  | EntityField<string, string, Schema.Constraint>
  | EntityRelation<string, string, AnyEntity, Cardinality, boolean>

/** A computed member of a write, and the other fields its value is worked out from. */
export interface ComputedFlow {
  readonly field: string
  /** Every member stored where `field` is, itself first: a read of any shows the value. */
  readonly into: ReadonlyArray<string>
  readonly from: ReadonlyArray<string>
}

export interface MutationSource<P, R = never> {
  readonly mutation: string
  /**
   * For a declared write (`RemoteServer.write`), the Entity it writes, the
   * writer it lands through, as it was given one, and the write itself. The
   * server never reads it; a startup check such as `GuardServer.validate` does.
   */
  readonly writes?: {
    readonly entity: string
    readonly writer: unknown
    readonly write: AnyWrite
    /**
     * What it computes from fields its author did not say it `discloses`:
     * `RemoteServer.make` refuses one into a member the server serves from a
     * field it does not.
     */
    readonly undisclosed: ReadonlyArray<ComputedFlow>
  }
  readonly Input: Schema.Codec<unknown, Schema.Json>
  readonly Output: Schema.Codec<unknown, Schema.Json>
  readonly Refusal: Schema.Codec<unknown, Schema.Json>
  readonly run: (context: {
    readonly input: unknown
    readonly principal: P
    /**
     * Who asks, as a row (`RemoteServer.make`'s `viewer`), or none for a
     * visitor: what a declared write's `Expr.viewer` sets (`Entity.sets`).
     */
    readonly viewer: Option.Option<EntityRef>
    /**
     * The client's id for this request, the same on every retry of it. It is
     * unique within that client only: two clients' first requests can share
     * it. Key a record of the write by `operation`, never by this.
     */
    readonly requestId: string
    /**
     * The operation's identity across clients, the same on every retry of it,
     * when the client sent one (Remote's does); none from an older client.
     */
    readonly operation: Option.Option<string>
    /**
     * The write's time, in milliseconds since the epoch: when the reader
     * acted, as the client sent it, if within the server's `clockSkew` of its
     * own clock; otherwise the server's own. What a declared insert's
     * `Expr.now` sets (`Entity.sets`).
     */
    readonly now: number
    /**
     * One row of another Entity as the asker may see it, through the server's
     * own source for it (its read rule, the viewer): none for a row hidden or
     * not there. What a declared write reads a path from the viewer with.
     */
    readonly read: (
      ref: EntityRef,
      fields: ReadonlyArray<string>,
    ) => Effect.Effect<Option.Option<Readonly<Record<string, unknown>>>, RemoteServerError>
    /** The fields of `fields` the server serves of `entity` to anyone; none with no source of it. */
    readonly serves: (entity: string, fields: ReadonlyArray<string>) => ReadonlyArray<string>
    /**
     * The fields of `fields` the asker is shown of every row of `entity` as
     * stored, decided without reading one; none with no source of it. What a
     * declared write may compute from, and name in a refusal.
     */
    readonly shows: (
      entity: string,
      fields: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<string>, RemoteServerError>
    /** For a declared write: the input keys to write, when the client named only some. */
    readonly keys?: ReadonlyArray<string> | undefined
    /**
     * Where a live hub is told of the write: what the server's source of an Entity
     * answers its members from (`EntitySource.through`). None with no hub to tell.
     */
    readonly telling?: Option.Option<(entity: string) => EntitySource<P, R>['through']> | undefined
  }) => Effect.Effect<
    {
      readonly output: unknown
      readonly entities: ReadonlyArray<NormalizedPatch>
      readonly connections: ReadonlyArray<ConnectionChange>
      readonly deleted: ReadonlyArray<{ readonly entity: string; readonly id: string }>
      /**
       * Rows the written row points at, before and after the write, whose
       * derived members it may have changed: the answer reads what the client
       * shows of each, and sends no patch of its own for them.
       */
      readonly pointed?: ReadonlyArray<{ readonly entity: string; readonly id: string }>
      /**
       * What else the write changed, as stored, for a live hub alone: each subscriber
       * reads it again under its own rules. The writer may not see a row of it, so no
       * answer carries it.
       */
      readonly moved?: Moved | undefined
    },
    RemoteServerError | MutationRefused | RemoteForbidden | RemoteUnauthenticated,
    R
  >
}

/** The members a write changed on rows it did not write, and the rows gone with it. */
interface Moved {
  readonly changed: ReadonlyArray<EntityRef & { readonly fields: ReadonlyArray<string> }>
  readonly deleted: ReadonlyArray<EntityRef>
}

export interface QueryPage {
  readonly edges: ReadonlyArray<{
    readonly entity: string
    readonly id: string
    readonly key: string
  }>
  readonly start: Boundary
  readonly end: Boundary
}

export interface QuerySource<P, R = never> {
  readonly query: string
  /** The entity whose rows it lists: a list read live selects rows of no other. */
  readonly entity: string
  readonly Input: Schema.Codec<unknown, Schema.Json>
  readonly run: (context: {
    readonly input: unknown
    readonly window: QueryWindow
    readonly principal: P
    /** As `EntitySourceContext.viewer`: what a body's `Expr.viewer` reads. */
    readonly viewer?: Option.Option<EntityRef> | undefined
    /**
     * What the client reads of each item. A source may use it to answer
     * fields with the page, or ignore it: the handlers fetch what the page
     * leaves out through the entity sources, so one response still carries
     * both either way.
     */
    readonly select?: RelationRequirement | undefined
  }) => Effect.Effect<QueryPage, RemoteServerError, R>
  /** The rule that decides which rows the query lists. See `EntitySource.visible`. */
  readonly visible?: unknown
  /**
   * What its order and filters tell of members no row of the answer need show
   * (`RemoteServer.queryAsks`). `make` refuses one no source serves, and a
   * request by someone who may not read one is `Forbidden` before any row is
   * read. A source that gives none (a `RemoteServer.query` over a query with
   * no body) is not checked.
   */
  readonly asks?: QueryAsks<P> | undefined
  /**
   * The Entities whose rows decide the answer besides the one it lists: those its filters
   * and its order reach, disclosed or not. `serveFetch` keeps no answer where one of them
   * is read under a rule about who asks, nor where this is not said.
   */
  readonly tellsOf?: ReadonlyArray<string> | undefined
  /** How long an answer stays fresh, from the Query's declaration. See `EntitySource.cache`. */
  readonly cache?: CachePolicy | undefined
}

/**
 * A list a subscriber reads live (`liveQuery(Data, …)`), admitted
 * and resolved by `handlers`: what a live source diffs to tell a row that
 * joins, changes or leaves it.
 */
export interface LiveQuery<R = never> {
  /** The connection, as the client keys it: the query's name and input. */
  readonly identity: string
  /** What its read selects of each row, of the entity it lists. */
  readonly select: RelationRequirement
  /** Its window as the subscriber reads it now: the registered query, run as them. */
  readonly edges: Effect.Effect<QueryPage['edges'], RemoteServerError, R>
}

export interface LiveSource<P, R = never> {
  readonly entity: string
  /**
   * Called by `handlers` only with requirements it has admitted: no more
   * distinct ids of one entity than `maxIdsPerEntity` (a live list's `first`
   * counted with them), and no more pages of one relation than a read may
   * ask. A larger subscription is refused with `RemoteLiveRefused` before any
   * live source is asked.
   *
   * A method, not a function property: `queries` carries `R` into the
   * parameter, which would make a source of `R = never` no `LiveSource<any, any>`.
   */
  subscribe(context: {
    readonly requirements: ReadonlyArray<Requirement>
    /** The lists of this entity the subscriber reads live. */
    readonly queries: ReadonlyArray<LiveQuery<R>>
    readonly after: number
    readonly principal: P
    /** As `EntitySourceContext.viewer`, for the re-reads it makes. */
    readonly viewer?: Option.Option<EntityRef> | undefined
  }): Stream.Stream<Schema.Schema.Type<typeof LiveChange>, RemoteServerError, R>
  /**
   * The entity source every value it sends is read through, as
   * `RemoteServer.readAs` reads (`pollLive` sets it). The server never reads
   * it: a startup check such as `GuardServer.validate` does, to accept a live
   * source over the source it has checked.
   */
  readonly reads?: EntitySource<P, R> | undefined
}

export interface ServerDefinition<P, R = never> {
  readonly entities: ReadonlyMap<string, EntitySource<P, R>>
  readonly mutations: ReadonlyMap<string, MutationSource<P, R>>
  readonly queries: ReadonlyMap<string, QuerySource<P, R>>
  readonly live: ReadonlyMap<string, LiveSource<P, R>>
  /** Who asks, as a row: what a declared write's `Expr.viewer` sets. See `make`. */
  readonly viewer?: ((principal: P) => Option.Option<EntityRef>) | undefined
  /** How far from its own clock a client's time may be and still be the write's. See `make`. */
  readonly clockSkew?: Duration.Duration | undefined
}

/** How far from the server's clock a client's time is taken as a write's, unless `make` says. */
const DEFAULT_CLOCK_SKEW = Duration.seconds(60)

/**
 * A write's time: the client's, when it sent one within `clockSkew` of this
 * server's clock, or this server's. A time refused past a bound above zero is
 * reported; at zero every client time is refused by design, so none is.
 */
const writeTime = (
  server: Pick<ServerDefinition<unknown, unknown>, 'clockSkew'>,
  mutation: string,
  sent: Option.Option<number>,
): Effect.Effect<number> =>
  Effect.flatMap(Clock.currentTimeMillis, own =>
    Option.match(sent, {
      onNone: () => Effect.succeed(own),
      onSome: time => {
        const bound = Duration.toMillis(server.clockSkew ?? DEFAULT_CLOCK_SKEW)
        if (bound === 0) return Effect.succeed(own)
        return Math.abs(time - own) <= bound
          ? Effect.succeed(time)
          : Effect.as(Diagnostics.report(clockSkewed({ mutation, sent: time, own, bound })), own)
      },
    }),
  )

/** Whether what `body` lists turns on who asks (`Expr.viewer`). */
const readsViewer = (body: AnyQuery): boolean =>
  Query.dependencies(body).operations.includes('viewer')

/**
 * What a body's `Expr.viewer` and `Expr.now` read on this server: the viewer
 * the request was given, and the server's clock. A body that reads the viewer
 * in a run given none (not through a server) is refused, never read as a
 * visitor's.
 */
export const exprContext = (
  body: AnyQuery,
  viewer: Option.Option<EntityRef> | undefined,
  now: number,
): ExprContext => {
  if (viewer === undefined && readsViewer(body)) {
    throw new Error(
      `[foldkit-remote-server] a query of ${body.entity.name} reads Expr.viewer, but was run outside a server, which gives the viewer`,
    )
  }
  return { viewer: viewer ?? Option.none(), now: Option.some(now) }
}

/** Who asks, as the server's `viewer` says: none for a visitor, or on a server with no viewer. */
const viewerOf = <P, R>(server: ServerDefinition<P, R>, principal: P): Option.Option<EntityRef> =>
  server.viewer === undefined ? Option.none() : server.viewer(principal)

/**
 * Whom an answer is for, as the wire says it (#405): the key of who asks
 * (their `viewer`), `null` for a visitor, and nothing from a server that
 * names no `viewer`, which keeps no keys.
 */
const answeredFor = <P, R>(
  server: ServerDefinition<P, R>,
  principal: P,
): { readonly principal?: string | null } =>
  server.viewer === undefined
    ? {}
    : {
        principal: Option.match(server.viewer(principal), {
          onNone: () => null,
          onSome: viewer => entityKey(viewer.entity, viewer.id),
        }),
      }

/**
 * Refuses a write made for someone other than who asks, before anything of
 * it runs (#405): one made for someone, asked by a visitor, is asked to sign
 * in; any other told who is signed in changed, a visitor's (`null`) asked by
 * someone signed in included. A server that keeps no keys cannot tell, and
 * refuses any write that names one.
 */
const madeFor = <P, R>(
  server: ServerDefinition<P, R>,
  principal: P,
  expected: Option.Option<string | null>,
): Effect.Effect<void, RemotePrincipalChanged | RemoteUnauthenticated> =>
  Option.match(expected, {
    onNone: () => Effect.void,
    onSome: key => {
      const asking = answeredFor(server, principal).principal
      if (asking === key) return Effect.void
      return asking === null
        ? Effect.fail(RemoteServer.unauthenticated())
        : Effect.fail(
            new RemotePrincipalChanged({
              message: 'The write was made for someone other than who is signed in now',
            }),
          )
    },
  })

/**
 * One row as `principal` may see it, through the server's own source for its
 * Entity (`readAs`). None for a row hidden or not there, and where none of
 * `fields` is theirs to read.
 */
const rowAs =
  <P, R>(server: ServerDefinition<P, R>, principal: P) =>
  (
    ref: EntityRef,
    fields: ReadonlyArray<string>,
  ): Effect.Effect<Option.Option<Readonly<Record<string, unknown>>>, RemoteServerError, R> => {
    const source = server.entities.get(ref.entity)
    if (source === undefined) {
      return Effect.fail(new RemoteServerError({ message: `No source serves ${ref.entity}` }))
    }
    return Effect.map(
      readAs(source, { ids: [ref.id], fields, principal, viewer: viewerOf(server, principal) }),
      Option.flatMap(records => Option.fromUndefinedOr(records[0]?.values)),
    )
  }

/** What `server` serves to anyone, and what it shows `principal` of every row, of an Entity by name. */
const servedTo = <P, R>(
  server: ServerDefinition<P, R>,
  principal: P,
  services: Context.Context<R>,
) => ({
  serves: (entity: string, fields: ReadonlyArray<string>): ReadonlyArray<string> => {
    const source = server.entities.get(entity)
    return source === undefined ? [] : servedFields(source, fields)
  },
  shows: (
    entity: string,
    fields: ReadonlyArray<string>,
  ): Effect.Effect<ReadonlyArray<string>, RemoteServerError> => {
    const source = server.entities.get(entity)
    return source === undefined
      ? Effect.succeed([])
      : Effect.provideContext(shownFields(source, principal, fields), services)
  },
})

/** `read` with the services the request already runs with, so its caller needs none. */
const withServices =
  <A extends ReadonlyArray<unknown>, B, E, R>(
    read: (...args: A) => Effect.Effect<B, E, R>,
    services: Context.Context<R>,
  ) =>
  (...args: A): Effect.Effect<B, E> =>
    Effect.provideContext(read(...args), services)

/** A nested selection may not reach further than this many relation levels. */
const DEFAULT_MAX_DEPTH = 8

export interface HandlerOptions<P, R = never> {
  /**
   * A read or live subscription may not name more ids of one entity than
   * this; default 1000. A live subscription over it is refused with
   * `RemoteLiveRefused` before any live source or the hub sees it.
   */
  readonly maxIdsPerEntity?: number | undefined
  /** A nested selection may not reach further than this many relation levels; default 8. */
  readonly maxDepth?: number | undefined
  /** A hub whose `changed`/`deleted` signals reach the subscribers this handler registers. */
  readonly live?: LiveHub<P, R> | undefined
}

/**
 * Each page of a relation read beside another is a source read of its own, and
 * the names come from the client, so how many one relation may have is bounded.
 * A screen shows a list and a page or two of it, not dozens.
 */
const MAX_PAGES_PER_RELATION = 4

/** The relation a request pages more ways than allowed, at any depth; `undefined` when none. */
const checkPagesPerRelation = (
  requirements: ReadonlyArray<RelationRequirement>,
): string | undefined => {
  for (const requirement of requirements) {
    const pages = new Map<string, number>()
    for (const name of requirement.fields) {
      if (!name.includes(RELATION_ALIAS)) continue
      const field = aliasedField(name)
      const count = (pages.get(field) ?? 0) + 1
      if (count > MAX_PAGES_PER_RELATION) return `${requirement.entity}.${field}`
      pages.set(field, count)
    }
    const nested = checkPagesPerRelation(Object.values(requirement.relations ?? {}))
    if (nested !== undefined) return nested
  }
  return undefined
}

/** The entity the requirements name more distinct ids of than `maxIds`; `undefined` when none. */
const checkIdsPerEntity = (
  requirements: ReadonlyArray<Requirement>,
  maxIds: number,
): string | undefined => {
  const ids = new Map<string, Set<string>>()
  for (const requirement of requirements) {
    const seen = ids.get(requirement.entity) ?? new Set<string>()
    seen.add(requirement.id)
    ids.set(requirement.entity, seen)
    if (seen.size > maxIds) return requirement.entity
  }
  return undefined
}

/** Why a live subscription asks more than a read may; `undefined` when it does not. */
const liveRefusal = (
  { requirements, revisions }: Pick<typeof LiveRequirement.Type, 'requirements' | 'revisions'>,
  maxIds: number,
): RemoteLiveRefused | undefined => {
  // A revision names a row the subscription follows, so it cannot outnumber them.
  if ((revisions?.length ?? 0) > requirements.length)
    return new RemoteLiveRefused({
      message: `More revisions than rows in one live subscription (${requirements.length})`,
    })
  const over = checkIdsPerEntity(requirements, maxIds)
  if (over !== undefined) {
    return new RemoteLiveRefused({
      message: `Too many "${over}" ids in one live subscription (at most ${maxIds})`,
    })
  }
  const paged = checkPagesPerRelation(requirements)
  if (paged !== undefined) {
    return new RemoteLiveRefused({
      message: `Too many pages of "${paged}" in one live subscription`,
    })
  }
  return undefined
}

/** A live list admitted: its request, the query that runs it, and its decoded input. */
interface AdmittedQuery<P, R> {
  readonly request: Schema.Schema.Type<typeof QueryRequest>
  readonly select: RelationRequirement
  readonly source: QuerySource<P, R>
  readonly input: unknown
}

/**
 * Admits each live list as a read of it is admitted, and refuses what a list
 * read again every tick may not be: a query the server does not register, an
 * input it does not decode, no `select` (a row is diffed by what it is drawn
 * with) or one of another entity than the query lists, no `first`, or a
 * `first` that, with the ids of its entity the subscription names, passes
 * `maxIds`.
 */
const admitQueries = <P, R>(
  server: ServerDefinition<P, R>,
  queries: ReadonlyArray<Schema.Schema.Type<typeof QueryRequest>>,
  requirements: ReadonlyArray<Requirement>,
  maxIds: number,
): Effect.Effect<ReadonlyArray<AdmittedQuery<P, R>>, RemoteLiveRefused> =>
  Effect.gen(function* () {
    const refused = (message: string) => new RemoteLiveRefused({ message })
    const admitted: Array<AdmittedQuery<P, R>> = []
    const rows = new Map<string, number>()
    for (const request of queries) {
      const source = server.queries.get(request.query)
      if (source === undefined) return yield* refused(`Unknown query "${request.query}" read live`)
      const { select } = request
      if (select === undefined) {
        return yield* refused(`Query "${request.query}" is read live with no select`)
      }
      // Its rows are diffed as rows of the entity the select names, so a select
      // of another would read the list's ids as that entity's.
      if (select.entity !== source.entity) {
        return yield* refused(
          `Query "${request.query}" lists "${source.entity}", but is read live selecting "${select.entity}"`,
        )
      }
      const { first } = request.window
      if (first === undefined) {
        return yield* refused(`Query "${request.query}" is read live with no first`)
      }
      const paged = checkPagesPerRelation([select])
      if (paged !== undefined) {
        return yield* refused(`Too many pages of "${paged}" in one live subscription`)
      }
      const input = yield* Schema.decodeUnknownEffect(source.Input)(request.input).pipe(
        Effect.mapError(() => refused(`Invalid input of query "${request.query}" read live`)),
      )
      rows.set(select.entity, (rows.get(select.entity) ?? 0) + first)
      admitted.push({ request, select, source, input })
    }
    const ids = new Map<string, Set<string>>()
    for (const requirement of requirements) {
      const seen = ids.get(requirement.entity) ?? new Set<string>()
      seen.add(requirement.id)
      ids.set(requirement.entity, seen)
    }
    for (const [entity, listed] of rows) {
      if ((ids.get(entity)?.size ?? 0) + listed > maxIds) {
        return yield* refused(
          `Too many "${entity}" ids in one live subscription (at most ${maxIds}, the rows of its live lists counted)`,
        )
      }
    }
    return admitted
  })

type LiveChangeValue = Schema.Schema.Type<typeof LiveChange>
type Uncursored<T> = T extends unknown ? Omit<T, 'cursor'> : never

interface LiveRef {
  readonly entity: string
  readonly id: string
}

/**
 * The server-side "these fields changed" signal. A hub tracks each live
 * subscriber's requirements (entity, id, fields) and principal; `changed`
 * re-reads the changed fields a subscriber selects through the entity's own
 * source, under that subscriber's principal, and streams what differs from what
 * the subscriber was sent before. It is sent every row it asked for once, as it
 * subscribes, since a row may have changed after the page read it. So one whose own
 * answer is as it was is sent nothing, and cannot tell that something it may not see
 * changed. Subscribers that select none of the changed fields do no work. Cursors
 * continue from the cursor each subscriber resumed at, so the client's duplicate and
 * gap handling is unchanged.
 */
export interface LiveHub<P, R = never> {
  /**
   * `values`, when given, are the row's stored values of `fields` (a declared
   * write's answer): a field of them the source declares `shared` is sent as
   * it is, and only the rest are re-read.
   */
  readonly changed: (
    ref: LiveRef,
    fields: ReadonlyArray<string>,
    values?: Readonly<Record<string, unknown>> | undefined,
  ) => Effect.Effect<void, RemoteServerError, R>
  /**
   * `ref` may be gone: each subscriber's selection of it is read again, and
   * one it is no longer there to is sent a deletion. A row deleted for one
   * writer may only be hidden from them, and still there to others.
   */
  readonly deleted: (ref: LiveRef) => Effect.Effect<void, RemoteServerError, R>
  /**
   * Registers a subscriber for the stream's lifetime; `handlers` calls this,
   * with requirements it has admitted (see `LiveSource.subscribe`). It is sent each
   * row it asked for as its own rules show it, or a deletion of one not there to it,
   * and then what differs from that. A first read that fails fails the stream.
   */
  readonly subscribe: (context: {
    readonly requirements: ReadonlyArray<Requirement>
    readonly after: number
    readonly principal: P
    /** As `EntitySourceContext.viewer`, for the re-reads it makes. */
    readonly viewer?: Option.Option<EntityRef> | undefined
  }) => Stream.Stream<LiveChangeValue, RemoteServerError, R>
  /** How many subscribers are registered now. */
  readonly size: Effect.Effect<number>
}

interface Selected {
  readonly fields: Set<string>
  /** The window each paged field was subscribed with, so a re-read pages the same way. */
  readonly windows: Map<string, QueryWindow>
}

/** The subscribers one source read answers, and the fields each wants of it. */
interface ReadGroup<P> {
  readonly windows: Readonly<Record<string, QueryWindow>>
  /** The alias each field read here is answered under. */
  readonly renames: Readonly<Record<string, string>>
  readonly entries: Array<{ readonly subscriber: Subscriber<P>; readonly fields: string[] }>
}

/**
 * What a subscriber was last sent of one row, and which read said so. Reads are
 * numbered as they start. A read follows each change, so the one that started last has
 * seen every change: what an earlier one answers after it is out of date, and dropped.
 */
interface HeldRow {
  /** The read that last found the row not there to the subscriber; 0 before any. */
  goneAt: number
  /** Whether it was last told of the row as there, or as gone; none before either. */
  there: Option.Option<boolean>
  /** Each value by the name it is sent under. */
  readonly values: Map<string, { readonly value: unknown; readonly at: number }>
}

interface Subscriber<P> {
  /** Per entity:id, the fields (and their windows) this subscriber selects. */
  readonly selected: ReadonlyMap<string, Selected>
  readonly principal: P
  readonly viewer: Option.Option<EntityRef> | undefined
  readonly queue: Queue.Queue<LiveChangeValue>
  /** What it was last sent of each row, by `entity:id`; freed with the subscriber. */
  readonly held: Map<string, HeldRow>
  cursor: number
}

/** A subscriber's viewer as a group key: who, none for a visitor, or no server viewer. */
const viewerKeyOf = (viewer: Option.Option<EntityRef> | undefined): string =>
  viewer === undefined
    ? 'unset'
    : Option.match(viewer, {
        onNone: () => 'visitor',
        onSome: ref => `as ${entityKey(ref.entity, ref.id)}`,
      })

/** One read of a subscriber's: the fields it takes, their windows, and the alias each is sent under. */
interface Wanted {
  readonly windows: Readonly<Record<string, QueryWindow>>
  readonly renames: Readonly<Record<string, string>>
  readonly fields: string[]
}

/**
 * The reads `fields` of a row take for a subscriber that selected `selected` of it. The
 * `fields` are ones it may read: with none of them left there is no read, so a row whose
 * fields it may not read is not told apart from a gone one.
 */
const wantedOf = (
  selected: Selected,
  fields: ReadonlyArray<string>,
  /** Those sent as they were written, which only a page of them still reads. */
  sent: ReadonlySet<string> = new Set(),
): ReadonlyArray<Wanted> => {
  const own = fields.filter(field => selected.fields.has(field) && !sent.has(field))
  return [
    ...(own.length === 0
      ? []
      : [
          {
            windows: Object.fromEntries(
              own.flatMap(field => {
                const window = selected.windows.get(field)
                return window === undefined ? [] : [[field, window] as const]
              }),
            ),
            renames: {},
            fields: own,
          },
        ]),
    // A page read under an alias changes when the relation it reads does, and
    // is re-read on its own, with its window, so the whole list can be too.
    ...[...selected.fields].flatMap(alias => {
      const window = selected.windows.get(alias)
      const field = aliasedField(alias)
      return field === alias || window === undefined || !fields.includes(field)
        ? []
        : [{ windows: { [field]: window }, renames: { [field]: alias }, fields: [field] }]
    }),
  ]
}
const readKey = ({ windows, renames }: Wanted): string =>
  `${stableStringify(windows)}\u0000${stableStringify(renames)}`

/** What `record` answers of `wanted`, by the names it is sent under. */
const sentUnder = (
  record: EntityRecord,
  wanted: ReadonlyArray<string>,
  renames: Readonly<Record<string, string>>,
): Record<string, unknown> => {
  const values: Record<string, unknown> = Object.create(null)
  for (const field of wanted) {
    if (Object.hasOwn(record.values, field)) values[renamed(renames, field)] = record.values[field]
  }
  return values
}

/** What `requirements` select of each row, by `entity:id`: those of one row together. */
const selectedOf = (
  requirements: ReadonlyArray<Requirement>,
): ReadonlyMap<string, Selected & { readonly ref: LiveRef }> => {
  const selected = new Map<string, Selected & { readonly ref: LiveRef }>()
  for (const { entity, id, fields, windows = {} } of requirements) {
    const key = entityKey(entity, id)
    const entry = selected.get(key) ?? {
      ref: { entity, id },
      fields: new Set<string>(),
      windows: new Map<string, QueryWindow>(),
    }
    for (const field of fields) entry.fields.add(field)
    for (const [field, window] of Object.entries(windows)) entry.windows.set(field, window)
    selected.set(key, entry)
  }
  return selected
}

/**
 * The rows of `source` that `requirements` ask for, by id, as a live stream sends
 * them: each field and page read as `readAs` reads it, a page under the name it was
 * asked by. None for a row that is not there to the principal; one the principal may
 * read no asked field of is left out, so it is not told apart from a gone one. Rows
 * whose pages have the same windows are read together.
 */
const readAsked = <P, R>(
  source: EntitySource<P, R>,
  {
    requirements,
    principal,
    viewer,
  }: {
    readonly requirements: ReadonlyArray<Requirement>
    readonly principal: P
    readonly viewer?: Option.Option<EntityRef> | undefined
  },
): Effect.Effect<
  ReadonlyMap<string, Option.Option<Pick<EntityRecord, 'values' | 'revision'>>>,
  RemoteServerError,
  R
> =>
  Effect.gen(function* () {
    const groups = new Map<
      string,
      { readonly wanted: Wanted; readonly rows: Map<string, ReadonlyArray<string>> }
    >()
    for (const selected of selectedOf(requirements).values()) {
      if (selected.ref.entity !== source.entity) continue
      const fields = [...new Set([...selected.fields].map(aliasedField))]
      for (const wanted of wantedOf(selected, allowedFields(source, principal, fields))) {
        const key = readKey(wanted)
        const group = groups.get(key) ?? { wanted, rows: new Map() }
        groups.set(key, group)
        group.rows.set(selected.ref.id, wanted.fields)
      }
    }
    const read = new Map<string, Option.Option<Pick<EntityRecord, 'values' | 'revision'>>>()
    for (const { wanted, rows } of groups.values()) {
      const { windows, renames } = wanted
      const records = yield* readAs(source, {
        ids: [...rows.keys()],
        fields: [...new Set([...rows.values()].flat())],
        principal,
        viewer,
        windows,
      })
      const found = new Map(
        Option.getOrElse(records, () => []).map(record => [record.id, record] as const),
      )
      for (const [id, fields] of rows) {
        const record = Option.fromUndefinedOr(found.get(id))
        // Gone at one of its reads is gone.
        read.set(
          id,
          Option.flatMap(read.get(id) ?? Option.some({ values: {} }), before =>
            Option.map(record, ({ values, revision }) => ({
              ...(revision === undefined ? {} : { revision }),
              values: { ...before.values, ...sentUnder({ id, values }, fields, renames) },
            })),
          ),
        )
      }
    }
    return read
  })

const heldRow = (held: Map<string, HeldRow>, key: string): HeldRow => {
  const row = held.get(key) ?? { goneAt: 0, there: Option.none(), values: new Map() }
  held.set(key, row)
  return row
}

/** Those of the `values` read `at` that `row` does not hold, which it holds from now on. */
const unheld = (
  row: HeldRow,
  values: Readonly<Record<string, unknown>>,
  at: number,
): Record<string, unknown> => {
  const differing: Record<string, unknown> = Object.create(null)
  if (at <= row.goneAt) return differing
  row.there = Option.some(true)
  for (const [field, value] of Object.entries(values)) {
    const before = row.values.get(field)
    if (before !== undefined && before.at > at) continue
    // By what it holds: a read makes a new list of refs, or a date, every time.
    if (before === undefined || !Equal.equals(before.value, value)) differing[field] = value
    row.values.set(field, { value, at })
  }
  return differing
}

/** Whether a read `at` that found the row not there is news to its subscriber. */
const goes = (row: HeldRow, at: number): boolean => {
  if (at <= row.goneAt || [...row.values.values()].some(held => held.at > at)) return false
  row.goneAt = at
  row.values.clear()
  const news = !Option.contains(row.there, false)
  row.there = Option.some(false)
  return news
}

const liveHub = <P, R>(
  entities: ReadonlyArray<EntitySource<P, R>>,
  options: {
    /**
     * Who a principal is, for sharing re-reads: subscribers whose principals
     * have one key share one read, under the first one's principal. Default:
     * the principal itself, so only the same value shares. A source with
     * members answered per viewer (`perViewer`, a `Derived.exists`) is read
     * once per viewer within a key, so a key coarser than who asks (a role)
     * never sends one reader's value of such a member to another.
     */
    readonly key?: ((principal: P) => unknown) | undefined
  } = {},
): Effect.Effect<LiveHub<P, R>> =>
  Effect.sync(() => {
    const keyOf = options.key ?? ((principal: P): unknown => principal)
    const sources = new Map(entities.map(source => [source.entity, source]))
    const subscribers = new Set<Subscriber<P>>()
    let reads = 0
    const emit = (subscriber: Subscriber<P>, change: Uncursored<LiveChangeValue>) => {
      subscriber.cursor += 1
      return Queue.offer(subscriber.queue, {
        ...change,
        cursor: subscriber.cursor,
      } as LiveChangeValue)
    }

    /** Sends a subscriber what a read `at` found of a row, where that is news to it. */
    const tell = (
      subscriber: Subscriber<P>,
      { ref, at }: { readonly ref: LiveRef; readonly at: number },
      found: Option.Option<Pick<EntityRecord, 'values' | 'revision'>>,
    ) => {
      const row = heldRow(subscriber.held, entityKey(ref.entity, ref.id))
      return Option.match(found, {
        // Deleted, or no longer there to this principal: either way, gone.
        onNone: () =>
          goes(row, at)
            ? emit(subscriber, { _tag: 'EntityDeleted', entity: ref.entity, id: ref.id })
            : Effect.void,
        onSome: ({ values: read, revision }) => {
          const values = unheld(row, read, at)
          const changed = Object.keys(values)
          return changed.length === 0
            ? Effect.void
            : emit(subscriber, {
                _tag: 'EntityPatched',
                entity: ref.entity,
                id: ref.id,
                values,
                changed,
                ...(revision === undefined ? {} : { revision }),
              })
        },
      })
    }

    /**
     * Re-reads row `ref` for each subscriber that selects it, of `which` of
     * its fields (none: every field it selects), and sends what it now sees that
     * it did not: a patch, or, where the row is no longer there to it, a deletion.
     * One group's failed read fails the call after the others are sent.
     */
    const refresh = (
      ref: LiveRef,
      which: Option.Option<ReadonlyArray<string>>,
      values: Readonly<Record<string, unknown>> | undefined,
    ): Effect.Effect<void, RemoteServerError, R> =>
      Effect.gen(function* () {
        const key = entityKey(ref.entity, ref.id)
        const read = { ref, at: (reads += 1) }
        const source = sources.get(ref.entity)
        if (source === undefined) {
          // Nothing to ask: a deletion reaches every subscriber as it is.
          if (Option.isSome(which)) return
          for (const subscriber of subscribers) {
            if (subscriber.selected.has(key))
              yield* emit(subscriber, { _tag: 'EntityDeleted', entity: ref.entity, id: ref.id })
          }
          return
        }
        // A shared field's written value is every subscriber's alike: it needs no read.
        const given = (field: string) =>
          values !== undefined &&
          source.shared !== undefined &&
          source.shared.has(field) &&
          Object.hasOwn(values, field)
        const perViewer = (source.perViewer ?? []).length > 0
        // One source read per principal key and window signature:
        // subscribers sharing both share the read, and a paged field is
        // re-read with the window the subscriber selected it with.
        const groups = new Map<
          unknown,
          { readonly principal: P; readonly byWindows: Map<string, ReadGroup<P>> }
        >()
        for (const subscriber of subscribers) {
          const selected = subscriber.selected.get(key)
          if (selected === undefined) continue
          const fields = Option.getOrElse(which, () => [
            ...new Set([...selected.fields].map(aliasedField)),
          ])
          const principalKey = keyOf(subscriber.principal)
          const viewerKey = perViewer ? viewerKeyOf(subscriber.viewer) : ''
          const sharing = groups.get(principalKey) ?? {
            principal: subscriber.principal,
            byWindows: new Map<string, ReadGroup<P>>(),
          }
          groups.set(principalKey, sharing)
          const { byWindows } = sharing
          const allowed = allowedFields(source, subscriber.principal, fields)
          // A paged field is read with its subscriber's window, so it is never sent as written.
          const sent = allowed.filter(
            field => selected.fields.has(field) && given(field) && !selected.windows.has(field),
          )
          if (sent.length > 0) {
            yield* tell(
              subscriber,
              read,
              Option.some({
                values: Object.fromEntries(sent.map(field => [field, values![field]])),
              }),
            )
          }
          for (const wanted of wantedOf(selected, allowed, new Set(sent))) {
            const groupKey = `${readKey(wanted)}\u0000${viewerKey}`
            const group = byWindows.get(groupKey) ?? { ...wanted, entries: [] }
            byWindows.set(groupKey, group)
            group.entries.push({ subscriber, fields: wanted.fields })
          }
        }
        const answer = (
          principal: P,
          { windows, renames, entries: group }: ReadGroup<P>,
        ): Effect.Effect<void, RemoteServerError, R> =>
          Effect.gen(function* () {
            const requested = [...new Set(group.flatMap(entry => entry.fields))]
            // The group shares a principal key and, where a member is per viewer, a viewer.
            const viewer = group[0]?.subscriber.viewer
            const records = yield* readAs(source, {
              ids: [ref.id],
              fields: requested,
              principal,
              viewer,
              windows,
            })
            if (Option.isNone(records)) return
            const record = Option.fromUndefinedOr(
              records.value.find(candidate => candidate.id === ref.id),
            )
            for (const { subscriber, fields: wanted } of group) {
              yield* tell(
                subscriber,
                read,
                Option.map(record, record => ({
                  ...record,
                  values: sentUnder(record, wanted, renames),
                })),
              )
            }
          })
        const failures: Array<RemoteServerError> = []
        for (const { principal, byWindows } of groups.values()) {
          for (const group of byWindows.values()) {
            yield* answer(principal, group).pipe(
              Effect.catch(error => Effect.sync(() => void failures.push(error))),
            )
          }
        }
        if (failures.length > 0) return yield* Effect.fail(failures[0]!)
      })

    /**
     * Sends `subscriber` each row it selected as it is there to it. The page read them
     * before the stream opened, and nothing else tells it of a change between the two.
     * Every row is sent, or its deletion, so what is sent says nothing of what changed.
     */
    const open = (subscriber: Subscriber<P>, requirements: ReadonlyArray<Requirement>) =>
      Effect.gen(function* () {
        const at = (reads += 1)
        for (const entity of new Set(requirements.map(requirement => requirement.entity))) {
          const source = sources.get(entity)
          if (source === undefined) continue
          const { principal, viewer } = subscriber
          const read = yield* readAsked(source, { requirements, principal, viewer })
          for (const [id, found] of read)
            yield* tell(subscriber, { ref: { entity, id }, at }, found)
        }
      })

    return {
      subscribe: ({ requirements, after, principal, viewer }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscriber: Subscriber<P> = {
              selected: selectedOf(requirements),
              principal,
              viewer,
              queue: yield* Queue.unbounded<LiveChangeValue>(),
              held: new Map(),
              cursor: after,
            }
            // Registered before its rows are read: a change meanwhile is sent, and not missed.
            yield* Effect.acquireRelease(
              Effect.sync(() => void subscribers.add(subscriber)),
              () => Effect.sync(() => void subscribers.delete(subscriber)),
            )
            return Stream.fromEffectDrain(open(subscriber, requirements)).pipe(
              Stream.concat(Stream.fromQueue(subscriber.queue)),
            )
          }),
        ),

      changed: (ref, fields, values) => refresh(ref, Option.some(fields), values),
      // Gone for one writer may be hidden from them alone: each subscriber is asked again.
      deleted: ref => refresh(ref, Option.none(), undefined),

      size: Effect.sync(() => subscribers.size),
    }
  })

const protocolMismatch = (received: number): RemoteProtocolError | undefined =>
  received === REMOTE_PROTOCOL_VERSION
    ? undefined
    : new RemoteProtocolError({
        message: `Remote protocol version ${received} is not ${REMOTE_PROTOCOL_VERSION}`,
        expected: REMOTE_PROTOCOL_VERSION,
        received,
      })

interface EntityGroup {
  /** The fields each id was asked for: the union is read, and one id is settled only for its own. */
  readonly ids: Map<string, Set<string>>
  /** The union of the requests' fields, windows, and relations. */
  slice: RelationRequirement
  /** The alias each field read here is answered under; see `RELATION_ALIAS`. */
  readonly renames: Readonly<Record<string, string>>
}

/** A request, or the part of one that reads a relation under an alias. */
type Part = Requirement & { readonly renames?: Readonly<Record<string, string>> }

/**
 * The name a field is answered under. A requested field is client input, so
 * `constructor` must find no rename rather than `Object.prototype`'s.
 */
const renamed = (renames: Readonly<Record<string, string>>, field: string): string =>
  Object.hasOwn(renames, field) ? renames[field]! : field

const pickNames = <T>(
  record: Readonly<Record<string, T>> | undefined,
  names: ReadonlyArray<string>,
): Readonly<Record<string, T>> | undefined => {
  if (record === undefined) return undefined
  const picked = names.flatMap(name =>
    Object.hasOwn(record, name) ? [[name, record[name]!] as const] : [],
  )
  return picked.length === 0 ? undefined : Object.fromEntries(picked)
}

/**
 * A request's aliased fields, each as a read of its own. `comments@first=10` is
 * the `comments` relation read with the alias's window, so a source sees the
 * field it knows and one window for it, while the whole list rides beside it in
 * another read. The answer goes back under the alias, which is also the key of
 * the relation followed from it.
 */
const splitAliases = (request: Requirement): ReadonlyArray<Part> => {
  const aliases = request.fields.filter(field => field.includes(RELATION_ALIAS))
  if (aliases.length === 0) return [request]
  const plain = request.fields.filter(field => !field.includes(RELATION_ALIAS))
  interface Building {
    fields: string[]
    windows: Record<string, QueryWindow>
    relations: Record<string, RelationRequirement>
    renames: Record<string, string>
  }
  // Keyed by requested field names, so a `__proto__` names an entry, not the prototype.
  const keyed = <T>(entries?: Readonly<Record<string, T>>): Record<string, T> =>
    Object.assign(Object.create(null) as Record<string, T>, entries)
  const first: Building = {
    fields: [...plain],
    windows: keyed(pickNames(request.windows, plain)),
    relations: keyed(pickNames(request.relations, plain)),
    renames: keyed(),
  }
  const building: Building[] = [first]
  for (const alias of aliases) {
    const window = request.windows?.[alias]
    // An alias is a page: one that names no window asks for nothing.
    if (window === undefined) continue
    const field = aliasedField(alias)
    // It rides in a read that does not already read its relation, so a request
    // costs one read unless the list and a page of it are both wanted.
    let part = building.find(candidate => !candidate.fields.includes(field))
    if (part === undefined) {
      part = { fields: [], windows: keyed(), relations: keyed(), renames: keyed() }
      building.push(part)
    }
    part.fields.push(field)
    part.windows[field] = window
    part.renames[field] = alias
    const relation = request.relations?.[alias]
    if (relation !== undefined) part.relations[alias] = relation
  }
  return building
    .filter(part => part.fields.length > 0)
    .map(part => ({
      entity: request.entity,
      id: request.id,
      fields: part.fields,
      ...(Object.keys(part.windows).length === 0 ? {} : { windows: part.windows }),
      ...(Object.keys(part.relations).length === 0 ? {} : { relations: part.relations }),
      ...(Object.keys(part.renames).length === 0 ? {} : { renames: part.renames }),
    }))
}

/**
 * One level's requests grouped per entity and window signature: ids and
 * slices unioned. Requests that page a relation differently are separate
 * groups, so one window never answers for another id.
 */
const groupByEntity = (requests: ReadonlyArray<Requirement>): EntityGroup[] => {
  const grouped = new Map<string, EntityGroup>()
  for (const request of requests.flatMap(splitAliases)) {
    const renames = request.renames ?? {}
    const groupKey = `${request.entity}\u0000${stableStringify(request.windows ?? null)}\u0000${stableStringify(renames)}`
    const group = grouped.get(groupKey)
    if (group === undefined) {
      grouped.set(groupKey, {
        ids: new Map([[request.id, new Set(request.fields)]]),
        slice: Requirement.mergeRelation({ entity: request.entity, fields: [] }, request),
        renames,
      })
    } else {
      const asked = group.ids.get(request.id) ?? new Set<string>()
      for (const field of request.fields) asked.add(field)
      group.ids.set(request.id, asked)
      group.slice = Requirement.mergeRelation(group.slice, request)
    }
  }
  return [...grouped.values()]
}

/**
 * A descriptor's name and, when it declares them, its readable members: an
 * Entity's `members` (its fields, relations and derived members), or a plain
 * descriptor's `fields`.
 */
interface EntityName {
  readonly name: string
  readonly fields?: Readonly<Record<string, unknown>> | undefined
  readonly members?: Readonly<Record<string, EntityMember>> | undefined
}

/** The Entities a declared member tells of: not known of a supplied one. */
const toldBy = (member: EntityMember): Option.Option<ReadonlyArray<string>> =>
  Match.valueTags(member, {
    Field: ({ schema }) => {
      const link = relationShape(schema)
      return Option.some(link === undefined ? [] : [link.entity])
    },
    Relation: ({ target }) => Option.some([target().name]),
    Derived: ({ derives }) =>
      Derivation.$match(derives, {
        Supplied: () => Option.none(),
        Count: ({ relation }) => Option.some([relation.owner.name]),
        Exists: ({ relation }) => Option.some([relation.owner.name]),
      }),
  })

/** `EntitySource.tellsOf` of a source of `entity`, which answers some members `through` others. */
const tellsOf = (
  { members = {} }: Pick<EntityName, 'members'>,
  through: ReadonlyMap<string, ReadonlyArray<MemberRef>> = new Map(),
): ReadonlyMap<string, ReadonlyArray<string>> =>
  new Map(
    Object.entries(members).flatMap(([key, member]) => {
      const said = Option.map(Option.fromUndefinedOr(through.get(key)), from =>
        from.map(({ entity }) => entity),
      )
      const told = [...Option.toArray(toldBy(member)), ...Option.toArray(said)]
      return told.length === 0 ? [] : [[key, [...new Set(told.flat())]] as const]
    }),
  )

/**
 * The Entities a query reads besides the one it lists (`QuerySource.tellsOf`): what its body
 * reaches and what `said` adds. None known with neither, nor of a body that reads the viewer,
 * whose answer is each reader's own.
 */
const entitiesRead = (
  body: AnyQuery | undefined,
  said: ReadonlyArray<{ readonly name: string }> | undefined,
): Option.Option<ReadonlyArray<string>> => {
  if (body === undefined ? said === undefined : readsViewer(body)) return Option.none()
  const reached = body === undefined ? [] : Query.reached(body)
  return Option.some([...new Set([...reached, ...(said ?? [])].map(({ name }) => name))])
}

/** One entity's rows in their wire shape: a relation is its ref key, `'User:u1'`. */
export type MemoryRows = Readonly<
  Record<string, ReadonlyArray<Readonly<Record<string, unknown>> & { readonly id: string }>>
>

/**
 * The rows a memory backend holds, which its mutations write through. A
 * change is what the next read sees; nothing is pushed to a client.
 */
export interface MemoryStore {
  /** The rows of one entity, in insertion order. */
  readonly rows: (entity: string) => ReadonlyArray<Readonly<Record<string, unknown>>>
  /** Writes these values onto a row, creating it if it is new. */
  readonly write: (entity: string, id: string, values: Readonly<Record<string, unknown>>) => void
  readonly remove: (entity: string, id: string) => void
}

/**
 * A memory backend made without a `principal`: its rows and the server over
 * them, answered as whoever its caller names per request (`serveFetch`,
 * `RemoteServer.handlers(served.server, principal)`).
 */
export interface MemoryServed<P> extends MemoryStore {
  /**
   * The rows' server, for serving them over a real transport, or as any
   * principal: `RemoteRpc.toLayer(RemoteServer.handlers(backend.server, principal))`.
   */
  readonly server: ServerDefinition<P>
}

export interface MemoryBackend<P = undefined> extends MemoryServed<P> {
  /**
   * A `RemoteClient` answering from the rows as the configured `principal`.
   * Provide it where the real one would go.
   */
  readonly layer: Layer.Layer<RemoteClient>
}

/** What `RemoteServer.memory` is made from. See `memory`. */
export type MemoryConfig<P> = {
  readonly domain: Pick<RemoteDescriptor, 'registry'>
  readonly rows: MemoryRows
  /**
   * How the bodies' primitive operators are run: every query body is checked
   * against it where the server is built, and one calling an operator it lacks
   * is refused there. `Operators.kernel` when not given.
   */
  readonly operators?: MemoryOperators | undefined
  /**
   * Sources for entities the domain does not declare, which no row backs (a
   * `Me` row answered from the principal, `GuardServer.me`), served beside
   * the rows. One for a declared entity is refused: the rows serve it.
   */
  readonly entities?: ReadonlyArray<EntitySource<P>>
  /** Sources for queries, beside the domain's: one named as a declared query answers it instead of its body. */
  readonly queries?: ReadonlyArray<QuerySource<P>>
  readonly mutations?: (store: MemoryStore) => ReadonlyArray<MutationSource<P>>
  /** Per entity name, the fields a principal may read, as `RemoteServer.entity` takes it. */
  readonly authorize?: Readonly<Record<string, NonNullable<EntitySource<P>['authorize']>>>
  /** Per entity name, what a principal sees of each record, as `RemoteServer.entity` takes it. */
  readonly filter?: Readonly<Record<string, NonNullable<EntitySource<P>['filter']>>>
  /** Per entity name, the fields every principal reads alike: see `EntitySource.shared`. */
  readonly shared?: Readonly<Record<string, ReadonlyArray<string>>>
  /**
   * Which stored rows a principal may read, decided once per read. A row it
   * may not read is absent from a read by id and from every query, and a ref
   * to one is dropped from a relation (a `one` ref reads as `null`). So is a ref
   * to a row that points back here by a link they may not read, or that only rows
   * they may not read join to this one. A `Derived.exists`, and a `Derived.count` over
   * rows or a link not everyone may read, is worked out from the rows held, whatever
   * value a row gives for it. `row` looks another stored row up, for a decision that
   * follows a relation.
   */
  readonly readable?: (
    principal: P,
    row: (entity: string, id: string) => Option.Option<Readonly<Record<string, unknown>>>,
  ) => Effect.Effect<MemoryReadable, RemoteServerError>
  /** Who the `layer` answers as. Without it there is no `layer`, unless `P` admits `undefined`. */
  readonly principal?: P
  /** Who asks, as a row: what a declared write's `Expr.viewer` sets. See `make`. */
  readonly viewer?: ((principal: P) => Option.Option<EntityRef>) | undefined
}

/** What a backend needs to give a `layer`: a principal to answer as, or one `undefined` can be. */
export type MemoryAnswering<P> = undefined extends P ? unknown : { readonly principal: P }

/**
 * Whether a stored row of `entity` may be read, given its whole stored values, and
 * each of `members` of it where some are named: a list of the rows pointing here by
 * a link says what the link holds.
 */
export interface MemoryReadable {
  (entity: string, row: Readonly<Record<string, unknown>>, members?: ReadonlyArray<string>): boolean
  /**
   * Whether every row of `entity` may be read, and each of `members` of it, known
   * without asking of each: a link shown as none is then none. Not said, it may be
   * a hidden row's.
   */
  readonly everyRowOf?: ((entity: string, members?: ReadonlyArray<string>) => boolean) | undefined
}

/** Where a cursor falls among ordered items: before `index`, or at it when `exact`. */
interface Position {
  readonly index: number
  readonly exact: boolean
}

/**
 * One page of ordered items for a window, as a real server pages them. A
 * cursor is an item's id: a forward page starts at the `after` it was asked
 * for and ends at its last item while more follow, a backward page the
 * mirror, so a page fetched from another's end cursor joins it.
 *
 * `locate` places a cursor that is not among the items, as a keyset does: a
 * row that stopped matching still has a place in the order. Without it, such
 * a cursor is an error. A page of no items has no id of its own to end at, so
 * with more beyond it and no cursor to repeat, its boundary is `Unknown`.
 */
const pageOf = <Item>(
  items: ReadonlyArray<Item>,
  window: QueryWindow,
  idOf: (item: Item) => string,
  locate?: (cursor: string) => Position,
): { readonly items: ReadonlyArray<Item>; readonly start: Boundary; readonly end: Boundary } => {
  if (
    (window.after !== undefined && window.before !== undefined) ||
    (window.first !== undefined && window.last !== undefined)
  ) {
    throw new Error('A query window cannot combine after with before, or first with last')
  }
  const position = (cursor: string): Position => {
    const index = items.findIndex(item => idOf(item) === cursor)
    if (index >= 0) return { index, exact: true }
    if (locate !== undefined) return locate(cursor)
    throw new Error(`Cursor "${cursor}" names nothing in these results`)
  }
  const cursor = (id: string): Boundary => ({ _tag: 'Cursor', cursor: id })
  const terminal: Boundary = { _tag: 'Terminal' }
  const unknown: Boundary = { _tag: 'Unknown' }
  if (window.last !== undefined || window.before !== undefined) {
    const to = window.before === undefined ? items.length : position(window.before).index
    const from = window.last === undefined ? 0 : Math.max(0, to - window.last)
    const page = items.slice(from, to)
    const start =
      from === 0
        ? terminal
        : page.length > 0
          ? cursor(idOf(page[0]!))
          : window.before === undefined
            ? unknown
            : cursor(window.before)
    return {
      items: page,
      start,
      end: window.before === undefined ? terminal : cursor(window.before),
    }
  }
  const at = window.after === undefined ? undefined : position(window.after)
  const from = at === undefined ? 0 : at.exact ? at.index + 1 : at.index
  const to = window.first === undefined ? items.length : Math.min(items.length, from + window.first)
  const page = items.slice(from, to)
  const end =
    to >= items.length
      ? terminal
      : page.length > 0
        ? cursor(idOf(page.at(-1)!))
        : window.after === undefined
          ? unknown
          : cursor(window.after)
  return { items: page, start: window.after === undefined ? terminal : cursor(window.after), end }
}

/**
 * A backend held in memory: the rows you give it, served through the same
 * handlers a real server uses. For a first run, a test, a story or a demo, with
 * no database and no network.
 *
 * Reads go through `handlers`, so field filtering and nested relations behave
 * as they do in production. A query declared with `Query.define` is answered
 * by running its body over the rows with the reference interpreter, the one
 * every interpreter is held to by the conformance suite. A query with no body
 * has nothing to run and is refused when the backend is made, unless `queries`
 * supplies a source for it. Mutations are yours to give: each one writes
 * through the store it is handed, and the next read sees the change.
 *
 * Every field of every row is readable unless `authorize` names the entity:
 * then its function decides, per principal, as `RemoteServer.entity`'s does.
 * `entities` adds Sources for entities no row backs, which the domain must not
 * declare. The `layer` answers as `principal`, and is absent without one
 * (unless `P` admits `undefined`); `server` answers as any. It does not push
 * live changes. It is not a server to deploy.
 */
function memory<P = undefined>(config: MemoryConfig<P> & MemoryAnswering<P>): MemoryBackend<P>
function memory<P = undefined>(config: MemoryConfig<P>): MemoryServed<P>
function memory<P = undefined>(config: MemoryConfig<P>): MemoryBackend<P> {
  const operators = config.operators ?? Operators.kernel
  // A body this table cannot run would fail on its first read: refuse it here.
  for (const query of config.domain.registry.queries.values()) {
    if (query.body !== undefined) assertSupported(query.body, operators)
  }
  const declared = config.domain.registry.entities
  const extra = new Set<string>()
  for (const source of config.entities ?? []) {
    if (declared.has(source.entity))
      throw new Error(
        `RemoteServer.memory: "${source.entity}" is a declared entity, which the rows serve; give its rows, or leave it out of the domain and keep its source`,
      )
    if (extra.has(source.entity))
      throw new Error(`RemoteServer.memory: two sources in \`entities\` serve "${source.entity}"`)
    extra.add(source.entity)
  }
  const authorize = config.authorize ?? {}
  const filter = config.filter ?? {}
  const shared = config.shared ?? {}
  for (const [option, given] of [
    ['authorize', authorize],
    ['filter', filter],
    ['shared', shared],
  ] as const) {
    const unknown = Object.keys(given).filter(name => !config.domain.registry.entities.has(name))
    if (unknown.length > 0) {
      throw new Error(
        `RemoteServer.memory: \`${option}\` names ${unknown.map(name => `"${name}"`).join(', ')}, which the domain does not declare`,
      )
    }
  }
  for (const [name, fields] of Object.entries(shared)) {
    const entity: EntityName = config.domain.registry.entities.get(name)!
    const declared = entity.members ?? entity.fields
    const unserved = fields.filter(
      field => declared !== undefined && !Object.hasOwn(declared, field),
    )
    if (unserved.length > 0) {
      throw new Error(
        `RemoteServer.memory: ${name}'s shared fields name no member: ${unserved.join(', ')}`,
      )
    }
  }
  const everyRow: MemoryReadable = () => true
  const readableFor = (principal: P) =>
    config.readable === undefined
      ? Effect.succeed(everyRow)
      : config.readable(principal, (entity, id) => Option.fromUndefinedOr(table(entity).get(id)))
  const tables = new Map<string, Map<string, Record<string, unknown>>>()
  const table = (entity: string) => {
    const existing = tables.get(entity)
    if (existing !== undefined) return existing
    const created = new Map<string, Record<string, unknown>>()
    tables.set(entity, created)
    return created
  }
  for (const [entity, rows] of Object.entries(config.rows)) {
    // Keyed by the id as the wire carries it, a string, whatever JSON gave.
    for (const row of rows) table(entity).set(String(row.id), { ...row })
  }
  const store: MemoryStore = {
    rows: entity => [...table(entity).values()],
    write: (entity, id, values) => {
      const row = { ...table(entity).get(id), id, ...values }
      // A write may give the row another id, and it is kept under the one it has.
      if (String(row.id) !== id) table(entity).delete(id)
      table(entity).set(String(row.id), row)
    },
    remove: (entity, id) => {
      table(entity).delete(id)
    },
  }

  // A relation page is the refs in a window of the stored list. Its cursor is a
  // ref's key and no bare id, which could be the text of another ref's key.
  const valueFor = (value: unknown, window: QueryWindow | undefined): unknown => {
    if (window === undefined || !Array.isArray(value)) return value
    // A ref listed twice would make a cursor ambiguous, and paging cycle.
    const refs = [...new Set(value as ReadonlyArray<string>)]
    let page: ReturnType<typeof pageOf<string>>
    try {
      page = pageOf(refs, window, ref => ref)
    } catch {
      // A cursor that names nothing in the list answers this one field with an
      // empty page. Failing would fail the whole batch it rode in, every other
      // entity and field with it.
      return { refs: [], hasNext: false, hasPrevious: false }
    }
    // A cursor at either end is exactly "more lie that way".
    return {
      refs: page.items,
      hasNext: page.end._tag === 'Cursor',
      hasPrevious: page.start._tag === 'Cursor',
    }
  }

  // A relation's value is a ref, or a list of them; a ref to a row the
  // principal may not read is not shown, as a database binding hides it.
  const relationsOf = new Map(
    [...config.domain.registry.entities].map(([name, descriptor]) => [
      name,
      new Set(
        Object.entries(descriptor.fields as Readonly<Record<string, Schema.Top>>).flatMap(
          ([field, schema]) => (relationShape(schema) === undefined ? [] : [field]),
        ),
      ),
    ]),
  )
  /** The Entity each link of an Entity's leads to, by the link's key. */
  const linkTargets = new Map(
    [...config.domain.registry.entities].map(([name, descriptor]) => [
      name,
      new Map(
        Object.entries(descriptor.fields as Readonly<Record<string, Schema.Top>>).flatMap(
          ([field, schema]) => {
            const shape = relationShape(schema)
            return shape?.kind === 'one' ? [[field, shape.entity] as const] : []
          },
        ),
      ),
    ]),
  )
  /** The keys of `from`'s links that lead to `to`. */
  const linksTo = (from: string, to: string): ReadonlyArray<string> =>
    [...(linkTargets.get(from) ?? [])].flatMap(([key, target]) => (target === to ? [key] : []))
  /**
   * Whether `readable` admits what says that `target` is linked to the row `owner` (its ref
   * key): each link by which it points back; where it has none, a row that joins the two.
   * Memory keeps a list apart from the links it is of, so one no row says stands as given.
   */
  const linkShown = (readable: MemoryReadable, owner: string, target: string): boolean => {
    const [of, listed] = [refParts(owner), refParts(target)]
    const row = table(listed.entity).get(listed.id)
    if (row === undefined) return false
    const back = linksTo(listed.entity, of.entity).filter(key => row[key] === owner)
    if (back.length > 0) return readable(listed.entity, row, back)
    const joining = [...linkTargets.keys()].flatMap(between => {
      const [here, there] = [linksTo(between, of.entity), linksTo(between, listed.entity)]
      return here.length === 0 || there.length === 0
        ? []
        : [...table(between).values()].flatMap(held =>
            here.flatMap(from =>
              there
                .filter(to => to !== from && held[from] === owner && held[to] === target)
                .map(to => readable(between, held, [from, to])),
            ),
          )
    })
    return joining.length === 0 || joining.includes(true)
  }
  const refsShown = (
    readable: MemoryReadable,
    entity: string,
    row: Row,
    field: string,
    value: unknown,
  ) => {
    if (readable === everyRow || relationsOf.get(entity)?.has(field) !== true) return value
    const shown = (ref: unknown) => {
      if (typeof ref !== 'string') return true
      const { entity: target, id } = refParts(ref)
      const linked = table(target).get(id)
      return (
        linked !== undefined &&
        readable(target, linked) &&
        linkShown(readable, entityKey(entity, String(row.id)), ref)
      )
    }
    if (Array.isArray(value)) return value.filter(shown)
    return shown(value) ? value : null
  }
  /**
   * What `row` shows its reader under `field`. A count over rows or a link not everyone may
   * read is worked out from the rows held, as the value given is one for all; so is an exists,
   * which is each reader's own.
   */
  const memberShown = (
    readable: MemoryReadable,
    entity: string,
    row: Row,
    field: string,
    viewer: Option.Option<EntityRef>,
  ): unknown => {
    const value = row[field]
    const derived = config.domain.registry.declared.get(entity)?.derived
    if (readable === everyRow || derived === undefined || !Object.hasOwn(derived, field))
      return refsShown(readable, entity, row, field, value)
    /** The rows held pointing here by `link`, of which the reader may read it and `besides`. */
    const pointing = (
      link: { readonly owner: { readonly name: string }; readonly key: string },
      besides: ReadonlyArray<string> = [],
    ) =>
      [...table(link.owner.name).values()].filter(
        held =>
          held[link.key] === entityKey(entity, String(row.id)) &&
          readable(link.owner.name, held, [link.key, ...besides]),
      )
    return Derivation.$match(derived[field]!.derives, {
      Supplied: () => value,
      Count: ({ relation }) =>
        readable.everyRowOf?.(relation.owner.name, [relation.key]) === true
          ? value
          : pointing(relation).length,
      Exists: ({ relation, viewer: by }) =>
        Option.match(viewer, {
          onNone: () => null,
          onSome: ({ entity, id }) =>
            pointing(relation, [by.key])
              .filter(held => held[by.key] === entityKey(entity, id))
              .map(held => String(held.id))
              .sort()[0] ?? null,
        }),
    })
  }
  /** The links of `row` among `members` that are shown as none, and may lead to a hidden row. */
  const unsureOf = (
    readable: MemoryReadable,
    entity: string,
    row: Row,
    members: ReadonlyArray<string>,
  ) =>
    readable === everyRow
      ? []
      : members.filter(member => {
          const target = linkTargets.get(entity)?.get(member)
          return (
            target !== undefined &&
            readable.everyRowOf?.(target) !== true &&
            (refsShown(readable, entity, row, member, row[member]) ?? null) === null
          )
        })
  /** `row` as its reader is shown it: a query's body reads the links a read answers. */
  const rowShown = (
    readable: MemoryReadable,
    entity: string,
    row: Row,
    viewer: Option.Option<EntityRef>,
  ): Row =>
    readable === everyRow || !relationsOf.has(entity)
      ? row
      : Object.assign(
          Object.create(null) as Row,
          Object.fromEntries(
            Object.keys(row).map(key => [key, memberShown(readable, entity, row, key, viewer)]),
          ),
        )

  // Every row this backend reads, it reads through `readable`.
  const visible = config.readable === undefined ? {} : { visible: config.readable }
  const entities = [...config.domain.registry.entities.keys()].map(name => ({
    ...visible,
    ...Option.match(Option.fromUndefinedOr(config.domain.registry.cached.get(name)), {
      onNone: () => ({}),
      onSome: cache => ({ cache }),
    }),
    ...RemoteServer.entity<P>(
      { name },
      {
        ...(Object.hasOwn(authorize, name) ? { authorize: authorize[name]! } : {}),
        ...(Object.hasOwn(filter, name) ? { filter: filter[name]! } : {}),
        ...(Object.hasOwn(shared, name) ? { shared: shared[name]! } : {}),
        judges: true,
        read: ({ ids, fields, judged, windows, principal, viewer = Option.none() }) =>
          Effect.flatMap(readableFor(principal), readable =>
            Effect.try({
              try: () =>
                ids.flatMap(id => {
                  const row = table(name).get(id)
                  if (row === undefined || !readable(name, row)) return []
                  const values = Object.fromEntries(
                    fields.flatMap(field =>
                      Object.hasOwn(row, field)
                        ? [
                            [
                              field,
                              valueFor(
                                memberShown(readable, name, row, field, viewer),
                                windows !== undefined && Object.hasOwn(windows, field)
                                  ? windows[field]
                                  : undefined,
                              ),
                            ] as const,
                          ]
                        : [],
                    ),
                  )
                  return [
                    {
                      id,
                      values,
                      ...(judged === undefined
                        ? {}
                        : {
                            stored: StoredRow.whole(
                              row,
                              judged,
                              unsureOf(readable, name, row, judged),
                            ),
                          }),
                    },
                  ]
                }),
              // What threw (a `readable`, a derived member) may say anything: it is reported, not sent.
              catch: cause =>
                new RemoteServerError({ message: `${name} could not be read`, cause }),
            }),
          ),
      },
    ),
    tellsOf: tellsOf(config.domain.registry.declared.get(name) ?? {}),
  }))

  const given = new Set((config.queries ?? []).map(source => source.query))
  const bodiless = [...config.domain.registry.queries.values()].filter(
    query => query.body === undefined && !given.has(query.name),
  )
  if (bodiless.length > 0) {
    throw new Error(
      `RemoteServer.memory: ${bodiless.map(query => `"${query.name}"`).join(', ')} ${bodiless.length === 1 ? 'has' : 'have'} no body to run. Declare ${bodiless.length === 1 ? 'it' : 'them'} with Query.define, or give a source in \`queries\`.`,
    )
  }
  const queries = [
    ...(config.queries ?? []),
    ...[...config.domain.registry.queries.values()]
      .filter(query => !given.has(query.name))
      .map(query => ({
        ...visible,
        ...RemoteServer.query<P>(query, ({ input, window, principal, viewer }) =>
          Effect.flatMap(
            Effect.all([readableFor(principal), Clock.currentTimeMillis]),
            ([readable, now]) =>
              Effect.try({
                try: () => {
                  const body = query.body!
                  const context = exprContext(body, viewer, now)
                  const encoded = Schema.encodeSync(query.StoredInput)(input)
                  const entity = body.entity.name
                  // The rows keep a link as its ref key; the body reads the id it points at.
                  const rows = (store.rows(entity) as ReadonlyArray<Row>)
                    .filter(row => readable(entity, row))
                    .map(row =>
                      Held.fromRefs(body, rowShown(readable, entity, row, viewer ?? Option.none())),
                    )
                  const matched = evaluate(body, encoded, rows, { operators, context })
                  // A cursor row that no longer matches still has a place in the
                  // order, as a keyset has it: sort it among the matches with the
                  // predicates set aside. One that no longer exists has none.
                  const locate = (cursor: string) => {
                    const row = rows.find(candidate => String(candidate.id) === cursor)
                    if (row === undefined) {
                      // The caller's own cursor, and nothing of a row: theirs to read.
                      throw tell(`Cursor "${cursor}" names a row that no longer exists`)
                    }
                    const placed = evaluate(
                      Query.from(body.entity).pipe(Query.orderBy(...body.orderBy)),
                      encoded,
                      [...matched, row],
                      { operators, context },
                    )
                    return { index: placed.indexOf(row), exact: false }
                  }
                  const page = pageOf(matched, window, row => String(row.id), locate)
                  return {
                    edges: page.items.map(row => {
                      const id = String(row.id)
                      return { entity, id, key: entityKey(entity, id) }
                    }),
                    start: page.start,
                    end: page.end,
                  }
                },
                // What threw (an operator, the interpreter, a `readable`) may say anything.
                catch: cause =>
                  cause instanceof RemoteServerError
                    ? cause
                    : new RemoteServerError({ message: `${query.name} could not be run`, cause }),
              }),
          ),
        ),
      })),
  ]

  const server = RemoteServer.make<P>({
    entities: [...entities, ...(config.entities ?? [])],
    queries,
    mutations: config.mutations?.(store) ?? [],
    viewer: config.viewer,
  })
  return {
    ...store,
    server,
    // Typed only where `principal` was given or `P` admits `undefined` (the
    // overloads): otherwise it would answer as nobody, and is not offered.
    layer: Remote.clientLayer(
      RemoteServer.handlers(server, config.principal as P),
    ) as Layer.Layer<RemoteClient>,
  }
}

/** The entries of `record` whose key is in `keys`. */
const pickKeys = <T>(
  record: Readonly<Record<string, T>>,
  keys: ReadonlySet<string>,
): Readonly<Record<string, T>> =>
  Object.fromEntries(Object.entries(record).filter(([key]) => keys.has(key)))

/**
 * What a mutation's answer may say of the rows its handler patched (#578, #946):
 * of each, the keys a read by the caller could show, with the handler's own
 * values. With no source no read shows any, so the row is answered as its id and
 * revision. A source with no `authorize`, `filter` or `visible` declares no
 * reader rule, so `allowedFields` settles it with no read. Otherwise each such
 * entity is read as the caller reads it, once, and a row the read does not
 * return, or no field of it, is not answered. A read that fails answers none of
 * that entity's rows: the write has committed, and the client reads what it lacks.
 */
const readablePatches = <P, R>(
  server: ServerDefinition<P, R>,
  principal: P,
  options: HandlerOptions<P, R>,
  mutation: string,
  patches: ReadonlyArray<NormalizedPatch>,
): Effect.Effect<ReadonlyArray<NormalizedPatch>, never, R> =>
  Effect.gen(function* () {
    const ruled = new Map<string, Array<NormalizedPatch>>()
    for (const patch of patches) {
      const source = server.entities.get(patch.entity)
      if (
        source === undefined ||
        (source.authorize === undefined &&
          source.filter === undefined &&
          source.visible === undefined)
      )
        continue
      const group = ruled.get(patch.entity) ?? []
      group.push(patch)
      ruled.set(patch.entity, group)
    }
    const maxIds = Math.max(1, options.maxIdsPerEntity ?? DEFAULT_MAX_IDS_PER_ENTITY)
    // Per ruled entity, the keys the caller may read of each row it read; an entity
    // whose read failed has none, so none of its patches is sent.
    const readable = new Map<string, Map<string, ReadonlySet<string>>>()
    for (const [entity, group] of ruled) {
      const source = server.entities.get(entity)!
      const ids = [...new Set(group.map(patch => patch.id))]
      const fields = [...new Set(group.flatMap(patch => Object.keys(patch.values)))]
      const rows = new Map<string, ReadonlySet<string>>()
      yield* Effect.forEach(
        Array.from({ length: Math.ceil(ids.length / maxIds) }, (_, chunk) =>
          ids.slice(chunk * maxIds, (chunk + 1) * maxIds),
        ),
        chunk =>
          Effect.map(
            readAs(source, { ids: chunk, fields, principal, viewer: viewerOf(server, principal) }),
            records => {
              if (Option.isNone(records)) return
              for (const record of records.value)
                rows.set(record.id, new Set(Object.keys(record.values)))
            },
          ),
      ).pipe(
        Effect.catchTag(
          'RemoteServerError',
          failingAs(`read ${entity}`, said => new RemoteReadError(said)).source,
        ),
        Effect.matchEffect({
          onSuccess: () => Effect.sync(() => readable.set(entity, rows)),
          onFailure: error =>
            Diagnostics.report(answerUnread(mutation, reasonOf(error))).pipe(
              Effect.andThen(Effect.sync(() => readable.set(entity, new Map()))),
            ),
        }),
      )
    }

    // A list the handler sent whole is ordered too. Not known to be one they may be told: not sent.
    const unsent = new Map<string, ReadonlySet<string>>()
    for (const entity of new Set(patches.map(patch => patch.entity))) {
      const relations = [...(server.entities.get(entity)?.asks?.keys() ?? [])]
      unsent.set(
        entity,
        yield* withheld(server, entity, principal).pipe(
          Effect.orElseSucceed(() => new Set(relations)),
        ),
      )
    }

    return patches.flatMap(whole => {
      const hidden = unsent.get(whole.entity)
      const patch =
        hidden === undefined || hidden.size === 0
          ? whole
          : {
              ...whole,
              values: pickKeys(
                whole.values,
                new Set(Object.keys(whole.values).filter(key => !hidden.has(key))),
              ),
            }
      const rows = readable.get(patch.entity)
      if (rows === undefined) {
        const source = server.entities.get(patch.entity)
        const shown =
          source === undefined ? [] : allowedFields(source, principal, Object.keys(patch.values))
        return [{ ...patch, values: pickKeys(patch.values, new Set(shown)) }]
      }
      const keys = rows.get(patch.id)
      if (keys === undefined) return []
      const values = pickKeys(patch.values, keys)
      return Object.keys(values).length === 0 ? [] : [{ ...patch, values }]
    })
  })

/**
 * A fresh read, after a mutation, of what the client shows of each row its
 * outcome names: of each, the shown fields the answer left out, and every
 * shown relation, since the answer's ref alone does not reach what the client
 * reads of its target. Read as any read is, so `authorize` and `filter` hold.
 * Only rows the read returned are answered: a row hidden from the asker keeps
 * what the answer gave it rather than reading as gone. `sent` is what the
 * answer carries of the outcome's patches: a key cut from it is read, not answered.
 */
const answerRead = <P, R>(
  server: ServerDefinition<P, R>,
  principal: P,
  options: HandlerOptions<P, R>,
  shown: ReadonlyArray<RelationRequirement>,
  sent: ReadonlyArray<NormalizedPatch>,
  outcome: {
    readonly entities: ReadonlyArray<NormalizedPatch>
    readonly connections: ReadonlyArray<ConnectionChange>
    readonly deleted: ReadonlyArray<{ readonly entity: string; readonly id: string }>
    readonly pointed?: ReadonlyArray<{ readonly entity: string; readonly id: string }> | undefined
  },
): Effect.Effect<
  Option.Option<{
    readonly requests: ReadonlyArray<Requirement>
    readonly result: Effect.Success<ReturnType<typeof RemoteServer.readHelper>>
  }>,
  RemoteReadError,
  R
> =>
  Effect.gen(function* () {
    const slices = new Map<string, RelationRequirement>()
    for (const slice of shown) {
      const current = slices.get(slice.entity)
      slices.set(
        slice.entity,
        current === undefined ? slice : Requirement.mergeRelation(current, slice),
      )
    }
    const named = new Map<
      string,
      { readonly entity: string; readonly id: string; readonly answered: Set<string> }
    >()
    const name = (entity: string, id: string, answered: ReadonlyArray<string>): void => {
      const key = entityKey(entity, id)
      const row = named.get(key) ?? { entity, id, answered: new Set<string>() }
      for (const field of answered) row.answered.add(field)
      named.set(key, row)
    }
    // A row is named by what the handler patched, but answered only for the keys sent of it.
    for (const patch of outcome.entities) name(patch.entity, patch.id, [])
    for (const patch of sent) name(patch.entity, patch.id, Object.keys(patch.values))
    for (const change of outcome.connections)
      if (change._tag === 'Insert') name(change.edge.entity, change.edge.id, [])
    for (const row of outcome.pointed ?? []) name(row.entity, row.id, [])
    for (const gone of outcome.deleted) named.delete(entityKey(gone.entity, gone.id))

    const requests: Array<Requirement> = []
    for (const row of named.values()) {
      const slice = slices.get(row.entity)
      if (slice === undefined) continue
      const relations = slice.relations ?? {}
      const fields = slice.fields.filter(
        field => !row.answered.has(field) || Object.hasOwn(relations, field),
      )
      const kept = new Set(fields)
      requests.push({
        entity: row.entity,
        id: row.id,
        fields,
        ...(slice.windows === undefined ? {} : { windows: pickKeys(slice.windows, kept) }),
        ...(slice.relations === undefined ? {} : { relations: pickKeys(slice.relations, kept) }),
      })
    }
    const read = yield* RemoteServer.readHelper(server, principal, options, requests)
    // A row is reached only when the read returned it: the read settles a field it
    // will not read for any id it was asked, so `settled` alone proves nothing, and
    // the asker never named these ids. What it settled of a named row it did not
    // reach goes unsent; a row reached through a ref the read returned is the asker's.
    const reached = new Set(read.entities.map(row => entityKey(row.entity, row.id)))
    const found = requests.filter(request => reached.has(entityKey(request.entity, request.id)))
    const unreached = new Set(
      requests
        .map(request => entityKey(request.entity, request.id))
        .filter(key => !reached.has(key)),
    )
    const result = {
      entities: read.entities,
      settled: read.settled.filter(row => !unreached.has(entityKey(row.entity, row.id))),
    }
    return found.length === 0 ? Option.none() : Option.some({ requests: found, result })
  })

type QueryRequestValue = Schema.Schema.Type<typeof QueryRequest>

/**
 * A query's page as `FoldkitRemoteQuery` answers it: the source's edges, and
 * with a select, what the page's items select, read through `readHelper`, so
 * `authorize` and `filter` hold. A mutation's answer reads its lists with it.
 */
const answerQuery = <P, R>(
  server: ServerDefinition<P, R>,
  caller: P,
  options: HandlerOptions<P, R>,
  payload: QueryRequestValue,
): Effect.Effect<Schema.Schema.Type<typeof QueryResult>, RemoteQueryError, R> =>
  Effect.gen(function* () {
    const source = server.queries.get(payload.query)
    if (source === undefined) {
      return yield* new RemoteQueryError({ message: `Unknown query: ${payload.query}` })
    }

    const input = yield* Schema.decodeUnknownEffect(source.Input)(payload.input).pipe(
      Effect.catchTag('SchemaError', () =>
        Effect.fail(new RemoteQueryError({ message: 'Invalid query input' })),
      ),
    )

    const select = payload.select
    if (select !== undefined) {
      const paged = checkPagesPerRelation([select])
      if (paged !== undefined) {
        return yield* new RemoteQueryError({
          message: `Too many pages of "${paged}" in one query select`,
        })
      }
    }

    const page = yield* mayAsk(server, source, input, caller).pipe(
      Effect.flatMap(may =>
        may
          ? source.run({
              input,
              window: payload.window,
              principal: caller,
              viewer: viewerOf(server, caller),
              ...(select === undefined ? {} : { select }),
            })
          : Effect.fail(tell('Forbidden')),
      ),
      Effect.catchTag(
        'RemoteServerError',
        failingAs(`query ${payload.query}`, said => new RemoteQueryError(said)).source,
      ),
    )

    if (select === undefined) return { edges: page.edges, start: page.start, end: page.end }
    // The page's items as requirements, so the selected fields ride back
    // with the edges in one response. Edges of another entity (a query
    // lists one) take no fields: the client's planner asks for them next.
    const requirements: Requirement[] = page.edges.flatMap(edge =>
      edge.entity === select.entity
        ? [
            {
              entity: select.entity,
              id: edge.id,
              fields: [...select.fields],
              ...(select.windows === undefined ? {} : { windows: select.windows }),
              ...(select.relations === undefined ? {} : { relations: select.relations }),
            },
          ]
        : [],
    )
    if (requirements.length === 0)
      return { edges: page.edges, start: page.start, end: page.end, entities: [], settled: [] }
    const read = yield* RemoteServer.readHelper(server, caller, options, requirements).pipe(
      // Already what the caller may read: the read reported what it withheld.
      Effect.catchTag('RemoteReadError', ({ message, incident }) =>
        Effect.fail(new RemoteQueryError({ message, incident })),
      ),
    )
    return { edges: page.edges, start: page.start, end: page.end, ...read }
  })

/**
 * The lists of a mutation request the server answers after the write, judged
 * before it runs: each a first page (`first`, no `after`) of a query it serves,
 * selecting that query's entity, within the select's page bound, while the
 * rows every admitted list may return stay within `maxIds` per entity. One
 * past these is not answered, and the client asks for it again; the write
 * runs either way.
 */
const admitLists = <P, R>(
  server: ServerDefinition<P, R>,
  lists: ReadonlyArray<QueryRequestValue>,
  maxIds: number,
): ReadonlyArray<QueryRequestValue> => {
  const rows = new Map<string, number>()
  return lists.filter(request => {
    const source = server.queries.get(request.query)
    const { select, window } = request
    if (source === undefined || select === undefined || select.entity !== source.entity)
      return false
    if (window.first === undefined || window.after !== undefined) return false
    if (checkPagesPerRelation([select]) !== undefined) return false
    const listed = (rows.get(select.entity) ?? 0) + window.first
    if (listed > maxIds) return false
    rows.set(select.entity, listed)
    return true
  })
}

/**
 * A Source's refusal as the client receives it: encoded by the mutation's own
 * `Refusal`. A refusal made for another mutation, or one the mutation does not
 * declare, is this side's bug: reported with the value, and answered without it.
 */
const refusalError = (
  Refusal: Schema.Codec<unknown, Schema.Json>,
  mutation: string,
  refused: MutationRefused,
): Effect.Effect<never, RemoteMutationError> =>
  Effect.gen(function* () {
    const { internal } = failingAs(`mutate ${mutation}`, said => new RemoteMutationError(said))
    if (refused.mutation !== mutation) return yield* internal(Cause.fail(refused))
    const encoded = yield* Schema.encodeUnknownEffect(Refusal)(refused.refusal).pipe(
      Effect.catch(error => internal(Cause.fail(error))),
    )
    return yield* new RemoteMutationError({ message: refused.message, refusal: encoded })
  })

export const RemoteServer = {
  /** A backend held in memory, for a first run, a test or a demo. See `memory`. */
  memory,

  /**
   * A declared write landed over a memory backend's rows (`MemoryStore`), as
   * `foldkit-remote-drizzle`'s writer lands it over a table. See `memoryWriter`.
   */
  memoryWriter,

  /** A mutation outcome's report that `ref` now heads the connection. */
  prepend: (
    connection: ConnectionIdentity,
    ref: { readonly entity: string; readonly id: string },
  ): ConnectionChange => connectionChange(connection, ref, 'prepend'),

  /** A mutation outcome's report that `ref` now ends the connection. */
  append: (
    connection: ConnectionIdentity,
    ref: { readonly entity: string; readonly id: string },
  ): ConnectionChange => connectionChange(connection, ref, 'append'),

  /** A mutation outcome's report that `ref` left the connection. */
  remove: (
    connection: ConnectionIdentity,
    ref: { readonly entity: string; readonly id: string },
  ): ConnectionChange => connectionChange(connection, ref, 'remove'),

  /**
   * `sharedMembers` for a writer of your own, from the members themselves:
   * `RemoteServer.sharedMembers([[Task.fields.authorId, Task.relations.author]])`.
   */
  sharedMembers,

  /**
   * An entity source. Given the Entity, every member it declares (fields,
   * relations, derived members) may be requested; given anything with a
   * `name` and `fields`, those fields. A request for anything else never
   * reaches `read` or `authorize`. Given only a `name`, every field passes.
   */
  entity: <P = unknown, R = never>(
    entity: EntityName,
    options: {
      readonly read: EntitySource<P, R>['read']
      readonly authorize?: EntitySource<P, R>['authorize']
      readonly filter?: EntitySource<P, R>['filter']
      /** See `EntitySource.shared`: each must be a member the source serves. */
      readonly shared?: ReadonlyArray<string> | undefined
      /**
       * Each value `read` gives under more than one name, by the members themselves:
       * `[[Task.fields.authorId, Task.relations.author]]`. See `EntitySource.sharedMembers`.
       */
      readonly sharedMembers?: SharedMemberRefs | undefined
      /**
       * What each `member` is answered `from`, members of other Entities:
       * `[{ member: Project.relations.notes, from: [Note.relations.project] }]`, and
       * `from: []` for none. One entry for each member. See `EntitySource.through`.
       */
      readonly through?:
        | ReadonlyArray<{
            readonly member: EntityMember
            readonly from: ReadonlyArray<EntityMember>
          }>
        | undefined
      /** See `EntitySource.judges`: `read` answers the row as stored where it is asked to judge. */
      readonly judges?: true | undefined
      /** See `EntitySource.asks`: `RemoteServer.relationAsks` makes it. */
      readonly asks?: EntitySource<P, R>['asks']
    },
  ): EntitySource<P, R> => {
    const declared = entity.members ?? entity.fields
    const fields = declared === undefined ? undefined : new Set(Object.keys(declared))
    const cache = EdgeCache.policyOf(entity)
    const unserved = (options.shared ?? []).filter(
      field => fields !== undefined && !fields.has(field),
    )
    if (unserved.length > 0) {
      throw new Error(
        `[foldkit-remote-server] ${entity.name}'s shared fields name no member: ${unserved.join(', ')}`,
      )
    }
    const through = new Map<string, ReadonlyArray<MemberRef>>()
    for (const { member, from } of options.through ?? []) {
      const key = memberKey(member, entity.name, declared, 'through')
      if (through.has(key))
        throw new Error(
          `[foldkit-remote-server] ${entity.name}'s through names ${key} twice: give all it is answered from in one entry`,
        )
      through.set(
        key,
        from.map((each: EntityMember | undefined) => {
          if (each === undefined)
            throw new Error(
              `[foldkit-remote-server] ${entity.name}'s through says ${key} is answered from a member that does not exist`,
            )
          return { entity: each.owner.name, key: each.key }
        }),
      )
    }
    return {
      entity: entity.name,
      ...(fields === undefined ? {} : { fields }),
      read: options.read,
      ...(options.authorize === undefined ? {} : { authorize: options.authorize }),
      ...(options.filter === undefined ? {} : { filter: options.filter }),
      ...(options.shared === undefined ? {} : { shared: new Set(options.shared) }),
      ...(options.sharedMembers === undefined
        ? {}
        : {
            sharedMembers: options.sharedMembers.map(list =>
              list.map(member => memberKey(member, entity.name, declared, 'sharedMembers')),
            ),
          }),
      ...(options.through === undefined ? {} : { through }),
      tellsOf: tellsOf(entity, through),
      ...(options.judges === undefined ? {} : { judges: options.judges }),
      ...(options.asks === undefined ? {} : { asks: options.asks }),
      ...(Option.isSome(cache) ? { cache: cache.value } : {}),
    }
  },

  mutation: <
    P = unknown,
    R = never,
    Name extends string = string,
    Input = unknown,
    Output = unknown,
    Refused = unknown,
  >(
    mutation: MutationDescriptor<Name, Input, Output, Refused>,
    run: (context: {
      readonly input: Input
      readonly principal: P
      /** The client's id for this request, unique within that client only. */
      readonly requestId: string
      /** The operation's identity across clients, for a record of the write; see `MutationSource`. */
      readonly operation: Option.Option<string>
      /** The write's time: the client's within the server's `clockSkew`, or its own; see `MutationSource`. */
      readonly now: number
    }) => Effect.Effect<
      MutationOutcome<Output>,
      RemoteServerError | MutationRefused | RemoteForbidden | RemoteUnauthenticated,
      R
    >,
  ): MutationSource<P, R> => ({
    mutation: mutation.name,
    Input: mutation.Input,
    Output: mutation.Output,
    Refusal: mutation.Refusal,
    run: context =>
      run({
        input: context.input as Input,
        principal: context.principal,
        requestId: context.requestId,
        operation: context.operation,
        now: context.now,
      }).pipe(
        Effect.map(outcome => ({
          output: outcome.output,
          entities: outcome.entities ?? [],
          connections: outcome.connections ?? [],
          deleted: outcome.deleted ?? [],
        })),
      ),
  }),

  /**
   * A refusal of `mutation`, as a value of its declared `Refusal`: fail a
   * Source with it (`yield* RemoteServer.refuse(SavePost, { _tag: 'Field', ... })`)
   * and the client reads it, decoded, with `Data.refusal`. `message` is what a
   * person reads, beside it.
   */
  refuse: <Refused>(
    mutation: MutationDescriptor<string, any, any, Refused>,
    refusal: NoInfer<Refused>,
    message = `Mutation ${mutation.name} was refused`,
  ): MutationRefused => new MutationRefused({ mutation: mutation.name, refusal, message }),

  /**
   * A failure whose `message` the caller reads as it is: fail a Source with it
   * (`yield* RemoteServer.tell('That report is still being built')`) for words
   * written for whoever asked. Every other `RemoteServerError` is this side's:
   * reported, and answered "Internal error". It takes text, not what was
   * caught: an error's own message may say anything.
   */
  tell,

  /**
   * Reports a failure on this side that no handler answers, as the server
   * reports its own: a scheduled job's, or an adapter's on a transport of its
   * own. `cause` goes to a `ServerDefect` under a new incident, with `during`
   * (what was being done: `publish due e3`). It answers what a caller may be
   * told of it, the fixed words and that id, and nothing of `cause`.
   */
  report: (during: string, cause: unknown): Effect.Effect<InternalFailure> =>
    internalFailure(during, isEffectCause(cause) ? cause : Cause.fail(cause)),

  /**
   * A writer's refusal of a row that does not hold the write's `when`: fail
   * `update` or `delete` with it (`yield* RemoteServer.unmet()`), and
   * `RemoteServer.write` answers the mutation's `Unmet` refusal.
   */
  unmet: (message = 'The row does not hold what the write asks of it'): RemoteUnmet =>
    new RemoteUnmet({ message }),

  /**
   * A writer's refusal of an insert whose id a row already holds: fail
   * `insert` with it (`yield* RemoteServer.taken()`), and `RemoteServer.write`
   * answers the mutation's `Taken` refusal, naming the Entity and the id.
   */
  taken: (message = 'The id is already taken'): RemoteTaken => new RemoteTaken({ message }),

  /**
   * A writer's refusal of a row that would break an invariant: fail `update`
   * or `insert` with it, naming the invariant's id, or the fields the message
   * rests on as the path. `RemoteServer.write` answers the mutation's
   * `Invalid` refusal, in these words only where each field the rule reads, or
   * the path names, was given in the input or is shown to the caller on every
   * row. A rule the write is not judged by, one that reads another row, or
   * neither rule nor path, is answered as `The row would be invalid`.
   */
  invalid: (
    message: string,
    rule: Option.Option<string> = Option.none(),
    path: ReadonlyArray<string> = [],
  ): RemoteInvalid => new RemoteInvalid({ message, rule, path }),

  /**
   * The `invalid` a writer answers a write with that would leave `field` of row
   * `id` holding what the field does not accept, a sum out of range
   * (`OutOfRangeError`) included: one answer for every writer.
   */
  unstorable,

  /**
   * A refusal of who is asking: fail a Source with it
   * (`yield* RemoteServer.forbid()`) and the write never runs. `reason`, when
   * given, is what the person who asked reads; without it the refusal says
   * nothing of why. `answer` sends it as a 403, and the client's mutation
   * fails with `_tag: 'Forbidden'`.
   */
  forbid: (reason?: string): RemoteForbidden =>
    new RemoteForbidden({
      message: reason ?? 'Forbidden',
      ...(reason === undefined ? {} : { reason }),
    }),

  /**
   * A refusal of a caller who could not be told: a `serveFetch` or
   * `defineDocumentHost` resolver fails with it (`RemoteServer.unauthenticated()`)
   * when the credential it was sent no longer holds, and a write refused to a
   * visitor fails with it (`GuardServer` does), so a client can tell a session
   * that ended from a refusal. It answers 401, with `reason`, when given, for
   * the person who asked; a durable write so answered waits for a sign-in.
   */
  unauthenticated: (reason?: string): RemoteUnauthenticated =>
    new RemoteUnauthenticated({
      message: reason ?? 'Unauthenticated',
      ...(reason === undefined ? {} : { reason }),
    }),

  /**
   * The Source of a mutation that is a declared `Write`, with no handler: the
   * input bound to the write lands through `writer`, and the row as written
   * answers as a patch (a deletion as `deleted`). An update writes only the
   * keys the client named, when it named some, and fails for a row that is not
   * there; an insert of an id already taken is refused as taken, alike
   * whatever the row holds, unless the writer's ledger records this operation
   * as the insert that made it (a retry), answered with that row; a delete of
   * a row already gone succeeds. A row that moved past the revision the write
   * `expect`s is refused as a conflict, and one that does not hold its `when`
   * as unmet; a write with a `when` needs a writer that checks it
   * (`preconditions`), and is refused here without one. A row the write
   * would leave outside its postcondition (`ensures`) is refused as
   * invalid, as one breaking an invariant is; a write with one needs a
   * writer that judges it (`postconditions`).
   *
   * A member computed from other fields tells whoever reads it something of
   * them. Where the server serves the member and not such a field, `make`
   * refuses the write; where it serves the field to some callers only, the
   * write is forbidden to the others. `discloses` names the fields that is
   * meant for (`{ discloses: [Part.fields.cost] }`), each one a computed
   * member reads.
   */
  write: <P = unknown, R = never, M extends WriteDescriptor = WriteDescriptor>(
    mutation: M,
    writer: EntityWriter<P, R>,
    options: { readonly discloses?: ReadonlyArray<NoInfer<FieldOf<M['write']>>> } = {},
  ): MutationSource<P, R> => {
    const write: AnyWrite = mutation.write
    if (write.input.entity.name !== writer.entity) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" writes ${write.input.entity.name}, but its writer is for ${writer.entity}`,
      )
    }
    // A JavaScript caller, or a cast, can still hand over a writer the types forbid.
    if (writer.store === undefined) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" writes through a writer for ${writer.entity} that names no store (store)`,
      )
    }
    // Without a revision, only a ledger tells a retry of an increment from a second one.
    if (write.increments.length > 0 && write.expect === undefined && writer.ledger !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" increments a field and expects no revision, so a retry could add twice; give it \`expect\`, or a writer with a ledger`,
      )
    }
    if (write.increments.length > 0 && writer.increments !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" increments a field, but its writer for ${writer.entity} does not add one (increments)`,
      )
    }
    // Concurrent increments land in either order: one result only where adding
    // associates, which integers do and floating-point reals do not.
    const real = write.increments.find(
      increment => !SchemaShape.holdsIntegers(Schema.toEncoded(increment.field.schema).ast),
    )
    if (real !== undefined && write.expect === undefined && writer.pins !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" increments "${real.field.key}", a real number, and expects no revision; adding reals does not associate, so concurrent increments could land as two different sums. Give it \`expect\``,
      )
    }
    if (write.assignments.length > 0 && writer.assignments !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" computes a field, but its writer for ${writer.entity} does not compute one (assignments)`,
      )
    }
    if (write.assignments.length > 0 && write.expect === undefined) {
      if (writer.ledger !== true) {
        throw new Error(
          `[foldkit-remote-server] write "${mutation.name}" computes a field and expects no revision, so a retry could compute twice; give it \`expect\`, or a writer with a ledger`,
        )
      }
      const order = write.assignments.find(
        assignment => writer.pins !== true && writer.commutes?.(assignment) !== true,
      )
      if (order !== undefined) {
        throw new Error(
          `[foldkit-remote-server] write "${mutation.name}" computes "${order.field.key}" and expects no revision, but its writer does not show concurrent writes of it land as one result (its operator commuting and associating, tested); give it \`expect\``,
        )
      }
    }
    // An update moves its revision on itself: a value of the write's own beside that would be dropped.
    const revised = Match.valueTags(write, {
      Update: () =>
        Write.writes(write).filter(
          ({ key }) => key === writer.revision || key === write.expect?.field.key,
        ),
      Insert: () => [],
      Delete: () => [],
    })
    if (revised.length > 0) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" writes "${revised[0]!.key}", the revision an update of ${writer.entity} moves on by one itself; name its input key as \`expect\`, or leave it out`,
      )
    }
    const refused = writer.refuses?.(write) ?? []
    if (refused.length > 0) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" cannot land through its writer for ${writer.entity}: ${refused.join('; ')}`,
      )
    }
    const kind = Match.value(write).pipe(
      Match.tagsExhaustive({
        Insert: () => ({ hasBefore: false, inserts: true, deletes: false }),
        Update: () => ({ hasBefore: true, inserts: false, deletes: false }),
        Delete: () => ({ hasBefore: false, inserts: false, deletes: true }),
      }),
    )
    // An update judges every invariant; an insert, with no row before, the state ones alone.
    const declared = Entity.invariants(write.input.entity).filter(
      held => kind.hasBefore || !Entity.readsBefore(held),
    )
    const held = new Set(writer.invariants?.(write.input.entity))
    const unjudged = declared.filter(invariant => !held.has(invariant))
    if (unjudged.length > 0) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" writes ${writer.entity}, whose ${unjudged.map(({ id }) => `"${id}"`).join(', ')} its writer does not judge (invariants)`,
      )
    }
    if (Option.isSome(write.ensures) && writer.postconditions !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" ensures ${write.ensures.value.id}, which enumeration could not prove where it was declared, but its writer for ${writer.entity} does not judge one (postconditions)`,
      )
    }
    const judged = [...declared, ...Option.toArray(write.ensures)]
    /** Those reading another row: what the asker is shown of it, no source is asked. */
    const beyond = new Set(judged.filter(held => held.elsewhere.length > 0))
    const judgedWhere = writer.judgesInStatement === true ? 'in-statement' : 'read-first'
    // Two writes can each read other rows that admit them and together break the rule.
    const clearedEntities = kind.deletes
      ? [
          ...new Map(
            Entity.clearing(write.input.entity).map(({ owner }) => [owner.name, owner]),
          ).values(),
        ]
      : []
    const readsOthers = ['it reads other rows']
    /** Why `rule` may stop holding before this write commits, where its writer says it can tell. */
    const lapsing = (rule: AnyQuery) =>
      writer.mayLapse?.(
        rule,
        Match.valueTags(write, {
          Insert: () => 'insert' as const,
          Update: () => 'update' as const,
          Delete: () => 'delete' as const,
        }),
      ) ?? readsOthers
    const reaching: ReadonlyArray<StoreRequirement<`${string} ${string}`>> = [
      ...Option.match(write.when, {
        onNone: () => [],
        onSome: when =>
          Query.dependencies(when).reaches.length > 0
            ? [{ rule: 'precondition', lapses: readsOthers }]
            : [],
      }),
      ...judged
        .filter(held => beyond.has(held))
        .map(held => ({ rule: `invariant "${held.id}"`, lapses: lapsing(held.body) })),
      ...clearedEntities.flatMap(owner =>
        Entity.invariants(owner)
          .filter(held => held.elsewhere.length > 0)
          .map(held => ({
            rule: `clear invariant "${owner.name}.${held.id}"`,
            lapses: lapsing(held.body),
          })),
      ),
    ].flatMap(({ rule, lapses }) =>
      lapses.map(because => ({
        rule: `${mutation.name} ${rule}` as const,
        needs: 'parent-serialized' as const,
        because,
        judged: judgedWhere,
      })),
    )
    // A relation declared onDelete promises that no row points at a row that is gone. A
    // delete reads the rows pointing at its row, and a link reads the row it points at:
    // a link written while that row is deleted breaks the promise unless writers of the
    // row run one at a time, or the database's foreign key holds the link.
    const constrained = (relation: LinkRelation) => writer.foreignKey?.(relation) === true
    const linking = (relation: LinkRelation, judged: Judged) =>
      constrained(relation) ? 'constraint' : judged
    const linkName = ({ owner, key }: LinkRelation) => `${owner.name}.${key}`
    const links = kind.deletes
      ? []
      : [
          ...write.links.map(({ relation }) => relation),
          ...write.context.flatMap(({ member }) =>
            Match.value(member).pipe(
              Match.tagsExhaustive({
                Field: (): ReadonlyArray<LinkRelation> => [],
                Relation: relation => [relation],
              }),
            ),
          ),
        ].filter(relation => Option.isSome(relation.onDelete))
    const unchecked = links.filter(relation => !constrained(relation))
    if (unchecked.length > 0 && writer.checksTargets !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" links ${unchecked.map(linkName).join(', ')}, declared onDelete, but its writer for ${writer.entity} does not refuse a link to a row that is not there (checksTargets)`,
      )
    }
    /** Each relation a delete of `entity` acts through: rows it takes, refuses over, or clears. */
    const actsThrough = (
      entity: AnyEntity,
      seen: Set<string>,
    ): ReadonlyArray<{ readonly does: string; readonly relation: LinkRelation }> => [
      ...Entity.restricting(entity).map(({ relation }) => ({ does: 'restrict', relation })),
      ...Entity.clearing(entity).map(({ relation }) => ({ does: 'clear', relation })),
      ...Entity.cascading(entity).flatMap(({ relation, owner }) => {
        if (seen.has(owner.name)) return [{ does: 'cascade', relation }]
        seen.add(owner.name)
        return [{ does: 'cascade', relation }, ...actsThrough(owner, seen)]
      }),
    ]
    const pointing: ReadonlyArray<StoreRequirement<`${string} ${string}`>> = [
      ...links.map(relation => ({
        rule: `${mutation.name} link ${linkName(relation)}` as const,
        needs: 'parent-serialized' as const,
        because: `the ${relation.target().name} it points at may be deleted while it is written`,
        judged: linking(relation, 'in-statement'),
      })),
      ...(kind.deletes
        ? actsThrough(write.input.entity, new Set([write.input.entity.name]))
        : []
      ).map(({ does, relation }) => ({
        rule: `${mutation.name} ${does} ${linkName(relation)}` as const,
        needs: 'parent-serialized' as const,
        because: `a ${relation.owner.name} may come to point at the row while it is deleted`,
        judged: linking(relation, judgedWhere),
      })),
    ]
    const needed = [
      ...reaching,
      ...pointing,
      ...(writer.needs?.(write) ?? []).map(need => ({
        ...need,
        rule: `${mutation.name} ${need.rule}`,
      })),
    ]
    if (needed.length > 0) mount(writer.store, needed)
    // An insert's row is its values and its links (a `one` relation an invariant reads as the
    // id it points at): a member it leaves to a default the writer cannot judge.
    if (kind.inserts) {
      const sets = new Set([
        'id',
        ...write.sets.map(set => set.field.key),
        ...write.links.map(link => link.relation.key),
        ...write.context.map(({ member }) => member.key),
      ])
      const unset = judged.flatMap(held =>
        held.after.filter(key => !sets.has(key)).map(key => `${held.id} reads ${key}`),
      )
      if (unset.length > 0) {
        throw new Error(
          `[foldkit-remote-server] insert "${mutation.name}" leaves unset a field an invariant reads (${unset.join('; ')})`,
        )
      }
    }
    if (Option.isSome(write.when) && writer.preconditions !== true) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" has a precondition, but its writer for ${writer.entity} does not check one (preconditions)`,
      )
    }
    const stored = memberNames(writer.sharedMembers?.(writer.entity))
    const flows: ReadonlyArray<ComputedFlow> = Write.computedFrom(write).map(({ field, from }) => {
      const into = stored.all([field.key])
      return {
        field: field.key,
        into,
        from: from.map(({ key }) => key).filter(key => !into.includes(key)),
      }
    })
    const discloses = options.discloses ?? []
    const stale = discloses.filter(
      ({ owner, key }: Computed['field']) =>
        owner.token !== write.input.entity.identity.token ||
        !flows.some(({ from }) => from.includes(key)),
    )
    if (stale.length > 0) {
      throw new Error(
        `[foldkit-remote-server] write "${mutation.name}" discloses ${stale.map(({ key }) => `"${key}"`).join(', ')}, which no member it computes is computed from; leave it out`,
      )
    }
    const said = new Set(discloses.map(({ key }) => key))
    const undisclosed = flows.flatMap(flow => {
      const from = flow.from.filter(key => !said.has(key))
      return from.length === 0 ? [] : [{ ...flow, from }]
    })
    const encodeInput = Schema.encodeUnknownEffect(
      write.input.schema as unknown as Schema.Codec<unknown, Readonly<Record<string, unknown>>>,
    )
    // The text a ledger keeps of a request is the input's JSON, by the codec the
    // declaration made for it. The Schema as it stands may encode to what JSON
    // does not write (a Set is `{}`), and two inputs would be one request (#1017).
    const encodeRequest = Schema.encodeUnknownEffect(
      mutation.Input as unknown as Schema.Codec<unknown, unknown>,
    )
    // A row's derived members can change only with the rows pointing at it, so a
    // write that wrote names each row its row points at, before and after, whose
    // derived members the link can change: the answer reads what the client shows
    // of each (a post's like count, after a like). A count or an exists changes
    // with the relation it reads; a supplied member, which may read anything, with
    // every one. The links are read as the asker may see the row (`writer.read`),
    // so a write names no row its writer could not have reached by reading; only a
    // writer with no read rule to apply has its links read as stored.
    const linksOf = (entity: AnyEntity) => {
      const relations: Readonly<Record<string, EntityMember>> = entity.relations
      return Object.values(relations).flatMap(relation => {
        if (relation._tag !== 'Relation' || relation.cardinality !== 'one') return []
        const isThis = (read: EntityMember) =>
          read.owner.token === relation.owner.token && read.key === relation.key
        const target = relation.target()
        const derived = Object.values(target.derived)
          .filter(
            member =>
              member._tag === 'Derived' &&
              Derivation.$match(member.derives, {
                Supplied: () => true,
                Count: ({ relation: read }) => isThis(read),
                Exists: ({ relation: read }) => isThis(read),
              }),
          )
          .map(({ key }) => key)
        return [{ key: relation.key, target: target.name, derived }]
      })
    }
    const pointersOf = (entity: AnyEntity): ReadonlyArray<string> =>
      linksOf(entity).flatMap(({ key, derived }) => (derived.length === 0 ? [] : [key]))
    /**
     * Each link of `entity` that a member of the row it points at is answered from, with
     * those members: the derived ones, and what the target's source says it reads
     * through the link (a list, the one row of a one-to-one).
     */
    const toldLinks = (
      entity: AnyEntity,
      through: (entity: string) => EntitySource<P, R>['through'],
    ) =>
      linksOf(entity).flatMap(({ key, target, derived }) => {
        const listed = [...(through(target) ?? [])].flatMap(([member, from]) =>
          from.some(read => read.entity === entity.name && read.key === key) ? [member] : [],
        )
        const fields = [...new Set([...derived, ...listed])]
        return fields.length === 0 ? [] : [{ key, fields }]
      })
    /** The links a delete of the row clears, by the Entity whose rows hold them. */
    const clearedKeys = (owner: string): ReadonlyArray<string> =>
      Entity.clearing(write.input.entity).flatMap(cleared =>
        cleared.owner.name === owner ? [cleared.relation.key] : [],
      )
    /** Every Entity a delete of the row removes rows of, by name. */
    const removable = new Map<string, AnyEntity>()
    const pointers = pointersOf(write.input.entity)
    // Every Entity a delete of this one removes rows of, by name, and what each points at
    // whose derived members the removal moves: the answer re-reads them as it does the row's.
    const cascadePointers = new Map<string, ReadonlyArray<string>>()
    if (kind.deletes) {
      const named = (entity: AnyEntity) =>
        Entity.restricting(entity)
          .map(({ relation, owner }) => `${owner.name}.${relation.key}`)
          .join(', ')
      const reach = (entity: AnyEntity): void => {
        for (const { owner } of Entity.cascading(entity)) {
          if (cascadePointers.has(owner.name)) continue
          // A row the cascade takes would need the refusal, or the clearing, too.
          if (Entity.clearing(owner).length > 0) {
            throw new Error(
              `[foldkit-remote-server] delete "${mutation.name}" removes ${write.input.entity.name}, whose cascade takes ${owner.name} rows, whose links ${Entity.clearing(
                owner,
              )
                .map(({ relation, owner: from }) => `${from.name}.${relation.key}`)
                .join(
                  ', ',
                )} clear (onDelete: 'setNull'); a cascade into such an Entity is not supported`,
            )
          }
          if (Entity.restricting(owner).length > 0) {
            throw new Error(
              `[foldkit-remote-server] delete "${mutation.name}" removes ${write.input.entity.name}, whose cascade takes ${owner.name} rows, which ${named(owner)} restricts (onDelete: 'restrict'); a cascade into a restricted Entity is not supported: restrict ${write.input.entity.name} instead, or cascade ${owner.name}'s pointers too`,
            )
          }
          cascadePointers.set(owner.name, pointersOf(owner))
          removable.set(owner.name, owner)
          reach(owner)
        }
      }
      reach(write.input.entity)
      if (cascadePointers.size > 0 && writer.cascades !== true) {
        throw new Error(
          `[foldkit-remote-server] delete "${mutation.name}" removes ${write.input.entity.name}, whose rows take ${[...cascadePointers.keys()].join(', ')} with them (onDelete: 'cascade'), but its writer does not remove them (cascades)`,
        )
      }
      if (Entity.restricting(write.input.entity).length > 0 && writer.restricts !== true) {
        throw new Error(
          `[foldkit-remote-server] delete "${mutation.name}" removes ${write.input.entity.name}, which ${named(write.input.entity)} restricts (onDelete: 'restrict'), but its writer does not refuse a row they point at (restricts)`,
        )
      }
      const cleared = Entity.clearing(write.input.entity)
      if (cleared.length > 0 && writer.clears !== true) {
        throw new Error(
          `[foldkit-remote-server] delete "${mutation.name}" removes ${write.input.entity.name}, whose rows ${cleared.map(({ relation, owner }) => `${owner.name}.${relation.key}`).join(', ')} point at (onDelete: 'setNull'), but its writer does not clear them (clears)`,
        )
      }
    }
    /** What a removed row pointed at that its removal moves, as refs. */
    const pointedBy = (row: CascadedRow): ReadonlyArray<EntityRef> =>
      (cascadePointers.get(row.entity) ?? []).flatMap(key =>
        Option.match(Option.flatten(Option.fromUndefinedOr(row.links[key])), {
          onNone: () => [],
          onSome: ref => [ref],
        }),
      )
    const seenLinks = (
      id: string,
      principal: P,
    ): Effect.Effect<Option.Option<Readonly<Record<string, unknown>>>, RemoteServerError, R> =>
      writer.read !== undefined
        ? Effect.map(
            writer.read({ id, fields: pointers, principal }),
            Option.map(({ values }) => values),
          )
        : writer.linked !== undefined
          ? writer.linked({ id, relations: pointers })
          : Effect.succeed(Option.none())
    const pointedAt = (
      id: string,
      principal: P,
    ): Effect.Effect<ReadonlyArray<EntityRef>, RemoteServerError, R> =>
      pointers.length === 0
        ? Effect.succeed([])
        : Effect.map(seenLinks(id, principal), held =>
            Option.match(held, {
              onNone: () => [],
              onSome: links =>
                pointers.flatMap(key => {
                  const ref = Object.hasOwn(links, key) ? links[key] : undefined
                  return typeof ref === 'string' ? [refParts(ref)] : []
                }),
            }),
          )
    /** The members `id`'s links, as stored, change on the rows they point at. */
    const storedMoves = (
      id: string,
      links: ReturnType<typeof toldLinks>,
      principal: P,
    ): Effect.Effect<Moved['changed'], RemoteServerError, R> => {
      if (links.length === 0) return Effect.succeed([])
      const keys = links.map(({ key }) => key)
      const held: Effect.Effect<
        Option.Option<Readonly<Record<string, unknown>>>,
        RemoteServerError,
        R
      > = writer.linked !== undefined
        ? writer.linked({ id, relations: keys })
        : writer.read !== undefined
          ? Effect.map(
              writer.read({ id, fields: keys, principal }),
              Option.map(({ values }) => values),
            )
          : Effect.succeed(Option.none())
      return Effect.map(held, found =>
        Option.toArray(found).flatMap(values =>
          links.flatMap(({ key, fields }) => {
            const ref = Object.hasOwn(values, key) ? values[key] : undefined
            return typeof ref === 'string' ? [{ ...refParts(ref), fields }] : []
          }),
        ),
      )
    }
    const naming = <A extends object>(outcome: A, pointed: ReadonlyArray<EntityRef>) =>
      pointed.length === 0 ? outcome : { ...outcome, pointed }
    return {
      mutation: mutation.name,
      writes: { entity: writer.entity, writer, write, undisclosed },
      Input: mutation.Input,
      Output: mutation.Output,
      Refusal: mutation.Refusal,
      run: ({
        input,
        principal,
        viewer,
        keys,
        operation,
        now,
        read,
        serves,
        shows,
        telling = Option.none(),
      }) => {
        const told = Option.match(telling, {
          onNone: () => [],
          onSome: through => toldLinks(write.input.entity, through),
        })
        const movesBefore = (id: string) => storedMoves(id, told, principal)
        // The write has committed: its links unread leave a subscriber behind, and refuse no one.
        const movesAfter = (id: string) =>
          Effect.catchCause(storedMoves(id, told, principal), cause =>
            Effect.as(Diagnostics.report(publishFailed(mutation.name, cause)), []),
          )
        /** A path from the viewer, read through the server's sources: a row hidden or gone is null. */
        const context = Write.contextValues(write, { viewer, now: Option.some(now) }, (row, key) =>
          Effect.map(read(row, [key]), found =>
            Held.of(
              Option.match(found, {
                onNone: () => null,
                // A withheld member is missing: never `Object`'s of the same name.
                onSome: values => (Object.hasOwn(values, key) ? values[key] : undefined),
              }),
            ),
          ),
        )
        // A member set from who asks, with nothing to set it from: a visitor is
        // asked to sign in, anyone else refused (#403).
        const unfilled = Option.isNone(viewer)
          ? RemoteServer.unauthenticated()
          : RemoteServer.forbid()
        const given = input as never
        const refusedAs = (refused: {
          readonly rule: Option.Option<string>
          readonly message: string
          readonly path: ReadonlyArray<string>
        }) =>
          RemoteServer.refuse(
            mutation,
            {
              _tag: 'Invalid',
              // A write is judged by its own Entity, whichever row it writes.
              entity: Option.some(write.input.entity.name),
              rule: refused.rule,
              message: refused.message,
              path: refused.path,
            },
            refused.message,
          )
        /** What the input binds to, refused where a field does not accept what its key was given. */
        const fitting = <A>(bound: Result.Result<A, Unwritable>) =>
          Effect.mapError(Effect.fromResult(bound), ({ field, message }) =>
            refusedAs({ rule: Option.none(), message, path: [field] }),
          )
        const conflict = (bound: { readonly entity: string; readonly id: string }) =>
          RemoteServer.refuse(
            mutation,
            { _tag: 'Conflict' },
            `${bound.entity} ${bound.id} changed since it was read`,
          )
        // The body reads the input as a query's does: encoded, by its keys.
        const when = Option.match(write.when, {
          onNone: () => Effect.succeed(Option.none<WriteWhen>()),
          onSome: body =>
            encodeInput(given).pipe(
              Effect.map(encoded => Option.some({ body, input: encoded })),
              Effect.mapError(
                () => new RemoteServerError({ message: `${mutation.name}'s input did not encode` }),
              ),
            ),
        })
        const unmet =
          (bound: { readonly entity: string; readonly id: string }) =>
          (): Effect.Effect<never, RemoteServerError | MutationRefused> =>
            Option.isNone(write.when)
              ? // A writer unmet with no precondition to meet is wrong, and the
                // mutation declares no such refusal: the server's error, not one.
                Effect.fail(
                  new RemoteServerError({
                    message: `${writer.entity}'s writer refused ${mutation.name}, which has no precondition, as unmet`,
                  }),
                )
              : Effect.fail(
                  RemoteServer.refuse(
                    mutation,
                    { _tag: 'Unmet' },
                    `${bound.entity} ${bound.id} does not hold what ${mutation.name} asks of it`,
                  ),
                )
        const showsAll = (fields: ReadonlyArray<string>) =>
          Effect.map(shows(writer.entity, fields), shown => {
            const seen = new Set(shown)
            return fields.every(field => seen.has(field))
          })
        /**
         * What the client is told of a row its writer refused: the writer's words
         * where each field they rest on was `given` in its input or is shown to it
         * on every row. Otherwise only that the row would be invalid: a rule's
         * name, its message or its path tells of the values it judged. What the
         * words rest on must be known: a rule this write is not judged by, one that
         * reads another row, or neither a rule nor a path, says nothing of it.
         * Where they rest only on another name of a value given, one not shown to the
         * client, it is told which member it gave, and not that name.
         */
        const toldOf = (
          refused: RemoteInvalid,
          given: Readonly<Record<string, unknown>>,
        ): Effect.Effect<MutationRefused, RemoteServerError> => {
          const own = new Set(Object.keys(given))
          const unset = (keys: ReadonlyArray<string>) => keys.filter(key => !own.has(key))
          const givenAs = ({
            before,
            after,
          }: Record<'before' | 'after', ReadonlyArray<string>>): ReadonlyArray<string> => {
            if (before.length > 0) return []
            const names = after.map(key => stored.others(key).filter(name => own.has(name)))
            return names.every(found => found.length > 0) ? [...new Set(names.flat())] : []
          }
          type Rests = Option.Option<Record<'before' | 'after', ReadonlyArray<string>>>
          const restsOn: Rests = Option.match(refused.rule, {
            onNone: () =>
              refused.path.length === 0
                ? Option.none()
                : Option.some({ before: [], after: unset(refused.path) }),
            onSome: rule => {
              const broken = judged.filter(held => held.id === rule)
              return broken.length === 0 || broken.some(held => beyond.has(held))
                ? Option.none()
                : Option.some({
                    before: broken.flatMap(({ before }) => before),
                    after: unset([
                      ...broken.flatMap(({ after, path }) => [...after, ...path]),
                      ...refused.path,
                    ]),
                  })
            },
          })
          return Effect.map(
            Option.match(restsOn, {
              onNone: () => Effect.succeed(false),
              onSome: ({ before, after }) => showsAll([...before, ...after]),
            }),
            may =>
              refusedAs(
                may
                  ? refused
                  : {
                      rule: Option.none(),
                      message: 'The row would be invalid',
                      path: Option.match(restsOn, { onNone: () => [], onSome: givenAs }),
                    },
              ),
          )
        }
        const invalid = <A>(
          given: Readonly<Record<string, unknown>>,
          writing: Effect.Effect<
            A,
            | RemoteServerError
            | RemoteForbidden
            | RemoteUnauthenticated
            | MutationRefused
            | RemoteInvalid,
            R
          >,
        ) =>
          Effect.catchTag(writing, 'RemoteInvalid', refused =>
            Effect.flatMap(toldOf(refused, given), Effect.fail),
          )
        // The revision an update left the row at, as its writer answered it (`EntityWriter.revision`).
        const revisionOf = (values: Readonly<Record<string, unknown>>): Option.Option<number> => {
          const field = writer.revision
          const revision =
            field === undefined || !Object.hasOwn(values, field) ? undefined : values[field]
          return typeof revision === 'number' && Number.isFinite(revision)
            ? Option.some(revision)
            : Option.none()
        }
        const answered = (
          bound: BoundWrite,
          values: Readonly<Record<string, unknown>>,
          revision: Option.Option<number> = Option.none(),
        ) => {
          const read = writer.read
          const shown =
            read === undefined
              ? Effect.succeed(Option.some(values))
              : Effect.map(
                  read({ id: bound.id, fields: Object.keys(values), principal }),
                  Option.map(record => record.values),
                )
          return Effect.map(
            shown,
            Option.match({
              onNone: () => ({
                output: {},
                entities: [],
                connections: [],
                deleted: [{ entity: bound.entity, id: bound.id }],
              }),
              onSome: seen => ({
                output: {},
                // A revision is the writer's, of the row it wrote: no field, so no read rule cuts it.
                entities: [
                  {
                    entity: bound.entity,
                    id: bound.id,
                    values: seen,
                    ...Option.match(revision, {
                      onNone: () => ({}),
                      onSome: revision => ({ revision }),
                    }),
                  },
                ],
                connections: [],
                deleted: [],
              }),
            }),
          )
        }
        // What a ledger tells a retry from another use of its operation id by.
        const request = encodeRequest(given).pipe(
          Effect.map(encoded => JSON.stringify([mutation.name, keys ?? null, encoded])),
          Effect.mapError(
            () => new RemoteServerError({ message: `${mutation.name}'s input did not encode` }),
          ),
        )
        return Match.value(write).pipe(
          Match.tagsExhaustive({
            Update: () =>
              Effect.gen(function* () {
                const named = yield* fitting(Write.bind(write, given, keys))
                const expect = yield* fitting(Write.expected(write, given))
                // Decided by who asks alone, before any row is read: a refusal says nothing of one.
                for (const { field, into, from } of undisclosed) {
                  if (!Object.hasOwn(named.assignments, field)) continue
                  if (serves(writer.entity, into).length === 0) continue
                  if (!(yield* showsAll(from))) {
                    return yield* Effect.fail(RemoteServer.forbid())
                  }
                }
                // An update sets what its Entity sets `on: 'write'`, whichever keys it names.
                const set = yield* context
                if (set.unfilled.length > 0) return yield* Effect.fail(unfilled)
                const bound = {
                  ...named,
                  values: { ...named.values, ...set.values },
                  links: { ...named.links, ...set.links },
                }
                const before = yield* pointedAt(bound.id, principal)
                const from = yield* movesBefore(bound.id)
                if (
                  write.increments.length + write.assignments.length > 0 &&
                  write.expect === undefined &&
                  Option.isNone(operation)
                ) {
                  // The ledger keys a write by its operation: with none, a retry could add twice.
                  return yield* tell(
                    `${mutation.name} moves a field with no revision, so it needs an operation id`,
                  )
                }
                const written = yield* invalid(
                  { id: named.id, ...named.values, ...named.links },
                  Effect.catchTag(
                    writer.update({
                      entity: write.input.entity,
                      id: bound.id,
                      operation,
                      request: yield* request,
                      values: bound.values,
                      increments: bound.increments,
                      assignments: bound.assignments,
                      links: bound.links,
                      expect,
                      when: yield* when,
                      ensures: Option.getOrUndefined(write.ensures),
                      principal,
                    }),
                    'RemoteUnmet',
                    unmet(bound),
                  ),
                )
                if (Option.isSome(written)) {
                  // The write may give its row another id: the row is there now, and gone from the old one.
                  const given = written.value['id']
                  const id = given === undefined ? bound.id : String(given)
                  const answer = yield* answered(
                    { ...bound, id },
                    written.value,
                    revisionOf(written.value),
                  )
                  const left = id === bound.id ? [] : [{ entity: bound.entity, id: bound.id }]
                  const moved = { changed: [...from, ...(yield* movesAfter(id))], deleted: [] }
                  return naming({ ...answer, deleted: [...left, ...answer.deleted], moved }, [
                    ...before,
                    ...(yield* pointedAt(id, principal)),
                  ])
                }
                return yield* Option.isSome(expect)
                  ? Effect.fail(conflict(bound))
                  : // The id is the caller's own, and a row hidden from its writer reads alike.
                    Effect.fail(tell(`No ${bound.entity} ${bound.id} to update`))
              }),
            // Written whole: there is no row a client could have changed some keys of.
            Insert: () =>
              Effect.gen(function* () {
                const bound = yield* fitting(Write.bind(write, given))
                const set = yield* context
                // A visitor, a viewer of another Entity, or a path reaching no row.
                if (set.unfilled.length > 0) return yield* Effect.fail(unfilled)
                const row = yield* invalid(
                  { id: bound.id, ...bound.values, ...bound.links },
                  writer
                    .insert({
                      entity: write.input.entity,
                      id: bound.id,
                      values: { ...bound.values, ...set.values },
                      links: { ...bound.links, ...set.links },
                      operation,
                      request: yield* request,
                      ensures: Option.getOrUndefined(write.ensures),
                      principal,
                    })
                    .pipe(
                      // Built from the request alone: the row there may be hidden from who asked.
                      Effect.catchTag('RemoteTaken', () =>
                        Effect.fail(
                          RemoteServer.refuse(
                            mutation,
                            {
                              _tag: 'Taken',
                              entity: bound.entity,
                              id: bound.id,
                            },
                            `${bound.entity} ${bound.id} is already taken`,
                          ),
                        ),
                      ),
                    ),
                )
                const moved = { changed: yield* movesAfter(bound.id), deleted: [] }
                return naming(
                  { ...(yield* answered(bound, row)), moved },
                  yield* pointedAt(bound.id, principal),
                )
              }),
            Delete: () =>
              Effect.gen(function* () {
                const bound = yield* fitting(Write.bind(write, given))
                const expect = yield* fitting(Write.expected(write, given))
                const before = yield* pointedAt(bound.id, principal)
                const from = yield* movesBefore(bound.id)
                const outcome = yield* Effect.catchTag(
                  writer.delete({ id: bound.id, expect, when: yield* when, principal }),
                  'RemoteUnmet',
                  unmet(bound),
                )
                /** What a row gone with it pointed at. */
                const goneMoves = ({ entity, links }: CascadedRow): Moved['changed'] => {
                  const removed = removable.get(entity)
                  if (removed === undefined || Option.isNone(telling)) return []
                  return toldLinks(removed, telling.value).flatMap(({ key, fields }) =>
                    Option.match(Option.flatten(Option.fromUndefinedOr(links[key])), {
                      onNone: () => [],
                      onSome: ref => [{ ...ref, fields }],
                    }),
                  )
                }
                const gone = (cascaded: ReadonlyArray<CascadedRow>) => ({
                  output: {},
                  entities: [],
                  connections: [],
                  deleted: [
                    { entity: bound.entity, id: bound.id },
                    ...cascaded.map(({ entity, id }) => ({ entity, id })),
                  ],
                })
                return yield* DeleteOutcome.$match(outcome, {
                  // Gone already is gone: only a revision the row moved past refuses.
                  Moved: () => Effect.fail(conflict(bound)),
                  // Named by the relation alone: the rows pointing may be hidden from who asked.
                  Referenced: ({ entity, relation }) =>
                    Effect.fail(
                      RemoteServer.refuse(
                        mutation,
                        Refusal.referenced.make({ entity, relation }),
                        `${bound.entity} ${bound.id} is still pointed at through ${entity}.${relation}`,
                      ),
                    ),
                  // A delete that wrote nothing (the row gone, or hidden from its
                  // writer) names nothing more, so it answers alike either way.
                  Absent: () => Effect.succeed(gone([])),
                  // A row whose link was cleared is read again, so its answer shows the link gone.
                  Deleted: ({ cascaded, cleared, unseen }) => {
                    const moved = {
                      changed: [
                        ...from,
                        ...[...cascaded, ...unseen.cascaded].flatMap(goneMoves),
                        ...[...cleared, ...unseen.cleared].map(row => ({
                          ...row,
                          fields: clearedKeys(row.entity),
                        })),
                      ],
                      deleted: unseen.cascaded.map(({ entity, id }) => ({ entity, id })),
                    }
                    return Effect.succeed(
                      naming({ ...gone(cascaded), moved }, [
                        ...before,
                        ...cascaded.flatMap(pointedBy),
                        ...cleared,
                      ]),
                    )
                  },
                })
              }),
          }),
        )
      },
    }
  },

  /**
   * A query's source over `run`. A query declared with a body
   * (`Query.define`) is held to what it orders by and compares with its
   * input: `make` refuses it where a source does not serve such a member, and
   * a request by someone who may not read one is `Forbidden`, since the order
   * of the rows, or which are there, would tell them of it. `discloses` names
   * the members that is meant for (`{ discloses: [Part.fields.cost] }`); `run`
   * then keeps their values out of its cursors. `tellsOf` names the other Entities whose
   * rows a `run` with no body reads (`[]` for none), without which `serveFetch` keeps no
   * answer of it; a body says its own, and one that reads the viewer is never kept.
   */
  query: <P = unknown, R = never, Input = unknown>(
    query: QueryDescriptor<string, Input, ConnectionSpec>,
    run: (context: {
      readonly input: Input
      readonly window: QueryWindow
      readonly principal: P
      /** As `EntitySourceContext.viewer`. */
      readonly viewer?: Option.Option<EntityRef> | undefined
      readonly select?: RelationRequirement | undefined
    }) => Effect.Effect<QueryPage, RemoteServerError, R>,
    options: {
      readonly discloses?: ReadonlyArray<Discloses>
      readonly tellsOf?: ReadonlyArray<{ readonly name: string }>
    } = {},
  ): QuerySource<P, R> => ({
    query: query.name,
    entity: query.Result.entity,
    ...(query.body === undefined && options.discloses === undefined
      ? {}
      : { asks: queryAsks<P>(query, options) }),
    ...Option.match(entitiesRead(query.body, options.tellsOf), {
      onNone: () => ({}),
      onSome: tellsOf => ({ tellsOf }),
    }),
    Input: query.Input,
    ...(query.cache === undefined ? {} : { cache: query.cache }),
    run: context =>
      run({
        input: context.input as Input,
        window: context.window,
        principal: context.principal,
        viewer: context.viewer,
        ...(context.select === undefined ? {} : { select: context.select }),
      }),
  }),

  /** Records in the order `ids` asks for them, as the server answers what a source reads. */
  inOrder,

  /** What a source of a query's own making says its answers tell of: its `asks`. */
  queryAsks,

  /** What an entity source says its relations' lists tell of: its `asks`. */
  relationAsks,

  /**
   * Reads through `source` as the read handlers and the live hub do: only the
   * asked fields the source declares and its `authorize` allows, each record
   * through its `filter` and holding no other field. None when the principal
   * may read none of the fields asked. What a live source of its own reads
   * with, so it sends no more than a read would.
   */
  readAs,

  /**
   * Reads the rows of `source` a live subscriber's `requirements` ask for, by id:
   * each through `readAs`, with the window of each page, answered under the name the
   * page was asked by. None for a row not there to the principal; a row it may read
   * no asked field of is left out. What a live source opens a stream with.
   */
  readAsked,

  /**
   * The fields of `fields` that `readAs` reads for `principal`: those the
   * source declares and its `authorize` allows, in the order asked. Asks
   * nothing of the store.
   */
  allowedFields,

  /** Streams live entity patches for a client's live requirements. */
  live: <P = unknown, R = never>(
    entity: EntityName,
    options: { readonly subscribe: LiveSource<P, R>['subscribe'] },
  ): LiveSource<P, R> => ({
    entity: entity.name,
    subscribe: options.subscribe,
  }),

  /**
   * A `LiveHub` over entity sources. Pass it to `handlers` as `live`, and every
   * mutation's answered patches and deletions are published to it; call
   * `hub.changed(ref, fields)` yourself only for a write that is not a
   * mutation (a database trigger, a job). Each subscriber that selects any of
   * those fields receives them, re-read through the entity source under its
   * own principal.
   */
  liveHub,

  /**
   * The server: its sources by name. `viewer` says who asks, as a row
   * (`principal => Option.some(Remote.ref(User, principal.id))`), or none for
   * a visitor: what a declared write's `Expr.viewer` sets. A server
   * registering such an insert without one is refused here. It is also whom
   * each answer says it is for (`principal`, the row's key), which a durable
   * write carries back: one made for another viewer than who asks is refused
   * before it runs (`RemotePrincipalChanged`). A server without `viewer`
   * names no one in its answers, and refuses a write that names someone,
   * since it cannot check it; a write that names no one runs (#405).
   *
   * `clockSkew` is how far from this server's clock a client's time (the
   * `now` a write is sent with, when the reader acted) may be and still be
   * the write's time: 60 seconds unless given, and `0` to never take it. A
   * time beyond it is replaced by the server's own, and reported as
   * `ClockSkewed`. It bounds how far a client can backdate or postdate a row.
   */
  make: <P = unknown, R = never>(config: {
    readonly entities: readonly EntitySource<P, R>[]
    readonly mutations?: readonly MutationSource<P, R>[]
    readonly queries?: readonly QuerySource<P, R>[]
    readonly live?: readonly LiveSource<P, R>[]
    readonly viewer?: ((principal: P) => Option.Option<EntityRef>) | undefined
    readonly clockSkew?: Duration.Input | undefined
  }): ServerDefinition<P, R> => {
    // A path from the viewer is read through the sources this server mounts.
    const served = new Set(config.entities.map(source => source.entity))
    for (const source of config.mutations ?? []) {
      const reads = source.writes === undefined ? [] : Write.contextReads(source.writes.write)
      const unserved = reads.filter(entity => !served.has(entity))
      if (unserved.length > 0) {
        throw new Error(
          `[foldkit-remote-server] write "${source.mutation}" sets a member from a path through ${unserved.join(', ')}, which no source of this server serves; mount one in entities`,
        )
      }
    }
    for (const { mutation, writes } of config.mutations ?? []) {
      const source = config.entities.find(({ entity }) => entity === writes?.entity)
      if (writes === undefined || source === undefined) continue
      for (const { into, from } of writes.undisclosed) {
        const served = new Set(servedFields(source, from))
        const unserved = from.filter(key => !served.has(key))
        const read = servedFields(source, into)
        if (read.length === 0 || unserved.length === 0) continue
        const name = writes.entity
        throw new Error(
          `[foldkit-remote-server] write "${mutation}" computes "${read[0]}" from ${unserved.map(key => `"${key}"`).join(', ')}, which the source of ${name} does not serve, so whoever reads "${read[0]}" would learn of it; if that is meant, say so where the write is served: { discloses: [${unserved.map(key => `${name}.fields.${key}`).join(', ')}] }`,
        )
      }
    }
    const isServed = ({ entity, key }: Asked): boolean => {
      const source = config.entities.find(each => each.entity === entity)
      return source !== undefined && servedFields(source, [key]).length > 0
    }
    for (const { entity, asks } of config.entities) {
      for (const [relation, asked] of asks ?? []) {
        const unserved = asked.filter(each => !isServed(each))
        if (unserved.length === 0) continue
        throw new Error(
          `[foldkit-remote-server] ${entity}'s "${relation}" is ordered by ${unserved.map(({ entity, key }) => `${entity}.${key}`).join(', ')}, which no source of this server serves, so whoever reads the list would learn of it; serve it, or, if that is meant, name it in the \`discloses\` of the source of ${entity}`,
        )
      }
    }
    for (const { query, asks } of config.queries ?? []) {
      const unserved = (asks?.members ?? []).filter(
        each => (each.by === 'Order' || each.chosen) && !isServed(each),
      )
      const said = (how: Asked['by'], verb: string): ReadonlyArray<string> => {
        const names = new Set(
          unserved.filter(({ by }) => by === how).map(({ entity, key }) => `${entity}.${key}`),
        )
        return names.size === 0 ? [] : [`${verb} ${[...names].join(', ')}`]
      }
      if (unserved.length > 0) {
        throw new Error(
          `[foldkit-remote-server] query "${query}" ${[...said('Order', 'orders by'), ...said('Filter', 'compares its input with')].join(' and ')}, which no source of this server serves, so whoever reads the list would learn of it; serve it, or, if that is meant, name it in the query's \`discloses\``,
        )
      }
    }
    if (config.viewer === undefined) {
      const viewing = (config.mutations ?? []).find(source =>
        (source.writes?.write.context ?? []).some(({ value }) => value.term === 'viewer'),
      )
      if (viewing !== undefined) {
        throw new Error(
          `[foldkit-remote-server] write "${viewing.mutation}" sets a member to whoever asks (Expr.viewer), but the server has no viewer; give RemoteServer.make a viewer`,
        )
      }
      const reading = config.entities.find(source => (source.perViewer ?? []).length > 0)
      if (reading !== undefined) {
        throw new Error(
          `[foldkit-remote-server] ${reading.entity}'s ${reading.perViewer!.join(', ')} depend on who reads them (Derived.exists), but the server has no viewer; give RemoteServer.make a viewer`,
        )
      }
    }
    return {
      entities: new Map(config.entities.map(source => [source.entity, source])),
      mutations: new Map((config.mutations ?? []).map(source => [source.mutation, source])),
      queries: new Map((config.queries ?? []).map(source => [source.query, source])),
      live: new Map((config.live ?? []).map(source => [source.entity, source])),
      viewer: config.viewer,
      // Read here, so a bound that is no duration fails where it is given.
      ...(config.clockSkew === undefined
        ? {}
        : { clockSkew: Duration.fromInputUnsafe(config.clockSkew) }),
    }
  },

  /**
   * Checks every source name against the declared domain, so an undeclared
   * entity/query/mutation fails at startup rather than returning nothing at
   * call time.
   */
  validate: (
    domain: Pick<RemoteDescriptor, 'registry'>,
    server: ServerDefinition<any, any>,
  ): void => {
    const assertDeclared = (
      kind: string,
      declared: ReadonlyMap<string, unknown>,
      names: Iterable<string>,
    ): void => {
      for (const name of names) {
        if (!declared.has(name))
          throw new Error(`RemoteServer: ${kind} "${name}" is not declared in the Remote domain`)
      }
    }
    assertDeclared('entity', domain.registry.entities, server.entities.keys())
    assertDeclared('query', domain.registry.queries, server.queries.keys())
    assertDeclared('mutation', domain.registry.mutations, server.mutations.keys())
  },

  /**
   * Reads entity requirements through the entity sources, level by level,
   * following relations as `FoldkitRemoteRead` does. Shared by the read
   * handler and the query handler's payload: a query page's items are just
   * requirements the page names, so one response carries both.
   */
  readHelper: <P, R>(
    server: ServerDefinition<P, R>,
    principal: P,
    options: HandlerOptions<P, R>,
    requests: ReadonlyArray<Requirement>,
  ): Effect.Effect<
    {
      readonly entities: Array<{
        readonly entity: string
        readonly id: string
        readonly values: Record<string, unknown>
      }>
      readonly settled: Array<{
        readonly entity: string
        readonly id: string
        readonly fields: Array<string>
      }>
    },
    RemoteReadError,
    R
  > =>
    Effect.gen(function* () {
      const entities: Array<{
        readonly entity: string
        readonly id: string
        readonly values: Record<string, unknown>
      }> = []
      const settled = new Map<string, { entity: string; id: string; fields: Set<string> }>()
      const settle = (entity: string, id: string, fields: ReadonlyArray<string>): void => {
        if (fields.length === 0) return
        const key = entityKey(entity, id)
        const entry = settled.get(key) ?? { entity, id, fields: new Set<string>() }
        for (const field of fields) entry.fields.add(field)
        settled.set(key, entry)
      }
      const fetched = new Map<string, Set<string>>()
      const fetchedValues = new Map<string, Record<string, unknown>>()
      const viewer = viewerOf(server, principal)
      const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
      const maxIds = Math.max(1, options.maxIdsPerEntity ?? DEFAULT_MAX_IDS_PER_ENTITY)

      const over = checkIdsPerEntity(requests, maxIds)
      if (over !== undefined) {
        return yield* new RemoteReadError({ message: `Too many "${over}" ids in one read batch` })
      }
      const paged = checkPagesPerRelation(requests)
      if (paged !== undefined) {
        return yield* new RemoteReadError({ message: `Too many pages of "${paged}" in one read` })
      }

      let pending: ReadonlyArray<Requirement> = requests
      for (let depth = 0; pending.length > 0; depth++) {
        if (depth > maxDepth) {
          return yield* new RemoteReadError({
            message: `Nested selection deeper than ${maxDepth} relation levels`,
          })
        }
        const next: Requirement[] = []

        const follow = (
          values: Record<string, unknown>,
          relations: Readonly<Record<string, RelationRequirement>>,
        ): void => {
          for (const [field, relation] of Object.entries(relations)) {
            if (!Object.hasOwn(values, field)) continue
            for (const ref of refsIn(values[field])) {
              if (ref.entity !== relation.entity) continue
              const key = entityKey(relation.entity, ref.id)
              const read = fetched.get(key)
              const fields = relation.fields.filter(name => read?.has(name) !== true)
              if (fields.length > 0) {
                next.push({
                  entity: relation.entity,
                  id: ref.id,
                  fields,
                  ...(relation.windows === undefined ? {} : { windows: relation.windows }),
                  ...(relation.relations === undefined ? {} : { relations: relation.relations }),
                })
              } else if (relation.relations !== undefined) {
                follow(fetchedValues.get(key) ?? {}, relation.relations)
              }
            }
          }
        }

        for (const { ids, slice, renames } of groupByEntity(pending)) {
          const name = slice.entity
          const source = server.entities.get(name)
          if (source === undefined) continue
          const failed = failingAs(`read ${name}`, said => new RemoteReadError(said))
          const hidden = yield* withheld(server, name, principal).pipe(
            Effect.catchTag('RemoteServerError', failed.source),
          )
          const allowed = allowedFields(source, principal, slice.fields).filter(
            field => !hidden.has(field),
          )
          const allowedSet = new Set(allowed)
          const idList = [...ids.keys()]
          for (const [id, asked] of ids) {
            settle(
              name,
              id,
              [...asked]
                .filter(field => !allowedSet.has(field))
                .map(field => renamed(renames, field)),
            )
          }
          if (allowed.length === 0) continue

          const windows = windowsOf(slice.windows, allowed)
          const records = yield* readFiltered(source, principal, idList, allowed, asked =>
            Effect.map(
              Effect.forEach(
                Array.from({ length: Math.ceil(idList.length / maxIds) }, (_, chunk) =>
                  idList.slice(chunk * maxIds, (chunk + 1) * maxIds),
                ),
                chunk => source.read({ ids: chunk, ...asked, principal, viewer, ...windows }),
              ),
              chunks => chunks.flat(),
            ),
          ).pipe(Effect.catchTag('RemoteServerError', failed.source))

          for (const record of records) {
            const values: Record<string, unknown> = Object.create(null)
            const omitted: string[] = []
            const asked = ids.get(record.id)
            for (const field of allowed) {
              if (Object.hasOwn(record.values, field))
                values[renamed(renames, field)] = record.values[field]
              else if (asked?.has(field) === true) omitted.push(renamed(renames, field))
            }
            entities.push({
              entity: name,
              id: record.id,
              values,
              ...(record.revision === undefined ? {} : { revision: record.revision }),
            })
            settle(name, record.id, omitted)

            const key = entityKey(name, record.id)
            const known = fetched.get(key) ?? new Set<string>()
            for (const field of allowed) known.add(renamed(renames, field))
            fetched.set(key, known)
            fetchedValues.set(key, { ...fetchedValues.get(key), ...values })

            follow(values, slice.relations ?? {})
          }
        }
        pending = next.flatMap(request => {
          const read = fetched.get(entityKey(request.entity, request.id))
          const fields = request.fields.filter(field => read?.has(field) !== true)
          return fields.length === 0 ? [] : [{ ...request, fields }]
        })
      }

      return {
        entities,
        settled: [...settled.values()].map(entry => ({ ...entry, fields: [...entry.fields] })),
      }
    }),

  /**
   * Answers one JSON request through `handlers`: what an HTTP endpoint, a
   * worker or a server in the page calls with the body it received, parsed.
   * The request and its payload are decoded by the protocol's own schemas
   * before a handler sees them, so an operation name is one of Remote's three
   * and nothing else. A body that is not a request is a 400; a caller who
   * could not be told a 401; a refusal of who is asking a 403; a write made
   * for someone else (`RemotePrincipalChanged`) a 409; a mutation's
   * declared refusal a 422, or a 409 when it is `Refusal.taken`; a handler's
   * failure a 500 with its message, and the `incident` it carries; a defect
   * a 500 that says nothing of it but the `incident` its cause was reported
   * under, as a `ServerDefect` (`Diagnostics`, by default the log).
   * `Remote.json` and `Remote.http` are the other end.
   */
  answer: <R>(
    handlers: RemoteRpcClient<R>,
    body: unknown,
  ): Effect.Effect<
    {
      readonly status: 200 | 400 | 401 | 403 | 409 | 422 | 500
      readonly body: RemoteJsonAnswer
    },
    never,
    R
  > => {
    const asked = {
      read: (payload: unknown) =>
        Schema.decodeUnknownEffect(ReadBatch)(payload).pipe(
          Effect.flatMap(handlers.FoldkitRemoteRead),
          Effect.flatMap(
            asJson(
              ReadBatchResult,
              answer =>
                `read ${[...new Set(answer.entities.map(({ entity }) => entity))].join(', ')}`,
              said => new RemoteReadError(said),
            ),
          ),
        ),
      query: (payload: unknown) =>
        Schema.decodeUnknownEffect(QueryRequest)(payload).pipe(
          Effect.flatMap(request =>
            Effect.flatMap(
              handlers.FoldkitRemoteQuery(request),
              asJson(
                QueryResult,
                () => `query ${request.query}`,
                said => new RemoteQueryError(said),
              ),
            ),
          ),
        ),
      mutate: (payload: unknown) =>
        Schema.decodeUnknownEffect(MutationRequest)(payload).pipe(
          Effect.flatMap(request =>
            Effect.flatMap(
              handlers.FoldkitRemoteMutate(request),
              asJson(
                MutationResult,
                () => `mutate ${request.mutation}`,
                said => new RemoteMutationError(said),
              ),
            ),
          ),
        ),
    }
    return Schema.decodeUnknownEffect(RemoteJsonRequest)(body).pipe(
      Effect.flatMap(({ operation, payload }): Effect.Effect<unknown, AnswerError, R> =>
        asked[operation](payload),
      ),
      Effect.map(result => ({ status: 200 as const, body: { result } })),
      Effect.catchTag('SchemaError', error =>
        Effect.succeed({ status: 400 as const, body: { error: error.message } }),
      ),
      Effect.catchTag('Unauthenticated', error => Effect.succeed(unauthenticatedAnswer(error))),
      // Not the asker's refusal, and not the write's: who is signed in changed.
      Effect.catchTag('PrincipalChanged', error =>
        Effect.succeed({
          status: 409 as const,
          body: { error: error.message, principalChanged: {} },
        }),
      ),
      Effect.catchTag('Forbidden', error =>
        Effect.succeed({
          status: 403 as const,
          body: {
            // The reason is written for the caller; the message may be anyone's.
            error: error.reason ?? 'Forbidden',
            forbidden: error.reason === undefined ? {} : { reason: error.reason },
          },
        }),
      ),
      // A refusal is the mutation's answer, not a failure of the server.
      Effect.catchTag('RemoteMutationError', error =>
        Effect.succeed(
          error.refusal === undefined
            ? { status: 500 as const, body: failureBody(error) }
            : {
                status:
                  Refusal.isTaken(error.refusal) || Refusal.isReferenced(error.refusal)
                    ? (409 as const)
                    : (422 as const),
                body: { error: error.message, refusal: error.refusal },
              },
        ),
      ),
      Effect.catch(error => Effect.succeed({ status: 500 as const, body: failureBody(error) })),
      // A defect is a bug on this side: the caller learns there was one, not what,
      // and whoever runs the server learns what.
      Effect.catchCause(cause =>
        Effect.map(internalFailure('request', cause), said => ({
          status: 500 as const,
          body: failureBody(said),
        })),
      ),
    )
  },

  /**
   * Compiles the server into Remote's RPC handlers, answering as `principal`:
   * a value, or a Context key (`G.Principal`) read on each call, which
   * authentication provides per request. Unknown entities, entities with no
   * allowed fields, and unknown mutations return an error or nothing rather
   * than leaking existence.
   */
  handlers: <P, R, I = never>(
    server: ServerDefinition<P, R>,
    principal: P | Context.Key<I, P>,
    options: HandlerOptions<P, R> = {},
  ): RemoteRpcClient<R | I> => {
    // A Context key is read on each call, so one handler set answers every request.
    const asking: Effect.Effect<P, never, I> = Context.isKey(principal)
      ? principal
      : Effect.succeed(principal)
    const mutationFailing = (mutation: string) =>
      failingAs(
        `mutate ${servedOf(server.mutations, [mutation])}`,
        said => new RemoteMutationError(said),
      )
    const answering: RemoteRpcClient<R | I> = {
      FoldkitRemoteRead: Effect.fn('RemoteServer.FoldkitRemoteRead')(function* (payload) {
        const mismatch = protocolMismatch(payload.version)
        if (mismatch !== undefined) return yield* mismatch
        const caller = yield* asking
        return {
          ...(yield* RemoteServer.readHelper(server, caller, options, payload.requests)),
          ...answeredFor(server, caller),
        }
      }),

      FoldkitRemoteMutate: Effect.fn('RemoteServer.FoldkitRemoteMutate')(function* (payload) {
        const source = server.mutations.get(payload.mutation)
        if (source === undefined) {
          return yield* new RemoteMutationError({
            message: `Unknown mutation: ${payload.mutation}`,
          })
        }

        const input = yield* Schema.decodeUnknownEffect(source.Input)(payload.input).pipe(
          Effect.catchTag('SchemaError', () =>
            Effect.fail(new RemoteMutationError({ message: 'Invalid mutation input' })),
          ),
        )

        // Judged before the write runs, so its bounds are the request's, not the outcome's.
        const lists = admitLists(
          server,
          payload.lists ?? [],
          Math.max(1, options.maxIdsPerEntity ?? DEFAULT_MAX_IDS_PER_ENTITY),
        )
        const caller = yield* asking
        yield* madeFor(server, caller, Option.fromUndefinedOr(payload.principal))
        const failed = mutationFailing(payload.mutation)
        const outcome = yield* source
          .run({
            input,
            principal: caller,
            viewer: server.viewer === undefined ? Option.none() : server.viewer(caller),
            requestId: payload.requestId,
            operation: Option.fromUndefinedOr(payload.operation),
            now: yield* writeTime(server, payload.mutation, Option.fromUndefinedOr(payload.now)),
            read: withServices(rowAs(server, caller), yield* Effect.context<R>()),
            ...servedTo(server, caller, yield* Effect.context<R>()),
            keys: payload.keys,
            telling:
              options.live === undefined
                ? Option.none()
                : Option.some((entity: string) => server.entities.get(entity)?.through),
          })
          .pipe(
            Effect.catchTag('RemoteServerError', failed.source),
            Effect.catchTag('MutationRefused', refused =>
              refusalError(source.Refusal, payload.mutation, refused),
            ),
          )

        // The write has committed: an output its own Schema refuses is this side's bug, and
        // told as a failure it would have the client send the write again.
        const output = yield* Schema.encodeUnknownEffect(source.Output)(outcome.output).pipe(
          Effect.map(Option.some),
          Effect.catchCause(cause =>
            Effect.as(Diagnostics.report(answerUnsent(payload.mutation, cause)), Option.none()),
          ),
        )

        // The handler's values are the answer, but only of what the caller may read of
        // the row; what it must tell a caller who may not goes in `output`.
        const sent = yield* readablePatches(
          server,
          caller,
          options,
          payload.mutation,
          outcome.entities,
        )

        const read = yield* answerRead(
          server,
          caller,
          options,
          payload.shown ?? [],
          sent,
          outcome,
        ).pipe(
          // The write has committed: answering without the read leaves the
          // client to fetch those fields, where failing would have it retry.
          Effect.catchTag('RemoteReadError', error =>
            Diagnostics.report(answerUnread(payload.mutation, reasonOf(error))).pipe(
              Effect.as(Option.none()),
            ),
          ),
        )

        // Each list read after the write, as a query of it is; one that fails is
        // left out, for the client to ask for again.
        const answered = yield* Effect.forEach(lists, request =>
          answerQuery(server, caller, options, request).pipe(
            Effect.map(result => [{ request, result }]),
            Effect.catchTag('RemoteQueryError', error =>
              Diagnostics.report(
                answerUnread(payload.mutation, `list "${request.query}": ${reasonOf(error)}`),
              ).pipe(Effect.as([])),
            ),
          ),
        ).pipe(Effect.map(pages => pages.flat()))

        // What the mutation answers is what changed, so live subscribers hear it
        // without the handler naming it again, and of what a declared write moved on
        // the rows it points at. The write has committed by now: a failed publish is
        // logged, never the mutation's failure, which a client would retry, and keeps
        // no other from being sent.
        const hub = options.live
        if (hub !== undefined) {
          // A declared write's answer is the row as stored; a handler's is its own claim.
          const stored = source.writes !== undefined
          const deleted = new Map(
            [...outcome.deleted, ...(outcome.moved?.deleted ?? [])].map(row => [
              entityKey(row.entity, row.id),
              row,
            ]),
          )
          const moved = new Map<string, { readonly row: EntityRef; readonly fields: Set<string> }>()
          for (const { entity, id, fields } of outcome.moved?.changed ?? []) {
            const key = entityKey(entity, id)
            if (deleted.has(key)) continue
            const held = moved.get(key) ?? { row: { entity, id }, fields: new Set<string>() }
            for (const field of fields) held.fields.add(field)
            moved.set(key, held)
          }
          yield* Effect.forEach(
            [
              ...outcome.entities.map(patch =>
                hub.changed(
                  { entity: patch.entity, id: patch.id },
                  Object.keys(patch.values),
                  stored ? patch.values : undefined,
                ),
              ),
              ...[...deleted.values()].map(gone => hub.deleted(gone)),
              ...[...moved.values()].map(({ row, fields }) => hub.changed(row, [...fields])),
            ],
            publishing =>
              Effect.catchCause(publishing, cause =>
                Diagnostics.report(publishFailed(payload.mutation, cause)),
              ),
          )
        }

        // As with the output: what the wire cannot hold is left out and reported.
        const sendable = <A>(Part: Schema.Codec<A, unknown>, part: A) =>
          Schema.encodeEffect(Part)(part).pipe(
            Effect.as(Option.some(part)),
            Effect.catchCause(cause =>
              Effect.as(
                Diagnostics.report(answerUnsent(payload.mutation, cause)),
                Option.none<A>(),
              ),
            ),
          )
        const rows = yield* Effect.forEach(sent, patch =>
          // `sent` holds only rows the caller may read; a row's revision is no field, and goes with it.
          Effect.map(
            sendable(NormalizedEntity, {
              entity: patch.entity,
              id: patch.id,
              values: patch.values,
              ...(patch.revision === undefined ? {} : { revision: patch.revision }),
            }),
            // Named with nothing, the row is one the client knows the write reached.
            Option.getOrElse(() => ({ entity: patch.entity, id: patch.id, values: {} })),
          ),
        )
        const readBack = Option.isNone(read) ? read : yield* sendable(AnswerRead, read.value)
        const pages = (yield* Effect.forEach(answered, list => sendable(AnswerList, list))).flatMap(
          Option.toArray,
        )

        return {
          ...Option.match(output, { onNone: () => ({}), onSome: value => ({ output: value }) }),
          entities: rows,
          connections: outcome.connections,
          deleted: outcome.deleted.map(gone => ({ entity: gone.entity, id: gone.id })),
          ...Option.match(readBack, { onNone: () => ({}), onSome: value => ({ read: value }) }),
          ...(pages.length === 0 ? {} : { lists: pages }),
          ...answeredFor(server, caller),
        }
      }),

      FoldkitRemoteQuery: Effect.fn('RemoteServer.FoldkitRemoteQuery')(function* (payload) {
        const caller = yield* asking
        return {
          ...(yield* answerQuery(server, caller, options, payload)),
          ...answeredFor(server, caller),
        }
      }),

      FoldkitRemoteLive: payload => {
        const mismatch = protocolMismatch(payload.version)
        if (mismatch !== undefined) return Stream.fail(mismatch)
        // Admitted once, before any live source or the hub is asked, so every
        // live path is held to the bounds a read is.
        const maxIds = Math.max(1, options.maxIdsPerEntity ?? DEFAULT_MAX_IDS_PER_ENTITY)
        const refusal = liveRefusal(payload, maxIds)
        if (refusal !== undefined) return Stream.fail(refusal)
        const failed = failingAs(
          `live ${servedOf(
            server.entities,
            payload.requirements.map(request => request.entity),
          )}`,
          said => new RemoteLiveError(said),
        )
        return Stream.unwrap(
          Effect.gen(function* () {
            const admitted = yield* admitQueries(
              server,
              payload.queries ?? [],
              payload.requirements,
              maxIds,
            )
            const caller = yield* asking
            const viewer = viewerOf(server, caller)
            for (const { source, input } of admitted) {
              const may = yield* mayAsk(server, source, input, caller).pipe(
                Effect.catchTag('RemoteServerError', failed.source),
              )
              if (!may) return yield* new RemoteLiveRefused({ message: 'Forbidden' })
            }
            const cut = <Slice extends RelationRequirement>(slice: Slice) =>
              withoutWithheld(server, slice, caller).pipe(
                Effect.catchTag('RemoteServerError', failed.source),
              )
            const requirements = yield* Effect.forEach(payload.requirements, cut)
            const listed = yield* Effect.forEach(admitted, each =>
              Effect.map(cut(each.select), select => ({ ...each, select })),
            )
            const queries: ReadonlyArray<LiveQuery<R>> = listed.map(
              ({ request, select, source, input }) => ({
                identity: queryIdentity(request.query, request.input),
                select,
                edges: Effect.map(
                  source.run({ input, window: request.window, principal: caller, viewer, select }),
                  page => page.edges,
                ),
              }),
            )
            const entities = [
              ...new Set([
                ...payload.requirements.map(request => request.entity),
                ...queries.map(query => query.select.entity),
              ]),
            ]
            const streams: Array<Stream.Stream<LiveChangeValue, RemoteServerError, R>> =
              entities.flatMap(entity => {
                const source = server.live.get(entity)
                if (source === undefined) return []
                return [
                  source.subscribe({
                    requirements: requirements.filter(request => request.entity === entity),
                    queries: queries.filter(query => query.select.entity === entity),
                    after: payload.after,
                    principal: caller,
                    viewer,
                  }),
                ]
              })
            if (options.live !== undefined) {
              streams.push(
                options.live.subscribe({
                  requirements,
                  after: payload.after,
                  principal: caller,
                  viewer,
                }),
              )
            }
            // An entity with no live source simply contributes nothing; the client's
            // planner refetches it rather than the stream failing.
            return Stream.mergeAll(streams, { concurrency: 'unbounded' }).pipe(
              // Each source numbers its changes from `after` on its own, and the client
              // keeps one cursor for the stream, so two sources' would read as repeats.
              Stream.mapAccum(
                () => payload.after,
                (cursor, change) => [cursor + 1, [{ ...change, cursor: cursor + 1 }]] as const,
              ),
              Stream.catchTag('RemoteServerError', error =>
                Stream.fromEffect(failed.source(error)),
              ),
            )
          }),
        ).pipe(
          Stream.catchCauseIf(Cause.hasDies, cause => Stream.fromEffect(failed.internal(cause))),
        )
      },
    }
    // A defect would otherwise reach the transport, and an RPC transport sends it.
    return {
      FoldkitRemoteRead: payload =>
        Effect.catchCauseIf(answering.FoldkitRemoteRead(payload), Cause.hasDies, cause =>
          failingAs(
            `read ${servedOf(
              server.entities,
              payload.requests.map(request => request.entity),
            )}`,
            said => new RemoteReadError(said),
          ).internal(cause),
        ),
      FoldkitRemoteMutate: payload =>
        Effect.catchCauseIf(answering.FoldkitRemoteMutate(payload), Cause.hasDies, cause =>
          mutationFailing(payload.mutation).internal(cause),
        ),
      FoldkitRemoteQuery: payload =>
        Effect.catchCauseIf(answering.FoldkitRemoteQuery(payload), Cause.hasDies, cause =>
          failingAs(
            `query ${servedOf(server.queries, [payload.query])}`,
            said => new RemoteQueryError(said),
          ).internal(cause),
        ),
      FoldkitRemoteLive: answering.FoldkitRemoteLive,
    }
  },
}

export * from './evaluate.js'
export type { MemoryWriterOptions } from './memoryWriter.js'
/** What an `EntityWriter`'s `store` declares; `@doeixd/metakit/store` says what each level gives. */
export type { StoreCapabilities }
/** What a writer's own rules need of its store (`EntityWriter.needs`); `@doeixd/metakit/store`'s `Requirement`. */
export type { StoreRequirement }
export { bodyLimit } from './body.js'
export {
  authorizedFields,
  memberNames,
  underEachName,
  type MemberHolds,
  type MemberNames,
  type SharedMembers,
  type SharedMemberRefs,
} from './sharedMembers.js'
export { StoredRow } from './storedRow.js'

/**
 * Verify that `store` can enforce a row-aggregate data rule (such as a parent
 * entity summing its children). On stores that only isolate a single statement
 * (like D1 / SQLite), refuses with an actionable message naming Postgres's
 * parent lock or an in-statement guard.
 */
export const checkAggregateRule = (
  store: StoreCapabilities,
  rule: {
    readonly name: string
    readonly entity: string
    readonly over: string
    readonly judged?: 'in-statement' | 'read-first' | undefined
  },
): void => {
  const judged = rule.judged ?? 'read-first'
  if (gives(store, 'parent-serialized', judged)) return
  const isolates = store.isolates ?? 'statement'
  if (isolates !== 'transaction' && judged === 'read-first') {
    throw new Error(
      `[foldkit-remote-server] the rule "${rule.name}" of ${rule.entity} sums its ${rule.over} and needs parent-serialized; ${store.name} (${store.isolation} per ${isolates}) judges it from a read first. Judge it on Postgres with the parent lock, or as a guard in the statement.`,
    )
  }
  mount(store, [
    {
      rule: `${rule.entity}.${rule.name}`,
      needs: 'parent-serialized',
      because: `it sums its ${rule.over}`,
      judged,
    },
  ])
}
export type {
  AnswerUnread,
  AnswerUnsent,
  CachedReadDiffers,
  ClockSkewed,
  InternalFailure,
  PublishFailed,
  RemoteServerDiagnostic,
  ServerDefect,
} from './diagnostics.js'
