/**
 * `foldkit-ssr`: what crosses from the server to the browser when a page is
 * rendered on one and resumed on the other.
 *
 * Built from the plan in `docs/design/ssr-PLAN.md`. A resume plan names the
 * slice of the Model the browser owns. The server writes that slice onto the
 * stamped root as a JSON attribute, beside Foldkit's own stamps; the browser
 * reads it back and sets it onto a baseline
 * Model. Nothing outside the slice crosses, and a payload that cannot be read
 * back exactly is refused, never half-restored.
 *
 * Rendering and hydrating stay Foldkit's own: this package adds only the
 * handover. This module is the server's side and the browser's
 * (`foldkit-ssr/client`) together.
 */
import { Cause, Clock, Config, Context, Effect, Exit, Layer, Option, Result, Schema } from 'effect'
import {
  FOLDKIT_FLAGS_ATTRIBUTE,
  Rendered,
  Responded,
  injectIntoTemplate,
  renderToString,
  type EntryModule,
  type EntryResult,
  type RenderError,
  type RenderedApplication,
} from 'foldkit/experimental/server'
import {
  CacheStore,
  CachedRead,
  Diagnostics,
  Metadata,
  PageReads,
  cachePolicy,
  maxAgeSeconds,
  shorterPolicy,
  type CacheOptions,
  type CachePolicy,
  type Diagnostic,
  type MetadataSummary,
  type PageCacheStore,
} from 'foldkit-surface'
import type { HtmlBuilder } from 'foldkit/html'
import type {
  Activation,
  ActiveSurface,
  Projection,
  SurfaceFamily,
  SurfaceSource,
} from 'foldkit-surface'
import { lostInJson } from 'foldkit-surface/json-form'
import { covers, minimizePaths } from '@doeixd/metakit/graph/match'
import { withContext, type Binding, type Region, type UnnamedHandler } from './context.js'
import { cachedPageDiffers, handlerUnnamed, pageFailed, reportingTo } from './diagnostics.js'
import {
  decodeKept,
  fits,
  headerOf,
  keptApplications,
  pageKey,
  samePage,
  tracked,
  type HeadersRead,
  type KeptPage,
} from './pageCache.js'
import { type EncodedBinding } from './listen.js'
import { FALLBACK_DEPTH_FIELD, FALLBACK_FIELD, KEEP_ATTRIBUTE, UNPLACED_KEEP } from './resumable.js'
import {
  PROTOCOL,
  allowedTags,
  attributeOf,
  codecOf,
  modelFrom,
  metaMarkup,
  pathKey,
  plan,
  projectionsOf,
  routeOf,
  serializeJsonScript,
  startingFrom,
  STYLES_MARKER,
  HEAD_END_MARKER,
  HEAD_MARKER,
  tagOf,
  lazyFor,
  type Loadable,
  type PlanSurface,
  type ResumableConfig,
  type ResumePlan,
  type RouteMatch,
} from './shared.js'

export {
  ANCHOR_ATTRIBUTE,
  Binding,
  type AnyBinding,
  type AttributeBinding,
  type BindingValue,
  type Bindings,
  type OrderBinding,
  type ShownBinding,
  type TextBinding,
} from './binding.js'
export {
  isUnchangingPath,
  liveSet,
  omittedReadMessage,
  type LiveSet,
  type LiveSetOptions,
} from './liveSet.js'
const DRAWN_CLASSES = Symbol.for('foldkit-plus.drawnClasses')

/** The projections of the plan's entries that are active for `model`. */
const activeProjections = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  model: Model,
) => plan.surfaces.flatMap(source => projectionsOf(source, model))

/** What the envelope carries of a Model: the encoded slice, and each part's capture. */
interface Payload {
  readonly state: unknown
  readonly parts?: Readonly<Record<string, unknown>>
}

/**
 * What the envelope carries of `model`: the plan's slice, encoded through its
 * own Schema, and each part's capture.
 */
const payloadOf = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  model: Model,
): Payload => {
  const state = Schema.encodeSync(codecOf(plan.state.schema))(plan.state.get(model))
  if (plan.parts.length === 0) return { state }
  const projections = activeProjections(plan, model)
  return {
    state,
    parts: Object.fromEntries(plan.parts.map(part => [part.id, part.capture(model, projections)])),
  }
}

interface EnvelopeOptions {
  readonly route?: string | undefined
  readonly match?: RouteMatch | undefined
  readonly bindings?: ReadonlyArray<EncodedBinding> | undefined
  /** Every event the page's markers name, so the browser listens without scanning for them. */
  readonly events?: ReadonlyArray<string> | undefined
}

/**
 * The envelope for `model`: the plan's slice, each part's capture, and
 * the route it was rendered for, if it was rendered for one. `SSR.render`
 * carries it on the stamped root, beside Foldkit's own stamps, escaped for
 * the attribute; this is the same JSON unescaped, for tests and hosts that
 * place the page themselves.
 */
export const envelope = <Model, Fields extends Schema.Struct.Fields>(
  resume: ResumePlan<Model, Fields>,
  model: Model,
  options: EnvelopeOptions = {},
): string => envelopeOf(resume, payloadOf(resume, model), options)

/**
 * The envelope for a payload already built: the JSON the stamped root carries.
 */
const envelopeOf = <Model, Fields extends Schema.Struct.Fields>(
  resume: ResumePlan<Model, Fields>,
  payload: Payload,
  options: EnvelopeOptions,
): string =>
  serializeJsonScript({
    v: PROTOCOL,
    plan: resume.id,
    ...payload,
    ...(options.route === undefined ? {} : { route: options.route }),
    ...(options.match === 'path' ? { match: 'path' } : {}),
    ...(options.bindings === undefined || options.bindings.length === 0
      ? {}
      : { bindings: options.bindings }),
    ...(options.events === undefined || options.events.length === 0
      ? {}
      : { events: options.events }),
    // For `foldkit-ssr/loader`, which cannot import the plan.
    ...(resume.start === 'now' ? {} : { start: resume.start }),
  })

/**
 * The rendered application with the envelope on its stamped root, beside
 * Foldkit's own app and build stamps. `injectIntoTemplate` accepts the
 * envelope there, as part of the root, and refuses it beside the root, so a
 * page the host injects carries the handover without the entry owning the
 * template. The browser reads the envelope, then takes the attribute off
 * as the page boots, before Foldkit adopts the server's nodes around it.
 */
const withEnvelopeAttribute = (html: string, json: string): string => {
  const stamp = 'data-foldkit-app="'
  // The stamp names the root's open tag: it opens the markup, and no quoted
  // attribute value before it may hold a `>` of its own, which would end a
  // naive scan early, or the stamp string itself. A stamp past the tag's end,
  // or in text, is not the root.
  let from = 0
  for (;;) {
    const at = html.indexOf(stamp, from)
    if (at === -1) {
      throw new Error(
        'foldkit-ssr: the rendered application has no stamped root to carry the resume envelope',
      )
    }
    if (isInRootTag(html, at)) {
      const end = html.indexOf('"', at + stamp.length)
      if (end === -1) {
        throw new Error(
          'foldkit-ssr: the rendered application has no stamped root to carry the resume envelope',
        )
      }
      return `${html.slice(0, end + 1)}${attributeOf(json)}${html.slice(end + 1)}`
    }
    from = at + stamp.length
  }
}

/** Whether `at` sits inside the markup's first tag: quoted values skipped whole. */
const isInRootTag = (html: string, at: number): boolean => {
  if (!html.startsWith('<')) return false
  let index = 1
  while (index < at) {
    const char = html[index]
    if (char === '"' || char === "'") {
      const close = html.indexOf(char, index + 1)
      if (close === -1 || close >= at) return false
      index = close + 1
    } else if (char === '>') {
      return false
    } else {
      index++
    }
  }
  return true
}

/**
 * The rendered markup with `insert` as the root's last children. A void root
 * holds no children: what it would carry is refused, naming the tag, rather
 * than served where no browser could keep it.
 */
const beforeRootEnd = (
  html: string,
  insert: string,
  refused: (tag: string) => ResumeUnsafe,
): Result.Result<string, ResumeUnsafe> => {
  const tag = /^<([A-Za-z][A-Za-z0-9-]*)/.exec(html)?.[1]
  const at = tag === undefined ? -1 : html.search(new RegExp(`</${tag}>\\s*$`))
  if (tag === undefined || at === -1) return Result.fail(refused(tag ?? '?'))
  return Result.succeed(`${html.slice(0, at)}${insert}${html.slice(at)}`)
}

/**
 * The rendered markup with `extra` after the styles marker, so the first
 * paint is styled before any script runs where no template head can take
 * it; `SSR.hydrate` moves them into the head.
 */
const withInRoot = (html: string, extra: string): Result.Result<string, ResumeUnsafe> =>
  beforeRootEnd(
    html,
    `<!--${STYLES_MARKER}-->${extra}`,
    tag =>
      new ResumeUnsafe({
        reason: 'VoidRootWithStyles',
        message: `styles need a root element that can hold them, but the view returned <${tag}>: put the styles in the template's head with SSR.generate, or return an element root`,
      }),
  )

const HEAD_OPEN = `<!--${HEAD_MARKER}-->`
const HEAD_CLOSE = `<!--${HEAD_END_MARKER}-->`

/**
 * Roots a parser does not keep `<meta>` inside: a table's (it is moved out),
 * foreign content (it breaks out), and raw text, where the markers are text.
 */
const HEADLESS_ROOTS = new Set([
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'colgroup',
  'svg',
  'math',
  'textarea',
  'title',
  'style',
  'script',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'noscript',
  'plaintext',
])

const rootTagOf = (html: string): string | undefined =>
  /^<([A-Za-z][A-Za-z0-9-]*)/.exec(html)?.[1]?.toLowerCase()

/**
 * The rendered markup with the plan's `meta` between the head markers at the
 * root's end, where `SSR.headed` takes it from. A root that cannot carry it
 * to the host intact is refused, naming the tag.
 */
const withHeadInRoot = (html: string, markup: string): Result.Result<string, ResumeUnsafe> => {
  if (markup === '') return Result.succeed(html)
  const refused = (tag: string) =>
    new ResumeUnsafe({
      reason: 'RootRefusesHead',
      message: `the plan's meta needs a root that keeps it until SSR.headed moves it, but the view returned <${tag}>: serve the page with SSR.generate, or return another element root`,
    })
  const tag = rootTagOf(html)
  if (tag !== undefined && HEADLESS_ROOTS.has(tag)) return Result.fail(refused(tag))
  return beforeRootEnd(html, `${HEAD_OPEN}${markup}${HEAD_CLOSE}`, refused)
}

/**
 * The head block `withHeadInRoot` put in a rendered root, and the root
 * without it: the last close marker, followed only by the styles or the
 * root's end, and the last open marker before it, between which is only
 * escaped `meta`. Markers anywhere else (text a view drew in a `<style>`) are
 * not a block, and stay where they are.
 */
const pageHeadOf = (
  html: string,
): Option.Option<{ readonly head: string; readonly html: string }> => {
  const tag = rootTagOf(html)
  const end = html.lastIndexOf(HEAD_CLOSE)
  if (tag === undefined || HEADLESS_ROOTS.has(tag) || end === -1) return Option.none()
  const after = html.slice(end + HEAD_CLOSE.length)
  if (
    !after.startsWith(`<!--${STYLES_MARKER}-->`) &&
    !new RegExp(`^</${tag}>\\s*$`, 'i').test(after)
  )
    return Option.none()
  const start = html.lastIndexOf(HEAD_OPEN, end)
  if (start === -1) return Option.none()
  return Option.some({
    head: html.slice(start + HEAD_OPEN.length, end),
    html: `${html.slice(0, start)}${after}`,
  })
}

/**
 * The Model the browser will start from when the server's Model is `model`:
 * the payload taken through the page as the envelope carries it, as JSON, and
 * resumed exactly as `SSR.resume` resumes it, with each restored path taking
 * the server's value (the browser reads the same address and cookie). A part
 * that cannot restore its own capture fails here, on the server.
 */
const browserModelOf = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  payload: Payload,
  model: Model,
): Result.Result<Model, string> => {
  const resumed = modelFrom(plan, JSON.parse(serializeJsonScript(payload)))
  return Result.isFailure(resumed)
    ? resumed
    : Result.succeed(
        plan.restored.reduce((browser, place) => place.copy(browser, model), resumed.success),
      )
}

/** Where the browser gets a Model path's value: the envelope, itself, unchanging HTML, or nowhere it may. */
export type Cover = 'state' | 'restored' | 'local' | 'part' | 'unchanging' | 'missing'

/** One Surface as a plan covers it, for the server's Model. */
export interface SurfaceCoverage {
  readonly name: string
  /** Whether the Surface is active for the server's Model. */
  readonly active: boolean
  /** The instance key, for one instance of a `Surface.each` family. */
  readonly key?: string | undefined
  /**
   * The parent a family instance resolves through: the Surface whose Model
   * reveals it, and the place that activates the parent, when readable.
   */
  readonly via?:
    | {
        readonly surface: string
        readonly activation?: { readonly path: string; readonly cover: Cover } | undefined
      }
    | undefined
  /** The place a `Surface.when` activation reads; absent for `Surface.at`. */
  readonly activation?: { readonly path: string; readonly cover: Cover } | undefined
  /** The Model paths the active Surface reads. */
  readonly reads: ReadonlyArray<{ readonly path: string; readonly cover: Cover }>
  /**
   * What the active Surface reads that no Model path names, such as Remote
   * data, by its metadata. The slice cannot carry it.
   */
  readonly unresumed: ReadonlyArray<MetadataSummary>
  /** Whether the browser's Model activates it the same way, with the same reads. */
  readonly sameInBrowser: boolean
}

/** What a plan sends, what it leaves local or restored, and how it covers each Surface. */
export interface PlanInspection {
  readonly id: string
  readonly state: ReadonlyArray<string>
  readonly local: ReadonlyArray<string>
  /** Model paths the browser reads again before the first render. */
  readonly restored: ReadonlyArray<string>
  /** The ids of the parts that resume state the slice cannot carry. */
  readonly parts: ReadonlyArray<string>
  readonly surfaces: ReadonlyArray<SurfaceCoverage>
}

const pathOf = (path: ReadonlyArray<string>): string =>
  path.length === 0 ? '(the whole Model)' : path.join('.')

/**
 * A path is covered by a sent, restored or local path equal to it or
 * containing it, or by a path a part of the plan restores (a Remote store
 * `Remote.resume` carries) when the read is one that part resumes: `reads`
 * names the metadata the projection carries, and the part must cover one of
 * them. A part carries what those reads ask and not the field, so a plain
 * reference to the store, which carries no metadata, is not covered by it.
 * An empty path is the whole Model, which no pick covers.
 */
const coverOf = (
  path: ReadonlyArray<string>,
  plan: {
    readonly state: { readonly dependencies: ReadonlyArray<ReadonlyArray<string>> }
    readonly restored: ReadonlyArray<{ readonly path: ReadonlyArray<string> }>
    readonly local: ReadonlyArray<ReadonlyArray<string>>
    readonly parts: ReadonlyArray<{
      readonly covers: ReadonlyArray<string>
      readonly restores?: ReadonlyArray<ReadonlyArray<string>> | undefined
    }>
  },
  reads: ReadonlyArray<string> = [],
): Cover => {
  const coveredBy = (outers: ReadonlyArray<ReadonlyArray<string>>): boolean =>
    minimizePaths(outers.filter(outer => outer.length > 0)).some(outer => covers(outer, path))
  if (coveredBy(plan.state.dependencies)) return 'state'
  if (coveredBy(plan.restored.map(({ path: outer }) => outer))) return 'restored'
  if (coveredBy(plan.local)) return 'local'
  if (
    plan.parts.some(
      part => coveredBy(part.restores ?? []) && part.covers.some(name => reads.includes(name)),
    )
  )
    return 'part'
  return 'missing'
}

/** A projection's reads as one comparable string, or `inactive`. */
const readsKey = (
  projection:
    | {
        readonly dependencies: ReadonlyArray<ReadonlyArray<string>>
        readonly metadata: Metadata
      }
    | undefined,
): string =>
  projection === undefined
    ? 'inactive'
    : JSON.stringify([projection.dependencies, Metadata.summarize(projection.metadata)])

/**
 * How a plan covers each of its Surfaces when the server's Model is `model`.
 * A Surface's reads depend on the Model, through its params, so coverage is
 * worked out for a Model, not for the plan alone.
 */
export const inspect = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  model: Model,
): PlanInspection => {
  const resumed = browserModelOf(plan, payloadOf(plan, model), model)
  if (Result.isFailure(resumed)) throw new Error(`SSR.inspect: ${resumed.failure}`)
  return coverage(plan, model, resumed.success)
}

/** How a plan covers its Surfaces, given the server's Model and the browser's. */
const coverage = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  model: Model,
  browser: Model,
): PlanInspection => {
  const covered = new Set(plan.parts.flatMap(part => part.covers))
  const families = new Map<ActiveSurface<Model>, Array<Family<Model>>>()
  for (const family of plan.surfaces.flatMap(source => Option.toArray(familyOf(source)))) {
    const siblings = families.get(family.from)
    if (siblings === undefined) families.set(family.from, [family])
    else siblings.push(family)
  }
  // A row is a Surface's identity, not a plan entry: families sharing a
  // parent, or a parent also listed alone, show that parent once.
  const shown = new Set<ActiveSurface<Model>>()
  return {
    id: plan.id,
    state: plan.state.dependencies.map(pathOf),
    local: plan.local.map(pathOf),
    restored: plan.restored.map(({ path }) => pathOf(path)),
    parts: plan.parts.map(part => part.id),
    surfaces: plan.surfaces.flatMap(source => {
      const surface = Option.match(familyOf(source), {
        onNone: () => source as ActiveSurface<Model>,
        onSome: family => family.from,
      })
      if (shown.has(surface)) return []
      shown.add(surface)
      return coverSurface(plan, covered, surface, families.get(surface) ?? [], model, browser)
    }),
  }
}

type Family<Model> = SurfaceFamily<Model, unknown, unknown, unknown, unknown>

/** The plan entry as a family with a parent; none for a lone Surface. */
const familyOf = <Model>(source: PlanSurface<Model>): Option.Option<Family<Model>> =>
  (source as { readonly from?: ActiveSurface<Model> }).from !== undefined &&
  typeof (source as Partial<SurfaceSource<Model>>).instancesOf === 'function'
    ? Option.some(source as Family<Model>)
    : Option.none()

/** One coverage row: a lone Surface, a family's parent, or one family instance. */
const coverRow = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  covered: ReadonlySet<string>,
  entry: {
    readonly name: string
    readonly key?: string | undefined
    readonly via?: SurfaceCoverage['via']
    readonly activation?: Activation | undefined
  },
  served: Projection<Model, unknown> | undefined,
  browserServed: Projection<Model, unknown> | undefined,
): SurfaceCoverage => {
  const carried = served === undefined ? [] : Metadata.summarize(served.metadata)
  const names = carried.map(summary => summary.name)
  return {
    name: entry.name,
    active: served !== undefined,
    ...(entry.key === undefined ? {} : { key: entry.key }),
    ...(entry.via === undefined ? {} : { via: entry.via }),
    ...(entry.activation === undefined
      ? {}
      : {
          activation: {
            path: pathOf(entry.activation.path),
            cover: coverOf(entry.activation.path, plan),
          },
        }),
    reads: (served?.dependencies ?? []).map(path => ({
      path: pathOf(path),
      cover: coverOf(path, plan, names),
    })),
    unresumed: carried.filter(summary => !covered.has(summary.name)),
    sameInBrowser: readsKey(served) === readsKey(browserServed),
  }
}

/**
 * A Surface's coverage rows: its own row, then, while it is active, one row
 * per instance of each family it is the parent of. The parent row keeps the
 * parent's reads covered; each instance row says which key it is and which
 * parent reveals it, so a gap names the instance (`Member[u1]`), not just the
 * Surface.
 */
const coverSurface = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  covered: ReadonlySet<string>,
  surface: ActiveSurface<Model>,
  families: ReadonlyArray<Family<Model>>,
  model: Model,
  browser: Model,
): ReadonlyArray<SurfaceCoverage> => {
  const own = coverRow(
    plan,
    covered,
    surface,
    Option.getOrUndefined(surface.projectionOf(model)),
    Option.getOrUndefined(surface.projectionOf(browser)),
  )
  if (!own.active) return [own]
  const via: SurfaceCoverage['via'] = {
    surface: surface.name,
    ...(surface.activation === undefined
      ? {}
      : {
          activation: {
            path: pathOf(surface.activation.path),
            cover: coverOf(surface.activation.path, plan),
          },
        }),
  }
  return [
    own,
    ...families.flatMap(family => {
      const browserInstances = new Map(
        family.instancesOf(browser).map(instance => [instance.key, instance.projection]),
      )
      return family
        .instancesOf(model)
        .map(instance =>
          coverRow(
            plan,
            covered,
            { name: family.name, key: instance.key, via },
            instance.projection,
            browserInstances.get(instance.key),
          ),
        )
    }),
  ]
}

/** A coverage row as a shortfall names it: `Member[u1]` for an instance, the name alone otherwise. */
const displayOf = (surface: SurfaceCoverage): string =>
  surface.key === undefined ? surface.name : `${surface.name}[${surface.key}]`

/** Each way an inspection shows the plan falls short, one line each. */
const shortfalls = (inspection: PlanInspection): ReadonlyArray<string> =>
  inspection.surfaces.flatMap(surface => [
    ...(surface.activation?.cover === 'missing'
      ? [
          `Surface "${displayOf(surface)}" is activated by ${surface.activation.path}, which is neither in the plan's state nor local`,
        ]
      : []),
    ...surface.reads
      .filter(read => read.cover === 'missing')
      .map(
        read =>
          `Surface "${displayOf(surface)}" reads ${read.path}, which is neither in the plan's state nor local`,
      ),
    ...surface.unresumed.map(
      summary =>
        `Surface "${displayOf(surface)}" reads ${summary.name} data (${summary.entries.join(', ')}), which no part of the plan resumes`,
    ),
    ...(surface.sameInBrowser
      ? []
      : [
          `Surface "${displayOf(surface)}" is ${surface.active ? 'active' : 'inactive'} on the server and activates differently from the Model the browser starts from`,
        ]),
  ])

/** Why a server refused to render a page against its plan. */
export class ResumeUnsafe extends Schema.TaggedError<ResumeUnsafe>()('ResumeUnsafe', {
  reason: Schema.Literals([
    'UndeclaredStartup',
    'Uncovered',
    'ViewDependsOnUnsentState',
    'LazyDependsOnUnsentState',
    'DuplicateStaticRegion',
    'UngeneratablePath',
    'UnrestorablePart',
    'UnencodableBinding',
    'EagerStartRequired',
    'UndeclaredSurfaces',
    'BindingInStaticRegion',
    'VoidRootWithStyles',
    'RootRefusesHead',
    'UnkeepableField',
    'UnkeptField',
  ]),
  message: Schema.String,
}) {}

/** Each binding whose Message no active Surface lists, one line each. */
const unlistedBindings = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  model: Model,
  bindings: ReadonlyArray<Binding>,
): ReadonlyArray<string> => {
  const allowed = allowedTags(plan, model)
  return bindings
    .filter(binding => !allowed.has(tagOf(binding.message)))
    .map(
      binding =>
        `the ${binding.event} binding on ${binding.element} dispatches ${tagOf(binding.message)}, which no active Surface lists in its messages`,
    )
}

/**
 * Whether `at` starts an attribute inside the start tag opened before it.
 * A marker in a text node follows that tag's `>`, and one inside another
 * attribute's value has its quotes escaped (`&quot;`), so only a marker
 * between a tag's `<` and a `>` outside a quoted value is an attribute.
 */
const opensAttribute = (html: string, at: number): boolean => {
  if (at === 0 || !/[ \t\r\n]/.test(html[at - 1]!)) return false
  const open = html.lastIndexOf('<', at)
  if (open === -1 || html.startsWith('<!--', open)) return false
  let quote: string | undefined
  for (let index = open + 1; index < at; index++) {
    const char = html[index]
    if (quote !== undefined) {
      if (char === quote) quote = undefined
    } else if (char === '"' || char === "'") quote = char
    else if (char === '>') return false
  }
  return quote === undefined
}

/**
 * A line for each `KeepTyped` the render drew on an element the resumable
 * builder did not build, whose marker still holds its server-render value:
 * nothing marks which binding replays such a field, so every browser would
 * refuse the page. Only a marker that is an attribute counts: ordinary text
 * can spell the same characters.
 */
const unplacedKeeps = (html: string): ReadonlyArray<string> => {
  const marker = `${KEEP_ATTRIBUTE}="${UNPLACED_KEEP}"`
  const found: Array<string> = []
  for (let at = html.indexOf(marker); at !== -1; at = html.indexOf(marker, at + 1)) {
    if (!opensAttribute(html, at)) continue
    const open = html.lastIndexOf('<', at)
    const tag = /^<([A-Za-z][A-Za-z0-9._-]*)/.exec(html.slice(open))?.[1] ?? 'an element'
    const id = /\sid="([^"]*)"/.exec(html.slice(open, html.indexOf('>', at)))?.[1]
    found.push(
      `KeepTyped on ${id === undefined ? tag : `${tag}#${id}`}, which Resume.builder did not build, so nothing marks the binding its typing replays as: build the element with the resumable builder (rh.input), not h`,
    )
  }
  return found
}

/**
 * Loads the lazy bundles the page draws, so the view renders whole, and
 * returns the config the render starts from. A list loads whole; a function
 * of the Model is asked with the Model `init` starts this page from, so the
 * render starts from that start rather than running `init` a second time.
 * `known` is that Model when the config already starts from it (`prepare`'s,
 * a post's), which no render need work out again.
 */
const loadLazy = <Model>(
  config: ResumableConfig<Model>,
  options: { readonly url?: string | undefined; readonly flags?: unknown },
  known: Option.Option<Model>,
): Effect.Effect<ResumableConfig<Model>, RenderError> =>
  Effect.gen(function* () {
    const { lazy } = config
    if (typeof lazy !== 'function') {
      yield* Effect.promise(() => Promise.all((lazy ?? []).map(each => each.load())))
      return config
    }
    if (Option.isSome(known)) {
      yield* Effect.promise(() => Promise.all(lazy(known.value).map(each => each.load())))
      return config
    }
    const started = yield* startOf(config, options)
    yield* Effect.promise(() => Promise.all(lazy(started.model).map(each => each.load())))
    return startingFrom(config, started) as ResumableConfig<Model>
  })

/** A lazy list by its bundles' names, in a stable order, to compare two. */
const codeNames = (code: ReadonlyArray<Loadable>): string =>
  code
    .map(each => each.name)
    .sort()
    .join(', ')

/** Foldkit's own Flags script, which a resumed page never carries. */
const FLAGS_SCRIPT = new RegExp(
  `<script[^>]*${FOLDKIT_FLAGS_ATTRIBUTE}[^>]*>[\\s\\S]*?</script>`,
  'g',
)

/**
 * The head fields a render returns beside the body. Each is read by the view,
 * so each must come out the same from the browser's Model; since Foldkit 0.163
 * none has a default from the URL.
 */
const HEAD_FIELDS = ['title', 'lang', 'dir', 'canonical', 'ogUrl'] as const

/** A render's bindings, encoded, or why one cannot be. */
const encodeBindings = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
  bindings: ReadonlyArray<Binding>,
): Result.Result<ReadonlyArray<EncodedBinding>, string> => {
  if (bindings.length === 0) return Result.succeed([])
  if (plan.Message === undefined) {
    return Result.fail(
      'the page has bindings, and the plan has no Message Schema to encode them with: make the plan from the application',
    )
  }
  const encode = Schema.encodeUnknownResult(plan.Message as Schema.Codec<unknown, unknown>)
  const out: Array<EncodedBinding> = []
  for (const binding of bindings) {
    const message = encode(binding.message)
    if (Result.isFailure(message)) {
      return Result.fail(
        `the ${binding.event} binding on ${binding.element} does not encode as a Message: ${message.failure.message}`,
      )
    }
    // The page holds it as text: a Set would arrive in the browser as `{}`.
    const lost = lostInJson(message.success)
    if (Option.isSome(lost)) {
      return Result.fail(
        `the ${binding.event} binding on ${binding.element} encodes to ${lost.value}, which JSON does not keep: encode the Message as JSON, as Schema.toCodecJson(schema) does`,
      )
    }
    out.push({
      attribute: binding.attribute,
      message: message.success,
      ...(binding.hole === undefined ? {} : { hole: binding.hole }),
      ...(binding.depth === undefined ? {} : { depth: binding.depth }),
      ...(binding.options === undefined ? {} : { options: binding.options }),
    })
  }
  return Result.succeed(out)
}

/**
 * The bindings that differ between the server's render and the browser's, by
 * element: a Message built from a field the plan does not send would dispatch
 * one Message before boot and another after.
 */
const changedBindings = (
  served: ReadonlyArray<Binding>,
  encoded: ReadonlyArray<EncodedBinding>,
  reencoded: ReadonlyArray<EncodedBinding>,
): ReadonlyArray<string> =>
  served.flatMap((binding, index) =>
    JSON.stringify(encoded[index]) === JSON.stringify(reencoded[index])
      ? []
      : [`${binding.event} binding on ${binding.element}`],
  )

/**
 * The Subscription and Managed Resource entries that would start late under a
 * deferred boot and are not declared deferrable, by the plan or by a part.
 * Foldkit starts every Subscription's stream at boot, so every entry counts; a
 * Managed Resource counts when the Model asks for it.
 */
const eagerEntries = <Model, Fields extends Schema.Struct.Fields>(
  config: ResumableConfig<Model>,
  plan: ResumePlan<Model, Fields>,
  model: Model,
): ReadonlyArray<string> => {
  if (plan.start === 'now') return []
  const declared = (key: string, entry: unknown) =>
    plan.deferrable.includes(key) || plan.parts.some(part => part.deferrable?.(key, entry) === true)
  const subscriptions = Object.entries(config.subscriptions ?? {}).filter(
    ([key, entry]) => !declared(key, entry),
  )
  const resources = Object.entries(config.managedResources ?? {}).filter(([key, entry]) => {
    const asks = (
      entry as { modelToMaybeRequirements?: (model: Model) => unknown }
    ).modelToMaybeRequirements?.(model)
    const active = Option.isOption(asks) ? Option.isSome(asks) : asks !== undefined
    return active && !declared(key, entry)
  })
  return [
    ...subscriptions.map(([key]) => `subscription "${key}"`),
    ...resources.map(([key]) => `resource "${key}"`),
  ]
}

/** A page the server rendered against a plan, with its envelope. */
export interface RenderedPage {
  /**
   * The rendered application with the envelope on its stamped root, so
   * Foldkit's `injectIntoTemplate` places the page whole: the host owns the
   * template, and the entry never splices markup into it.
   */
  readonly rendered: RenderedApplication
  /** The envelope, as carried on the root, for tests and custom hosts. */
  readonly envelope: string
  /** The head markup of the plan's `meta`, empty without one. */
  readonly meta: string
  /** The compiled classes the render drew, for a stylesheet without an HTML scan. */
  readonly drawn: ReadonlySet<string>
  /**
   * Each element whose handler for an event is a function, marked `*`: the
   * page cannot answer that event before the live runtime boots.
   */
  readonly unnamed: ReadonlyArray<UnnamedHandler>
}

/**
 * Renders a page on the server against a resume plan.
 *
 * The application's `init` runs once. Its Model's slice is round-tripped
 * through the plan's Schema and set onto the baseline, which is the Model the
 * browser will start from, and the page is rendered from that Model. Every
 * way the browser could start somewhere else is a `ResumeUnsafe`, whose
 * `reason` names it; the README lists them. The one that matters most: the
 * view rendered from the browser's Model differs from the one rendered from
 * the server's, because it reads a field the plan leaves out. In production
 * Foldkit would rebuild that part of the page silently, so this is the one
 * place it shows.
 */
export const render = <Model, Fields extends Schema.Struct.Fields, Message = any>(
  config: ResumableConfig<Model, Message>,
  plan: ResumePlan<Model, Fields>,
  options: {
    readonly buildId: string
    readonly url?: string | undefined
    readonly flags?: unknown
    /**
     * Markup for the first paint, given what was rendered, carried as the
     * root's last children: `<style>` (or a stylesheet `<link>`), which
     * `SSR.hydrate` moves into the head before adopting the page. Anything
     * else a head owns (`meta`) stays with `SSR.page` and `SSR.generate`.
     */
    readonly styles?: Head | undefined
  },
): Effect.Effect<RenderedPage, RenderError | ResumeUnsafe> =>
  Effect.map(renderMatching(config, plan, options, 'full'), served => served.page)

/** A rendered page, with the Model the server's `init` (or a post) reached. */
interface Served<Model> {
  readonly page: RenderedPage
  readonly model: Model
}

const renderMatching = <Model, Fields extends Schema.Struct.Fields>(
  config: ResumableConfig<Model>,
  plan: ResumePlan<Model, Fields>,
  options: {
    readonly buildId: string
    readonly url?: string | undefined
    readonly flags?: unknown
    readonly styles?: Head | undefined
    /** Carry the plan's `meta` in the root for `SSR.headed`, as `SSR.entry` serves it. */
    readonly metaInRoot?: boolean | undefined
  },
  match: RouteMatch,
  /** The Model `config` already starts from, when the caller has worked it out. */
  known: Option.Option<Model> = Option.none(),
): Effect.Effect<Served<Model>, RenderError | ResumeUnsafe> =>
  Effect.gen(function* () {
    config = yield* loadLazy(config, options, known)
    let served: ReturnType<ResumableConfig<Model>['init']> | undefined
    const regions = new Map<string, Region>()
    const duplicates = new Set<string>()
    const servedBindings: Array<Binding> = []
    const browserBindings: Array<Binding> = []
    const inStatic: Array<{ region: string; element: string; event: string }> = []
    const unnamed: Array<UnnamedHandler> = []
    const unkeepable: Array<string> = []
    const unkept: Array<string> = []
    const fallback = fallbackEncoder(plan)
    const capturing = withContext(
      { ...config, init: (...args: ReadonlyArray<unknown>) => (served = config.init(...args)) },
      {
        mode: 'collect',
        regions,
        duplicates,
        bindings: servedBindings,
        fallback,
        wrap: message => message,
        depth: 0,
        region: undefined,
        inStatic,
        unnamed,
        unkeepable,
        unkept,
      },
    )
    const full = yield* renderToString(capturing as never, options as never)
    unkeepable.push(...unplacedKeeps(full.html))
    if (duplicates.size > 0) {
      return yield* new ResumeUnsafe({
        reason: 'DuplicateStaticRegion',
        message: `two static regions share the id ${[...duplicates].map(id => `"${id}"`).join(', ')}: the browser could adopt only one`,
      })
    }
    if (inStatic.length > 0) {
      const found = inStatic.map(
        ({ region, element, event }) => `a ${event} handler on ${element} in "${region}"`,
      )
      return yield* new ResumeUnsafe({
        reason: 'BindingInStaticRegion',
        message: `a static region is the server's alone, and these would never run: ${found.join(', ')}. What a Message changes belongs in a Surface`,
      })
    }
    if (unkeepable.length > 0) {
      return yield* new ResumeUnsafe({
        reason: 'UnkeepableField',
        message: `the page cannot keep what is typed into these fields before it boots:\n- ${unkeepable.join('\n- ')}`,
      })
    }
    if (plan.start !== 'now' && unkept.length > 0) {
      return yield* new ResumeUnsafe({
        reason: 'UnkeptField',
        message: `the plan starts ${plan.start}, and what is typed into these fields before it boots would be lost at its first render: give each KeepTyped, or start now:\n- ${unkept.join('\n- ')}`,
      })
    }
    const started = served!
    const commands = started.commands ?? []
    if (commands.length > 0 && plan.boot === undefined) {
      return yield* new ResumeUnsafe({
        reason: 'UndeclaredStartup',
        message: `init returned ${commands.map(command => command.name).join(', ')}, which no browser would run: name them in the plan's boot`,
      })
    }

    // Built once: each part's capture reads the whole store it owns.
    const payload = payloadOf(plan, started.model)
    const resumed = browserModelOf(plan, payload, started.model)
    if (Result.isFailure(resumed)) {
      return yield* new ResumeUnsafe({ reason: 'UnrestorablePart', message: resumed.failure })
    }
    const browser = resumed.success

    // The browser asks `lazy` of the Model it resumes: a field it reads and
    // the plan does not send would boot the page without bodies it draws.
    const drawnCode = codeNames(lazyFor(config, started.model))
    const bootedCode = codeNames(lazyFor(config, browser))
    if (drawnCode !== bootedCode) {
      return yield* new ResumeUnsafe({
        reason: 'LazyDependsOnUnsentState',
        message: `lazy names [${drawnCode}] for the Model the server draws and [${bootedCode}] for the one the browser resumes: send what it reads in the plan's state`,
      })
    }

    const eager = eagerEntries(config, plan, started.model)
    if (eager.length > 0) {
      return yield* new ResumeUnsafe({
        reason: 'EagerStartRequired',
        message: `the plan starts ${plan.start}, and these would start late: ${eager.join(', ')}. Name each in the plan's deferrable, or start now`,
      })
    }

    if (servedBindings.length > 0 && plan.surfaces.length === 0) {
      return yield* new ResumeUnsafe({
        reason: 'UndeclaredSurfaces',
        message: `the page has ${servedBindings.length} binding${servedBindings.length === 1 ? '' : 's'} and the plan declares no surfaces, so nothing says which Messages it may dispatch: name them in the plan's surfaces`,
      })
    }
    const uncovered = [
      ...shortfalls(coverage(plan, started.model, browser)),
      ...unlistedBindings(plan, started.model, servedBindings),
    ]
    if (uncovered.length > 0) {
      return yield* new ResumeUnsafe({
        reason: 'Uncovered',
        message: `the plan does not cover what the browser reads:\n- ${uncovered.join('\n- ')}`,
      })
    }

    // With no `Flags` key in the config, Foldkit writes no Flags script.
    // The Mixins resolver records every compiled class this pass draws, so a
    // stylesheet needs no scan of the HTML it produces.
    const drawn = new Set<string>()
    const global = globalThis as Record<symbol, unknown>
    global[DRAWN_CLASSES] = drawn
    const rendered = yield* renderToString(
      withContext(startingFrom(config, { model: browser }), {
        mode: 'replay',
        regions,
        bindings: browserBindings,
        fallback,
        wrap: message => message,
        depth: 0,
      }) as never,
      options as never,
    ).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          if (global[DRAWN_CLASSES] === drawn) delete global[DRAWN_CLASSES]
        }),
      ),
    )
    const encoded = encodeBindings(plan, servedBindings)
    const reencoded = encodeBindings(plan, browserBindings)
    if (Result.isFailure(encoded)) {
      return yield* new ResumeUnsafe({ reason: 'UnencodableBinding', message: encoded.failure })
    }
    const meta = plan.meta === undefined ? '' : metaMarkup(plan.meta(started.model))
    const differing = [
      ...(full.html.replace(FLAGS_SCRIPT, '') === rendered.html ? [] : ['body']),
      ...HEAD_FIELDS.filter(field => full[field] !== rendered[field]),
      ...(plan.meta === undefined || metaMarkup(plan.meta(browser)) === meta ? [] : ['meta']),
      ...changedBindings(
        servedBindings,
        encoded.success,
        Result.isFailure(reencoded) ? [] : reencoded.success,
      ),
    ]
    if (differing.length > 0) {
      return yield* new ResumeUnsafe({
        reason: 'ViewDependsOnUnsentState',
        message: `the view differs in its ${differing.join(', ')} when rendered from the Model the browser will start from: it reads a field the plan leaves out`,
      })
    }
    const envelope = envelopeOf(plan, payload, {
      ...(options.url === undefined
        ? {}
        : { route: match === 'path' ? pathKey(routeOf(options.url)) : routeOf(options.url) }),
      match,
      bindings: encoded.success,
      events: [
        ...new Set([
          ...servedBindings.map(binding => binding.event),
          ...unnamed.map(handler => handler.event),
        ]),
      ].sort(),
    })
    const headed =
      options.metaInRoot === true
        ? withHeadInRoot(rendered.html, meta)
        : Result.succeed(rendered.html)
    if (Result.isFailure(headed)) return yield* headed.failure
    const styled =
      options.styles === undefined
        ? Result.succeed(headed.success)
        : withInRoot(headed.success, options.styles(rendered, drawn))
    if (Result.isFailure(styled)) return yield* styled.failure
    return {
      page: {
        rendered: { ...rendered, html: withEnvelopeAttribute(styled.success, envelope) },
        meta,
        drawn,
        envelope,
        unnamed,
      },
      model: started.model,
    }
  })

/**
 * What a page adds to its head, given what it rendered and the compiled
 * classes it drew: such as a stylesheet of those classes (`Style.usedDrawn`
 * in `foldkit-mixins`, with no scan of the HTML). The same shape describes
 * `styles`, which rides in the rendered root instead, for pages whose
 * template the host owns.
 */
export type Head = (rendered: RenderedApplication, drawn: ReadonlySet<string>) => string

/**
 * The template with `extra` before its last `</head>`, as a slice for the same
 * reason as the envelope. Nothing to add leaves it as it is; something to add
 * and no `</head>` is refused, rather than dropped.
 */
const withHead = (template: string, extra: string): string => {
  if (extra === '') return template
  const at = template.search(/<\/head>(?![\s\S]*<\/head>)/i)
  if (at === -1) throw new Error('foldkit-ssr: the template has no </head> to put the head in')
  return `${template.slice(0, at)}${extra}${template.slice(at)}`
}

/**
 * Foldkit fills `canonical` and `og:url` only into a tag the template already
 * has, and leaves the page without one otherwise. A render that sets either
 * and a template without its tag is refused, naming the tag.
 */
const FILLED_TAGS = [
  {
    field: 'canonical',
    tag: '<link rel="canonical" href="">',
    at: /<link\b[^>]*\brel\s*=\s*["']?canonical["'\s>]/i,
  },
  {
    field: 'ogUrl',
    tag: '<meta property="og:url" content="">',
    at: /<meta\b[^>]*\bproperty\s*=\s*["']?og:url["'\s>]/i,
  },
] as const

const withFilledTags = (template: string, rendered: RenderedApplication): string => {
  const missing = FILLED_TAGS.filter(
    ({ field, at }) => rendered[field] !== undefined && !at.test(template),
  )
  if (missing.length > 0) {
    throw new Error(
      `foldkit-ssr: the view sets ${missing.map(({ field }) => field).join(' and ')}, and the template has no ${missing.map(({ tag }) => tag).join(' or ')} for Foldkit to fill: add it to the template's head`,
    )
  }
  return template
}

/** The plan's `meta`, then what `head` adds, one line apart. */
const headOf = (
  result: {
    readonly rendered: RenderedApplication
    readonly meta: string
    readonly drawn: ReadonlySet<string>
  },
  head: Head | undefined,
): string =>
  [result.meta, head?.(result.rendered, result.drawn) ?? '']
    .filter(markup => markup !== '')
    .join('\n')

/**
 * The page to serve: the rendered application in the template, with the
 * plan's `meta` and `head`'s markup, if any, before `</head>`. The envelope
 * is already in the rendered root, so this is Foldkit's `injectIntoTemplate`
 * with a head, and nothing else.
 */
export const page = (
  template: string,
  result: {
    readonly rendered: RenderedApplication
    readonly meta: string
    readonly drawn: ReadonlySet<string>
  },
  options: { readonly head?: Head | undefined } = {},
): string =>
  injectIntoTemplate(
    withHead(withFilledTags(template, result.rendered), headOf(result, options.head)),
    result.rendered,
  )

/**
 * `render`, the host's document renderer, with the head markup `SSR.entry`
 * carries in the rendered root (a plan's `meta`) moved before the document's
 * `</head>`, where link previews and crawlers read it. Wrap whatever draws the
 * document: `SSR.headed(renderDocument)`, or, for a host that hands Foldkit a
 * template, `SSR.headed(application => injectIntoTemplate(template,
 * application))`. The markup is taken from the rendered root alone, where the
 * entry put it, so nothing a view draws elsewhere is moved. Without it the
 * markup stays in the body, and `SSR.hydrate` reports `HeadNotMoved`.
 */
export const headed =
  <Args extends ReadonlyArray<unknown>>(
    render: (application: RenderedApplication, ...args: Args) => string,
  ) =>
  (application: RenderedApplication, ...args: Args): string =>
    Option.match(pageHeadOf(application.html), {
      onNone: () => render(application, ...args),
      onSome: ({ head, html }) => {
        const document = render({ ...application, html }, ...args)
        // The template's own `</head>` comes first; a later one is text in the body.
        const at = document.search(/<\/head>/i)
        if (at === -1)
          throw new Error('foldkit-ssr: the document has no </head> to put the head in')
        return `${document.slice(0, at)}${head}${document.slice(at)}`
      },
    })

/** A page generated at build time, and the file a static host serves it from. */
export interface GeneratedPage {
  readonly path: string
  readonly file: string
  readonly html: string
}

/**
 * One generated page per path, in the paths' order: a tuple when the paths
 * are written out, so `const [home, about] = pages` needs no check.
 */
export type GeneratedPages<Paths extends ReadonlyArray<string>> = {
  readonly [K in keyof Paths]: GeneratedPage
}

/** The file a static host serves for a path: `/about` is `about/index.html`. */
const fileOf = (path: string): string => {
  const trimmed = path.replace(/^\/+/, '').replace(/\/+$/, '')
  if (trimmed === '') return 'index.html'
  return trimmed.endsWith('.html') ? trimmed : `${trimmed}/index.html`
}

const xmlText = (text: string): string =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

/**
 * A sitemap of the pages a build generated, each at its full address under
 * `origin`, in the order given. `modified`, when a page has it, is any date
 * `Date` reads, written as the UTC day. A path that does not start with `/`,
 * a path given twice, and a date `Date` cannot read are refused: each would
 * make a sitemap a search engine rejects or misreads.
 */
export const sitemap = (
  pages: ReadonlyArray<{ readonly path: string; readonly modified?: string | undefined }>,
  options: { readonly origin: string },
): string => {
  const seen = new Set<string>()
  const urls = pages.map(({ path, modified }) => {
    if (!path.startsWith('/')) throw new Error(`SSR.sitemap: "${path}" does not start with /`)
    if (seen.has(path)) throw new Error(`SSR.sitemap: "${path}" is listed twice`)
    seen.add(path)
    const loc = `<loc>${xmlText(new URL(path, options.origin).href)}</loc>`
    if (modified === undefined) return `  <url>${loc}</url>`
    const at = new Date(modified)
    if (Number.isNaN(at.getTime())) {
      throw new Error(`SSR.sitemap: "${modified}", the date of "${path}", is not a date`)
    }
    return `  <url>${loc}<lastmod>${at.toISOString().slice(0, 10)}</lastmod></url>`
  })
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n')
}

/**
 * A `robots.txt` that lets every crawler in, except under `disallow`, and
 * names the sitemap at `sitemap` (default `/sitemap.xml`) under `origin`.
 */
export const robots = (options: {
  readonly origin: string
  readonly sitemap?: string | undefined
  readonly disallow?: ReadonlyArray<string> | undefined
}): string =>
  [
    'User-agent: *',
    'Allow: /',
    ...(options.disallow ?? []).map(path => `Disallow: ${path}`),
    '',
    `Sitemap: ${new URL(options.sitemap ?? '/sitemap.xml', options.origin).href}`,
    '',
  ].join('\n')

// Keyed by plan, element and event: a server renders the same page for every
// request, so one report each is enough to learn which handler to name.
const reportedUnnamed = new Set<string>()

/**
 * Reports, once per process, each handler that keeps a page from answering
 * before boot. Only a page that waits to boot is held up: one started
 * `'now'`, with no lazy bundle to load for the Model it shows, boots before any event.
 */
const reportUnnamed = <Model, Fields extends Schema.Struct.Fields>(
  config: ResumableConfig<Model>,
  plan: ResumePlan<Model, Fields>,
  { model, page: { unnamed } }: Served<Model>,
): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (plan.start === 'now' && lazyFor(config, model).length === 0) return Effect.void
    const first = unnamed.filter(({ element, event }) => {
      const key = JSON.stringify([plan.id, element, event])
      if (reportedUnnamed.has(key)) return false
      reportedUnnamed.add(key)
      return true
    })
    return Effect.forEach(
      first,
      ({ element, event }) => Diagnostics.report(handlerUnnamed(plan.id, element, event)),
      { discard: true },
    )
  })

/**
 * Renders pages at build time, one per path, each as `SSR.render` and
 * `SSR.page` would, to be written as files. `origin` makes each path the full
 * URL a routing application parses. `flags`, when the application has them,
 * gives each path its own.
 *
 * A generated page records its path alone: a static host serves the same file
 * whatever the query, so the browser checks the path and ignores the query. A
 * path with a query or fragment, or two paths that would be one file, are
 * refused.
 */
export const generate = <
  Model,
  Fields extends Schema.Struct.Fields,
  const Paths extends ReadonlyArray<string>,
  Message = any,
>(
  config: ResumableConfig<Model, Message>,
  plan: ResumePlan<Model, Fields>,
  options: {
    readonly buildId: string
    readonly template: string
    readonly origin: string
    readonly paths: Paths
    readonly flags?: ((path: string) => unknown) | undefined
    readonly head?: Head | undefined
  },
): Effect.Effect<GeneratedPages<Paths>, RenderError | ResumeUnsafe> =>
  Effect.gen(function* () {
    const files = new Map<string, string>()
    for (const path of options.paths) {
      if (!path.startsWith('/') || /[?#]/.test(path)) {
        return yield* new ResumeUnsafe({
          reason: 'UngeneratablePath',
          message: `"${path}" is not a path a file can be served at: start it with / and leave out any query or fragment`,
        })
      }
      const other = files.get(fileOf(path))
      if (other !== undefined) {
        return yield* new ResumeUnsafe({
          reason: 'UngeneratablePath',
          message: `"${other}" and "${path}" would both be written to ${fileOf(path)}`,
        })
      }
      files.set(fileOf(path), path)
    }
    const pages = yield* Effect.forEach(options.paths, path =>
      renderMatching(
        config,
        plan,
        {
          buildId: options.buildId,
          url: new URL(path, options.origin).href,
          ...(options.flags === undefined ? {} : { flags: options.flags(path) }),
        },
        'path',
      ).pipe(
        Effect.tap(served => reportUnnamed(config, plan, served)),
        Effect.map(({ page: result }) => ({
          path,
          file: fileOf(path),
          html: page(options.template, result, { head: options.head }),
        })),
      ),
    )
    // One page per path, in order, so the array is the tuple the paths describe.
    return pages as unknown as GeneratedPages<Paths>
  })

/**
 * The server entry for Foldkit's pipeline: the `renderPage` a dev server,
 * a fetch handler, or `handleRequest` calls, and that the `fetch.js` a Foldkit
 * build emits imports from the server entry module, so a resumed page is
 * served by Node and Workers alike.
 *
 * `GET` and `HEAD` render the page against the plan, with the request's URL
 * and, when the application has Flags, `flags(request)`; `prepare(model,
 * request)` turns the Model `init` gave into the one rendered, a read made
 * before the render (`Data.satisfy`). `POST` goes to
 * `SSR.handle` when the plan has a server fallback, and is answered `400` when
 * the post is unusable. `OPTIONS` is answered `204`, and any other method
 * `405`, each with the methods the entry answers in `allow` (`handleRequest`
 * passes every method through). A render that fails, or a plan the render
 * refuses, is answered `500` with the reason reported (`diagnostics`), never with a page the
 * browser cannot resume. `headers(request, model)` is set over Foldkit's own
 * on every answer: a cache policy, a CORS answer to a preflight, or a cookie
 * written from the Model a post reached. `status(model, request)` gives a page
 * its status from that Model, `404` for a route not found.
 *
 * The page is answered as `Rendered`: the rendered application carries the
 * envelope in its root, so the host injects it into its own template with
 * Foldkit's `injectIntoTemplate`, and a build can generate it with Foldkit's
 * `prerender`. The template, and the container it fills, are the host's:
 * `handleRequest` still classifies static misses and answers `HEAD` without
 * a body.
 *
 * What the page says of itself (`meta`) belongs in the head, which the host
 * owns here: the entry carries it in the rendered root, and the host's
 * document renderer, wrapped in `SSR.headed`, moves it before `</head>`.
 */
export const entry = <Model, Fields extends Schema.Struct.Fields, Message = any>(
  config: ResumableConfig<Model, Message>,
  plan: ResumePlan<Model, Fields>,
  options: {
    readonly buildId: string
    readonly flags?: ((request: Request) => unknown | PromiseLike<unknown>) | undefined
    /**
     * The Model a request starts from, from the one `init` gave: what the page
     * shows read first (`Data.satisfy`), or what the request carries (a
     * cookie). Run for `GET`, `HEAD` and a posted form, before the post's
     * Message is checked or `update` runs, so the entry is made once. A
     * failure is answered `500` and reported; to draw the page unread
     * instead, recover inside the Effect.
     */
    readonly prepare?: Prepare<Model> | undefined
    /**
     * Headers set over the entry's own on every answer. `model` is the Model
     * the server reached for a rendered page, a posted form's after `update`;
     * it is `none` for an answer that rendered nothing (`OPTIONS`, `405`, a
     * refused post, a `500`). So a cookie kept from the Model is written here.
     * A name or value no `Headers` takes (a CR or LF in a value), a header that
     * frames the response (`content-length`, `transfer-encoding`, `connection`
     * and the like) or `location`, which only the entry writes, is answered
     * `500` and reported, as `headers` that throw are.
     */
    readonly headers?: ((request: Request, model: Option.Option<Model>) => HeadersInit) | undefined
    /**
     * A posted form's own services, from its request (who is asking, a
     * client bound to them), for the Commands the fallback runs; where one is
     * also the config's, the request's is used. A render runs no Command, so
     * it reads the request through `flags`. The Layer may neither fail nor
     * need a service: one that refuses who is asking (a session that ended)
     * decides before this, in the host, or dies here into a 500.
     */
    readonly resources?: ((request: Request) => Layer.Layer<never, never, never>) | undefined
    /**
     * The origins a form may be posted from, required by a plan with a server
     * fallback: a post whose `Origin` (which
     * every browser sends on one) is not among them is a 403 before its body
     * is read, so a page elsewhere cannot post as someone signed in here. A
     * form cannot carry a CSRF header; this is its check. A post with no
     * `Origin` or `Origin: null` (a page served with `Referrer-Policy:
     * no-referrer`) is taken when `Sec-Fetch-Site` says `same-origin`. Each must be an origin exactly as
     * a browser sends it (`https://example.com`). `'same-origin'` takes a
     * post from the origin the request was addressed to and no other, for a
     * site served at addresses not known when the entry is made (a dev
     * server's port). It compares with the request's own URL, so behind a
     * proxy that terminates TLS (the server sees `http://`, the browser
     * sends `Origin: https://`) or rewrites the host, every post is refused
     * 403: there, name the public origin (`['https://example.com']`).
     */
    readonly origins?: ReadonlyArray<string> | 'same-origin' | undefined
    /**
     * Markup for the first paint, carried as the rendered root's last
     * children, which `SSR.hydrate` moves into the head. The host owns the
     * template in dynamic serving, so this is where per-page styles go;
     * anything else a head owns stays with `SSR.generate`.
     */
    readonly styles?: Head | undefined
    /**
     * The status a rendered page is answered with, from the Model the server
     * reached and the request: `404` for a route the Model says is not found.
     * Omitted, every page is `200`. One outside `200`–`599`, a `204`, `205`
     * or `304` that carries no body, or a `status` that throws, is answered
     * `500` and reported, as a failed render is.
     */
    readonly status?: ((model: Model, request: Request) => number) | undefined
    /**
     * Where a `GET` or `HEAD` is sent instead of drawn, from the Model
     * `prepare` made: `some(path)` answers `303` to it and the page is never
     * rendered, `none` renders it. The answer carries the `headers` given that
     * Model, and says `cache-control: private, no-store` over any they set: a
     * redirect is decided for one reader, and no cache keeps or shares it. The
     * path must start with one `/` and stay on this origin
     * (`/sign-in?next=%2Fnotes`); anything else, or a `redirect` that throws,
     * is answered `500` and reported. A posted form is answered by `answerPost`.
     */
    readonly redirect?: ((model: Model, request: Request) => Option.Option<string>) | undefined
    /**
     * How a posted form is answered. `'page'`, the default, is the page
     * `update` reached, at the address the form posted to, so a reload posts
     * again. `'redirect'` is a `303` to that address, which the browser then
     * asks for with a `GET` (Post/Redirect/Get): what the post changed must
     * outlive it where the next request reads it, a cookie `headers` writes
     * from the Model the post reached. A refused post is still a `400`.
     */
    readonly answerPost?: 'page' | 'redirect' | undefined
    /**
     * The paths a build prerenders through this entry (Foldkit's plugin,
     * `ssr.build.prerender`), each one file a static host serves to every
     * visitor, at every query. A request for one of them with no query records
     * its path alone, as `SSR.generate` does, so the file resumes at `/?q=…`
     * and the application starts from that URL. Export the same list as the
     * entry module's `prerenderPaths`, which the plugin reads.
     *
     * Such a page must be one `cache` would keep for every visitor: every
     * read through `pageReader` public, no request header read (not even an
     * absent one, which a file cannot vary by), nothing set by `headers`,
     * and status `200`. Otherwise `renderPage` rejects naming the read, the
     * header or the status, so the build fails. The page answers with no
     * headers of its own, and the cache is not consulted for it.
     */
    readonly prerendered?: ReadonlyArray<string> | undefined
    /**
     * Where this request's diagnostics go, with the request: a request
     * answered 500 (`PageFailed`), a handler the page cannot name, and what
     * a posted form's Commands report. The reporter in the Effect context
     * (`Diagnostics.Reporter`) when not given, by default the log.
     */
    readonly diagnostics?:
      | ((diagnostic: Diagnostic, request: Request) => Effect.Effect<void>)
      | undefined
    /**
     * Keeps rendered `GET` and `HEAD` pages in `store` by build and URL
     * (#428). A page is kept only when every read the render made through
     * `foldkit-remote-server`'s `pageReader` was public, every request
     * header `flags`, `prepare`, `redirect`, `headers` or `status` read was
     * absent (the request's `cookie` included), `headers` set no `cookie` or
     * `cache-control` of its own, and the status is `200`: drawn from the
     * URL alone. It is kept for `maxAge` or its reads' shortest, and serves
     * each later request that also lacks the headers it read; it says
     * `cache-control: public, max-age=…` and `vary` with those names. Every
     * other page says `private, no-store`. A read made other than through
     * `pageReader` is not seen, so `maxAge` is all that bounds it.
     *
     * The render reads a request that records its headers: one handed to
     * `fetch` or `new Request` fails the render. With `check`, for
     * development and tests, a kept page is drawn again for the request it
     * serves, and a difference is reported (`CachedPageDiffers`) and
     * answered with the page drawn again.
     */
    readonly cache?: PageCache | undefined
  },
): EntryModule => {
  const cache = Option.map(Option.fromUndefinedOr(options.cache), given => ({
    ...given,
    policy: cachePolicy(given),
  }))
  const listed = options.origins === 'same-origin' ? [] : (options.origins ?? [])
  for (const origin of listed) {
    if (!URL.canParse(origin) || new URL(origin).origin !== origin)
      throw new Error(`foldkit-ssr: ${JSON.stringify(origin)} in origins is not an origin`)
  }
  // A post runs `flags`, the config's resources and the post's own, any of
  // which may act as whoever the cookie says posted.
  if (options.answerPost !== undefined && plan.fallback !== 'server') {
    throw new Error(
      `foldkit-ssr: plan "${plan.id}" has no server fallback, so no form is posted to answer (answerPost)`,
    )
  }
  if (plan.fallback === 'server' && options.origins === undefined) {
    throw new Error(
      `foldkit-ssr: plan "${plan.id}" handles posted forms, which run as whoever posted; name the origins a form may be posted from (origins)`,
    )
  }
  for (const path of options.prerendered ?? []) {
    if (!path.startsWith('/') || /[?#]/.test(path)) {
      throw new Error(
        `foldkit-ssr: "${path}" in prerendered is not a path a file can be served at: start it with / and leave out any query or fragment`,
      )
    }
  }
  const prerendered = new Set((options.prerendered ?? []).map(pathKey))
  // A file a static host serves whatever the query, read for no query.
  const matchOf = (url: string): RouteMatch => {
    const route = routeOf(url)
    return !route.includes('?') && prerendered.has(pathKey(route)) ? 'path' : 'full'
  }
  // Required above for every plan that takes a post, the only reader of it.
  const origins = new Set(listed)
  const originsOf = (request: Request): ReadonlySet<string> =>
    options.origins === 'same-origin' ? new Set([new URL(request.url).origin]) : origins
  const allow = plan.fallback === 'server' ? 'GET, HEAD, POST, OPTIONS' : 'GET, HEAD, OPTIONS'
  // Deleted and appended rather than set, which would keep one `set-cookie` of several.
  const merge = (response: Response, extra: Headers): Response => {
    for (const name of new Set(extra.keys())) response.headers.delete(name)
    extra.forEach((value, name) => response.headers.append(name, value))
    return response
  }
  // `Headers` refuses a name that is no token and a value holding CR, LF or NUL.
  const headersOf = (request: Request, model: Option.Option<Model>): Headers | undefined => {
    if (options.headers === undefined) return undefined
    const headers = new Headers(options.headers(request, model))
    for (const name of headers.keys()) {
      if (ENTRY_HEADERS.has(name)) {
        throw new Error(`headers set ${name}, which the entry writes and an application may not`)
      }
    }
    return headers
  }
  /**
   * One request answered. `watched`, for a render that may be kept, records
   * what the render read of the request's headers and through `pageReader`.
   */
  const answer = async (given: Request, watched?: Watched): Promise<EntryResult> => {
    const request = watched === undefined ? given : tracked(given, watched.read)
    const method = request.method.toUpperCase()
    const posting = method === 'POST' && plan.fallback === 'server'
    const { diagnostics } = options
    const reported = reportingTo(
      diagnostics === undefined ? undefined : diagnostic => diagnostics(diagnostic, given),
    )
    const reporting = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      reported(
        watched === undefined
          ? effect
          : Effect.provideService(
              effect,
              PageReads,
              Option.some(read => watched.reads.push(read)),
            ),
      )
    // An answer that rendered nothing, with the headers given no Model. A 500
    // is reported already, so `headers` failing again for it is not.
    const responded = async (
      response: Response,
      { reported = false } = {},
    ): Promise<EntryResult> => {
      let extra: Headers | undefined
      try {
        extra = headersOf(request, Option.none())
      } catch (error) {
        if (!reported) {
          await Effect.runPromise(
            reporting(Diagnostics.report(pageFailed(request.url, Cause.die(error)))),
          )
        }
        return Responded(plainText(500, 'The page could not be rendered.'))
      }
      return Responded(extra === undefined ? response : merge(response, extra))
    }
    if (method === 'OPTIONS')
      return responded(new Response(null, { status: 204, headers: { allow } }))
    if (method !== 'GET' && method !== 'HEAD' && !posting) {
      return responded(new Response(null, { status: 405, headers: { allow } }))
    }
    if (posting && !postedFrom(request, originsOf(request))) {
      return responded(plainText(403, 'The form was not posted from this site.'))
    }
    const flagsOf = options.flags
    const statusOf = options.status
    const redirectOf = options.redirect
    const { prepare } = options
    // The plan's `meta` rides in the root until the host's `SSR.headed` moves it.
    const styled = {
      ...(options.styles === undefined ? {} : { styles: options.styles }),
      metaInRoot: true,
    }
    // `Effect.result` would miss a defect, such as a view that throws, and a
    // `flags` that throws or rejects is not in the Effect at all: both would
    // reject `renderPage` instead of answering it.
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const flags =
          flagsOf === undefined ? undefined : yield* Effect.tryPromise(async () => flagsOf(request))
        const flagged = flagsOf === undefined ? {} : { flags }
        const prepared = prepare === undefined ? {} : { prepare }
        // Built for a post alone: a GET runs no Command, and no `resources`.
        const post = () => ({
          buildId: options.buildId,
          ...flagged,
          ...styled,
          ...prepared,
          ...(options.resources === undefined ? {} : { resources: options.resources(request) }),
        })
        if (posting && options.answerPost === 'redirect') {
          const model = yield* postedModel(request, config, plan, post())
          const extra = yield* Effect.sync(() => headersOf(request, Option.some(model)))
          const redirect = new Response(null, {
            status: 303,
            headers: { location: sameAddress(request.url) },
          })
          return Responded(extra === undefined ? redirect : merge(redirect, extra))
        }
        const start = { url: request.url, ...flagged }
        // Made before the render only when something reads it there.
        const started =
          posting || (prepare === undefined && redirectOf === undefined)
            ? Option.none()
            : Option.some(yield* preparedStart(request, config, start, prepare))
        const sentTo = Option.flatMap(started, ({ model }) =>
          redirectOf === undefined
            ? Option.none()
            : Option.map(redirectOf(model, request), path => ({ path, model })),
        )
        if (Option.isSome(sentTo)) {
          const { path, model } = sentTo.value
          // A path off this origin, or `headers` that throw, is a defect, answered 500.
          return yield* Effect.sync(() =>
            Responded(redirected(path, request.url, headersOf(request, Option.some(model)))),
          )
        }
        const served = posting
          ? yield* handleServed(request, config, plan, post())
          : yield* renderMatching(
              Option.match(started, { onNone: () => config, onSome: ({ config }) => config }),
              plan,
              { buildId: options.buildId, ...start, ...styled },
              matchOf(request.url),
              Option.map(started, ({ model }) => model),
            )
        // `headers` or `status` that throws is a defect, answered 500 and reported.
        const extra = yield* Effect.sync(() => headersOf(request, Option.some(served.model)))
        const status = Option.map(Option.fromUndefinedOr(statusOf), of => of(served.model, request))
        const unanswerable = Option.filter(
          status,
          given =>
            !Number.isInteger(given) ||
            given < 200 ||
            given > 599 ||
            given === 204 ||
            given === 205 ||
            given === 304,
        )
        if (Option.isSome(unanswerable)) {
          return yield* Effect.die(
            new Error(
              `status gave ${unanswerable.value} for the page, which is no status for a page with a body`,
            ),
          )
        }
        yield* reportUnnamed(config, plan, served)
        // No `headers` or `status` key unless given: a `Rendered` that carries
        // neither stays generatable as a static file.
        return Rendered(served.page.rendered, {
          ...(extra === undefined ? {} : { headers: extra }),
          ...Option.match(status, { onNone: () => ({}), onSome: status => ({ status }) }),
        })
      }).pipe(reporting),
    )
    if (Exit.isFailure(exit)) {
      const refused = Cause.findErrorOption(exit.cause).pipe(
        Option.filter(error => error instanceof FallbackRefused),
      )
      if (Option.isSome(refused)) {
        return responded(plainText(400, `The form could not be handled: ${refused.value.message}`))
      }
      await Effect.runPromise(reporting(Diagnostics.report(pageFailed(request.url, exit.cause))))
      return responded(plainText(500, 'The page could not be rendered.'), { reported: true })
    }
    return exit.value
  }
  /**
   * A prerendered page, as the file every visitor is given: refused, by
   * rejecting, unless it was drawn from its URL alone and sets nothing a
   * file cannot carry.
   */
  const prerender = async (request: Request): Promise<EntryResult> => {
    const watched: Watched = { read: { names: new Set(), all: false }, reads: [] }
    const result = await answer(request, watched)
    const refuse = (reason: string) =>
      new Error(
        `foldkit-ssr: ${routeOf(request.url)} is prerendered, a file every visitor is given, but ${reason}; render it per request instead (leave it out of prerendered)`,
      )
    if (result._tag !== 'Rendered') throw refuse(`it was answered ${result.response.status}`)
    const set = [...new Headers(result.headers).keys()]
    const refused = notPublic(result.status ?? 200, watched).pipe(
      Option.orElse(() =>
        watched.read.names.size === 0
          ? Option.none()
          : Option.some(
              `it read the request's ${inWords([...watched.read.names])} header${watched.read.names.size > 1 ? 's' : ''}`,
            ),
      ),
      Option.orElse(() =>
        set.length === 0 ? Option.none() : Option.some(`its headers set ${inWords(set)}`),
      ),
    )
    if (Option.isSome(refused)) throw refuse(refused.value)
    return Rendered(result.application)
  }
  const prerendering = (request: Request): boolean => {
    const method = request.method.toUpperCase()
    return (method === 'GET' || method === 'HEAD') && matchOf(request.url) === 'path'
  }
  if (Option.isNone(cache)) {
    return {
      renderPage: request => (prerendering(request) ? prerender(request) : answer(request)),
    }
  }
  const { store, check, policy } = cache.value
  const reportTo = (request: Request) => {
    const { diagnostics } = options
    return reportingTo(
      diagnostics === undefined ? undefined : diagnostic => diagnostics(diagnostic, request),
    )
  }
  /** A page no store may keep for another request: its own `cache-control` stands. */
  const unkept = (result: EntryResult): EntryResult => {
    if (result._tag !== 'Rendered' || Option.isSome(headerOf(result.headers, 'cache-control')))
      return result
    const headers = new Headers(result.headers)
    headers.set('cache-control', 'private, no-store')
    return Rendered(result.application, { ...result, headers })
  }
  /** The page as a store keeps it, when nothing it was drawn from was the request's own. */
  const keepable = (
    request: Request,
    result: EntryResult,
    watched: Watched,
  ): Option.Option<{
    readonly page: KeptPage
    readonly maxAge: CachePolicy
    readonly tags: ReadonlyArray<string>
  }> => {
    if (result._tag !== 'Rendered' || Option.isSome(notPublic(result.status ?? 200, watched)))
      return Option.none()
    if (![...watched.read.names].every(name => !request.headers.has(name))) return Option.none()
    if (
      Option.isSome(headerOf(result.headers, 'set-cookie')) ||
      Option.isSome(headerOf(result.headers, 'cache-control'))
    )
      return Option.none()
    let shortest = policy
    const tags = new Set<string>()
    for (const read of watched.reads) {
      if (read._tag === 'Private') continue
      shortest = shorterPolicy(shortest, read.policy)
      for (const tag of read.tags) tags.add(tag)
    }
    const vary = [...watched.read.names].sort()
    const headers = new Headers(result.headers)
    headers.set('cache-control', `public, max-age=${maxAgeSeconds(shortest)}`)
    if (vary.length > 0) headers.set('vary', vary.join(', '))
    return Option.some({
      page: {
        application: result.application,
        ...(result.status === undefined ? {} : { status: result.status }),
        headers: [...headers],
        vary,
      },
      maxAge: shortest,
      tags: [...tags],
    })
  }
  const served = (page: KeptPage): EntryResult => {
    keptApplications.add(page.application)
    return Rendered(page.application, {
      ...(page.status === undefined ? {} : { status: page.status }),
      headers: page.headers.map(([name, value]): [string, string] => [name, value]),
    })
  }
  const renderPageEffect = (request: Request): Effect.Effect<EntryResult> =>
    Effect.gen(function* () {
      if (prerendering(request)) return yield* Effect.promise(() => prerender(request))
      const method = request.method.toUpperCase()
      if (method !== 'GET' && method !== 'HEAD') {
        return unkept(yield* Effect.promise(() => answer(request)))
      }
      const key = yield* pageKey(options.buildId, request.url)
      const matched = yield* store.match(key)
      const kept = Option.filter(Option.flatMap(matched, decodeKept), page =>
        fits(request, page.vary),
      )
      if (Option.isSome(kept)) {
        if (check !== true) return served(kept.value)
        const again = yield* Effect.promise(() => answer(request))
        const now = yield* Clock.currentTimeMillis
        if (again._tag === 'Rendered' && samePage(again, kept.value, now)) {
          return served(kept.value)
        }
        yield* reportTo(request)(Diagnostics.report(cachedPageDiffers(request.url)))
        return unkept(again)
      }
      const watched: Watched = { read: { names: new Set(), all: false }, reads: [] }
      const result = yield* Effect.promise(() => answer(request, watched))
      return yield* Option.match(keepable(request, result, watched), {
        onNone: () => Effect.succeed(unkept(result)),
        onSome: ({ page, maxAge, tags }) =>
          Effect.as(
            store.put(key, JSON.stringify(page), { maxAge: maxAge.maxAge, tags }),
            served(page),
          ),
      })
    }).pipe(Effect.withSpan('ssr.renderPage'))

  const renderPage = (request: Request): Promise<EntryResult> =>
    Effect.runPromise(renderPageEffect(request))
  return { renderPage }
}

/** What a render that may be kept read: of its request's headers, and through `pageReader`. */
interface Watched {
  readonly read: HeadersRead
  readonly reads: Array<CachedRead>
}

/**
 * Why a render drew a page from more than its URL, so it is no page every
 * visitor may be given: one not answered `200`, one that read every header,
 * or one that made a private read. None when it drew it from the URL alone,
 * the headers it read by name aside, which `cache` varies by and a
 * prerendered file cannot.
 */
const notPublic = (status: number, watched: Watched): Option.Option<string> => {
  if (status !== 200) return Option.some(`it was answered ${status}`)
  if (watched.read.all) {
    return Option.some(
      'it read every header of its request (it listed them, cloned the request or read a request context)',
    )
  }
  for (const read of watched.reads) {
    if (read._tag === 'Private') {
      return Option.some(
        `it read ${read.read}, which is not public (a source with authorize, filter, visible or a per-viewer member, one with no cache, or a read that failed)`,
      )
    }
  }
  return Option.none()
}

/** Names in a sentence: `a`, `a and b`, `a, b and c`. */
const inWords = (names: ReadonlyArray<string>): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** Where `SSR.entry` keeps pages, for how long, and whether it checks them (`cache`). */
export type PageCache = CacheOptions & {
  readonly store: PageCacheStore
  readonly check?: boolean | undefined
}

/**
 * The page cache's checker, for a test: builds the entry with `make`, given a
 * store in memory and `check`, and answers each request twice, so a page
 * kept for one request is drawn again for every later one it serves.
 * Rejects naming each page drawn otherwise for a request it served, and
 * when no page was kept, which would check nothing. Give requests that
 * differ in who asks (a visitor's, and one with someone's cookie); each is a
 * function, since a request is read once.
 */
export const checkCache = async (
  make: (options: {
    readonly cache: PageCache
    readonly diagnostics: (diagnostic: Diagnostic) => Effect.Effect<void>
  }) => EntryModule,
  requests: ReadonlyArray<() => Request>,
): Promise<void> => {
  const store = CacheStore.memory()
  const differs: Array<string> = []
  const entry = make({
    cache: { store, maxAge: '1 hour', check: true },
    diagnostics: diagnostic =>
      Effect.sync(() => {
        // tag-check: open -- a Diagnostic's tag is any package's; this one is ours.
        if (diagnostic._tag === 'CachedPageDiffers') differs.push(diagnostic.message)
      }),
  })
  for (const _round of [1, 2]) {
    for (const request of requests) await entry.renderPage(request())
  }
  if (differs.length > 0) throw new Error(differs.join('\n'))
  if (store.size() === 0) {
    throw new Error('SSR.checkCache: no page was kept, so nothing was checked')
  }
}

/**
 * Where a post's answer sends the browser: the address it posted to, its path
 * and query alone. Relative, so the browser resolves it against that address
 * and it names no other origin, whatever `Host` the request claimed; leading
 * slashes collapse to one, since `//elsewhere.test/` would name another host.
 */
const sameAddress = (url: string): string => {
  const { pathname, search } = new URL(url)
  return `${pathname.replace(/^\/+/, '/')}${search}`
}

/**
 * `SSR.entry`'s answer to a page `redirect` sends elsewhere: a `303` to `path`
 * with the entry's `headers`, said `private, no-store` over theirs, since it
 * was decided for one reader. Throws for a path that is not one on the
 * request's own origin: resolved there, it must keep that origin and start
 * with a single `/`, so `//elsewhere.test`, `/\elsewhere.test` (which a
 * browser reads as `//`), a scheme, or a path whose dot segments resolve to
 * `//` are refused. The location written is the path as resolved.
 */
const redirected = (path: string, url: string, headers: Headers | undefined): Response => {
  const origin = new URL(url).origin
  const resolved = path.startsWith('/') ? new URL(path, origin) : undefined
  if (resolved === undefined || resolved.origin !== origin || resolved.pathname.startsWith('//')) {
    throw new Error(
      `redirect gave ${JSON.stringify(path)}, which is no path on this origin: give one starting with a single /`,
    )
  }
  const response = new Response(null, {
    status: 303,
    headers: { location: `${resolved.pathname}${resolved.search}${resolved.hash}` },
  })
  headers?.forEach((value, name) => response.headers.append(name, value))
  // Set over whatever `headers` said: the redirect was decided for this reader.
  response.headers.set('cache-control', 'private, no-store')
  return response
}

/**
 * What `headers` may not set: what frames the response, which the host's
 * server writes, and `location`, which only the entry writes.
 */
const ENTRY_HEADERS: ReadonlySet<string> = new Set([
  'connection',
  'content-length',
  'keep-alive',
  'location',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/**
 * Whether a post came from one of `origins`, by what the browser sends and no
 * page or form can set: its `Origin`, or, where that is missing or opaque
 * (`Origin: null`, which a page served with `Referrer-Policy: no-referrer`
 * sends on its own forms), its Fetch Metadata `Sec-Fetch-Site`. A post with
 * neither header is refused. `foldkit-auth`'s resolver decides the same way.
 */
const postedFrom = (request: Request, origins: ReadonlySet<string>): boolean => {
  const origin = request.headers.get('origin')
  return origin === null || origin === 'null'
    ? request.headers.get('sec-fetch-site') === 'same-origin'
    : origins.has(origin)
}

const plainText = (status: number, body: string): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })

/** How a form's Message is written into the page for the fallback, when the plan has one. */
const fallbackEncoder = <Model, Fields extends Schema.Struct.Fields>(
  plan: ResumePlan<Model, Fields>,
): ((message: unknown) => string | undefined) | undefined => {
  if (plan.fallback !== 'server' || plan.Message === undefined) return undefined
  const encode = Schema.encodeUnknownResult(plan.Message as Schema.Codec<unknown, unknown>)
  return message => {
    const encoded = encode(message)
    return Result.isFailure(encoded) ? undefined : JSON.stringify(encoded.success)
  }
}

/** Why a posted form was not handled: the request, not the page or the plan, is at fault. */
export class FallbackRefused extends Schema.TaggedError<FallbackRefused>()('FallbackRefused', {
  reason: Schema.Literals(['Missing', 'Unreadable', 'Invalid', 'Unlisted', 'NoFallback']),
  message: Schema.String,
}) {}

const refuseFallback = (reason: FallbackRefused['reason'], message: string) =>
  Effect.fail(new FallbackRefused({ reason, message }))

/** A Command as Foldkit runs it: named, with the Effect that yields its Message. */
interface RunnableCommand {
  readonly name: string
  readonly effect: Effect.Effect<unknown, unknown, any>
}

const isRunnable = (command: unknown): command is RunnableCommand =>
  typeof command === 'object' &&
  command !== null &&
  'effect' in command &&
  Effect.isEffect(command.effect)

/**
 * The most Messages and Commands one post may run. The browser's loop runs
 * for the life of the page, so a Command that schedules itself again, a tick
 * or a poll, is ordinary there; on the server it would hold the request open
 * for ever.
 */
const MAX_STEPS = 100

/**
 * Foldkit's loop, once, on the server: `update` for each Message, then each
 * returned Command run under the config's `resources`, its Message folded
 * back through `update`, until no Command remains.
 */
const fold = <Model>(
  config: ResumableConfig<Model>,
  post: Context.Context<never>,
  model: Model,
  messages: ReadonlyArray<unknown>,
  commands: ReadonlyArray<unknown>,
): Effect.Effect<Model> =>
  Effect.gen(function* () {
    let current = model
    const pending = [...messages]
    const queue = [...commands]
    let steps = 0
    let last = ''
    while (pending.length > 0 || queue.length > 0) {
      if (++steps > MAX_STEPS) {
        return yield* Effect.die(
          new Error(
            `SSR.handle: the post did not settle within ${MAX_STEPS} Messages and Commands; the last Command run was "${last}". A Command that schedules itself again cannot run on the server`,
          ),
        )
      }
      if (pending.length > 0) {
        const next = config.update(current, pending.shift()) as {
          readonly model: Model
          readonly commands?: ReadonlyArray<unknown> | undefined
        }
        current = next.model
        queue.push(...(next.commands ?? []))
        continue
      }
      const command = queue.shift()
      if (!isRunnable(command)) {
        return yield* Effect.die(
          new Error(`SSR.handle: a Command has no Effect to run: ${JSON.stringify(command)}`),
        )
      }
      // A Command that fails would crash Foldkit's runtime; here it is a defect
      // the entry answers with 500, since the config declares its requirements.
      // The post's own services first, so one it shares with the config's is its own.
      const own = Effect.provide(command.effect, post)
      const provided: Effect.Effect<unknown, unknown, never> =
        config.resources === undefined
          ? (own as Effect.Effect<unknown, unknown, never>)
          : (Effect.provide(own, config.resources) as Effect.Effect<unknown, unknown, never>)
      last = command.name
      const result = yield* Effect.orDie(provided)
      // A Command fired and forgotten yields no Message, and folds nothing in.
      if (result !== undefined && result !== null) pending.push(result)
    }
    return current
  })

/** The Model `init` gives this request, as the server's render would start from. */
const startOf = <Model>(
  config: ResumableConfig<Model>,
  options: { readonly url?: string | undefined; readonly flags?: unknown },
): Effect.Effect<ReturnType<ResumableConfig<Model>['init']>, RenderError> =>
  Effect.gen(function* () {
    let started: ReturnType<ResumableConfig<Model>['init']> | undefined
    yield* renderToString(
      {
        ...config,
        init: (...args: ReadonlyArray<unknown>) => (started = config.init(...args)),
        // Only `init`'s answer is wanted. The application's view drawn here
        // would also fill its memoized drawings (`createLazy`) outside any
        // render the plan records, and the post's own render, from a Model
        // holding the same values, would reuse them without their markers.
        view: (_model: unknown, h: HtmlBuilder<unknown>) => ({ title: '', body: h.div([], []) }),
      } as never,
      { buildId: 'x', ...options } as never,
    )
    return started!
  })

/** Turns the Model `init` gave into the one a request starts from. */
export type Prepare<Model> = (model: Model, request: Request) => Effect.Effect<Model, unknown>

/**
 * The config a request starts from: `init`'s answer, its Model prepared. A
 * failed `prepare` is a defect, answered 500 and reported as a failed render.
 */
const preparedStart = <Model>(
  request: Request,
  config: ResumableConfig<Model>,
  options: { readonly url: string; readonly flags?: unknown },
  prepare: Prepare<Model> | undefined,
): Effect.Effect<{ readonly model: Model; readonly config: ResumableConfig<Model> }, RenderError> =>
  Effect.gen(function* () {
    const started = yield* startOf(config, options)
    const model =
      prepare === undefined ? started.model : yield* Effect.orDie(prepare(started.model, request))
    return {
      model,
      config: startingFrom(config, { ...started, model }) as ResumableConfig<Model>,
    }
  })

/**
 * Answers a form posted by a page rendered with `fallback: 'server'`: the
 * posted Message is decoded through the plan's Message Schema, with posted
 * fields of the same names as its own overriding them, and must be one the
 * Surfaces active for the request's Model may send. The server then rebuilds
 * the Model the browser had, `init`, `prepare` and then the plan's `boot` with every
 * Command it leads to, runs `update` with the Message and every Command that
 * follows, and renders the result as a fresh page.
 */
export const handle = <Model, Fields extends Schema.Struct.Fields, Message = any>(
  request: Request,
  config: ResumableConfig<Model, Message>,
  plan: ResumePlan<Model, Fields>,
  options: HandleOptions<Model>,
): Effect.Effect<RenderedPage, RenderError | ResumeUnsafe | FallbackRefused> =>
  Effect.map(handleServed(request, config, plan, options), served => served.page)

interface HandleOptions<Model> {
  readonly buildId: string
  readonly flags?: unknown
  readonly styles?: Head | undefined
  /** Carry the plan's `meta` in the root for `SSR.headed`, as `SSR.entry` serves a post's page. */
  readonly metaInRoot?: boolean | undefined
  /** The Model the post starts from, from `init`'s, as `SSR.entry`'s `prepare`. */
  readonly prepare?: Prepare<Model> | undefined
  /**
   * This post's own services, beside the config's `resources`: who is
   * asking, a client bound to them. Built once for the post; where both
   * provide a service, the post's is the one its Commands get.
   */
  readonly resources?: Layer.Layer<never, never, never> | undefined
}

const handleServed = <Model, Fields extends Schema.Struct.Fields>(
  request: Request,
  config: ResumableConfig<Model>,
  plan: ResumePlan<Model, Fields>,
  options: HandleOptions<Model>,
): Effect.Effect<Served<Model>, RenderError | ResumeUnsafe | FallbackRefused> =>
  Effect.flatMap(postedModel(request, config, plan, options), model =>
    renderMatching(
      startingFrom(config, { model }) as ResumableConfig<Model>,
      plan,
      {
        buildId: options.buildId,
        url: request.url,
        ...(options.styles === undefined ? {} : { styles: options.styles }),
        ...(options.metaInRoot === true ? { metaInRoot: true } : {}),
      },
      'full',
      Option.some(model),
    ),
  )

/** The Model a posted form reaches: its Message decoded and checked, then `update` and its Commands. */
const postedModel = <Model, Fields extends Schema.Struct.Fields>(
  request: Request,
  config: ResumableConfig<Model>,
  plan: ResumePlan<Model, Fields>,
  options: HandleOptions<Model>,
): Effect.Effect<Model, RenderError | FallbackRefused> =>
  // The post's resources live as long as the post.
  Effect.scoped(
    Effect.gen(function* () {
      if (plan.fallback !== 'server' || plan.Message === undefined) {
        return yield* refuseFallback('NoFallback', `plan "${plan.id}" has no server fallback`)
      }
      const form = yield* Effect.tryPromise({
        try: () => request.formData(),
        catch: () =>
          new FallbackRefused({ reason: 'Unreadable', message: 'the body is not a form' }),
      })
      const posted = form.get(FALLBACK_FIELD)
      if (typeof posted !== 'string') {
        return yield* refuseFallback('Missing', `the form carries no ${FALLBACK_FIELD} field`)
      }
      let raw: unknown
      try {
        raw = JSON.parse(posted)
      } catch {
        return yield* refuseFallback('Unreadable', `${FALLBACK_FIELD} is not JSON`)
      }
      const decode = Schema.decodeUnknownResult(plan.Message as Schema.Codec<unknown, unknown>)
      const invalid = (failure: { readonly message: string }) =>
        refuseFallback('Invalid', `the posted Message does not decode: ${failure.message}`)
      // The posted Message is decoded before anything reads it.
      const written = decode(raw)
      if (Result.isFailure(written)) return yield* invalid(written.failure)
      // A form inside a placement posts the parent's Message; the fields it
      // names sit `depth` wrappers down.
      const postedDepth = form.get(FALLBACK_DEPTH_FIELD) ?? '0'
      if (typeof postedDepth !== 'string' || !/^\d{1,2}$/.test(postedDepth)) {
        return yield* refuseFallback('Unreadable', `${FALLBACK_DEPTH_FIELD} is not a depth`)
      }
      const override = (value: unknown, down: number): unknown => {
        if (typeof value !== 'object' || value === null) return value
        const copy: Record<string, unknown> = { ...value }
        if (down > 0) {
          copy.message = override(copy.message, down - 1)
          return copy
        }
        form.forEach((field, name) => {
          if (name !== FALLBACK_FIELD && Object.hasOwn(copy, name) && typeof field === 'string') {
            copy[name] = field
          }
        })
        return copy
      }
      // The fields typed into the form, set into the Message and decoded again.
      const decoded = decode(override(raw, Number(postedDepth)))
      if (Result.isFailure(decoded)) return yield* invalid(decoded.failure)
      const message = decoded.success
      const started = yield* startOf(config, { url: request.url, ...options })
      const { prepare } = options
      const start =
        prepare === undefined ? started.model : yield* Effect.orDie(prepare(started.model, request))
      const allowed = allowedTags(plan, start)
      if (!allowed.has(tagOf(message))) {
        return yield* refuseFallback(
          'Unlisted',
          `the posted ${tagOf(message)} is not one an active Surface lists in its messages`,
        )
      }
      // As the browser got here: `init` on the server, then the plan's `boot`
      // at hydration, and only then the user's Message. `init`'s own Commands
      // never run in the browser, so they do not run here.
      const boot = (plan.boot?.(start) as ReadonlyArray<unknown> | undefined) ?? []
      const post =
        options.resources === undefined ? Context.empty() : yield* Layer.build(options.resources)
      const booted = yield* fold(config, post, start, [], boot)
      return yield* fold(config, post, booted, [message], [])
    }),
  )

// A namespace, not an object, so a page keeps only the members it reads (rule 29).
export * as SSR from './ssrMembers.js'

/**
 * Effect `Config` for SSR page caching (`SSR_BUILD_ID`, `SSR_CACHE_CHECK`).
 * Load via any `ConfigProvider` and pass to `cachedPages` / `renderPage`.
 */
export const ssrCacheConfig: Config.Config<{
  readonly buildId: string
  readonly check: boolean
}> = /*#__PURE__*/ (() =>
  Config.all({
    buildId: Config.String('SSR_BUILD_ID').pipe(Config.withDefault('dev')),
    check: Config.Boolean('SSR_CACHE_CHECK').pipe(Config.withDefault(false)),
  }))()

export type { RequestContext } from './requestContext.js'
export { keptDocuments } from './pageCache.js'

export {
  FOLDKIT_APP_ATTRIBUTE,
  META_ATTRIBUTE,
  RESUME_ATTRIBUTE,
  STATIC_ATTRIBUTE,
  Resume,
  ResumeRefused,
  BINDING_ATTRIBUTE,
  FALLBACK_FIELD,
  KEEP_ATTRIBUTE,
  SLOT_ATTRIBUTE,
  UNTIL_LIMIT_MS,
  metaMarkup,
  type DecodedBinding,
  type Loadable,
  type Meta,
  type PlanSurface,
  type ResumableBuilder,
  type ResumableConfig,
  type ResumePart,
  type ResumePlan,
  type Start,
  type UnnamedHandler,
  type BundleUnloaded,
  type CachedPageDiffers,
  type HandlerUnnamed,
  type HeadNotMoved,
  type PageContained,
  type PageFailed,
  type SsrDiagnostic,
  type StaticRegionMissing,
  Diagnostics,
  type Diagnostic,
  type ReportDiagnostic,
} from './client.js'
