/**
 * A Bundle is one value holding everything a child machine is: its Model and
 * Message Schemas, `init`, `update`, Subscriptions, Managed Resources, view,
 * and programmatic entry points. It holds no state; placing it with a Link
 * compiles each part to the Foldkit lift that already exists for it.
 */
import { Pipeable, type Effect, type Option, type Schema } from 'effect'
import type * as ManagedResource from 'foldkit/managedResource'
import type * as Submodel from 'foldkit/submodel'
import type * as Subscription from 'foldkit/subscription'
import type * as Update from 'foldkit/update'
import type * as Machine from '@doeixd/metakit/machine'
import type { AnyMessage, Link } from './link.js'
import { each, type EachConfig, type PlacedCollection } from './collection.js'
import {
  checkArgs,
  place,
  type ArgsSource,
  type Invalid,
  type LiftedOf,
  type NoView,
  type PlaceConfig,
  type Placed,
  type TagOf,
} from './placed.js'
import type { CollectionLink } from './link.js'
import { helpersFor } from './helpers.js'
import type { BundleParts } from './declare.js'

/**
 * The parent seed a factory observes: the parent without the placement's own
 * field, or the whole parent where the field is unknown (`string`).
 */
export type SeedFor<Parent, Field extends string> = string extends Field
  ? Parent
  : Omit<Parent, Field>

const BundleTypeId: unique symbol = Symbol.for('foldkit-bundle/Bundle')

/** A child Managed Resource entry: its requirements are an `Option`, so the entry can release. */
export type ResourceEntry<Model, Message> = ManagedResource.Entry<
  Model,
  Message,
  Option.Option<any>,
  any,
  any
>

export type ResourceEntries<Model, Message> = Readonly<
  Record<string, ResourceEntry<Model, Message>>
>

/** A programmatic entry point, like `Dialog.open`: the child Model plus any input. */
export type Helper<Model, Message, OutMessage, R> = (
  model: Model,
  ...input: ReadonlyArray<any>
) => Update.ReturnWithOutMessage<Model, Message, OutMessage, R>

/**
 * The helpers a spec may hold. Their services are left open (`any`) because
 * `make` reads them from each helper's Commands (`HelperRequirements`) rather
 * than requiring them to be named up front.
 */
export type HelperRecord<Model, Message, OutMessage> = Readonly<
  Record<string, Helper<Model, Message, OutMessage, any>>
>

type CommandRequirements<Commands> =
  Commands extends ReadonlyArray<infer Command>
    ? Command extends { readonly effect: Effect.Effect<any, any, infer R> }
      ? R
      : never
    : never

/** The services the Commands of every helper in `H` need. */
export type HelperRequirements<H> = {
  [K in keyof H]: H[K] extends (...input: ReadonlyArray<any>) => infer Return
    ? Return extends { readonly commands?: infer Commands }
      ? CommandRequirements<Commands>
      : never
    : never
}[keyof H]

/**
 * A bundle's view: none for one made without a view (`NoView`). Erased
 * (`any`) inputs keep any view, so every bundle is an `AnyBundle`.
 */
type ViewFor<Model, Message, ViewInputs> = 0 extends 1 & ViewInputs
  ? Submodel.View<Model, Message, any>
  : [ViewInputs] extends [NoView]
    ? never
    : Submodel.View<Model, Message, ViewInputs>

export type AnyMachine = {
  readonly stateSchema: Schema.Codec<any, unknown, unknown, unknown>
  readonly transitions: Readonly<Record<string, unknown>>
  readonly dispatch: (state: any, message: never) => unknown
  readonly update: (state: any, message: never) => unknown
  readonly footprints: Readonly<Record<string, unknown>>
}

export interface BundleSpec<
  Name extends string,
  Args,
  Model,
  Message extends AnyMessage,
  OutMessage,
  R,
  S,
  ViewInputs,
  Resources extends ResourceEntries<Model, Message>,
  Helpers extends Readonly<Record<string, Helper<Model, Message, OutMessage, R>>>,
  Machine = AnyMachine | undefined,
> {
  readonly name: Name
  readonly Model: Schema.Codec<Model, unknown>
  readonly Message: Schema.Codec<Message, unknown>
  /**
   * The args Schema. When given, `Args` is inferred from it, a placement's args
   * are checked against it, and Module lists them.
   */
  readonly args?: Schema.Codec<Args, unknown>
  /** Set by `with`: the bound args, encoded as text, for Module. */
  readonly preset?: string | undefined
  /** Runs when the bundle is placed; its Commands start with the placement. */
  readonly init: (args: Args) => Update.Return<Model, Message, R>
  readonly update: (
    model: Model,
    message: Message,
    args: Args,
  ) => Update.ReturnWithOutMessage<Model, Message, OutMessage, R>
  readonly subscriptions?: (args: Args) => Subscription.Subscriptions<Model, Message, S>
  readonly resources?: (args: Args) => Resources
  readonly view?: ViewFor<Model, Message, ViewInputs>
  /**
   * Programmatic entry points, which a placement exposes as
   * `placed.helpers.name(...input)`. Give a function of the args when a helper
   * needs them, as `update` does: the placement calls it with the args it holds.
   */
  readonly helpers?: Helpers | ((args: Args) => Helpers)
  /** Declarative `metakit` machine for this bundle, lifted at each placement's path. */
  readonly machine?: Machine | undefined
}

export interface Bundle<
  Name extends string,
  Args,
  Model,
  Message extends AnyMessage,
  OutMessage,
  R,
  S,
  ViewInputs,
  Resources extends ResourceEntries<Model, Message>,
  Helpers extends Readonly<Record<string, Helper<Model, Message, OutMessage, R>>>,
  Machine = AnyMachine | undefined,
>
  extends
    BundleSpec<
      Name,
      Args,
      Model,
      Message,
      OutMessage,
      R,
      S,
      ViewInputs,
      Resources,
      Helpers,
      Machine
    >,
    Pipeable.Pipeable {
  readonly [BundleTypeId]: typeof BundleTypeId
  readonly machine: Machine
  /**
   * A preset: the same bundle with its args bound, so placements need no `args`.
   * The args are checked against the args Schema when there is one.
   */
  readonly with: (
    args: Args,
  ) => Bundle<Name, void, Model, Message, OutMessage, R, S, ViewInputs, Resources, Helpers, Machine>
  /** Places the bundle where `link` points. */
  readonly at: <Parent, LinkMessage, Field extends string, OutStepMessage = never, R2 = never>(
    link: Link<Parent, LinkMessage, Model, Message, Field>,
    ...config: PlaceConfigParam<
      Args,
      Parent,
      LinkMessage,
      Message,
      OutMessage,
      OutStepMessage,
      R2,
      SeedFor<Parent, Field>,
      ViewInputs
    >
  ) => Placed<
    Name,
    Parent,
    LinkMessage | OutStepMessage,
    Model,
    Message,
    R | R2,
    S,
    ViewInputs,
    Resources,
    Helpers,
    Field,
    TagOf<LinkMessage>,
    LiftedOf<Parent, Machine>
  >
  /** Places the bundle once per key of the collection `link` points at. */
  readonly each: [keyof Resources] extends [never]
    ? <
        Parent,
        LinkMessage,
        Key extends string,
        Field extends string,
        OutStepMessage = never,
        R2 = never,
      >(
        link: CollectionLink<Parent, LinkMessage, Model, Message, Key, Field>,
        ...config: EachConfigParam<
          Args,
          Parent,
          LinkMessage,
          Message,
          OutMessage,
          OutStepMessage,
          R2,
          Key,
          SeedFor<Parent, Field>
        >
      ) => PlacedCollection<
        Name,
        Parent,
        LinkMessage | OutStepMessage,
        Model,
        Message,
        R | R2,
        S,
        ViewInputs,
        Helpers,
        Field,
        Key,
        TagOf<LinkMessage>
      >
    : Invalid<'Bundle.each does not support Managed Resources yet: the runtime provides a resource by one tag, so items would share it'>
}

/**
 * What placing needs: `args` when `init` takes them, and `onOut` when the
 * bundle has an OutMessage, so an OutMessage is never dropped by omission.
 * `args` is a static value or a factory from the parent seed (the parent
 * without this placement's own field); the seed type defaults to the whole
 * parent where the field is unknown.
 */
export type PlacementConfig<
  Args,
  Parent,
  LinkMessage,
  Message,
  OutMessage,
  OutStepMessage,
  R2,
  ParentSeed = Parent,
  ViewInputs = unknown,
> = {
  /** Prefix for the placement's Subscription and resource keys. Defaults to `Name@path`. */
  readonly key?: string
  /** A gate beside the Link's own: the child's Subscriptions and resources run only while both hold. */
  readonly when?: (parent: Parent) => boolean
  /** Observes each of the child's Messages in parent terms, after the child handled it. */
  readonly onMessage?: Required<
    PlaceConfig<Args, Parent, LinkMessage, Message, OutMessage, OutStepMessage, R2, ParentSeed>
  >['onMessage']
  /**
   * The inputs the child's view is drawn with, from the parent's Model and the
   * inputs given, at every draw. Refused for a view that takes no inputs, which
   * would be handed none.
   */
  readonly viewInputs?: [ViewInputs] extends [void]
    ? Invalid<'This view takes no inputs, so viewInputs would never be called'>
    : (parent: Parent, given: ViewInputs) => ViewInputs
  /**
   * `false` draws the child's view on every render. By default a view drawn
   * without inputs is kept while the child's Model is the same object (#431),
   * since it is given nothing else: opt out for one that reads outside it.
   */
  readonly memo?: false
  /**
   * Keeps the drawing while this epoch, read from the parent's Model at each
   * draw, stays the same, instead of while the child's Model is the same
   * object: `writes.epochFor(paths)` from `foldkit-surface/writes` for a
   * placement on the root (#586).
   */
  readonly pathEpoch?: (parent: Parent) => unknown
} & ([Args] extends [void]
  ? { readonly args?: never }
  : { readonly args: ArgsSource<ParentSeed, Args> }) &
  ([OutMessage] extends [never]
    ? { readonly onOut?: never }
    : {
        readonly onOut: Required<
          PlaceConfig<
            Args,
            Parent,
            LinkMessage,
            Message,
            OutMessage,
            OutStepMessage,
            R2,
            ParentSeed
          >
        >['onOut']
      })

/** The config argument is optional only when it would be empty. */
export type PlaceConfigParam<
  Args,
  Parent,
  LinkMessage,
  Message,
  OutMessage,
  OutStepMessage,
  R2,
  ParentSeed = Parent,
  ViewInputs = unknown,
> = [Args] extends [void]
  ? [OutMessage] extends [never]
    ? [
        config?: PlacementConfig<
          Args,
          Parent,
          LinkMessage,
          Message,
          OutMessage,
          OutStepMessage,
          R2,
          ParentSeed,
          ViewInputs
        >,
      ]
    : [
        config: PlacementConfig<
          Args,
          Parent,
          LinkMessage,
          Message,
          OutMessage,
          OutStepMessage,
          R2,
          ParentSeed,
          ViewInputs
        >,
      ]
  : [
      config: PlacementConfig<
        Args,
        Parent,
        LinkMessage,
        Message,
        OutMessage,
        OutStepMessage,
        R2,
        ParentSeed,
        ViewInputs
      >,
    ]

type EachOptions<
  Args,
  Parent,
  LinkMessage,
  Message,
  OutMessage,
  OutStepMessage,
  R2,
  Key extends string = string,
  ParentSeed = Parent,
> = {
  readonly key?: string
  /** A gate per item beside the Link's own: an item's Subscriptions run only while both hold. */
  readonly when?: (parent: Parent, key: Key) => boolean
  /** Observes each item's Messages in parent terms, after the item handled it. */
  readonly onMessage?: Required<
    EachConfig<Args, Parent, LinkMessage, Message, OutMessage, OutStepMessage, R2, Key, ParentSeed>
  >['onMessage']
  /** `false` draws each item's view on every render; by default one is kept while its Model is. */
  readonly memo?: false
} & ([Args] extends [void]
  ? { readonly args?: never }
  : { readonly args: ArgsSource<ParentSeed, Args> }) &
  ([OutMessage] extends [never]
    ? { readonly onOut?: never }
    : {
        readonly onOut: Required<
          EachConfig<
            Args,
            Parent,
            LinkMessage,
            Message,
            OutMessage,
            OutStepMessage,
            R2,
            Key,
            ParentSeed
          >
        >['onOut']
      })

export type EachConfigParam<
  Args,
  Parent,
  LinkMessage,
  Message,
  OutMessage,
  OutStepMessage,
  R2,
  Key extends string = string,
  ParentSeed = Parent,
> = [Args] extends [void]
  ? [OutMessage] extends [never]
    ? [
        config?: EachOptions<
          Args,
          Parent,
          LinkMessage,
          Message,
          OutMessage,
          OutStepMessage,
          R2,
          Key,
          ParentSeed
        >,
      ]
    : [
        config: EachOptions<
          Args,
          Parent,
          LinkMessage,
          Message,
          OutMessage,
          OutStepMessage,
          R2,
          Key,
          ParentSeed
        >,
      ]
  : [
      config: EachOptions<
        Args,
        Parent,
        LinkMessage,
        Message,
        OutMessage,
        OutStepMessage,
        R2,
        Key,
        ParentSeed
      >,
    ]

/** Any bundle, for APIs that accept one without caring about its types. */
export type AnyBundle = Bundle<string, any, any, any, any, any, any, any, any, any>

export const isBundle = (value: unknown): value is AnyBundle =>
  typeof value === 'object' && value !== null && BundleTypeId in value

const build = <
  const Name extends string,
  Model,
  Message extends AnyMessage,
  Args = void,
  OutMessage = never,
  R = never,
  S = never,
  ViewInputs = NoView,
  Resources extends ResourceEntries<Model, Message> = {},
  Helpers extends Readonly<Record<string, Helper<Model, Message, OutMessage, R>>> = {},
  Machine = undefined,
>(
  spec: BundleSpec<
    Name,
    Args,
    Model,
    Message,
    OutMessage,
    R,
    S,
    ViewInputs,
    Resources,
    Helpers,
    Machine
  >,
): Bundle<
  Name,
  Args,
  Model,
  Message,
  OutMessage,
  R,
  S,
  ViewInputs,
  Resources,
  Helpers,
  Machine
> => {
  const { machine, ...rest } = spec
  const bundle = {
    ...rest,
    ...(machine === undefined ? {} : { machine }),
    [BundleTypeId]: BundleTypeId,
    pipe() {
      return Pipeable.pipeArguments(this, arguments)
    },
    with: (
      args: Args,
    ): Bundle<
      Name,
      void,
      Model,
      Message,
      OutMessage,
      R,
      S,
      ViewInputs,
      Resources,
      Helpers,
      Machine
    > => {
      // A preset of a preset has no args Schema left, so it keeps the first preset's args.
      const preset = checkArgs(spec, args, spec.name) ?? spec.preset
      return build({
        name: spec.name,
        preset,
        Model: spec.Model,
        Message: spec.Message,
        init: () => spec.init(args),
        update: (model, message) => spec.update(model, message, args),
        ...(spec.subscriptions === undefined
          ? {}
          : { subscriptions: () => spec.subscriptions!(args) }),
        ...(spec.resources === undefined ? {} : { resources: () => spec.resources!(args) }),
        ...(spec.view === undefined ? {} : { view: spec.view }),
        // A preset has its args, so helpers that read them become a record.
        ...(spec.helpers === undefined ? {} : { helpers: helpersFor(spec.helpers, args) }),
        ...(machine === undefined ? {} : { machine }),
      })
    },
    // A refused `viewInputs` is a type error at the call, never a value here.
    at: (link: Link<any, any, Model, Message, any>, ...[config]: ReadonlyArray<unknown>) =>
      place(bundle as never, link, config as never),
    // The conditional type only hides `each` from bundles with resources; the function is the same.
    each: ((
      link: CollectionLink<any, any, Model, Message>,
      config?: EachConfig<any, any, any, Message, OutMessage, any, any>,
    ) => each(bundle as never, link, config)) as unknown as Bundle<
      Name,
      Args,
      Model,
      Message,
      OutMessage,
      R,
      S,
      ViewInputs,
      Resources,
      Helpers,
      Machine
    >['each'],
  } as unknown as Bundle<
    Name,
    Args,
    Model,
    Message,
    OutMessage,
    R,
    S,
    ViewInputs,
    Resources,
    Helpers,
    Machine
  >
  return bundle
}

/**
 * What `make` reads. The `Model` and `Message` Schemas alone declare those
 * types (every other part is checked against them, so an empty `{}` in `init`
 * cannot widen the Model), and the services each part's Commands need are
 * inferred per part, so `init`, `update` and the helpers may each need
 * different ones.
 */
export interface MakeSpec<
  Name extends string,
  Args,
  Model,
  Message extends AnyMessage,
  OutMessage,
  RInit,
  RUpdate,
  S,
  ViewInputs,
  Resources extends ResourceEntries<Model, Message>,
  Helpers extends HelperRecord<Model, Message, OutMessage>,
  Transitions extends Readonly<Record<string, unknown>> = never,
  Mach extends Machine.Machine<NoInfer<Model>, Transitions> | undefined = undefined,
> {
  readonly name: Name
  readonly Model: Schema.Codec<Model, unknown>
  readonly Message: Schema.Codec<Message, unknown>
  /**
   * The args Schema. When given, `Args` is inferred from it, a placement's args
   * are checked against it, and Module lists them.
   */
  readonly args?: Schema.Codec<Args, unknown>
  /** Set by `with`: the bound args, encoded as text, for Module. */
  readonly preset?: string | undefined
  /** Runs when the bundle is placed; its Commands start with the placement. */
  readonly init: (args: Args) => Update.Return<NoInfer<Model>, NoInfer<Message>, RInit>
  readonly update: (
    model: NoInfer<Model>,
    message: NoInfer<Message>,
    args: Args,
  ) => Update.ReturnWithOutMessage<NoInfer<Model>, NoInfer<Message>, OutMessage, RUpdate>
  readonly subscriptions?: (
    args: Args,
  ) => Subscription.Subscriptions<NoInfer<Model>, NoInfer<Message>, S>
  readonly resources?: (args: Args) => Resources
  readonly view?: Submodel.View<NoInfer<Model>, NoInfer<Message>, ViewInputs>
  /** A record, or a function of the args returning one, as `BundleSpec`'s. */
  readonly helpers?: Helpers | ((args: Args) => Helpers)
  /** Declarative `metakit` machine for this bundle, lifted at each placement's path. */
  readonly machine?: Mach & (Machine.Machine<NoInfer<Model>, Transitions> | undefined)
}

type InferredMachine<Model, Transitions extends Readonly<Record<string, unknown>>, Mach> = [
  Transitions,
] extends [never]
  ? undefined
  : undefined extends Mach
    ? Machine.Machine<Model, Transitions> | undefined
    : Machine.Machine<Model, Transitions>

// `Model` is `const` because a paramless `init` is typed before the Schema
// fixes `Model`, and `NoInfer` alone let its literals widen to `string` there.
// The Schema supplies no literal expression, so nothing else changes.
/**
 * Collects a child machine's parts into a bundle. Name it first,
 * `make('Search', { Model, Message, init, update })`, or inside the spec.
 * The bundle's services are what `init`, `update` and the helpers need together.
 */
export function make<
  const Name extends string,
  const Model,
  Message extends AnyMessage,
  Args = void,
  OutMessage = never,
  RInit = never,
  RUpdate = never,
  S = never,
  ViewInputs = NoView,
  Resources extends ResourceEntries<Model, Message> = {},
  Helpers extends HelperRecord<Model, Message, OutMessage> = {},
  Transitions extends Readonly<Record<string, unknown>> = never,
  Mach extends Machine.Machine<NoInfer<Model>, Transitions> | undefined = undefined,
>(
  name: Name,
  spec: Omit<
    MakeSpec<
      Name,
      Args,
      Model,
      Message,
      OutMessage,
      RInit,
      RUpdate,
      S,
      ViewInputs,
      Resources,
      Helpers,
      Transitions,
      Mach
    >,
    'name'
  > & { readonly name?: never },
): Bundle<
  Name,
  Args,
  Model,
  Message,
  OutMessage,
  RInit | RUpdate | HelperRequirements<Helpers>,
  S,
  ViewInputs,
  Resources,
  Helpers,
  InferredMachine<Model, Transitions, Mach>
>
export function make<
  const Name extends string,
  const Model,
  Message extends AnyMessage,
  Args = void,
  OutMessage = never,
  RInit = never,
  RUpdate = never,
  S = never,
  ViewInputs = NoView,
  Resources extends ResourceEntries<Model, Message> = {},
  Helpers extends HelperRecord<Model, Message, OutMessage> = {},
  Transitions extends Readonly<Record<string, unknown>> = never,
  Mach extends Machine.Machine<NoInfer<Model>, Transitions> | undefined = undefined,
>(
  spec: MakeSpec<
    Name,
    Args,
    Model,
    Message,
    OutMessage,
    RInit,
    RUpdate,
    S,
    ViewInputs,
    Resources,
    Helpers,
    Transitions,
    Mach
  >,
): Bundle<
  Name,
  Args,
  Model,
  Message,
  OutMessage,
  RInit | RUpdate | HelperRequirements<Helpers>,
  S,
  ViewInputs,
  Resources,
  Helpers,
  InferredMachine<Model, Transitions, Mach>
>
export function make(
  nameOrSpec: string | BundleSpec<string, any, any, any, any, any, any, any, any, any>,
  spec?: Omit<BundleSpec<string, any, any, any, any, any, any, any, any, any>, 'name'>,
): AnyBundle {
  return build(typeof nameOrSpec === 'string' ? { ...spec!, name: nameOrSpec } : nameOrSpec)
}

export interface PartsConfig<
  Name extends string,
  Args,
  Model,
  Message extends AnyMessage,
  OutMessage,
  R,
  S,
  ViewInputs,
  Helpers extends HelperRecord<Model, Message, OutMessage>,
> {
  readonly name: Name
  readonly Model: Schema.Codec<Model, unknown>
  readonly Message: Schema.Codec<Message, unknown>
  readonly init: (args: Args) => NoInfer<Model>
  readonly parts: {
    readonly update: (
      model: NoInfer<Model>,
      message: NoInfer<Message>,
    ) => Update.ReturnWithOutMessage<NoInfer<Model>, NoInfer<Message>, OutMessage, R>
    readonly view?: Submodel.View<NoInfer<Model>, NoInfer<Message>, ViewInputs>
  }
  readonly subscriptions?: (
    args: Args,
  ) => Subscription.Subscriptions<NoInfer<Model>, NoInfer<Message>, S>
  /** As a spec's `helpers`: a record, or a function of the args returning one. */
  readonly helpers?: Helpers | ((args: Args) => Helpers)
}

type ErasedPartsConfig = PartsConfig<string, any, any, any, any, any, any, any, any>

/**
 * A bundle from a component that ships its parts separately, like the
 * `@foldkit/ui` components: `init` returns only the Model, and `parts` is the
 * `{ update, view }` pair their `create()` returns. The Schemas declare the
 * Model and Message, as in `make`.
 */
export function fromParts<
  const Name extends string,
  const Model,
  Message extends AnyMessage,
  Args = void,
  OutMessage = never,
  R = never,
  S = never,
  ViewInputs = NoView,
  Helpers extends HelperRecord<Model, Message, OutMessage> = {},
>(
  name: Name,
  config: Omit<
    PartsConfig<Name, Args, Model, Message, OutMessage, R, S, ViewInputs, Helpers>,
    'name'
  > & {
    readonly name?: never
  },
): Bundle<
  Name,
  Args,
  Model,
  Message,
  OutMessage,
  R | HelperRequirements<Helpers>,
  S,
  ViewInputs,
  {},
  Helpers,
  undefined
>
export function fromParts<
  const Name extends string,
  const Model,
  Message extends AnyMessage,
  Args = void,
  OutMessage = never,
  R = never,
  S = never,
  ViewInputs = NoView,
  Helpers extends HelperRecord<Model, Message, OutMessage> = {},
>(
  config: PartsConfig<Name, Args, Model, Message, OutMessage, R, S, ViewInputs, Helpers>,
): Bundle<
  Name,
  Args,
  Model,
  Message,
  OutMessage,
  R | HelperRequirements<Helpers>,
  S,
  ViewInputs,
  {},
  Helpers,
  undefined
>
export function fromParts(
  nameOrConfig: string | ErasedPartsConfig,
  maybeConfig?: Omit<ErasedPartsConfig, 'name'>,
): AnyBundle {
  const config: ErasedPartsConfig =
    typeof nameOrConfig === 'string' ? { ...maybeConfig!, name: nameOrConfig } : nameOrConfig
  return build({
    name: config.name,
    Model: config.Model,
    Message: config.Message,
    init: args => ({ model: config.init(args) }),
    update: (model, message) => config.parts.update(model, message),
    ...(config.parts.view === undefined ? {} : { view: config.parts.view }),
    ...(config.subscriptions === undefined ? {} : { subscriptions: config.subscriptions }),
    ...(config.helpers === undefined ? {} : { helpers: config.helpers }),
  })
}

/**
 * A bundle's helpers as a record, whichever form it was given: for a parent
 * that folds the child itself (`Update.foldChild`) rather than placing it. A
 * placement's own `placed.helpers` already reads them with its args.
 */
export const helpersOf = <B extends AnyBundle>(
  bundle: B,
  ...[args]: BundleParts<B>['Args'] extends void ? [] : [args: BundleParts<B>['Args']]
): BundleParts<B>['Helpers'] => helpersFor(bundle.helpers, args)

/**
 * An `onOut` that deliberately drops the OutMessage. `onOut` stays required, so
 * dropping one is a visible choice rather than an omission.
 */
// The returned Step is generic rather than `ignore` itself, so the placement still
// infers its parent from the Link.
export const ignore =
  (..._: ReadonlyArray<unknown>) =>
  <Parent>(parent: Parent): Update.Return<Parent, never, never> => ({ model: parent })

export { assemble } from './assembly.js'
export type { Assembly, WiredRecord } from './assembly.js'
export { declare, declareEach } from './declare.js'
export { lazy } from './lazy.js'
export {
  compose,
  configure,
  withChild,
  withEach,
  withMessages,
  withServices,
  withWiring,
} from './compose.js'
export type { AnyComposition, Child as ComposedChild, Composition } from './compose.js'
export type { Body, Lazy, LazySpec, Loadable } from './lazy.js'
export type { Declared, DeclaredEach, WrapperTag } from './declare.js'
export { parent } from './parent.js'
export type { Parent } from './parent.js'
export type { BundleParts } from './declare.js'
export type {
  InitialRest,
  OwnMessage,
  RuntimeInput,
  RuntimeInitFn,
  RuntimeResult,
} from './assembly.js'
export {
  mapInit,
  mapUpdate,
  mapView,
  rename,
  withHelpers,
  withSubscriptions,
  withView,
} from './combinators.js'
