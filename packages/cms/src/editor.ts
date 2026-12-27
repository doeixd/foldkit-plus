/**
 * The authoring editor: a form, the entry it belongs to, and the draft that
 * keeps what the author has entered.
 *
 * Saving is automatic and is not publishing. Each edit starts a rest, and the
 * edit that is still the last one when its rest ends saves the form as it
 * stands, valid or not. Publishing submits the form, so its rules and checks
 * decide; what is published is the saved draft, so a publish saves first.
 *
 * The Bundle holds what is the editor's own: the form's Model and how far the
 * saves have got. What the server holds is read from Remote, never copied, but for
 * one text: the entry's `version` that what is on screen was taken from. Remote's
 * copy of the entry moves when somebody else's work arrives, and the form does not,
 * so an operation names the version its author was shown and the server refuses it
 * where the entry has moved on.
 */
import { Duration, Effect, Match, Option, Predicate, Schema } from 'effect'
import { Bundle } from 'foldkit-bundle'
import { Entity, type AnyEntity } from 'foldkit-entity'
import type { Submitted } from 'foldkit-form'
import {
  Refusal,
  RemoteData,
  type MutationDescriptor,
  type MutationStatus,
  type OptimisticOperation,
  type RemoteClient,
  type RemoteError,
  type RemoteMessage,
} from 'foldkit-remote'
import { lift, overlay, type OverlaidDomain } from 'foldkit-remote/overlay'
import { ModelRef, type ActiveSurface, type Projection } from 'foldkit-surface'
import type { Command } from 'foldkit/command'
import type * as FieldValidation from 'foldkit/fieldValidation'
import * as ManagedResource from 'foldkit/managedResource'
import { defineMessageUnion } from 'foldkit/message'
import type { Html, HtmlBuilder } from 'foldkit/html'
import * as Subscription from 'foldkit/subscription'
import * as Submodel from 'foldkit/submodel'
import type * as Update from 'foldkit/update'
import { Conflict, type State, type Transition } from './lifecycle.js'

/** How the form came to hold what it holds. */
export type Resumed =
  /** The draft's saved Model: the form exactly as it was left, errors and all. */
  | 'Model'
  /** The draft's values, key by key, keeping what the form still accepts. */
  | 'Values'
  /** What is published: there was no draft. */
  | 'Published'
  /** There was a draft and nothing of it fits the form any more; what is published is shown. */
  | 'Lost'
  /** Something new. */
  | 'Blank'

export type EditorStatus =
  | 'Closed'
  | 'Loading'
  | 'NotFound'
  | 'LoadFailed'
  /** Open, with nothing entered since it was opened and nothing pending. */
  | 'Opened'
  /** Edited since the last save. */
  | 'Editing'
  | 'Saving'
  | 'Saved'
  /** Someone else saved or published in between. The author's text is still in the form. */
  | 'Conflict'
  | 'SaveFailed'
  | 'Publishing'
  | 'Published'
  | 'PublishFailed'
  /**
   * A publish or a schedule the form's own checks stopped before anything was
   * sent: the fields that fail say why. Until the next edit.
   */
  | 'Incomplete'
  | 'Scheduling'
  /** Promised for later. The entry's `state` says for when, and whether it happened. */
  | 'Scheduled'
  | 'ScheduleFailed'

/**
 * An editor's slice of the parent Model. `edits` counts the edits made, and
 * `savedEdit` is the count the last save was started at: the form is saved when
 * they agree.
 */
export interface EditorModel<FormModel> {
  readonly form: FormModel
  readonly mode: 'closed' | 'new' | 'edit'
  readonly entry: string | null
  /**
   * The entry's version that what is on screen was taken from, and then the one
   * each operation of this editor left it at; null while there is none. What the
   * next operation names.
   */
  readonly version: string | null
  /** The operation on its way, which moves `version` when it lands. One is sent at a time. */
  readonly asking: { readonly requestId: string; readonly operation: Operation } | null
  readonly filled: boolean
  readonly resumed: Resumed | null
  readonly edits: number
  readonly savedEdit: number
  readonly saveId: string | null
  readonly saveWanted: boolean
  readonly publishId: string | null
  readonly publishWanted: boolean
  /**
   * The last publish or schedule asked, as the form took it: waiting for a
   * check still running, or stopped by one and not edited since; else idle.
   */
  readonly submit: 'idle' | 'waiting' | 'stopped'
  /** When the publish that is wanted, under way or last settled is a promise for later: for when. */
  readonly scheduleAt: string | null
  /** What else was asked, a discard or an archive, and waits for the operation on its way. */
  readonly otherWanted: EntryOperation | null
  /** The last of those that was sent. */
  readonly otherId: string | null
  /** Whether what is in the form is laid over the store, for the application's own views to draw. */
  readonly previewing: boolean
  /** What the overlay was last made of: the edit, and the row it is shown on. */
  readonly previewedAs: string | null
  /**
   * What is waited for of the server's copy. To show it: the `entry`, whose version
   * is taken, and then the `parts`, its draft and its row, read after it, so what is
   * shown is never older than the version named for it. Or, after a conflict, the
   * entry to save over (`overwrite`).
   */
  readonly settling: 'entry' | 'parts' | 'overwrite' | null
}

const operations = [
  'SaveDraft',
  'DiscardDraft',
  'Publish',
  'Unpublish',
  'Schedule',
  'Unschedule',
  'Archive',
  'Unarchive',
  'Restore',
] as const
/** One of `Cms.Operations`, by its key. */
type Operation = (typeof operations)[number]

/** An operation that is about the entry and not about what is in the form. */
export type EntryOperation =
  | { readonly operation: 'DiscardDraft' | 'Unpublish' | 'Unschedule' | 'Archive' | 'Unarchive' }
  | { readonly operation: 'Restore'; readonly revision: number }

/** What the editor asks of where it is placed; `onOut` answers each. */
export type EditorOut =
  | { readonly _tag: 'Save' }
  | { readonly _tag: 'Publish' }
  | { readonly _tag: 'Discard' }
  | { readonly _tag: 'Restore'; readonly revision: number }
  | { readonly _tag: 'Unpublish' }
  | { readonly _tag: 'Unschedule' }
  | { readonly _tag: 'Archive' }
  | { readonly _tag: 'Unarchive' }
  | { readonly _tag: 'Reload' }
  | { readonly _tag: 'Overwrite' }

/** The parts of a `Form.make` result the editor drives. */
/** `Services` is what the form's Commands and Subscriptions require, which the editor's then do. */
export interface EditorForm<FormModel, FormMessage, Value, Resources = {}, Services = never> {
  readonly name: string
  readonly input: { readonly schema: Schema.Struct<any> }
  readonly bundle: {
    readonly Model: Schema.Codec<FormModel, unknown>
    readonly Message: Schema.Codec<FormMessage, unknown>
    readonly update: (
      model: FormModel,
      message: FormMessage,
      args: void,
    ) => Update.ReturnWithOutMessage<FormModel, FormMessage, Submitted<Value>, Services>
    /** The Subscriptions of the form's controls backed by a Bundle, which the editor runs while open. */
    readonly subscriptions?: (
      args: void,
    ) => Subscription.Subscriptions<FormModel, FormMessage, Services>
    /** Their Resources, which the editor holds while open. */
    readonly resources?: (args: void) => Resources
  }
  readonly Message: {
    readonly Submitted: () => FormMessage
    readonly Refused: (payload: {
      readonly key: never
      readonly error: string
      readonly value: unknown
    }) => FormMessage
    readonly About: (payload: { readonly subject: Readonly<Record<string, string>> }) => FormMessage
  }
  readonly initial: FormModel
  readonly fill: (model: FormModel, values: Partial<Value>) => { readonly model: FormModel }
  readonly partial: (model: FormModel) => Partial<Value>
  readonly settled: (model: FormModel) => FormModel
  /** What the form is editing; `{}` while it creates. See `Form.FormModel.subject`. */
  readonly subject: (model: FormModel) => Readonly<Record<string, string>>
  /**
   * Whether a completed transition changed authored content (§45). The editor
   * asks this instead of recognizing the form's Message tags, so a control it
   * does not know about — a Bundle-backed one, a stateful one — autosaves the
   * same way a text field does, and a blur or a refused edit does not.
   */
  authoredChanged(before: FormModel, after: FormModel): boolean
  /** Whether a check is still running, which a submit waits for. */
  readonly engine: { readonly isValidating: (model: FormModel) => boolean }
  readonly field: (model: FormModel, key: never) => FieldValidation.Field<unknown>
}

/** The parts of a bound Remote domain the editor uses. */
export interface EditorDomain<Root> extends OverlaidDomain<Root> {
  // Method syntax: the descriptors are checked where the domain is made, not here.
  mutate(
    model: Root,
    mutation: any,
    input: any,
  ): {
    readonly model: Root
    readonly requestId: string
    readonly command: Command<RemoteMessage, never, RemoteClient>
  }
  get(selection: any, id: string): Projection<Root, RemoteData<any>>
  mutation(model: Root, requestId: string): MutationStatus
  refusal(model: Root, requestId: string, mutation: any): Option.Option<unknown>
  output<Output>(
    model: Root,
    requestId: string,
    mutation: MutationDescriptor<string, any, Output, any>,
  ): Option.Option<Output>
  refresh(model: Root, target: any): Root
  plan(model: Root, projection: Projection<Root, any>): ReadonlyArray<unknown>
  /** `Data.active`: a read of the domain as an active Surface of its application. */
  active(
    name: string,
    projectionOf: (model: Root) => Option.Option<Projection<Root, any>>,
  ): ActiveSurface<Root>
}

export interface EditorContent<FormModel, FormMessage, Value, Resources = {}, Services = never> {
  readonly name: string
  readonly entity: AnyEntity
  readonly form: EditorForm<FormModel, FormMessage, Value, Resources, Services>
  readonly roles: {
    readonly label: { readonly key: string } | undefined
    readonly slug: { readonly key: string } | undefined
  }
  readonly preview?:
    | ((value: Partial<Value>, id: string) => ReadonlyArray<OptimisticOperation>)
    | undefined
}

/** Read, and not being read again: what the server said last, not what it said before. */
const fresh = (read: RemoteData<unknown> | undefined): boolean =>
  read?._tag === 'Ready' || read?._tag === 'NotFound'

// The editor's own Messages, beside the form's. `Rested` is the end of the
// rest an edit started; the rest are what an author asks.
export const EditorMessage = defineMessageUnion({
  Rested: { edit: Schema.Number },
  PublishAsked: {},
  /** Lays what is in the form over the store, until `PreviewHidden`. Nothing is sent. */
  PreviewShown: {},
  PreviewHidden: {},
  /** Publishes later: the form is submitted and saved now, and the server keeps the promise. */
  ScheduleAsked: { at: Schema.String },
  UnscheduleAsked: {},
  ArchiveAsked: {},
  UnarchiveAsked: {},
  DiscardAsked: {},
  /** Makes a revision's value the working copy. It replaces what is here, and publishes nothing. */
  RestoreAsked: { revision: Schema.Number },
  UnpublishAsked: {},
  /** After a conflict: drop what is here and show the server's copy. */
  ReloadAsked: {},
  /** After a conflict: save what is here over the server's copy. */
  OverwriteAsked: {},
})
export type EditorMessage = typeof EditorMessage.Type
const Own = EditorMessage
type Own = EditorMessage

/**
 * A form's Submodel view as the view of the editor that wraps it, for
 * `Bundle.withView`: the editor's Model holds the form's under `form`, and what
 * the form's view sends is among the editor's Messages.
 *
 * ```ts
 * Editor.bundle.pipe(Bundle.withView(Cms.editorView(FormView.submodel(form, view))))
 * ```
 */
export const editorView = <FormModel, FormMessage, ViewInputs>(
  view: Submodel.View<FormModel, FormMessage, ViewInputs>,
): Submodel.View<EditorModel<FormModel>, FormMessage | EditorMessage, ViewInputs> =>
  Submodel.defineView<EditorModel<FormModel>, FormMessage | EditorMessage, ViewInputs>(((
    model: EditorModel<FormModel>,
    inputs: ViewInputs,
    h: HtmlBuilder<FormMessage>,
  ): Html =>
    (view as (model: FormModel, inputs: ViewInputs, h: HtmlBuilder<FormMessage>) => Html)(
      model.form,
      inputs,
      h,
    )) as never)

export const makeEditor =
  (cms: {
    readonly Entities: { readonly Entry: AnyEntity; readonly Draft: AnyEntity }
    readonly Operations: Readonly<
      Record<
        Operation,
        // Each answers the version it left the entry at, or `null` where it left none.
        MutationDescriptor<string, any, { readonly version: string | null }, any>
      >
    >
  }) =>
  <
    const Name extends string,
    FormModel,
    FormMessage extends { readonly _tag: string },
    Value,
    Resources = {},
    Services = never,
  >(
    name: Name,
    config: {
      readonly content: EditorContent<FormModel, FormMessage, Value, Resources, Services>
      /** How long after the last edit the draft is saved. Default: one second. */
      readonly rest?: Duration.Input
      /** Bumped when the form changes so that a saved Model no longer fits it. */
      readonly version?: string
      /** What an entry with no label yet is called in the worklist. */
      readonly untitled?: string
    },
  ) => {
    type Model = EditorModel<FormModel>
    const { content } = config
    const { form } = content
    const rest = config.rest ?? '1 second'
    const formTag = `${form.name}@${config.version ?? '1'}`

    const closed: Model = {
      form: form.initial,
      mode: 'closed',
      entry: null,
      version: null,
      asking: null,
      filled: false,
      resumed: null,
      edits: 0,
      savedEdit: 0,
      saveId: null,
      saveWanted: false,
      publishId: null,
      publishWanted: false,
      submit: 'idle',
      scheduleAt: null,
      otherWanted: null,
      otherId: null,
      previewing: false,
      previewedAs: null,
      settling: null,
    }
    const Model = Schema.Struct({
      form: form.bundle.Model,
      mode: Schema.Literals(['closed', 'new', 'edit']),
      entry: Schema.NullOr(Schema.String),
      version: Schema.NullOr(Schema.String),
      asking: Schema.NullOr(
        Schema.Struct({ requestId: Schema.String, operation: Schema.Literals(operations) }),
      ),
      filled: Schema.Boolean,
      resumed: Schema.NullOr(Schema.Literals(['Model', 'Values', 'Published', 'Lost', 'Blank'])),
      edits: Schema.Number,
      savedEdit: Schema.Number,
      saveId: Schema.NullOr(Schema.String),
      saveWanted: Schema.Boolean,
      publishId: Schema.NullOr(Schema.String),
      publishWanted: Schema.Boolean,
      submit: Schema.Literals(['idle', 'waiting', 'stopped']),
      scheduleAt: Schema.NullOr(Schema.String),
      otherWanted: Schema.NullOr(
        Schema.Union([
          Schema.Struct({
            operation: Schema.Literals([
              'DiscardDraft',
              'Unpublish',
              'Unschedule',
              'Archive',
              'Unarchive',
            ]),
          }),
          Schema.Struct({ operation: Schema.Literal('Restore'), revision: Schema.Number }),
        ]),
      ),
      otherId: Schema.NullOr(Schema.String),
      previewing: Schema.Boolean,
      previewedAs: Schema.NullOr(Schema.String),
      settling: Schema.NullOr(Schema.Literals(['entry', 'parts', 'overwrite'])),
    }) as unknown as Schema.Codec<Model, unknown>

    type Message = FormMessage | Own
    const Message = Schema.Union([form.bundle.Message, Own]) as unknown as Schema.Codec<
      Message,
      unknown
    >
    const own = new Set([
      'Rested',
      'PublishAsked',
      'PreviewShown',
      'PreviewHidden',
      'ScheduleAsked',
      'UnscheduleAsked',
      'ArchiveAsked',
      'UnarchiveAsked',
      'DiscardAsked',
      'RestoreAsked',
      'UnpublishAsked',
      'ReloadAsked',
      'OverwriteAsked',
    ])
    const isOwn = (message: Message): message is Own => own.has(message._tag)

    const asks: Readonly<
      Record<
        Exclude<
          Own['_tag'],
          | 'Rested'
          | 'PublishAsked'
          | 'ScheduleAsked'
          | 'RestoreAsked'
          | 'PreviewShown'
          | 'PreviewHidden'
        >,
        EditorOut
      >
    > = {
      DiscardAsked: { _tag: 'Discard' },
      UnpublishAsked: { _tag: 'Unpublish' },
      UnscheduleAsked: { _tag: 'Unschedule' },
      ArchiveAsked: { _tag: 'Archive' },
      UnarchiveAsked: { _tag: 'Unarchive' },
      ReloadAsked: { _tag: 'Reload' },
      OverwriteAsked: { _tag: 'Overwrite' },
    }

    type Returned = Update.ReturnWithOutMessage<Model, Message, EditorOut, Services>

    const viaForm = (model: Model, message: FormMessage): Returned => {
      const next = form.bundle.update(model.form, message, undefined)
      // Authored content, not Message tags: a blur, a refusal, or a no-op does
      // not start a save, and a control the editor does not know about does.
      const edited = form.authoredChanged(model.form, next.model)
      const edits = edited ? model.edits + 1 : model.edits
      const commands: ReadonlyArray<Command<Message, never, Services>> = [
        // A form Message is one of the editor's, so the form's Commands are the editor's.
        ...((next.commands ?? []) as ReadonlyArray<Command<Message, never, Services>>),
        ...(edited
          ? [
              {
                name: `${name}.rest`,
                args: { edit: edits },
                effect: Effect.sleep(rest).pipe(Effect.as(Own.Rested({ edit: edits }))),
              } satisfies Command<Message, never, never>,
            ]
          : []),
      ]
      // A submit the form stopped is said until the next edit: stopped at once, or once
      // the check it waited for answered without letting it go.
      const validating = form.engine.isValidating(next.model)
      const submit: Model['submit'] =
        next.outMessage !== undefined || edited
          ? 'idle'
          : Predicate.isTagged(message, 'Submitted')
            ? validating
              ? 'waiting'
              : 'stopped'
            : model.submit === 'waiting' && !validating
              ? 'stopped'
              : model.submit
      // A form Message that changed nothing keeps this Model: Foldkit renders on its identity.
      const result = {
        model:
          next.model === model.form && submit === model.submit
            ? model
            : { ...model, form: next.model, edits, submit },
        commands,
      }
      return next.outMessage === undefined ? result : { ...result, outMessage: { _tag: 'Publish' } }
    }

    const bundle = Bundle.make(name, {
      Model,
      Message,
      init: () => ({ model: closed }),
      update: (model: Model, message: Message): Returned => {
        if (model.mode === 'closed') return { model }
        // A submit from the form's own button is a publish now, whatever was asked before.
        if (!isOwn(message))
          return viaForm(
            Predicate.isTagged(message, 'Submitted') ? { ...model, scheduleAt: null } : model,
            message,
          )
        switch (message._tag) {
          case 'Rested':
            // An edit since then started its own rest; this one has nothing to say.
            return message.edit === model.edits && model.edits > model.savedEdit
              ? { model, outMessage: { _tag: 'Save' } }
              : { model }
          case 'PublishAsked':
            return viaForm({ ...model, scheduleAt: null }, form.Message.Submitted())
          case 'PreviewShown':
            // A capability is declared, never implied.
            return content.preview === undefined
              ? { model }
              : { model: { ...model, previewing: true, previewedAs: null } }
          case 'PreviewHidden':
            return model.previewing ? { model: { ...model, previewing: false } } : { model }
          case 'RestoreAsked':
            return { model, outMessage: { _tag: 'Restore', revision: message.revision } }
          case 'ScheduleAsked':
            return viaForm({ ...model, scheduleAt: message.at }, form.Message.Submitted())
          case 'UnscheduleAsked':
          case 'ArchiveAsked':
          case 'UnarchiveAsked':
          case 'DiscardAsked':
          case 'UnpublishAsked':
          case 'ReloadAsked':
          case 'OverwriteAsked':
            return { model, outMessage: asks[message._tag] }
        }
      },
      helpers: {
        /** Opens an entry: its draft is resumed, or what is published is shown. */
        open: (_: Model, entry: string) => ({
          model: { ...closed, mode: 'edit' as const, entry },
        }),
        /**
         * Something new, under an id made where this is called (`Cms.newEntryId()`,
         * in a Command or an event handler): the first save makes the entry.
         */
        create: (_: Model, entry: string) => ({
          model: {
            ...closed,
            mode: 'new' as const,
            entry,
            filled: true,
            resumed: 'Blank' as const,
          },
        }),
        close: () => ({ model: closed }),
      },
      // A form control backed by a Bundle may listen and hold resources: they
      // run while an entry is open, and stop when the editor closes.
      subscriptions: () =>
        form.bundle.subscriptions === undefined
          ? {}
          : Subscription.lift(form.bundle.subscriptions(undefined))({
              read: (model: Model) =>
                model.mode === 'closed' ? Option.none() : Option.some(model.form),
              toParentMessage: (message: FormMessage): Message => message,
            }),
      resources: () =>
        (form.bundle.resources === undefined
          ? {}
          : ManagedResource.lift(
              form.bundle.resources(undefined) as Readonly<Record<string, never>>,
            )({
              read: (model: Model) =>
                model.mode === 'closed' ? Option.none() : Option.some(model.form),
              toParentMessage: message => message as Message,
            })) as [keyof Resources] extends [never] ? {} : Readonly<Record<string, never>>,
    })

    const EntryRead = Entity.select(
      cms.Entities.Entry as never,
      {
        type: true,
        targetId: true,
        revision: true,
        version: true,
        archivedAt: true,
      } as never,
    )
    const EntryState = Entity.select(
      cms.Entities.Entry as never,
      { state: true, may: true } as never,
    )
    const DraftRead = Entity.select(
      cms.Entities.Draft as never,
      {
        values: true,
        model: true,
        form: true,
      } as never,
    )
    const RowRead = Entity.selectFor(form.input as never)

    const decodeModel = Schema.decodeUnknownOption(form.bundle.Model)
    const encodeModel = Schema.encodeUnknownSync(form.bundle.Model as never)

    // A draft keeps each key as its field writes it in JSON, which is how the
    // server reads it, as the input of the publish.
    const fields = new Map(
      Object.entries(
        form.input.schema.fields as Readonly<Record<string, Schema.Codec<unknown, unknown>>>,
      ).map(([key, field]) => {
        const json = Schema.toCodecJson(field)
        const read = Schema.decodeUnknownOption(json)
        const held = Schema.decodeUnknownOption(Schema.toType(field))
        return [
          key,
          {
            write: Schema.encodeUnknownOption(json),
            // Older drafts kept a key as the form held it: a number, where the field writes text.
            read: (value: unknown) => Option.orElse(read(value), () => held(value)),
          },
        ] as const
      }),
    )
    /** The keys of `values` whose fields take them, one `way` or the other. */
    const eachKey = (values: object, way: 'write' | 'read') =>
      Object.fromEntries(
        Object.entries(values).flatMap(([key, value]) =>
          Option.toArray(
            Option.map(
              Option.flatMap(Option.fromUndefinedOr(fields.get(key)), field => field[way](value)),
              kept => [key, kept] as const,
            ),
          ),
        ),
      )
    /** The keys of some saved values the form still accepts. */
    const fitting = (values: unknown): Partial<Value> =>
      typeof values === 'object' && values !== null
        ? (eachKey(values, 'read') as Partial<Value>)
        : {}

    return {
      bundle,
      Message: Own,
      /** What is saved as a draft's `form`: the form's name and the version given. */
      formTag,

      at: <Root>(where: {
        readonly data: EditorDomain<Root>
        readonly model: ModelRef<Root, Model>
      }) => {
        type Step = Update.Step<Root, RemoteMessage, RemoteClient>
        const { data } = where
        const slice = ModelRef.focus(where.model)

        const entryOf = (root: Root) => {
          const { mode, entry, saveId } = slice.get(root)
          // Something new is not on the server until its first save.
          return entry === null || mode === 'closed' || (mode === 'new' && saveId === null)
            ? undefined
            : entry
        }
        /** What the editor reads of the open entry: each none while there is none to read. */
        const projections = {
          entry: (root: Root) =>
            Option.map(Option.fromUndefinedOr(entryOf(root)), entry => data.get(EntryRead, entry)),
          state: (root: Root) =>
            Option.map(Option.fromUndefinedOr(entryOf(root)), entry => data.get(EntryState, entry)),
          draft: (root: Root) =>
            Option.map(Option.fromUndefinedOr(partsOf(root)), entry => data.get(DraftRead, entry)),
          row: (root: Root) =>
            Option.flatMap(Option.fromUndefinedOr(partsOf(root)), () =>
              Option.map(targetOf(root), target => data.get(RowRead, target)),
            ),
        }
        /** The open entry once its version is taken: its draft and its row are not asked for before. */
        const partsOf = (root: Root) => {
          const { mode, filled, settling } = slice.get(root)
          return mode === 'edit' && !filled && settling !== 'parts' ? undefined : entryOf(root)
        }
        const read = (root: Root, part: keyof typeof projections): RemoteData<any> | undefined =>
          Option.getOrUndefined(
            Option.map(projections[part](root), projection => projection.read(root)),
          )
        /** What `part`'s read holds, by `RemoteData.held`; none while there is none to read. */
        const heldIn = <A>(root: Root, part: keyof typeof projections): Option.Option<A> =>
          Option.flatMap(Option.fromUndefinedOr(read(root, part)), r => RemoteData.held<A>(r))
        /** The published row the open entry points at, once the entry is read. */
        const targetOf = (root: Root): Option.Option<string> =>
          Option.flatMap(heldIn<{ readonly targetId: string | null }>(root, 'entry'), entry =>
            Option.fromNullOr(entry.targetId),
          )
        /**
         * Read and asked for nothing more. A draft known absent still reads
         * `NotFound` while a refresh asks about it again, so `fresh` alone
         * would take the old absence for the answer; the plan holds it until then.
         */
        const answered = (root: Root, part: keyof typeof projections): boolean =>
          fresh(read(root, part)) &&
          Option.match(projections[part](root), {
            onNone: () => true,
            onSome: projection => data.plan(root, projection).length === 0,
          })

        const statusOf = (root: Root, requestId: string | null): MutationStatus =>
          requestId === null ? { _tag: 'Unknown' } : data.mutation(root, requestId)
        /** Why the server refused a request, as the data its mutation declares. */
        const refusalOf = (
          root: Root,
          requestId: string | null,
          mutation: unknown,
        ): Option.Option<unknown> =>
          requestId === null ? Option.none() : data.refusal(root, requestId, mutation)

        /**
         * The operation on its way, once it is answered: the entry is at the version it
         * says it left, and where it left none (a discard of something never published)
         * the editor closes. The version is taken from the answer and not from what is
         * held of the entry, which may be somebody's later one. An answer that is gone, as
         * from a Model stored and read back, leaves the version as it was: the next
         * operation is then refused as a conflict, and not made of what nobody here saw.
         */
        const landed = (root: Root): Root => {
          const editor = slice.get(root)
          if (editor.asking === null) return root
          const { requestId, operation } = editor.asking
          const { version } = Option.getOrElse(
            data.output(root, requestId, cms.Operations[operation]),
            () => editor,
          )
          const open = () => Option.some<Model>({ ...editor, asking: null, version })
          const answered = Match.valueTags(statusOf(root, requestId), {
            Pending: () => Option.none<Model>(),
            Applied: () => (version === null ? Option.some<Model>(closed) : open()),
            Failed: open,
            Unknown: open,
          })
          return Option.match(answered, {
            onNone: () => root,
            onSome: next => slice.set(root, next),
          })
        }

        const refreshed = (root: Root, parts: ReadonlyArray<keyof typeof projections>): Root =>
          parts.reduce(
            (next, part) =>
              Option.match(projections[part](next), {
                onNone: () => next,
                onSome: projection => data.refresh(next, projection),
              }),
            root,
          )
        const settle = (root: Root, change: Partial<Model>): Root =>
          slice.set(root, { ...slice.get(root), ...change })

        /**
         * Asks for the entry anew, whatever is held of it, takes its version, and only
         * then asks for its draft and its row. Read in another order, or from what an
         * earlier screen left, an old draft could be shown under the newest version
         * and saved over work nobody here has seen.
         */
        const loading = (root: Root): Root => {
          const { mode, filled, settling, asking } = slice.get(root)
          // A discard under way decides what there is to show.
          if (mode !== 'edit' || filled || asking !== null) return root
          if (settling === null)
            return loading(settle(refreshed(root, ['entry', 'state']), { settling: 'entry' }))
          if (settling !== 'entry' || !answered(root, 'entry')) return root
          return Option.match(heldIn<{ readonly version: string }>(root, 'entry'), {
            onNone: () => root,
            onSome: ({ version }) =>
              refreshed(settle(root, { settling: 'parts', version }), ['draft', 'row']),
          })
        }

        /** Shows what was loaded, once: the draft by the ladder, else what is published. */
        const fill = (root: Root): Root => {
          const editor = slice.get(root)
          if (editor.filled || editor.settling !== 'parts' || !answered(root, 'draft')) return root
          const entryValue = heldIn<{ readonly targetId: string | null }>(root, 'entry')
          if (Option.isNone(entryValue)) return root
          const shown = (resumed: Resumed, next: FormModel): Root =>
            slice.set(root, {
              ...closed,
              mode: 'edit',
              entry: editor.entry,
              version: editor.version,
              form: next,
              filled: true,
              resumed,
              // A discard that led here is still the last thing that was asked.
              otherId: editor.otherId,
            })

          const saved = heldIn<{
            readonly values: unknown
            readonly model: unknown
            readonly form: string
          }>(root, 'draft')
          if (Option.isSome(saved)) {
            const model =
              saved.value.form === formTag ? decodeModel(saved.value.model) : Option.none()
            // A check that was running when it was saved will never answer.
            if (Option.isSome(model)) return shown('Model', form.settled(model.value))
            const values = fitting(saved.value.values)
            if (Object.keys(values).length > 0)
              return shown('Values', form.fill(form.initial, values).model)
          }
          const lost: Resumed = Option.isNone(saved) ? 'Published' : 'Lost'
          if (entryValue.value.targetId === null)
            return shown(Option.isNone(saved) ? 'Blank' : 'Lost', form.initial)
          if (!answered(root, 'row')) return root
          return Option.match(heldIn<Readonly<Record<string, unknown>>>(root, 'row'), {
            onNone: () => shown(lost, form.initial),
            onSome: rowValue =>
              shown(
                lost,
                form.fill(
                  form.initial,
                  Entity.valuesFor(form.input as never, rowValue as never) as Partial<Value>,
                ).model,
              ),
          })
        }

        /** Sends an operation on the entry as it is shown here, and keeps `next` beside it. */
        const ask = (
          root: Root,
          operation: Operation,
          input: object,
          next: (requestId: string) => Partial<Model>,
        ): Update.Return<Root, RemoteMessage, RemoteClient> => {
          const { entry, version } = slice.get(root)
          const { model, requestId, command } = data.mutate(root, cms.Operations[operation], {
            entry,
            version,
            ...input,
          })
          return {
            model: settle(model, { asking: { requestId, operation }, ...next(requestId) }),
            commands: [command],
          }
        }

        const startSave: Step = root => {
          const editor = slice.get(root)
          const values = eachKey(form.partial(editor.form) as object, 'write')
          const labelKey = content.roles.label?.key
          const typed =
            labelKey === undefined ? '' : form.field(editor.form, labelKey as never).value
          const label = typeof typed === 'string' ? typed.trim() : ''
          const input = {
            type: content.name,
            label: label === '' ? (config.untitled ?? 'Untitled') : label,
            values,
            // Settled, as it is shown again: nothing in flight is stored, such as a Builder's
            // undo history, which made a big page's draft too large to save.
            model: encodeModel(form.settled(editor.form)),
            form: formTag,
          }
          return ask(root, 'SaveDraft', input, saveId => ({
            saveId,
            // A save starts a new round: the last publish no longer describes the form.
            publishId: null,
            otherId: null,
            savedEdit: editor.edits,
            saveWanted: false,
            settling: null,
          }))
        }

        /**
         * Sends what was asked that is not about the form. A discard and a restore
         * take what is on screen with them, the edits still resting included: once they
         * settle the entry is loaded anew.
         */
        const startOther =
          (other: EntryOperation): Step =>
          root => {
            const { entry, version } = slice.get(root)
            const { operation, ...input } = other
            return ask(root, operation, input, otherId => {
              const kept = { otherId, otherWanted: null }
              return operation === 'DiscardDraft' || operation === 'Restore'
                ? {
                    ...closed,
                    mode: 'edit',
                    entry,
                    version,
                    asking: { requestId: otherId, operation },
                    ...kept,
                  }
                : kept
            })
          }
        /** Asks for it now, or once the operation on its way has landed. */
        const other =
          (wanted: EntryOperation): Step =>
          root => {
            const { entry, mode, saveId } = slice.get(root)
            if (entry === null) return { model: root }
            // Something new that was never saved is only here.
            if (wanted.operation === 'DiscardDraft' && mode === 'new' && saveId === null)
              return { model: slice.set(root, closed) }
            return sync(settle(root, { otherWanted: wanted }))
          }

        /**
         * What follows from what has arrived: the loaded value is shown, a save
         * that waited its turn starts, and a publish goes once its draft is saved.
         */
        const overlayId = `${name}.preview`
        /**
         * What is in the form, over the store, while preview is on: made again when
         * the form has moved on, and lifted the moment it is off, however that came
         * about (a close, a discard, a reload).
         */
        const previewed = (root: Root): Root => {
          const editor = slice.get(root)
          if (!editor.previewing || content.preview === undefined || editor.entry === null)
            return lift(data, root, overlayId)
          // Something new is shown under its entry's id until publishing gives it a row.
          const entry = editor.entry
          const id = Option.getOrElse(targetOf(root), () => entry)
          const as = `${editor.edits}:${id}`
          if (editor.previewedAs === as) return root
          const shown = overlay(
            data,
            root,
            overlayId,
            content.preview(form.partial(editor.form), id),
          )
          return slice.set(shown, { ...slice.get(shown), previewedAs: as })
        }

        /**
         * A server's word about one key, on that key. A publish refused for a taken
         * address is about the address, and belongs beside it rather than in a
         * status line. Saying it again while it already stands would be noise.
         */
        const refused = (root: Root): Root => {
          const editor = slice.get(root)
          const refusal = Option.filter(
            refusalOf(root, editor.publishId, cms.Operations.Publish),
            Refusal.isField,
          )
          if (Option.isNone(refusal)) return root
          const { key } = refusal.value
          // A publish sends the saved draft, which the form still holds until the next edit.
          if (content.roles.slug?.key !== key || editor.edits !== editor.savedEdit) return root
          const reason = String(refusal.value.reason)
          const field = form.field(editor.form, key as never)
          if (field._tag === 'Invalid' && field.errors.includes(reason)) return root
          return slice.set(root, {
            ...editor,
            form: form.bundle.update(
              editor.form,
              form.Message.Refused({
                key: key as never,
                error: reason,
                value: (form.partial(editor.form) as Readonly<Record<string, unknown>>)[key],
              }),
              undefined,
            ).model,
          })
        }

        /**
         * Tells the form which row it is editing, so a check that asks the server
         * about a key can pass over what this row already holds: an address is not
         * taken by the post that owns it. A form that creates something is about
         * nothing, which is the subject it starts with.
         */
        const about = (root: Root): Root => {
          const editor = slice.get(root)
          const target = Option.getOrUndefined(targetOf(root))
          const subject = target === undefined ? {} : { id: target }
          if (form.subject(editor.form).id === subject.id) return root
          return slice.set(root, {
            ...editor,
            form: form.bundle.update(editor.form, form.Message.About({ subject }), undefined).model,
          })
        }

        const sync: Step = given => {
          let root = refused(previewed(about(fill(loading(landed(given))))))
          const commands: Array<Command<RemoteMessage, never, RemoteClient>> = []
          const run = (step: Step) => {
            const next = step(root)
            root = next.model
            commands.push(...(next.commands ?? []))
          }
          const editor = () => slice.get(root)
          if (editor().mode === 'closed' || !editor().filled) return { model: root }

          // One operation at a time: the next names the version this one leaves.
          const free = () => editor().asking === null && editor().settling === null
          // Saving over someone else's copy names that copy, once it is here; none, once it is gone.
          if (
            editor().asking === null &&
            editor().settling === 'overwrite' &&
            answered(root, 'entry')
          ) {
            const theirs = heldIn<{ readonly version: string }>(root, 'entry')
            root = settle(root, {
              version: Option.getOrNull(Option.map(theirs, ({ version }) => version)),
            })
            run(startSave)
          }
          if (editor().saveWanted && free()) run(startSave)

          // A second ask while the first is on its way is the same ask.
          if (editor().publishWanted && statusOf(root, editor().publishId)._tag === 'Pending')
            root = settle(root, { publishWanted: false })
          if (editor().publishWanted && free()) {
            const save = statusOf(root, editor().saveId)
            const resumedDraft = editor().resumed === 'Model' || editor().resumed === 'Values'
            const { applied, failed } = Match.valueTags(save, {
              Applied: () => ({ applied: true, failed: false }),
              Failed: () => ({ applied: false, failed: true }),
              Pending: () => ({ applied: false, failed: false }),
              Unknown: () => ({ applied: false, failed: false }),
            })
            const saved =
              editor().edits === editor().savedEdit &&
              (editor().saveId === null ? resumedDraft : applied)
            if (failed && editor().edits === editor().savedEdit) {
              // The draft could not be saved, so there is nothing to publish; the save says why.
              root = settle(root, { publishWanted: false })
            } else if (!saved) {
              run(startSave)
            } else {
              const at = editor().scheduleAt
              run(model =>
                ask(
                  model,
                  at === null ? 'Publish' : 'Schedule',
                  at === null ? {} : { at },
                  publishId => ({ publishId, publishWanted: false }),
                ),
              )
            }
          }
          const wanted = editor().otherWanted
          if (wanted !== null && free()) run(startOther(wanted))
          return { model: root, commands }
        }

        /**
         * What changed the entry since what is shown here, where the last thing asked
         * was refused for it.
         */
        const conflict = (root: Root): Option.Option<Conflict> => {
          const { saveId, publishId, otherId } = slice.get(root)
          return Option.firstSomeOf(
            [publishId, saveId, otherId].map(id =>
              Option.filter(refusalOf(root, id, cms.Operations.SaveDraft), Schema.is(Conflict)),
            ),
          )
        }

        const failure = (root: Root): Option.Option<RemoteError> => {
          const editor = slice.get(root)
          for (const id of [editor.publishId, editor.saveId, editor.otherId]) {
            const status = statusOf(root, id)
            if (status._tag === 'Failed') return Option.some(status.error)
          }
          return Option.none()
        }

        const active = (part: keyof typeof projections): ActiveSurface<Root> =>
          data.active(`${name}.${part}`, projections[part])

        return {
          /** For the placement: what the editor asked becomes the mutation, or waits its turn. */
          onOut:
            (out: EditorOut): Step =>
            root => {
              const editor = slice.get(root)
              switch (out._tag) {
                case 'Save':
                  return sync(slice.set(root, { ...editor, saveWanted: true }))
                case 'Publish':
                  return sync(slice.set(root, { ...editor, publishWanted: true }))
                case 'Restore':
                  return other({ operation: 'Restore', revision: out.revision })(root)
                case 'Discard':
                  return other({ operation: 'DiscardDraft' })(root)
                case 'Unpublish':
                case 'Unschedule':
                case 'Archive':
                case 'Unarchive':
                  return other({ operation: out._tag })(root)
                case 'Reload':
                  return sync(
                    slice.set(root, {
                      ...closed,
                      mode: 'edit',
                      entry: editor.entry,
                      // What is on its way lands first, or it would be shown half done.
                      asking: editor.asking,
                      version: editor.version,
                    }),
                  )
                case 'Overwrite':
                  return sync(settle(refreshed(root, ['entry']), { settling: 'overwrite' }))
              }
            },

          /**
           * For `Data.subscriptions`, spread beside the application's own: the entry,
           * its state, its draft, and the row what is published is shown from. Each
           * is a requirement while an entry is open, so Remote fetches and retains it.
           */
          actives: {
            [`${name}.entry`]: active('entry'),
            [`${name}.state`]: active('state'),
            [`${name}.draft`]: active('draft'),
            [`${name}.row`]: active('row'),
          } as Readonly<
            Record<`${Name}.${'entry' | 'state' | 'draft' | 'row'}`, ActiveSurface<Root>>
          >,

          sync,

          /**
           * Saves what has not been saved, now, without waiting for the rest to end.
           * Run it before `close` or `open`, which drop what is in the form: an
           * author who types and leaves within the rest would otherwise lose it.
           */
          flush: (root => {
            const editor = slice.get(root)
            return editor.mode === 'closed' || !editor.filled || editor.edits === editor.savedEdit
              ? { model: root }
              : sync(slice.set(root, { ...editor, saveWanted: true }))
          }) satisfies Step,

          /**
           * Wraps the application's `update` so `sync` runs after every Message: a
           * value may arrive, or a save settle, with any of them.
           */
          after:
            <
              Message,
              Result extends { readonly model: Root; readonly commands?: ReadonlyArray<any> },
            >(
              update: (model: Root, message: Message) => Result,
            ) =>
            (model: Root, message: Message): Result => {
              const next = update(model, message)
              const synced = sync(next.model)
              return {
                ...next,
                model: synced.model,
                commands: [...(next.commands ?? []), ...(synced.commands ?? [])],
              }
            },

          /** Whether this content type can be previewed, and whether it is being. */
          canPreview: content.preview !== undefined,
          previewing: (root: Root): boolean => slice.get(root).previewing,
          /**
           * The id the application's own pages know this content by: the row's, or
           * the entry's while there is no row. It is what a preview is shown under.
           */
          pageId: (root: Root): Option.Option<string> =>
            Option.orElse(targetOf(root), () => Option.fromNullOr(slice.get(root).entry)),
          /** The entry being edited; none while closed. */
          entry: (root: Root): Option.Option<string> => Option.fromNullOr(slice.get(root).entry),
          /**
           * The entry as the server knows it: none while closed, and while
           * something new is not saved yet, so a link naming it would find nothing.
           */
          storedEntry: (root: Root): Option.Option<string> => Option.fromUndefinedOr(entryOf(root)),
          /** How the form came to hold what it holds; `Lost` is worth telling the author. */
          resumed: (root: Root): Option.Option<Resumed> =>
            Option.fromNullOr(slice.get(root).resumed),
          /** The entry's lifecycle state, as the server last derived it; none until it is read. */
          state: (root: Root): Option.Option<State> =>
            Option.map(
              heldIn<{ readonly state: State }>(root, 'state'),
              entryState => entryState.state,
            ),
          /**
           * Whether the signed-in principal may ask this transition of the open
           * entry, by the server's `allow`, as the server said with the entry: false
           * until it is read. Whether the entry offers it now is its `state`'s to
           * say. For hiding what would be refused; the server still decides.
           */
          may: (root: Root, transition: Transition): boolean =>
            Option.exists(
              heldIn<{ readonly may: ReadonlyArray<Transition> }>(root, 'state'),
              entryState => entryState.may.includes(transition),
            ),
          /** Why the last publish, save, discard or unpublish failed. */
          error: failure,
          /**
           * While `status` is `Conflict`, what changed the entry since what is shown
           * here: `{ change, by, at }`, for a sentence such as "Bo published this".
           */
          conflict,

          status: (root: Root): EditorStatus => {
            const editor = slice.get(root)
            if (editor.mode === 'closed') return 'Closed'
            // An entry opened from the server is loading until its state is read
            // too, so what the state draws (the badge, the history, Publish)
            // arrives with the form instead of a moment after it. A state whose
            // read failed holds nothing either: the badge would say New.
            const stateRead = read(root, 'state')
            const stateUnread =
              editor.mode === 'edit' &&
              (stateRead === undefined ||
                (stateRead._tag !== 'NotFound' && Option.isNone(RemoteData.held(stateRead))))
            if (!editor.filled || stateUnread) {
              const entry = read(root, 'entry')
              if (entry?._tag === 'NotFound') return 'NotFound'
              const parts = [entry, read(root, 'draft'), read(root, 'row'), stateRead]
              return parts.some(part => part?._tag === 'Failed') ? 'LoadFailed' : 'Loading'
            }
            const publish = statusOf(root, editor.publishId)
            const save = statusOf(root, editor.saveId)
            const later = editor.scheduleAt !== null
            // A submit waiting for a check is on its way, as one sent is.
            if (publish._tag === 'Pending' || editor.submit === 'waiting')
              return later ? 'Scheduling' : 'Publishing'
            if (save._tag === 'Pending' || editor.settling === 'overwrite') return 'Saving'
            if (editor.submit === 'stopped') return 'Incomplete'
            if (editor.edits > editor.savedEdit) return 'Editing'
            if (Option.isSome(conflict(root))) return 'Conflict'
            // A failed save outranks what the publish says; neither is pending here.
            switch (save._tag) {
              case 'Failed':
                return 'SaveFailed'
              case 'Unknown':
              case 'Applied':
                switch (publish._tag) {
                  case 'Failed':
                    return later ? 'ScheduleFailed' : 'PublishFailed'
                  case 'Applied':
                    return later ? 'Scheduled' : 'Published'
                  case 'Unknown': {
                    // Nothing pending and nothing entered: the form is as it was found. A
                    // draft it was filled from is on the server already; anything else is not.
                    const onServer =
                      save._tag === 'Applied' ||
                      editor.resumed === 'Model' ||
                      editor.resumed === 'Values'
                    return onServer ? 'Saved' : 'Opened'
                  }
                }
            }
          },
        }
      },
    }
  }
