/**
 * The lifecycle of a piece of content, derived. Nothing stores a status: a state
 * is a pure function of facts (is there a row, can a visitor see it, is there a
 * draft, has the entry been archived) and a clock, so it cannot disagree with
 * them. A scheduled publish that failed reads scheduled and overdue, which is
 * true, and not published, which would not be.
 */
import { Schema } from 'effect'

/** What is known of one entry. The server gathers it; nothing here reads a database. */
export interface Facts {
  /** When the entry was archived, if it was. */
  readonly archivedAt: string | null
  /** The content row: none yet, one a visitor can see, or one hidden by its `published` role. */
  readonly row: 'none' | 'visible' | 'hidden'
  /** The entry's working copy, if it has one. */
  readonly draft: {
    readonly scheduledFor: string | null
    readonly scheduleError: string | null
  } | null
}

/** A draft that is to be published at a time, and how that stands. */
export interface Schedule {
  readonly at: string
  /** The time has come and the draft is still a draft: the publish has not run, or failed. */
  readonly overdue: boolean
  /** Why the last attempt failed, for the author to fix. */
  readonly error: string | null
}

export type StateTag = 'New' | 'Published' | 'Changed' | 'Unpublished' | 'Archived'

/**
 * - `New`: nothing published yet.
 * - `Published`: what a visitor sees is all there is.
 * - `Changed`: published, with unpublished work beside it.
 * - `Unpublished`: a row a visitor cannot see.
 * - `Archived`: put away; nothing else applies until it is restored.
 *
 * `schedule` rides beside `New` and `Changed`, the states that have a draft to publish.
 */
export interface State {
  readonly _tag: StateTag
  readonly schedule: Schedule | null
}

/** What an author may ask of an entry. Each is an operation the server runs after asking `allow`. */
export const Transitions = Schema.Literals([
  'save',
  'discard',
  'publish',
  'schedule',
  'unschedule',
  'unpublish',
  'restore',
  'archive',
  'unarchive',
])
export type Transition = typeof Transitions.Type

/** One transition: where it is offered, and what it changes. */
export interface TransitionRule {
  /** The states that offer it. */
  readonly from: ReadonlyArray<StateTag>
  /**
   * The draft it is about, which a state alone does not say (an unpublished entry
   * may or may not have one): any, one promised for later, or one that is not.
   * `null` where it is offered with a draft or without.
   */
  readonly draft: 'any' | 'promised' | 'unpromised' | null
  /** It is hiding the row and no more, so a type with no `published` role is not offered it. */
  readonly hides: boolean
  /**
   * What it may write: the entry's own facts, its draft, the content row, a new
   * revision. Each also gives the entry a new `version`, whatever else it does.
   */
  readonly changes: ReadonlyArray<'entry' | 'draft' | 'row' | 'revisions'>
  /** What the entry then is, in a sentence: `This entry was published by ada since`. */
  readonly done: string
}

const live = ['New', 'Published', 'Changed', 'Unpublished'] as const

/**
 * Every transition, said once: `offers`, the server's operations and the words of
 * a conflict read this and nothing else.
 */
export const rules: { readonly [T in Transition]: TransitionRule } = {
  save: { from: live, draft: null, hides: false, changes: ['entry', 'draft'], done: 'saved' },
  discard: {
    from: live,
    draft: 'any',
    hides: false,
    changes: ['entry', 'draft'],
    done: 'discarded',
  },
  publish: {
    from: live,
    draft: 'any',
    hides: false,
    changes: ['entry', 'draft', 'row', 'revisions'],
    done: 'published',
  },
  schedule: {
    from: live,
    draft: 'unpromised',
    hides: false,
    changes: ['draft'],
    done: 'scheduled',
  },
  unschedule: {
    from: live,
    draft: 'promised',
    hides: false,
    changes: ['draft'],
    done: 'unscheduled',
  },
  unpublish: {
    from: ['Published', 'Changed'],
    draft: null,
    hides: true,
    changes: ['row'],
    done: 'unpublished',
  },
  archive: { from: live, draft: null, hides: false, changes: ['entry', 'row'], done: 'archived' },
  unarchive: {
    from: ['Archived'],
    draft: null,
    hides: false,
    changes: ['entry'],
    done: 'unarchived',
  },
  restore: {
    from: ['Published', 'Changed', 'Unpublished'],
    draft: null,
    hides: false,
    changes: ['draft'],
    done: 'restored',
  },
}

/**
 * What last changed an entry: a transition, or `miss`, a scheduled publish that
 * failed when its time came and left its reason on the draft.
 */
const Changes = Schema.Literals([...Transitions.literals, 'miss'])
export type Change = typeof Changes.Type

/**
 * The refusal of an operation asked of an entry that has changed since what its
 * author was shown: what the last change was, who made it and when. Both are
 * `null` where that is not known, as of an entry that is gone. It is a
 * `Refusal.conflict` with those facts, so `Refusal.isConflict` knows it.
 */
export const Conflict = Schema.TaggedStruct('Conflict', {
  change: Changes,
  by: Schema.NullOr(Schema.String),
  at: Schema.NullOr(Schema.String),
})
export type Conflict = typeof Conflict.Type

const scheduleOf = (draft: Facts['draft'], now: Date): Schedule | null =>
  draft === null || draft.scheduledFor === null
    ? null
    : {
        at: draft.scheduledFor,
        overdue: new Date(draft.scheduledFor).getTime() <= now.getTime(),
        error: draft.scheduleError,
      }

export const state = (facts: Facts, now: Date): State => {
  if (facts.archivedAt !== null) return { _tag: 'Archived', schedule: null }
  const schedule = scheduleOf(facts.draft, now)
  if (facts.row === 'hidden') return { _tag: 'Unpublished', schedule }
  if (facts.row === 'none') return { _tag: 'New', schedule }
  return facts.draft === null
    ? { _tag: 'Published', schedule: null }
    : { _tag: 'Changed', schedule }
}

/**
 * The transitions an entry offers, before anyone asks who is asking, by `rules`.
 * `unpublishes` is whether the content type declared a `published` role: without
 * one a row cannot be hidden.
 */
export const offers = (
  facts: Facts,
  now: Date,
  capabilities: { readonly unpublishes: boolean },
): ReadonlyArray<Transition> => {
  const { _tag } = state(facts, now)
  const drafts: ReadonlyArray<TransitionRule['draft']> =
    facts.draft === null
      ? [null]
      : [null, 'any', facts.draft.scheduledFor === null ? 'unpromised' : 'promised']
  return Transitions.literals.filter(transition => {
    const { from, draft, hides } = rules[transition]
    return from.includes(_tag) && drafts.includes(draft) && (!hides || capabilities.unpublishes)
  })
}
