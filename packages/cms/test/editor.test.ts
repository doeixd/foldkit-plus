/**
 * What the editor does with a server's word about one key. The rest of the
 * editor is driven end to end against a real server in `foldkit-cms-drizzle`;
 * this is the part that needs a failure arranged, so the domain is a stub.
 */
import { Effect, Optic, Option, Schema, Stream } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { Entity } from 'foldkit-entity'
import { Form, Input } from 'foldkit-form'
import { defineMessageUnion } from 'foldkit/message'
import * as Subscription from 'foldkit/subscription'
import { Capability, Mutation, Remote, type MutationStatus } from 'foldkit-remote'
import { ModelRef } from 'foldkit-surface'
import { describe, expect, it } from 'vitest'
import { FieldRecipes } from 'foldkit-form-recipes'
import { Cms } from '../src/index.js'

const Post = Entity.define(
  'Post',
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    slug: Schema.String,
    publishedAt: Schema.NullOr(Schema.String),
  }),
).pipe(Cms.roles({ label: 'title', slug: 'slug', published: 'publishedAt' }))

// A title is required, so the form can stop a publish on its own.
const PostInput = Schema.Struct({
  title: Schema.String.check(Schema.isMinLength(1)),
  slug: Schema.String,
})
const PostForm = Form.make('PostForm', Entity.input(Post, PostInput), {
  inputs: { slug: FieldRecipes.slug('title').control },
  debounce: 0,
})
const Posts = Cms.content('posts', {
  entity: Post,
  form: PostForm,
  publish: {
    create: Mutation.make('CreatePost', { Input: PostInput, Output: { id: Schema.String } }),
    update: Mutation.make('UpdatePost', {
      Input: { ...PostInput.fields, id: Schema.String },
      Output: {},
    }),
  },
  words: { one: 'Post', many: 'Posts' },
})
const Editor = Cms.editor('PostEditor', { content: Posts, rest: 0 })

/** What the overlay entry reads of a domain and writes to it: no layer is shown, and nothing is replayed. */
const noLayers = () => ({ domain: 'stub', layers: Option.none(), replay: Option.none() })

type Root = { readonly editor: ReturnType<typeof Editor.bundle.init>['model'] }

/**
 * The entry, its draft and its row as the editor reads them, and one publish,
 * refused with `refused` when it is some; the entry's state read waiting when
 * `stateLoading`, or failed when `stateFailed`.
 */
const world = (
  refused: Option.Option<unknown>,
  { stateLoading = false, stateFailed = false } = {},
) => {
  const ready = (value: unknown) => ({ _tag: 'Ready' as const, value })
  const held: Readonly<Record<string, unknown>> = {
    CmsEntry: {
      id: 'e1',
      type: 'posts',
      targetId: 'p1',
      revision: 1,
      version: 'v3',
      archivedAt: null,
    },
    CmsDraft: undefined,
    Post: { id: 'p1', title: 'Live', slug: 'live' },
  }
  const data = {
    get: (selection: {
      readonly entity: { readonly name: string }
      readonly members: Readonly<Record<string, unknown>>
    }) => ({
      read: () =>
        'state' in selection.members
          ? stateFailed
            ? { _tag: 'Failed' as const, error: { _tag: 'Network', message: 'down' } }
            : stateLoading
              ? { _tag: 'Loading' as const }
              : ready({ state: 'Published', may: [] })
          : held[selection.entity.name] === undefined
            ? { _tag: 'NotFound' as const }
            : ready(held[selection.entity.name]),
    }),
    mutation: (): MutationStatus =>
      Option.isNone(refused)
        ? { _tag: 'Unknown' }
        : { _tag: 'Failed', error: { _tag: 'RemoteMutationError', message: 'refused' } },
    refusal: () => refused,
    mutate: () => {
      throw new Error('nothing here starts a mutation')
    },
    refresh: (model: Root) => model,
    plan: () => [],
    [Capability]: noLayers(),
    store: { get: () => Remote.initial },
    reduce: (model: Root) => model,
    active: (name: string, projectionOf: unknown) => ({
      name,
      owner: {},
      messages: [],
      projectionOf,
    }),
  }
  const slice = ModelRef.fromOptic(
    Editor.bundle.Model,
    Optic.makeLens<Root, Root['editor']>(
      root => root.editor,
      (editor, root) => ({ ...root, editor }),
    ),
    ['editor'],
  )
  const placed = Editor.at<Root>({ data: data as never, model: slice })
  // Opened, and shown what is published: the order an author meets it in.
  const opened = placed.sync({
    editor: { ...Editor.bundle.init(undefined).model, mode: 'edit' as const, entry: 'e1' },
  }).model
  // Then a publish, which has been asked and has settled.
  const published = { ...opened, editor: { ...opened.editor, publishId: 'r1' } }
  return { placed, opened, root: placed.sync(published).model }
}

describe('opening an entry', () => {
  it('is loading until the entry’s state is read too, so its badge and history arrive with the form', () => {
    const waiting = world(Option.none(), { stateLoading: true })
    // The form is filled from the entry, draft and row already.
    expect(waiting.opened.editor.filled).toBe(true)
    expect(waiting.placed.status(waiting.opened)).toBe('Loading')
    const read = world(Option.none())
    expect(read.placed.status(read.opened)).toBe('Opened')
  })

  it('is not opened while the entry’s state read has failed, which would badge it New', () => {
    const failed = world(Option.none(), { stateFailed: true })
    expect(failed.placed.status(failed.opened)).toBe('LoadFailed')
  })

  it('waits for no state for something new, which the server does not hold yet', () => {
    const { placed } = world(Option.none(), { stateLoading: true })
    // As the `create` helper opens it: filled, blank, with no save yet.
    const fresh = placed.sync({
      editor: {
        ...Editor.bundle.init(undefined).model,
        mode: 'new' as const,
        entry: 'e2',
        filled: true,
        resumed: 'Blank' as const,
      },
    }).model
    expect(placed.status(fresh)).not.toBe('Loading')
  })
})

describe('a server’s word about one key', () => {
  const taken = Option.some({
    _tag: 'Field',
    key: 'slug',
    reason: 'That address is taken: "live" is already used',
  })

  it('lands a taken address on the address, keeping what was typed', () => {
    const { root } = world(taken)
    const field = PostForm.field(root.editor.form, 'slug')
    expect(field._tag).toBe('Invalid')
    expect(field.value).toBe('live')
    expect(field._tag === 'Invalid' && field.errors).toEqual([
      'That address is taken: "live" is already used',
    ])
  })

  it('says it once, however often the editor settles', () => {
    const { placed, root } = world(taken)
    const again = placed.sync(placed.sync(root).model).model
    expect(again.editor.form).toBe(root.editor.form)
  })

  it('leaves the form alone for a refusal that is about something else, and says what it is', () => {
    const { placed, root } = world(
      Option.some({ _tag: 'Conflict', change: 'publish', by: 'bo', at: null }),
    )
    expect(PostForm.field(root.editor.form, 'slug')._tag).not.toBe('Invalid')
    expect(placed.status(root)).toBe('Conflict')
    expect(placed.conflict(root)).toMatchObject(Option.some({ change: 'publish', by: 'bo' }))
  })

  it('leaves a refusal of another key to the status: only the address is the editor’s to mark', () => {
    const { root } = world(Option.some({ _tag: 'Field', key: 'title', reason: 'Too long' }))
    expect(PostForm.field(root.editor.form, 'title')._tag).not.toBe('Invalid')
    expect(PostForm.field(root.editor.form, 'slug')._tag).not.toBe('Invalid')
  })

  it('is gone once the author edits the address again', () => {
    const { root } = world(taken)
    const edited = Editor.bundle.update(
      root.editor,
      PostForm.Message.Changed({ key: 'slug', value: 'elsewhere' }),
      undefined,
    ).model
    expect(PostForm.field(edited.form, 'slug')._tag).not.toBe('Invalid')
  })

  it('does not land again on an address edited since the publish', () => {
    const { placed, root } = world(taken)
    const edited = Editor.bundle.update(
      root.editor,
      PostForm.Message.Changed({ key: 'slug', value: 'elsewhere' }),
      undefined,
    ).model
    const settled = placed.sync({ ...root, editor: edited }).model
    expect(PostForm.field(settled.editor.form, 'slug')._tag).not.toBe('Invalid')
  })
})

describe('what starts a save', () => {
  const rests = (
    commands: ReadonlyArray<{ readonly name: string }> | undefined,
  ): ReadonlyArray<string> =>
    (commands ?? [])
      .filter(command => command.name === 'PostEditor.rest')
      .map(command => command.name)

  it('starts a rest for an edit, and not for a blur or a no-op', () => {
    const { root } = world(Option.none())
    const typed = Editor.bundle.update(
      root.editor,
      PostForm.Message.Changed({ key: 'title', value: 'New' }),
      undefined,
    )
    expect(rests(typed.commands)).toEqual(['PostEditor.rest'])

    const blurred = Editor.bundle.update(
      typed.model,
      PostForm.Message.Blurred({ key: 'title' }),
      undefined,
    )
    expect(rests(blurred.commands)).toEqual([])

    // The same draft again is not an edit, so it does not start another rest.
    const repeated = Editor.bundle.update(
      blurred.model,
      PostForm.Message.Changed({ key: 'title', value: 'New' }),
      undefined,
    )
    expect(rests(repeated.commands)).toEqual([])
  })
})

describe('a Message that changes nothing', () => {
  // Foldkit renders when the root Model changes identity, so an equal copy re-renders the page.
  it.each([
    [
      'a check answering a draft the key no longer holds',
      PostForm.Message.Checked({ key: 'title', draft: 'old', error: null }),
    ],
    [
      'a search on a key that does not search',
      PostForm.Message.Searched({ key: 'title', text: 'x' }),
    ],
    ['hiding a preview that is not shown', Editor.Message.PreviewHidden()],
  ])('keeps the Model: %s', (_, message) => {
    const { root } = world(Option.none())
    expect(Editor.bundle.update(root.editor, message, undefined).model).toBe(root.editor)
  })
})

describe('the entry the server knows', () => {
  it('is none for something new until its first save, and the open entry otherwise', () => {
    const { placed, root } = world(Option.none())
    const editor = (patch: Partial<Root['editor']>): Root => ({
      editor: { ...root.editor, ...patch },
    })
    expect(placed.storedEntry(root)).toEqual(Option.some('e1'))
    expect(placed.storedEntry(editor({ mode: 'new', entry: 'e2', saveId: null }))).toEqual(
      Option.none(),
    )
    expect(placed.storedEntry(editor({ mode: 'new', entry: 'e2', saveId: 's1' }))).toEqual(
      Option.some('e2'),
    )
    expect(placed.storedEntry(editor({ mode: 'closed', entry: null }))).toEqual(Option.none())
  })
})

describe('telling the form which row it is editing', () => {
  it('gives it the row id, so a check can pass over the row’s own address', () => {
    const { root } = world(Option.none())
    expect(PostForm.subject(root.editor.form)).toEqual({ id: 'p1' })
  })

  it('says it once: settling again changes nothing', () => {
    const { placed, root } = world(Option.none())
    expect(placed.sync(root).model.editor.form).toBe(root.editor.form)
  })
})

describe('a form control backed by a Bundle', () => {
  const Swatch = Bundle.make({
    name: 'Swatch',
    Model: Schema.Struct({ open: Schema.Boolean, hex: Schema.String }),
    Message: defineMessageUnion({ Opened: {}, Chose: { hex: Schema.String } }),
    init: () => ({ model: { open: false, hex: '#000000' } }),
    update: (model, message) =>
      message._tag === 'Opened'
        ? { model: model.open ? model : { ...model, open: true } }
        : { model: { ...model, hex: message.hex } },
    subscriptions: () =>
      Subscription.make<
        { readonly open: boolean; readonly hex: string },
        { readonly _tag: 'Opened' }
      >()(entry => ({
        keys: entry(
          { open: Schema.Boolean },
          {
            modelToDependencies: model => ({ open: model.open }),
            dependenciesToStream: () => Stream.empty,
          },
        ),
      })),
  })
  const ColorPost = Entity.define(
    'ColorPost',
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      slug: Schema.String,
      color: Schema.String,
      publishedAt: Schema.NullOr(Schema.String),
    }),
  ).pipe(Cms.roles({ label: 'title', slug: 'slug', published: 'publishedAt' }))
  const ColorInput = Schema.Struct({
    title: Schema.String,
    slug: Schema.String,
    color: Schema.String,
  })
  const ColorForm = Form.make('ColorForm', Entity.input(ColorPost, ColorInput), {
    inputs: {
      slug: FieldRecipes.slug('title').control,
      color: Input.bundle('Swatch', {
        bundle: Swatch,
        value: model => model.hex,
        fill: (model, hex) => ({ ...model, hex }),
      }),
    },
  })
  const ColorPosts = Cms.content('colorPosts', {
    entity: ColorPost,
    form: ColorForm,
    publish: {
      create: Mutation.make('CreateColorPost', {
        Input: ColorInput,
        Output: { id: Schema.String },
      }),
      update: Mutation.make('UpdateColorPost', {
        Input: { ...ColorInput.fields, id: Schema.String },
        Output: {},
      }),
    },
    words: { one: 'Post', many: 'Posts' },
  })
  const ColorEditor = Cms.editor('ColorEditor', { content: ColorPosts, rest: 0 })
  const closed = ColorEditor.bundle.init(undefined).model
  const open = { ...closed, mode: 'edit' as const, entry: 'e1' }
  const color = ColorForm.control('color')
  const rests = (commands: ReadonlyArray<{ readonly name: string }> | undefined) =>
    (commands ?? []).filter(command => command.name === 'ColorEditor.rest').length

  it('saves when the control changes the value, not when it only changes its own state', () => {
    const opened = ColorEditor.bundle.update(open, color.send({ _tag: 'Opened' }), undefined)
    expect(rests(opened.commands)).toBe(0)
    const chosen = ColorEditor.bundle.update(
      opened.model,
      color.send({ _tag: 'Chose', hex: '#ff0000' }),
      undefined,
    )
    expect(rests(chosen.commands)).toBe(1)
  })

  it('keeps the Model when the control keeps its own, as the rich-text editor does', () => {
    const opened = ColorEditor.bundle.update(open, color.send({ _tag: 'Opened' }), undefined).model
    expect(ColorEditor.bundle.update(opened, color.send({ _tag: 'Opened' }), undefined).model).toBe(
      opened,
    )
  })

  it('runs the control’s Subscription while an entry is open, and not while closed', () => {
    const keys = ColorEditor.bundle.subscriptions?.(undefined)['Swatch@fields.color/keys']
    expect(keys?.modelToDependencies(closed)).toEqual({ maybeDependencies: Option.none() })
    // Lifted twice, by the form and by the editor: each gate wraps the one inside.
    expect(keys?.modelToDependencies(open)).toEqual({
      maybeDependencies: Option.some({ maybeDependencies: Option.some({ open: false }) }),
    })
  })
})

describe('a publish the form stops', () => {
  it('says so until the next edit, where the last save would have said "saved"', () => {
    const { placed, root } = world(Option.none())
    const status = (editor: Root['editor']) => placed.status({ ...root, editor })
    const blank = Editor.bundle.update(
      root.editor,
      PostForm.Message.Changed({ key: 'title', value: '' }),
      undefined,
    ).model
    const asked = Editor.bundle.update(blank, Editor.Message.PublishAsked(), undefined)
    expect(asked.outMessage).toBeUndefined()
    expect(status(asked.model)).toBe('Incomplete')
    const typed = Editor.bundle.update(
      asked.model,
      PostForm.Message.Changed({ key: 'title', value: 'Fixed' }),
      undefined,
    ).model
    expect(status(typed)).toBe('Editing')
    // Asked again with the field filled, it goes out, and is no longer said to be stopped.
    const again = Editor.bundle.update(typed, Editor.Message.PublishAsked(), undefined)
    expect(again.outMessage).toEqual({ _tag: 'Publish' })
    expect(again.model.submit).toBe('idle')
  })
})

describe('a publish that waits for a check', () => {
  // An address is taken where it is "taken": answered by a check, not the schema.
  const CheckedForm = Form.make('CheckedForm', Entity.input(Post, PostInput), {
    checks: {
      slug: (slug: string) => Effect.succeed(slug === 'taken' ? 'is taken' : undefined),
    },
    debounce: 0,
  })
  const Checked = Cms.editor('CheckedEditor', {
    content: Cms.content('checked', { ...Posts, form: CheckedForm }),
    rest: 0,
  })
  type CheckedModel = ReturnType<typeof Checked.bundle.init>['model']
  type Step = ReturnType<typeof Checked.bundle.update>
  /** The Messages the check's Commands answer with, the rest left alone. */
  const answers = (step: Step) =>
    Promise.all(
      (step.commands ?? [])
        .filter(command => !command.name.endsWith('.rest'))
        .map(command => Effect.runPromise(command.effect)),
    )
  const typed = (model: CheckedModel, slug: string) =>
    Checked.bundle.update(
      Checked.bundle.update(
        model,
        CheckedForm.Message.Changed({ key: 'title', value: 'T' }),
        undefined,
      ).model,
      CheckedForm.Message.Changed({ key: 'slug', value: slug }),
      undefined,
    )

  it('is on its way while the check runs, and stopped only once it fails', async () => {
    const opened = { ...Checked.bundle.init(undefined).model, mode: 'new' as const, entry: 'e2' }
    for (const [slug, settled] of [
      ['taken', 'stopped'],
      ['free', 'idle'],
    ] as const) {
      const edited = typed(opened, slug)
      const asked = Checked.bundle.update(edited.model, Checked.Message.PublishAsked(), undefined)
      expect(asked.outMessage).toBeUndefined()
      expect(asked.model.submit).toBe('waiting')
      // The check answers; the submit that waited goes out, or is stopped.
      const answered = (await answers(edited)).reduce<Step>(
        (step, message) => Checked.bundle.update(step.model, message, undefined),
        asked,
      )
      expect(answered.model.submit).toBe(settled)
      expect(answered.outMessage).toEqual(settled === 'idle' ? { _tag: 'Publish' } : undefined)
    }
  })
})

describe('a saved draft', () => {
  it('stores the form settled, as it is shown again: nothing in flight', () => {
    const CheckedForm = Form.make('SavedForm', Entity.input(Post, PostInput), {
      checks: { slug: () => Effect.never },
      debounce: 0,
    })
    const Saving = Cms.editor('SavingEditor', {
      content: Cms.content('saving', { ...Posts, form: CheckedForm }),
      rest: 0,
    })
    type SavingRoot = { readonly editor: ReturnType<typeof Saving.bundle.init>['model'] }
    const sent: Array<{ readonly model: unknown }> = []
    const data = {
      get: () => ({ read: () => ({ _tag: 'NotFound' as const }) }),
      mutation: (): MutationStatus => ({ _tag: 'Unknown' }),
      mutate: (model: SavingRoot, _mutation: unknown, input: { readonly model: unknown }) => {
        sent.push(input)
        return { model, requestId: 'r1', command: { name: 'save', args: {}, effect: Effect.never } }
      },
      refresh: (model: SavingRoot) => model,
      plan: () => [],
      [Capability]: noLayers(),
      store: { get: () => Remote.initial },
      reduce: (model: SavingRoot) => model,
      active: (name: string, projectionOf: unknown) => ({
        name,
        owner: {},
        messages: [],
        projectionOf,
      }),
    }
    const slice = ModelRef.fromOptic(
      Saving.bundle.Model,
      Optic.makeLens<SavingRoot, SavingRoot['editor']>(
        root => root.editor,
        (editor, root) => ({ ...root, editor }),
      ),
      ['editor'],
    )
    const placed = Saving.at<SavingRoot>({ data: data as never, model: slice })
    const opened = {
      ...Saving.bundle.init(undefined).model,
      mode: 'new' as const,
      entry: 'e3',
      filled: true,
    }
    // The address is being looked up, and never answers: in flight when it is saved.
    const typed = Saving.bundle.update(
      opened,
      CheckedForm.Message.Changed({ key: 'slug', value: 'looking' }),
      undefined,
    ).model
    expect(CheckedForm.field(typed.form, 'slug')._tag).toBe('Validating')
    placed.onOut({ _tag: 'Save' })({ editor: typed })
    const stored = Schema.decodeUnknownSync(CheckedForm.bundle.Model)(sent[0]?.model)
    expect(CheckedForm.field(stored, 'slug')).toEqual({ _tag: 'NotValidated', value: 'looking' })
  })
})

describe('the version an operation names', () => {
  const change = (value: string) => PostForm.Message.Changed({ key: 'title', value })
  /** A server holding `e1` at a version, whose answers the test gives; each Operation as it was sent. */
  const world = (entry: Record<string, unknown> = {}) => {
    let held: Record<string, unknown> | undefined = {
      ...{ id: 'e1', type: 'posts', targetId: 'p1', revision: 7, version: 'v5', archivedAt: null },
      ...entry,
    }
    const sent: Array<{ readonly name: string; readonly version: unknown }> = []
    const answers = new Map<string, MutationStatus>()
    const outputs = new Map<string, unknown>()
    const refreshed: Array<string> = []
    const data = {
      get: (selection: {
        readonly entity: { readonly name: string }
        readonly members: Readonly<Record<string, unknown>>
      }) => {
        const value =
          'state' in selection.members
            ? { state: 'Draft', may: [] }
            : selection.entity.name === 'CmsEntry'
              ? held
              : selection.entity.name === 'Post'
                ? { id: 'p1', title: 'Live', slug: 'live' }
                : undefined
        return {
          name: selection.entity.name,
          read: () => (value === undefined ? { _tag: 'NotFound' } : { _tag: 'Ready', value }),
        }
      },
      mutation: (_: Root, id: string): MutationStatus => answers.get(id) ?? { _tag: 'Unknown' },
      refusal: () => Option.none(),
      output: (_: Root, id: string) => Option.fromUndefinedOr(outputs.get(id)),
      mutate: (model: Root, mutation: { readonly name: string }, input: { version: unknown }) => {
        sent.push({ name: mutation.name, version: input.version })
        const requestId = `r${sent.length}`
        answers.set(requestId, { _tag: 'Pending' })
        return { model, requestId, command: { name: 'send', args: {}, effect: Effect.never } }
      },
      refresh: (model: Root, projection: { readonly name: string }) => {
        refreshed.push(projection.name)
        return model
      },
      plan: () => [],
      [Capability]: noLayers(),
      store: { get: () => Remote.initial },
      reduce: (model: Root) => model,
      active: (name: string, projectionOf: unknown) => ({
        name,
        owner: {},
        messages: [],
        projectionOf,
      }),
    }
    const slice = ModelRef.fromOptic(
      Editor.bundle.Model,
      Optic.makeLens<Root, Root['editor']>(
        root => root.editor,
        (editor, root) => ({ ...root, editor }),
      ),
      ['editor'],
    )
    const placed = Editor.at<Root>({ data: data as never, model: slice })
    let root = placed.sync({
      editor: { ...Editor.bundle.init(undefined).model, mode: 'edit' as const, entry: 'e1' },
    }).model
    return {
      sent,
      refreshed,
      status: () => placed.status(root),
      ask: (out: Parameters<typeof placed.onOut>[0]) => {
        root = placed.onOut(out)(root).model
      },
      type: (value: string) => {
        root = {
          editor: Editor.bundle.update(root.editor, change(value), undefined).model,
        }
      },
      /** Somebody else's change of the entry, as Remote hears of it. */
      hears: (next: Record<string, unknown> | undefined) => {
        held = next === undefined ? undefined : { ...held, ...next }
        root = placed.sync(root).model
      },
      /** An operation answered, with the version it says it left the entry at. */
      answer: (id: string, status: MutationStatus, left?: string | null) => {
        answers.set(id, status)
        if (left !== undefined) outputs.set(id, { version: left })
        root = placed.sync(root).model
      },
    }
  }
  const applied: MutationStatus = { _tag: 'Applied' }
  const refused: MutationStatus = {
    _tag: 'Failed',
    error: { _tag: 'RemoteMutationError', message: 'refused' },
  }

  it('is the one the form was filled from, though Remote has heard of a newer one', () => {
    const { ask, hears, sent, type } = world()
    hears({ version: 'v9' })
    type('Mine')
    ask({ _tag: 'Save' })
    expect(sent).toEqual([{ name: 'CmsSaveDraft', version: 'v5' }])
  })

  it('is taken before the draft and the row are asked for, so neither is older than it', () => {
    expect(world().refreshed).toEqual(['CmsEntry', 'CmsEntry', 'CmsDraft', 'Post'])
  })

  it('is the one each operation that lands says it left, and stays with one that is refused', () => {
    const { answer, ask, sent } = world()
    ask({ _tag: 'Unpublish' })
    answer('r1', applied, 'v6')
    ask({ _tag: 'Archive' })
    answer('r2', refused)
    ask({ _tag: 'Archive' })
    expect(sent.map(({ version }) => version)).toEqual(['v5', 'v6', 'v6'])
  })

  it('is the answer’s, though Remote holds a later one of somebody else’s', () => {
    const { answer, ask, hears, sent } = world()
    ask({ _tag: 'Unpublish' })
    hears({ version: 'v7' })
    answer('r1', applied, 'v6')
    ask({ _tag: 'Archive' })
    expect(sent.map(({ version }) => version)).toEqual(['v5', 'v6'])
  })

  it('stays where the answer is gone, so the next operation is a conflict and not a guess', () => {
    const { answer, ask, hears, sent, status } = world()
    ask({ _tag: 'Unpublish' })
    hears({ version: 'v7' })
    answer('r1', applied)
    expect(status()).not.toBe('Closed')
    ask({ _tag: 'Archive' })
    expect(sent.map(({ version }) => version)).toEqual(['v5', 'v5'])
  })

  it('is waited for: an operation asked while another is on its way goes after it', () => {
    const { answer, ask, sent, type } = world()
    type('Mine')
    ask({ _tag: 'Save' })
    ask({ _tag: 'Archive' })
    expect(sent).toHaveLength(1)
    answer('r1', applied, 'v6')
    expect(sent).toEqual([
      { name: 'CmsSaveDraft', version: 'v5' },
      { name: 'CmsArchive', version: 'v6' },
    ])
  })

  it('is, saving over somebody’s work, theirs; and none where the entry is gone', () => {
    for (const [theirs, version] of [
      [{ version: 'v9' }, 'v9'],
      [undefined, null],
    ] as const) {
      const { ask, hears, sent, type } = world()
      type('Mine')
      hears(theirs)
      ask({ _tag: 'Overwrite' })
      expect(sent).toEqual([{ name: 'CmsSaveDraft', version }])
    }
  })

  it('stays open to say so where a discard of something never published is refused', () => {
    const { answer, ask, status } = world({ targetId: null })
    ask({ _tag: 'Discard' })
    expect(status()).toBe('Loading')
    answer('r1', refused)
    expect(status()).not.toBe('Closed')
    const other = world({ targetId: null })
    other.ask({ _tag: 'Discard' })
    other.answer('r1', applied, null)
    expect(other.status()).toBe('Closed')
  })
})
