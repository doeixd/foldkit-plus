// @vitest-environment node
/**
 * Torture: a drawn run of operations on a site's content, by a drawn mix of
 * people, leaves the tables, the lists and the refusals the lifecycle says and
 * no other. `World` below is that lifecycle over plain rows, with `Cms.state`
 * and `Cms.offers` (the package's own words for what an entry is and what it
 * takes) as its rules; the server is held to it after each step, and what each
 * person is shown is compared with what they may see.
 *
 * `SQL_TORTURE_SEED=<n|random> SQL_TORTURE_TIMES=<n>` runs other and more
 * rounds.
 */
import { appendFileSync } from 'node:fs'
import { Cause, Exit, Option, Schema } from 'effect'
import { Cms, type Change, type Facts, type Transition } from 'foldkit-cms'
import { describe, expect, it } from 'vitest'
import {
  PageInput,
  PostInput,
  declared,
  lets,
  openLite,
  people,
  reads,
  serve,
  writes,
  type Principal,
  type Type,
} from './site.js'

const SEED =
  process.env['SQL_TORTURE_SEED'] === 'random'
    ? Math.floor(Math.random() * 2 ** 31)
    : Number(process.env['SQL_TORTURE_SEED'] ?? 20261226)
const ROUNDS = Math.round(60 * Number(process.env['SQL_TORTURE_TIMES'] ?? '1'))
const STEPS = 40

const drawer = (seed: number) => {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32
  }
  return { next, pick: <A>(from: ReadonlyArray<A>): A => from[Math.floor(next() * from.length)]! }
}
type Draw = ReturnType<typeof drawer>

// ---- The lifecycle, over plain rows.

interface Entry {
  readonly id: string
  readonly type: Type
  readonly targetId: string | null
  readonly label: string
  readonly createdAt: string
  readonly archivedAt: string | null
  readonly revision: number | null
  /** Which of all the versions there were in this world, counted; the server's are random. */
  readonly version: number
  readonly change: Change
  readonly by: string | null
  readonly at: string
}
interface Draft {
  readonly values: unknown
  readonly updatedAt: string
  readonly updatedBy: string
  readonly scheduledFor: string | null
  readonly scheduledBy: string | null
  /** Whether the last attempt to publish it failed; why is the server's to word. */
  readonly failed: boolean
}
interface Content {
  readonly type: Type
  readonly title: string
  readonly slug: string | null
  readonly publishedAt: string | null
}
interface Revision {
  readonly values: unknown
  readonly at: string
  readonly by: string
}
class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why)
}
/** Why the lifecycle refused what `take` asked of it, none where it took it. */
const refusalOf = (take: () => void): Option.Option<string> => {
  try {
    take()
    return Option.none()
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    return Option.some(error.message)
  }
}

/** The version an operation names: the one there is, none, or one of before. */
type Based = 'right' | 'none' | 'stale'
type Step =
  | {
      readonly k: 'save'
      readonly entry: string
      readonly type: Type
      readonly values: unknown
      readonly label: string
      readonly based: Based
    }
  | {
      readonly k: 'discard' | 'publish' | 'unpublish' | 'unschedule' | 'archive' | 'unarchive'
      readonly entry: string
      readonly based: Based
    }
  | { readonly k: 'schedule'; readonly entry: string; readonly at: string; readonly based: Based }
  | {
      readonly k: 'restore'
      readonly entry: string
      readonly revision: number
      readonly based: Based
    }
  /** The clock moves on by so many milliseconds. */
  | { readonly k: 'tick'; readonly by: number }
  /** What is due is published. */
  | { readonly k: 'due' }
  /** The application deletes a row of its own, behind the CMS. */
  | { readonly k: 'gone'; readonly entry: string }

const World = () => {
  let clock = Date.parse('2026-06-01T00:00:00.000Z')
  let made = 0
  let versions = 0
  /** Every version each id was at, also as an entry discarded since. */
  const past = new Map<string, ReadonlyArray<number>>()
  const entries = new Map<string, Entry>()
  const drafts = new Map<string, Draft>()
  const rows = new Map<string, Content>()
  const revisions = new Map<string, ReadonlyArray<Revision>>()
  const now = () => new Date(clock)

  const factsOf = (entry: Entry): Facts => {
    const row = entry.targetId === null ? undefined : rows.get(entry.targetId)
    const draft = drafts.get(entry.id)
    return {
      archivedAt: entry.archivedAt,
      row:
        row === undefined
          ? 'none'
          : row.type === 'pages' || row.publishedAt !== null
            ? 'visible'
            : 'hidden',
      draft:
        draft === undefined
          ? null
          : { scheduledFor: draft.scheduledFor, scheduleError: draft.failed ? 'failed' : null },
    }
  }
  const offered = (id: string, transition: Transition): Entry => {
    const entry = entries.get(id) ?? refuse('no entry')
    const offers = Cms.offers(factsOf(entry), now(), declared[entry.type])
    if (!offers.includes(transition)) refuse(`its state does not offer ${transition}`)
    return entry
  }
  const may = (who: Principal, transition: Transition) => {
    if (!lets(who, transition)) refuse(`they may not ${transition}`)
  }
  /** What is promised under an editor's name is theirs to change. */
  const promised = (who: Principal, id: string) => {
    if (drafts.get(id)?.scheduledFor != null) may(who, 'schedule')
  }
  const inputOf = (type: Type, values: unknown) =>
    Option.getOrElse(
      Schema.decodeUnknownOption(type === 'posts' ? PostInput : PageInput)(values),
      () => refuse('the draft is not ready'),
    ) as { readonly title: string; readonly slug?: string }
  /** `entry`, moved to its next version by `change`. */
  const move = (entry: Entry, change: Change, by: string | null, set: Partial<Entry> = {}) => {
    versions++
    past.set(entry.id, [...(past.get(entry.id) ?? []), versions])
    entries.set(entry.id, {
      ...entry,
      ...set,
      version: versions,
      change,
      by,
      at: now().toISOString(),
    })
  }
  const publish = (entry: Entry, who: Principal) => {
    const at = now().toISOString()
    const draft = drafts.get(entry.id)!
    const input = inputOf(entry.type, draft.values)
    const held = entry.targetId === null ? undefined : rows.get(entry.targetId)
    if (
      entry.type === 'posts' &&
      [...rows].some(
        ([id, row]) => row.slug === input.slug && (held === undefined || id !== entry.targetId),
      )
    )
      refuse('that address is taken')
    const targetId = held === undefined ? `made${++made}` : entry.targetId!
    rows.set(targetId, {
      type: entry.type,
      title: input.title,
      slug: input.slug ?? null,
      publishedAt: entry.type === 'pages' ? null : (held?.publishedAt ?? at),
    })
    const n = (entry.revision ?? 0) + 1
    move(entry, 'publish', Option.getOrThrow(who).name, { targetId, revision: n })
    revisions.set(entry.id, [
      ...(revisions.get(entry.id) ?? []),
      { values: draft.values, at, by: Option.getOrThrow(who).name },
    ])
    drafts.delete(entry.id)
  }

  return {
    entries,
    drafts,
    rows,
    revisions,
    now,
    factsOf,
    /** The version a step names, by the server's name of each; an old one is the oldest it had. */
    versionOf: (
      { entry, based }: { readonly entry: string; readonly based: Based },
      named: ReadonlyMap<number, string>,
    ): string | null => {
      const version = entries.get(entry)?.version
      if (based === 'none' || (based === 'right' && version === undefined)) return null
      if (based === 'right') return named.get(version!)!
      const old = (past.get(entry) ?? []).find(each => each !== version && named.has(each))
      return old === undefined ? 'never' : named.get(old)!
    },
    /** The drafts whose time has come. */
    waiting: () =>
      [...drafts].flatMap(([id, { scheduledFor, failed }]) =>
        scheduledFor !== null &&
        Date.parse(scheduledFor) <= clock &&
        !failed &&
        entries.get(id)!.archivedAt === null
          ? [id]
          : [],
      ),
    /** One of them published, or marked as failed; whether it was. */
    fall: (id: string): boolean => {
      const by = Option.fromUndefinedOr(people[drafts.get(id)!.scheduledBy ?? ''])
      try {
        if (!writes(by)) refuse('no author')
        may(by, 'publish')
        publish(offered(id, 'publish'), by)
        return true
      } catch (error) {
        if (!(error instanceof Refused)) throw error
        drafts.set(id, { ...drafts.get(id)!, failed: true })
        move(entries.get(id)!, 'miss', null)
        return false
      }
    },
    /** One step; it throws `Refused`, having changed nothing, where the lifecycle takes no such step. */
    take: (step: Step, who: Principal): void => {
      if (step.k === 'tick') {
        clock += step.by
        return
      }
      if (step.k === 'due') return
      if (step.k === 'gone') {
        rows.delete(entries.get(step.entry)?.targetId ?? '')
        return
      }
      if (!writes(who)) refuse('they change nothing')
      const name = Option.getOrThrow(who).name
      const isNew = step.k === 'save' && !entries.has(step.entry) && step.based !== 'stale'
      if (!isNew && step.based !== 'right') refuse('changed since')
      switch (step.k) {
        case 'save': {
          const entry = entries.get(step.entry)
          const held = drafts.get(step.entry)
          if (entry !== undefined && entry.type !== step.type) refuse('another type')
          if (entry !== undefined) offered(entry.id, 'save')
          promised(who, step.entry)
          const at = now().toISOString()
          move(
            entry ?? {
              id: step.entry,
              type: step.type,
              targetId: null,
              label: step.label,
              createdAt: at,
              archivedAt: null,
              revision: null,
              version: 0,
              change: 'save',
              by: name,
              at,
            },
            'save',
            name,
            { label: step.label },
          )
          drafts.set(step.entry, {
            ...(held ?? {
              scheduledFor: null,
              scheduledBy: null,
            }),
            values: step.values,
            updatedAt: at,
            updatedBy: name,
            failed: false,
          })
          return
        }
        case 'discard': {
          const entry = offered(step.entry, 'discard')
          promised(who, entry.id)
          move(entry, 'discard', name)
          drafts.delete(entry.id)
          if (entry.targetId === null) entries.delete(entry.id)
          return
        }
        case 'publish': {
          const entry = offered(step.entry, 'publish')
          may(who, 'publish')
          return publish(entry, who)
        }
        case 'schedule': {
          const entry = offered(step.entry, 'schedule')
          may(who, 'schedule')
          const draft = drafts.get(entry.id)!
          if (new Date(step.at).getUTCFullYear() > 9999) refuse('not a time SQL compares')
          inputOf(entry.type, draft.values)
          move(entry, 'schedule', name)
          drafts.set(entry.id, {
            ...draft,
            scheduledFor: new Date(step.at).toISOString(),
            scheduledBy: name,
            failed: false,
          })
          return
        }
        case 'unschedule': {
          const entry = offered(step.entry, 'unschedule')
          may(who, 'unschedule')
          move(entry, 'unschedule', name)
          drafts.set(entry.id, {
            ...drafts.get(entry.id)!,
            scheduledFor: null,
            scheduledBy: null,
            failed: false,
          })
          return
        }
        case 'unpublish': {
          const entry = offered(step.entry, 'unpublish')
          may(who, 'unpublish')
          move(entry, 'unpublish', name)
          rows.set(entry.targetId!, { ...rows.get(entry.targetId!)!, publishedAt: null })
          return
        }
        case 'archive': {
          const entry = offered(step.entry, 'archive')
          const row = entry.targetId === null ? undefined : rows.get(entry.targetId)
          if (row !== undefined && row.type === 'posts') {
            if (row.publishedAt !== null) may(who, 'unpublish')
            rows.set(entry.targetId!, { ...row, publishedAt: null })
          }
          move(entry, 'archive', name, { archivedAt: now().toISOString() })
          return
        }
        case 'unarchive': {
          const entry = offered(step.entry, 'unarchive')
          move(entry, 'unarchive', name, { archivedAt: null })
          return
        }
        case 'restore': {
          const entry = offered(step.entry, 'restore')
          promised(who, entry.id)
          const revision =
            revisions.get(entry.id)?.[step.revision - 1] ?? refuse('no such revision')
          move(entry, 'restore', name)
          drafts.set(entry.id, {
            values: revision.values,
            updatedAt: now().toISOString(),
            updatedBy: name,
            scheduledFor: null,
            scheduledBy: null,
            failed: false,
          })
          return
        }
      }
    },
  }
}
type World = ReturnType<typeof World>

const ids = ['n0', 'n1', 'n2', 'n3', 'n4']
const titles = ['One', 'two', 'Élan', "o'x", '%', '']
const slugs = ['a', 'b', 'A', 'c']
const drawStep = ({ next, pick }: Draw, world: World): Step => {
  const entry = pick(ids)
  const k = pick([
    ...(['save', 'save', 'save', 'publish', 'publish', 'schedule', 'schedule'] as const),
    ...(['discard', 'unschedule', 'unpublish', 'archive', 'unarchive', 'restore'] as const),
    ...(['tick', 'tick', 'due', 'due', 'gone'] as const),
  ])
  const based: Based = next() < 0.88 ? 'right' : pick(['none', 'stale'])
  switch (k) {
    case 'save': {
      const type = world.entries.get(entry)?.type ?? pick(['posts', 'posts', 'pages'] as const)
      const title = pick(titles)
      const values = type === 'posts' ? { title, slug: pick(slugs) } : { title }
      return {
        k,
        entry,
        type: next() < 0.05 ? 'pages' : type,
        // Now and then a draft its publish does not take.
        values: next() < 0.15 ? pick([{ title: 3 }, {}, null, 'text', []]) : values,
        label: title,
        based,
      }
    }
    case 'schedule': {
      const at = world.now().getTime() + pick([-1, 0, 1, 3_600_000, 86_400_000])
      return {
        k,
        entry,
        based,
        at:
          next() < 0.1
            ? pick([
                '+010000-01-01T00:00:00.000Z',
                '2026-06-01T05:00:00+02:00',
                '1969-12-31T23:59:59Z',
              ])
            : new Date(at).toISOString(),
      }
    }
    case 'restore':
      return { k, entry, based, revision: pick([1, 1, 2, 3]) }
    case 'tick':
      return { k, by: pick([0, 1, 1000, 3_600_000, 86_400_000]) }
    case 'due':
      return { k }
    case 'gone':
      return { k, entry }
    default:
      return { k, entry, based }
  }
}
const mutations = {
  save: 'CmsSaveDraft',
  discard: 'CmsDiscardDraft',
  publish: 'CmsPublish',
  unpublish: 'CmsUnpublish',
  schedule: 'CmsSchedule',
  unschedule: 'CmsUnschedule',
  archive: 'CmsArchive',
  unarchive: 'CmsUnarchive',
  restore: 'CmsRestore',
} as const

const shown = (value: unknown) => JSON.stringify(value)
/** A state as it is read, the words of a failed schedule set aside. */
const worded = (value: unknown): unknown =>
  JSON.parse(shown(value ?? null), (key, each: unknown) =>
    key === 'error' && each !== null ? 'failed' : each,
  )
const jsonOf = (value: unknown) =>
  typeof value === 'string' ? (JSON.parse(value) as unknown) : value

describe('SQLite', () => {
  const counts: Record<string, number> = {}
  const tally = (what: string) => {
    counts[what] = (counts[what] ?? 0) + 1
  }

  /** What is wrong with one round, in words, up to the step that shows it. */
  const wrongIn = async (draw: Draw): Promise<ReadonlyArray<string>> => {
    const store = await openLite()
    const world = World()
    const server = serve(store, world.now)
    const told: Array<string> = []
    /** The server's name of each version. */
    const named = new Map<number, string>()
    const wrong = (what: string) => [...told, `  WRONG: ${what}`]
    try {
      for (let step = 0; step < STEPS; step++) {
        const drawn = drawStep(draw, world)
        const name = draw.pick([
          'ed',
          'ed',
          'ed',
          'ed',
          'eve',
          'eve',
          'wes',
          'wes',
          'rex',
          'nobody',
        ])
        const who = Option.fromUndefinedOr(people[name])
        told.push(`${name} ${shown(drawn)} at ${world.now().toISOString()}`)

        if (drawn.k === 'due') {
          const waiting = world.waiting()
          const exit = await server.due()
          if (Exit.isFailure(exit)) return wrong(`due failed: ${Cause.pretty(exit.cause)}`)
          if (shown(exit.value.map(({ entry }) => entry).sort()) !== shown([...waiting].sort()))
            return wrong(`${shown(exit.value)} were due, and ${shown(waiting)} are`)
          for (const { entry, error } of exit.value) {
            const landed = world.fall(entry)
            tally(landed ? 'due published' : 'due failed')
            if (landed !== (error === null))
              return wrong(
                `${entry} due: ${String(error)}, and it ${landed ? 'is' : 'is not'} to be published`,
              )
          }
        } else if (drawn.k === 'tick' || drawn.k === 'gone') {
          if (drawn.k === 'gone') {
            const target = world.entries.get(drawn.entry)?.targetId ?? ''
            for (const table of ['posts', 'pages'])
              await store.rows(`delete from ${table} where id = '${target}'`)
          }
          world.take(drawn, who)
        } else {
          const { k, based: _, ...input } = drawn
          const draft = k === 'save' ? { model: null, form: 'f' } : {}
          const sent = { ...input, ...draft, version: world.versionOf(drawn, named) }
          const refused = refusalOf(() => world.take(drawn, who))
          const exit = await server.mutate(who, mutations[k], sent)
          tally(`${k} ${Option.isSome(refused) ? 'refused' : 'taken'}`)
          if (Exit.isSuccess(exit) !== Option.isNone(refused))
            return wrong(
              `${Exit.isSuccess(exit) ? 'taken' : Cause.pretty(exit.cause).split('\n')[0]}, and it is ${Option.getOrElse(refused, () => 'taken')}`,
            )
        }

        const tables = {
          entries: await store.rows('select * from cms_entries order by id'),
          drafts: await store.rows('select * from cms_drafts order by id'),
          revisions: await store.rows('select * from cms_revisions order by entry_id, n'),
          posts: await store.rows('select * from posts order by id'),
          pages: await store.rows('select * from pages order by id'),
        }
        for (const { id, version } of tables.entries) {
          const meant = world.entries.get(String(id))?.version
          if (meant === undefined || named.has(meant)) continue
          if ([...named.values()].includes(String(version)))
            return wrong(`${String(id)} is at version ${String(version)} again`)
          named.set(meant, String(version))
        }
        const kept = {
          entries: tables.entries.map(({ created_by: _, ...row }) => Object.values(row)),
          drafts: tables.drafts.map(row => [
            row.id,
            jsonOf(row.values),
            row.updated_at,
            row.updated_by,
            row.scheduled_for,
            row.scheduled_by,
            row.schedule_error !== null,
          ]),
          revisions: tables.revisions.map(row => [
            row.entry_id,
            row.n,
            jsonOf(row.values),
            row.published_at,
            row.published_by,
          ]),
          posts: tables.posts.map(row => Object.values(row)),
          pages: tables.pages.map(row => Object.values(row)),
        }
        const sorted = <A>(from: ReadonlyMap<string, A>) =>
          [...from].sort(([left], [right]) => (left < right ? -1 : 1))
        const meant = {
          entries: sorted(world.entries).map(([, each]) => [
            each.id,
            each.type,
            each.targetId,
            each.label,
            each.createdAt,
            each.archivedAt,
            each.revision,
            named.get(each.version),
            each.change,
            each.by,
            each.at,
          ]),
          drafts: sorted(world.drafts).map(([id, each]) => [
            id,
            each.values,
            each.updatedAt,
            each.updatedBy,
            each.scheduledFor,
            each.scheduledBy,
            each.failed,
          ]),
          revisions: sorted(world.revisions).flatMap(([id, all]) =>
            all.map((each, index) => [id, index + 1, each.values, each.at, each.by]),
          ),
          posts: sorted(world.rows).flatMap(([id, row]) =>
            row.type === 'posts' ? [[id, row.title, row.slug, row.publishedAt]] : [],
          ),
          pages: sorted(world.rows).flatMap(([id, row]) =>
            row.type === 'pages' ? [[id, row.title]] : [],
          ),
        }
        for (const table of ['entries', 'drafts', 'revisions', 'posts', 'pages'] as const)
          if (shown(kept[table]) !== shown(meant[table]))
            return wrong(`${table} hold ${shown(kept[table])}, and it is ${shown(meant[table])}`)

        // What one person, drawn, is shown of it all.
        const reader = Option.fromUndefinedOr(people[draw.pick(['ed', 'wes', 'rex', 'nobody'])])
        const by = Option.match(reader, { onNone: () => 'a visitor', onSome: each => each.name })
        const type = draw.pick(['posts', 'pages'] as const)
        const archived = draw.next() < 0.3
        const search = draw.pick(['', '', 'o', 'E', '%', "'"])
        const listed = await server.list(reader, { type, archived, search })
        const fold = (each: string) => each.replace(/[A-Z]/g, letter => letter.toLowerCase())
        const worklist = !reads(reader)
          ? []
          : [...world.entries.values()]
              .filter(
                each =>
                  each.type === type &&
                  (each.archivedAt !== null) === archived &&
                  fold(each.label).includes(fold(search)),
              )
              .map(({ id }) => id)
        const answered = Exit.isSuccess(listed) ? listed.value.edges.map(({ id }) => id) : undefined
        tally(worklist.length === 0 ? 'worklists empty' : 'worklists')
        if (shown(answered && [...answered].sort()) !== shown([...worklist].sort()))
          return wrong(
            `${by} lists ${shown({ type, archived, search })}: ${shown(answered)}, and it is ${shown(worklist)}`,
          )
        const createdAt = (answered ?? []).map(id => world.entries.get(id)!.createdAt)
        if (shown(createdAt) !== shown([...createdAt].sort().reverse()))
          return wrong(`${by} lists ${shown(answered)}, which is not newest first`)

        const seen = async (
          entity: string,
          of: ReadonlyArray<string>,
          fields: ReadonlyArray<string>,
        ) => {
          const exit = await server.read(reader, entity, of, fields)
          return Exit.isFailure(exit)
            ? Cause.pretty(exit.cause)
            : Object.fromEntries(
                exit.value.entities
                  .map(({ id, values }) => [id, fields.map(field => worded(values[field]))])
                  .sort(),
              )
        }
        const expectSeen = (what: string, answer: unknown, right: Record<string, unknown>) =>
          shown(answer) === shown(right)
            ? undefined
            : `${by} reads ${what} as ${shown(answer)}, and it is ${shown(right)}`
        const problems = [
          expectSeen(
            'the entries',
            await seen('CmsEntry', ids, ['label', 'state', 'may']),
            !reads(reader)
              ? {}
              : Object.fromEntries(
                  sorted(world.entries).map(([id, entry]) => [
                    id,
                    [
                      entry.label,
                      (({ _tag, schedule }) => ({
                        _tag,
                        schedule: schedule && {
                          ...schedule,
                          error: schedule.error === null ? null : 'failed',
                        },
                      }))(Cms.state(world.factsOf(entry), world.now())),
                      Cms.transitions.filter(each => lets(reader, each)),
                    ],
                  ]),
                ),
          ),
          expectSeen(
            'the drafts',
            await seen('CmsDraft', ids, ['values']),
            !reads(reader)
              ? {}
              : Object.fromEntries(sorted(world.drafts).map(([id, draft]) => [id, [draft.values]])),
          ),
          expectSeen(
            'the posts',
            await seen('Post', [...world.rows.keys()], ['title', 'publishedAt']),
            Object.fromEntries(
              sorted(world.rows).flatMap(([id, row]) =>
                row.type === 'posts' && (reads(reader) || row.publishedAt !== null)
                  ? [[id, [row.title, row.publishedAt]]]
                  : [],
              ),
            ),
          ),
        ].flatMap(each => (each === undefined ? [] : [each]))
        if (problems.length > 0) return wrong(problems.join('; '))
        const slug = draw.pick(slugs)
        const found = await server.bySlug(reader, slug)
        const addressed = [...world.rows].flatMap(([id, row]) =>
          row.slug === slug && (reads(reader) || row.publishedAt !== null) ? [id] : [],
        )
        if (
          shown(Exit.isSuccess(found) && found.value.edges.map(({ id }) => id)) !== shown(addressed)
        )
          return wrong(`${by} finds ${slug} as ${shown(found)}, and it is ${shown(addressed)}`)
        if (server.reported.length > 0)
          return wrong(`the server reported ${shown(server.reported)}`)
      }
      return []
    } finally {
      await store.close()
    }
  }

  it('takes each step the lifecycle takes, and shows each person what they may see', async () => {
    const wrong: Array<string> = []
    for (let round = 0; round < ROUNDS; round++) {
      const found = await wrongIn(drawer(SEED + round * 7919))
      if (found.length > 0) wrong.push(`round ${round}\n${found.join('\n')}`)
    }
    const report = process.env['SQL_TORTURE_REPORT']
    if (report !== undefined)
      appendFileSync(report, `cms SQLite ${SEED} ${ROUNDS} ${shown(counts)}\n`)
    expect(
      [...wrong]
        .sort((left, right) => left.length - right.length)
        .slice(0, 4)
        .join('\n\n'),
      `${wrong.length} of ${ROUNDS} rounds, seed ${SEED}`,
    ).toBe('')
  }, 600_000)
})
