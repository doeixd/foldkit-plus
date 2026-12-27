import { Schema } from 'effect'

/** The SQLite driver of Node 22 and 24 reads `alice\0x` back as `alice`: two ids would be one. */
const WITHOUT_NUL = /^[^\0]*$/

/** Whether the journal would read `text` back as another. */
export const holdsNul = (text: string): boolean => !WITHOUT_NUL.test(text)

/** Text the journal stores as it is, and compares again once read. */
const StoredId = Schema.NonEmptyString.check(
  Schema.isPattern(WITHOUT_NUL, { expected: 'an id without a NUL' }),
)

/** A journal's partition key: one authoritative document per key. */
export const DocumentId = StoredId.pipe(Schema.brand('@foldkit-durable/DocumentId'))
export type DocumentId = typeof DocumentId.Type

/** The stable identity of one operation within its document. */
export const OpId = StoredId.pipe(Schema.brand('@foldkit-durable/OpId'))
export type OpId = typeof OpId.Type

/** The trusted actor a principal commits as. */
export const ActorId = StoredId.pipe(Schema.brand('@foldkit-durable/ActorId'))
export type ActorId = typeof ActorId.Type

/** The last position a document has: past it a number is no longer told from the next. */
export const LAST_POSITION = Number.MAX_SAFE_INTEGER

/** `isInt` takes the safe integers alone. */
const Position = Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

/** A committed operation's position in a document; 1-based and gap-free. `0` is before the first. */
export const Sequence = Position.pipe(Schema.brand('@foldkit-durable/Sequence'))
export type Sequence = typeof Sequence.Type

/** A read position in a document; `0` is the start. */
export const Cursor = Position.pipe(Schema.brand('@foldkit-durable/Cursor'))
export type Cursor = typeof Cursor.Type

export const documentId = (value: string): DocumentId => Schema.decodeUnknownSync(DocumentId)(value)
export const opId = (value: string): OpId => Schema.decodeUnknownSync(OpId)(value)
export const actorId = (value: string): ActorId => Schema.decodeUnknownSync(ActorId)(value)
export const sequence = (value: number): Sequence => Schema.decodeUnknownSync(Sequence)(value)
export const cursor = (value: number): Cursor => Schema.decodeUnknownSync(Cursor)(value)
