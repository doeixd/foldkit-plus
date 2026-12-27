/**
 * The application: one Model, one Message union (`message.ts`), one
 * `update`. The search text is the Model's `query`, which `foldkit-mirror`
 * keeps in `?q=`; the label the reads use is `settledLabel`, which the
 * debounce moves once the text rests.
 */
import type { Path } from '@doeixd/metakit'
import * as UiDialog from '@foldkit/ui/dialog'
import * as UiListbox from '@foldkit/ui/listbox'
import { Array, Match, Option, Schema, String } from 'effect'
import * as Command from 'foldkit/command'
import { UrlRequest } from 'foldkit/navigation'
import { modifyFields } from 'foldkit/struct'
import type * as Update from 'foldkit/update'
import { Url, toString as urlToString } from 'foldkit/url'
import { Bundle } from 'foldkit-bundle'
import { cookieMirror, urlMirror } from 'foldkit-mirror'
import { ListboxView, Sheet, WindowList } from 'foldkit-mixins-ui'
import { Remote, RemoteData, RemotePolicy, entityKey, type RemoteClient } from 'foldkit-remote'
import { plan as resumePlan } from 'foldkit-ssr/client'
import { Projection, Surface } from 'foldkit-surface'
import { Declared } from 'foldkit-surface/declared'
import { domainsForeign, makeDomainsMachine, type DomainsMachine } from './machine.js'
import {
  Domain as DomainCase,
  type Domain as DomainValue,
  DomainLabel,
  queryToMaybeDomainLabel,
} from '../shared/domain'
import { Domain, Quote } from '../shared/entity'
import {
  DismissSearchKeyboard,
  FocusCartButton,
  FocusCartCloseButton,
  FocusFiltersButton,
  FocusSearchInput,
  FocusTldFilterButton,
  LoadExternal,
  NavigateInternal,
  RevealResultsListStart,
  ScrollPage,
  ScrollPageToTop,
} from './command.js'
import {
  AvailabilityFilter,
  Cart,
  SortOrder,
  TOP_RESULT_COUNT,
  TldFilter,
  isCompleteCatalogRequired,
} from './domain'
import { Message, Own, Search, SearchInput } from './message.js'
import { arrangedOf, namesOf } from './results.js'
import { initResultsList } from './resultsList.js'
import { AppRoute, routeOf } from './site.js'

export { Message }

/**
 * Whether the search box stands in the hero (`Landing`) or in the header
 * (`Search`). It turns to `Search` with the first search and stays there.
 */
export const SearchLayout = Schema.Literals(['Landing', 'Search'])
export type SearchLayout = typeof SearchLayout.Type

export const Model = Schema.Struct({
  ...Search.fields,
  route: AppRoute,
  /** What the search box holds, keystroke by keystroke. */
  query: Schema.String,
  /** The label the reads use: the query's, once it has rested. */
  settledLabel: Schema.OptionFromNullOr(DomainLabel),
  searchLayout: SearchLayout,
  /** The prices read so far, by name: Remote's store. */
  remote: Remote.Model,
  /** All Results' window over the page: which rows are drawn, and their heights. */
  resultsList: WindowList.Model,
  /**
   * The row of All Results a page opened at (`?from=`), which a page without
   * scripts pages through by links; 0 once the list follows the window.
   */
  from: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  tldFilter: TldFilter,
  availabilityFilter: AvailabilityFilter,
  sortOrder: SortOrder,
  /** The desktop's dropdowns: the TLD, with typeahead over the catalog, availability and sort. */
  tldListbox: UiListbox.Model,
  availabilityListbox: UiListbox.Model,
  sortListbox: UiListbox.Model,
  /** The phone's TLD sheet, searched by `tldSearchQuery`. */
  tldSheet: Sheet.Model,
  tldSearchQuery: Schema.String,
  /** The phone's one sheet for availability and sort, as upstream's "Filters and sort". */
  filtersSheet: Sheet.Model,
  /** The domains added, in the order added: the page's, sent nowhere and forgotten on a reload. */
  cart: Cart.Cart,
  /** The cart, a sheet at the window's right edge. */
  cartSheet: Sheet.Model,
})
export type Model = typeof Model.Type

type Return = Update.Return<Model, Message, RemoteClient>

/** A keystroke for the debounce, which settles it 150 ms after the last one. */
const typed = (model: Model, value: string): Return =>
  update(model, Message.GotSearchMessage({ message: SearchInput.Message.Changed({ value }) }))

const layoutFor = (model: Model, query: string): SearchLayout =>
  String.isNonEmpty(query) ? 'Search' : model.searchLayout

/**
 * An emptied search takes its filters with it. The landing page shows none,
 * so the address is `/` again and the next search starts unfiltered.
 */
const unfiltered = (model: Model): Model =>
  modifyFields(model, {
    tldFilter: () => 'All' as const,
    availabilityFilter: () => 'All' as const,
    sortOrder: () => 'Relevance' as const,
    from: () => 0,
  })

/** The search box emptied: nothing is read, now, not after the debounce, and the page is back at its top. */
const cleared = (model: Model): Return => {
  const next = typed(
    modifyFields(unfiltered(model), { query: () => '', settledLabel: () => Option.none() }),
    '',
  )
  return { model: next.model, commands: [...(next.commands ?? []), ScrollPageToTop()] }
}

/** A dropdown's row: the value it chooses, what it shows, and what typeahead matches. */
export interface DropdownOption {
  readonly value: string
  readonly label: string
  readonly searchText: string
}

/** The desktop's dropdowns: upstream's Listbox `update`, drawn by `foldkit-mixins-ui`. */
export const Dropdown = ListboxView.create<DropdownOption, string>()

const isTld = Schema.is(TldFilter)
const isAvailability = Schema.is(AvailabilityFilter)
const isSort = Schema.is(SortOrder)

/** Where a dropdown or a sheet lives in the Model, and the page's Message that carries its own. */
interface Part<Value, PartMessage> {
  readonly get: (model: Model) => Value
  readonly put: (model: Model, value: Value) => Model
  readonly wrap: (message: PartMessage) => Message
}

/**
 * A dropdown's step: its Model put back, its Commands under the page's
 * Message, and a value it chose set with `choose`. A Listbox hands back a
 * string, so `choose` keeps only one of its options.
 */
const dropdownStep = (
  model: Model,
  message: UiListbox.Message,
  part: Part<UiListbox.Model, UiListbox.Message>,
  choose: (model: Model, value: string) => Model,
): Return => {
  const next = Dropdown.update(part.get(model), message)
  const stepped = next.model === part.get(model) ? model : part.put(model, next.model)
  return {
    model: next.outMessage === undefined ? stepped : choose(stepped, next.outMessage.value),
    commands: Command.mapMessages(next.commands ?? [], part.wrap),
  }
}

const tldDropdown: Part<UiListbox.Model, UiListbox.Message> = {
  get: model => model.tldListbox,
  put: (model, listbox) => modifyFields(model, { tldListbox: () => listbox }),
  wrap: message => Message.GotTldListboxMessage({ message }),
}
const availabilityDropdown: Part<UiListbox.Model, UiListbox.Message> = {
  get: model => model.availabilityListbox,
  put: (model, listbox) => modifyFields(model, { availabilityListbox: () => listbox }),
  wrap: message => Message.GotAvailabilityListboxMessage({ message }),
}
const sortDropdown: Part<UiListbox.Model, UiListbox.Message> = {
  get: model => model.sortListbox,
  put: (model, listbox) => modifyFields(model, { sortListbox: () => listbox }),
  wrap: message => Message.GotSortListboxMessage({ message }),
}

const chooseTld = (model: Model, value: string): Model =>
  isTld(value) ? modifyFields(model, { tldFilter: () => value }) : model
const chooseAvailability = (model: Model, value: string): Model =>
  isAvailability(value) ? modifyFields(model, { availabilityFilter: () => value }) : model
const chooseSort = (model: Model, value: string): Model =>
  isSort(value) ? modifyFields(model, { sortOrder: () => value }) : model

/** A sheet's step, its Commands under the page's Message. */
const sheetStep = (
  model: Model,
  next: Sheet.Return,
  part: Part<Sheet.Model, Sheet.Message>,
): Return => ({
  model: next.model === part.get(model) ? model : part.put(model, next.model),
  commands: Command.mapMessages(next.commands ?? [], part.wrap),
})

const isSheetDialogMessage = Schema.is(Sheet.Message.GotDialog)
const isCompletedCloseDialog = Schema.is(UiDialog.Message.CompletedCloseDialog)

/**
 * A sheet's own Message, and focus back on the button that opened it once
 * the dialog has really closed, as upstream's sheets do. The Dialog says
 * `Closed` when the close is asked for, before the browser closes it; a
 * browser where a press does not focus a button (Safari) then puts focus on
 * the page's body as it closes, after a focus moved on `Closed`.
 */
const sheetMessageStep = (
  model: Model,
  message: Sheet.Message,
  part: Part<Sheet.Model, Sheet.Message>,
  focusBack: () => Command.Command<Message>,
): Return => {
  const next = sheetStep(model, Sheet.update(part.get(model), message), part)
  const closed = isSheetDialogMessage(message) && isCompletedCloseDialog(message.message)
  return closed ? { ...next, commands: [...(next.commands ?? []), focusBack()] } : next
}

const cartSheet: Part<Sheet.Model, Sheet.Message> = {
  get: model => model.cartSheet,
  put: (model, sheet) => modifyFields(model, { cartSheet: () => sheet }),
  wrap: message => Message.GotCartSheetMessage({ message }),
}
const tldSheet: Part<Sheet.Model, Sheet.Message> = {
  get: model => model.tldSheet,
  put: (model, sheet) => modifyFields(model, { tldSheet: () => sheet }),
  wrap: message => Message.GotTldSheetMessage({ message }),
}
const filtersSheet: Part<Sheet.Model, Sheet.Message> = {
  get: model => model.filtersSheet,
  put: (model, sheet) => modifyFields(model, { filtersSheet: () => sheet }),
  wrap: message => Message.GotFiltersSheetMessage({ message }),
}

const cartSheetStep = (model: Model, next: Sheet.Return): Return =>
  sheetStep(model, next, cartSheet)
const tldSheetStep = (model: Model, next: Sheet.Return): Return => sheetStep(model, next, tldSheet)
const filtersSheetStep = (model: Model, next: Sheet.Return): Return =>
  sheetStep(model, next, filtersSheet)

const withoutDomain = (name: string) => (cart: Cart.Cart) =>
  Array.filter(cart, domain => domain.name !== name)

/** The page's own Messages; the debounce's and Remote's are their placements'. */
const own = (model: Model, message: Own): Return =>
  Own.match(message, {
    // Only what failed is asked for again; what was read stays on the page.
    ClickedRetrySearch: () => ({
      model: Data.refresh(model, actives, { failed: true }),
      commands: [FocusSearchInput()],
    }),
    UpdatedSearch: ({ value }) =>
      typed(
        modifyFields(String.isEmpty(value) ? unfiltered(model) : model, {
          query: () => value,
          searchLayout: () => layoutFor(model, value),
        }),
        value,
      ),
    // Enter reads what is typed at once, without waiting for the debounce.
    SubmittedSearch: () => ({
      model: modifyFields(model, { settledLabel: () => queryToMaybeDomainLabel(model.query) }),
      commands: [DismissSearchKeyboard()],
    }),
    PressedEscape: () => cleared(model),
    ClickedClearSearch: () => {
      const next = cleared(model)
      return { model: next.model, commands: [...(next.commands ?? []), FocusSearchInput()] }
    },
    ClickedLink: ({ request }) => ({
      model,
      commands: [
        UrlRequest.match(request, {
          Internal: ({ url }) => NavigateInternal({ url: urlToString(url) }),
          External: ({ href }) => LoadExternal({ href }),
        }),
      ],
    }),
    // The mirror has read `?q=` into `query` before this. The search box's
    // own writes come back here too, with `query` what was typed, which the
    // debounce already holds: nothing to do. A query the debounce has not
    // seen came from the address (back, forward, a link), and goes through
    // it like a keystroke, as upstream's search waits its 150 ms.
    ChangedUrl: ({ url }) => {
      const route = routeOf(url)
      const routed =
        route._tag === model.route._tag ? model : modifyFields(model, { route: () => route })
      if (model.search.latest === model.query) return { model: routed }
      return String.isEmpty(routed.query)
        ? cleared(routed)
        : typed(
            modifyFields(routed, { searchLayout: () => layoutFor(routed, routed.query) }),
            routed.query,
          )
    },
    GotTldListboxMessage: ({ message }) => dropdownStep(model, message, tldDropdown, chooseTld),
    GotAvailabilityListboxMessage: ({ message }) =>
      dropdownStep(model, message, availabilityDropdown, chooseAvailability),
    GotSortListboxMessage: ({ message }) => dropdownStep(model, message, sortDropdown, chooseSort),
    GotFiltersSheetMessage: ({ message }) =>
      sheetMessageStep(model, message, filtersSheet, FocusFiltersButton),
    ClickedFilters: () => filtersSheetStep(model, Sheet.open(model.filtersSheet)),
    // A choice in the phone's sheet applies and closes it, as upstream's.
    ClickedMobileAvailabilityOption: ({ value }) =>
      filtersSheetStep(
        modifyFields(model, { availabilityFilter: () => value }),
        Sheet.close(model.filtersSheet),
      ),
    ClickedMobileSortOption: ({ value }) =>
      filtersSheetStep(
        modifyFields(model, { sortOrder: () => value }),
        Sheet.close(model.filtersSheet),
      ),
    GotTldSheetMessage: ({ message }) =>
      sheetMessageStep(model, message, tldSheet, FocusTldFilterButton),
    ClickedTldFilter: () =>
      tldSheetStep(modifyFields(model, { tldSearchQuery: () => '' }), Sheet.open(model.tldSheet)),
    UpdatedTldSearch: ({ value }) => ({
      model: modifyFields(model, { tldSearchQuery: () => value }),
    }),
    ClickedMobileTldOption: ({ value }) =>
      tldSheetStep(modifyFields(model, { tldFilter: () => value }), Sheet.close(model.tldSheet)),
    // Only a name read as available is added, at the price read: what a
    // form posted without scripts names is checked here, as a click is.
    ClickedAddDomain: ({ name }) =>
      Option.match(
        Array.findFirst(shown(Data.get(Quote, name).read(model)), DomainCase.guards.Available),
        {
          onNone: () => ({ model }),
          onSome: domain =>
            Array.some(model.cart, held => held.name === domain.name)
              ? { model }
              : { model: modifyFields(model, { cart: cart => Array.append(cart, domain) }) },
        },
      ),
    ClickedRemoveDomain: ({ name }) => ({
      model: modifyFields(model, { cart: withoutDomain(name) }),
    }),
    ClickedRemoveCartDomain: ({ name }) => ({
      model: modifyFields(model, { cart: withoutDomain(name) }),
      commands: [FocusCartCloseButton()],
    }),
    ClickedCart: () => cartSheetStep(model, Sheet.open(model.cartSheet)),
    GotCartSheetMessage: ({ message }) =>
      sheetMessageStep(model, message, cartSheet, FocusCartButton),
    CompletedFocusCartButton: () => ({ model }),
    CompletedFocusCartCloseButton: () => ({ model }),
    CompletedFocusFiltersButton: () => ({ model }),
    CompletedFocusTldFilterButton: () => ({ model }),
    // The list is live and follows the window, so the row the page opened
    // at no longer says where it is, and leaves the address.
    GotResultsListMessage: ({ message }) => {
      const next = WindowList.update(model.resultsList, message).model
      return {
        model:
          next === model.resultsList && model.from === 0
            ? model
            : modifyFields(model, { resultsList: () => next, from: () => 0 }),
      }
    },
    FocusedResultsList: () => ({ model, commands: [RevealResultsListStart()] }),
    CompletedRevealResultsListStart: () => ({ model }),
    PressedResultsListScrollKey: ({ key }) => ({ model, commands: [ScrollPage({ key })] }),
    CompletedScrollPage: () => ({ model }),
    CompletedNavigateInternal: () => ({ model }),
    CompletedLoadExternal: () => ({ model }),
    CompletedFocusSearchInput: () => ({ model }),
    CompletedDismissSearchKeyboard: () => ({ model }),
    CompletedScrollPageToTop: () => ({ model }),
    // Their focus moves with the press itself (`focusSelector`), as upstream's.
    ClickedDomainsHome: () => ({ model }),
    ClickedSkipToMain: () => ({ model }),
  })

/** Every result shown in relevance order, and the controls that change it closed. */
const filtersInitial = () => ({
  tldFilter: 'All' as const,
  availabilityFilter: 'All' as const,
  sortOrder: 'Relevance' as const,
  tldListbox: UiListbox.init({ id: 'tld-filter' }),
  availabilityListbox: UiListbox.init({ id: 'availability-filter' }),
  sortListbox: UiListbox.init({ id: 'sort-order' }),
  tldSheet: Sheet.init({ id: 'tld-sheet', side: 'bottom' }),
  tldSearchQuery: '',
  filtersSheet: Sheet.init({ id: 'filters-sheet', side: 'bottom' }),
  cart: [],
  cartSheet: Sheet.init({ id: 'domains-cart', side: 'right' }),
})

/** How long the search text rests before it is read. */
const SETTLE_MS = 150

/**
 * The empty search page, built before the assembly below: the mirror reads
 * its defaults from it, and the debounce's slice is its own `init`'s.
 */
const empty: Model = {
  search: SearchInput.init({ delayMs: SETTLE_MS }).model,
  remote: Remote.initial,
  resultsList: initResultsList(),
  ...filtersInitial(),
  route: AppRoute.Search(),
  query: '',
  settledLabel: Option.none(),
  searchLayout: 'Landing',
  from: 0,
}

export const App = Surface.application({ Model, Message })

/**
 * The search in the address: `?q=` the text, `?tld=`, `?availability=` and
 * `?sort=` the filters, `?from=` the row a page opened at. Each is replaced,
 * so typing and choosing make no history. A page without scripts sends the
 * same keys from its search form and its paging links, and the server reads
 * them here.
 */
export const SearchInUrl = urlMirror(App, {
  name: 'search',
  fields: [
    App.model.query,
    App.model.tldFilter,
    App.model.availabilityFilter,
    App.model.sortOrder,
    App.model.from,
  ],
  keys: {
    query: { key: 'q', history: 'replace' },
    tldFilter: { key: 'tld', history: 'replace' },
    availabilityFilter: { key: 'availability', history: 'replace' },
    sortOrder: { key: 'sort', history: 'replace' },
    from: { history: 'replace' },
  },
  // Written with each keystroke, as upstream's Command writes it, so a reload
  // right after typing opens what was typed; a replace makes no history to
  // rate-limit.
  throttle: 0,
  initial: empty,
})

/**
 * The cart in the `cart` cookie: the server reads it for every page
 * (`server/cart.ts`) and sets it in its answer to a cart form posted without
 * scripts, and the scripted page writes it as the cart changes, so a reload
 * shows the cart either way. It keeps the names alone, which the server
 * prices again (`Cart.CartCookie`).
 */
export const CartInCookie = cookieMirror(App, {
  name: 'cart',
  fields: [App.model.cart],
  keys: { cart: { codec: Cart.CartCookie } },
  initial: empty,
})

/** The prices, a server's facts read by name and kept in the Model. */
export const Data = Remote.makeDomain({
  model: App.model.remote,
  entities: [Domain],
  // Nothing here writes, so nothing is predicted; `Trace.run` refuses a domain without it (#368).
  verifyPredictions: import.meta.env.DEV === true,
})

/** A read of each of `names`, keyed by the name. */
const readsOf = (names: ReadonlyArray<string>) =>
  Object.fromEntries(Array.map(names, name => [name, Data.get(Quote, name)]))

/** What a read shows: its value, or the last one before it failed. */
const shown = (data: RemoteData<DomainValue>): ReadonlyArray<DomainValue> =>
  RemoteData.match(data, {
    Initial: () => [],
    Loading: () => [],
    Ready: value => [value],
    Refreshing: value => [value],
    Failed: (_error, previous) => Option.toArray(previous),
    NotFound: () => [],
  })

/**
 * The answers by label, kept per Remote store. A label has hundreds of names
 * and each read walks the store, while a render asks for the same label's
 * answers several times (the count, the arrangement, the reads the page
 * makes). A read depends on the Model's `remote` alone, so a store that is
 * the same object gives the same answers; a new store starts a new table.
 */
const answeredKept = new WeakMap<Model['remote'], Map<string, ReadonlyArray<DomainValue>>>()

/** Every name of `label` read so far, in upstream's order: what is checked. */
export const answeredOf = (model: Model, label: string): ReadonlyArray<DomainValue> => {
  const labels = answeredKept.get(model.remote) ?? new Map()
  answeredKept.set(model.remote, labels)
  const kept = labels.get(label)
  if (kept !== undefined) return kept
  // A name shows a value only from a row in the store, and a label has hundreds
  // of names where a search has asked for a few dozen: a name with no row
  // is skipped without the full read, which was most of a new search's CPU.
  const { entities } = model.remote
  const answered = Array.flatMap(namesOf(label), name =>
    Object.hasOwn(entities, entityKey(Domain.name, name))
      ? shown(Data.get(Quote, name).read(model))
      : [],
  )
  labels.set(label, answered)
  return answered
}

/** All Results for `label`, as the Model's filters and sort arrange it. */
export const arrangementOf = (model: Model, label: string) =>
  arrangedOf(label, model, answeredOf(model, label))

/** The four Top Results: read first, as upstream's first request. */
export const TopResults = App.surface('TopResults', {
  params: { label: Schema.String },
  model: ({ params }) => readsOf(Array.take(namesOf(params.label), TOP_RESULT_COUNT)),
})

/** The rows of All Results in view of the window, and two more at each end. */
export const VisibleResults = App.surface('VisibleResults', {
  params: { names: Schema.Array(Schema.String) },
  model: ({ params }) => readsOf(params.names),
})

/**
 * Every name of the label, read while the Available filter or a price sort
 * is chosen: neither can be shown in order before every price is known.
 */
export const WholeCatalog = App.surface('WholeCatalog', {
  params: { label: Schema.String },
  model: ({ params }) => readsOf(namesOf(params.label)),
})

const needsWholeCatalog = (model: Model): boolean =>
  isCompleteCatalogRequired(model.availabilityFilter, model.sortOrder)

/** The names in the rows the list draws, for the label the reads use. */
export const visibleNames = (model: Model, label: string): ReadonlyArray<string> => {
  const { groups, keys } = arrangementOf(model, label)
  const { start, end } = WindowList.windowOf(model.resultsList, keys)
  return Array.flatMap(groups.slice(start, end), group => group.listings.map(({ name }) => name))
}

/** The names the page reads now, of the settled label: the Top Results, the rows in view, and every name when the filters need them all. */
export const readNames = (model: Model): ReadonlyArray<string> =>
  Option.match(model.settledLabel, {
    onNone: () => [],
    onSome: label =>
      needsWholeCatalog(model)
        ? namesOf(label)
        : Array.dedupe([
            ...Array.take(namesOf(label), TOP_RESULT_COUNT),
            ...visibleNames(model, label),
          ]),
  })

/** The TLD list draws no prices: only the search page reads them. */
const onSearch = (model: Model): boolean => model.route._tag === 'Search'

/** Every read the page makes, each while the settled label is a name. */
export const actives = {
  top: Surface.at(TopResults, (model: Model) =>
    Option.filter(
      Option.map(model.settledLabel, label => ({ label })),
      () => onSearch(model),
    ),
  ),
  visible: Surface.at(VisibleResults, (model: Model) =>
    Option.filter(
      Option.map(model.settledLabel, label => ({ names: visibleNames(model, label) })),
      () => onSearch(model),
    ),
  ),
  whole: Surface.at(WholeCatalog, (model: Model) =>
    Option.filter(
      Option.map(model.settledLabel, label => ({ label })),
      () => needsWholeCatalog(model) && onSearch(model),
    ),
  ),
}

/**
 * A name read within the minute is drawn from the store and asks nothing,
 * as upstream's one-minute cache: backspacing to an earlier search shows it
 * at once. Read after that, it shows while it is read again.
 */
export const freshness = RemotePolicy.staleWhileRevalidate({ maxAge: 60_000 })

const Page = Bundle.parent({ Model, Message }).withServices<RemoteClient>()

const Settled = Page.at(Search, {
  args: { delayMs: SETTLE_MS },
  // The debounce drops the timer of a text typed over, so what rests is the box's.
  onOut:
    ({ value }) =>
    (model: Model): Return => {
      const label = queryToMaybeDomainLabel(value)
      // Rows of another label are never drawn again: their heights go with
      // them. The new label's stay: its rows were drawn, and measured, as it
      // was typed, and a row is measured again only when it resizes (#381).
      return {
        model: modifyFields(model, {
          settledLabel: () => label,
          resultsList: list =>
            WindowList.keep(list, Option.match(label, { onNone: () => [], onSome: namesOf })),
        }),
      }
    },
})

export const domainsMachine: DomainsMachine = makeDomainsMachine(Model, (model, name) =>
  Array.findFirst(shown(Data.get(Quote, name).read(model)), DomainCase.guards.Available),
)

/** The sheet a declared step emits, as the Model holds it: a term gives an `Option` as its value or null (#985). */
const heldSheet = (read: Path.Read<Sheet.Model>): Sheet.Model => ({
  ...read,
  drag: Option.fromNullOr(read.drag),
  dialog: {
    ...read.dialog,
    maybeFocusSelector: Option.fromNullOr(read.dialog.maybeFocusSelector),
  },
})

/** The address a declared step emits, as `foldkit/url` holds it (#985). */
const heldUrl = (read: Path.Read<Url>): Url => ({
  ...read,
  port: Option.fromNullOr(read.port),
  search: Option.fromNullOr(read.search),
  hash: Option.fromNullOr(read.hash),
})

const declared = Declared.of(App, domainsMachine, {
  foreign: domainsForeign,
  commands: {
    RevealResultsListStart: () => [RevealResultsListStart()],
    ScrollPage: ({ key }) => [ScrollPage({ key })],
    FollowLink: ({ request }) => [
      Match.valueTags(request, {
        Internal: ({ url }) => NavigateInternal({ url: urlToString(heldUrl(url)) }),
        External: ({ href }) => LoadExternal({ href }),
      }),
    ],
    FocusCartCloseButton: () => [FocusCartCloseButton()],
    DismissSearchKeyboard: () => [DismissSearchKeyboard()],
    OpenFiltersSheet: ({ sheet }) =>
      Command.mapMessages(Sheet.open(heldSheet(sheet)).commands ?? [], filtersSheet.wrap),
    CloseFiltersSheet: ({ sheet }) =>
      Command.mapMessages(Sheet.close(heldSheet(sheet)).commands ?? [], filtersSheet.wrap),
    OpenTldSheet: ({ sheet }) =>
      Command.mapMessages(Sheet.open(heldSheet(sheet)).commands ?? [], tldSheet.wrap),
    CloseTldSheet: ({ sheet }) =>
      Command.mapMessages(Sheet.close(heldSheet(sheet)).commands ?? [], tldSheet.wrap),
    OpenCartSheet: ({ sheet }) =>
      Command.mapMessages(Sheet.open(heldSheet(sheet)).commands ?? [], cartSheet.wrap),
    FiltersSheetStep: ({ sheet, message }) => {
      const cmds = Command.mapMessages(
        Sheet.update(heldSheet(sheet), message).commands ?? [],
        filtersSheet.wrap,
      )
      const closed = isSheetDialogMessage(message) && isCompletedCloseDialog(message.message)
      return closed ? [...cmds, FocusFiltersButton()] : cmds
    },
    TldSheetStep: ({ sheet, message }) => {
      const cmds = Command.mapMessages(
        Sheet.update(heldSheet(sheet), message).commands ?? [],
        tldSheet.wrap,
      )
      const closed = isSheetDialogMessage(message) && isCompletedCloseDialog(message.message)
      return closed ? [...cmds, FocusTldFilterButton()] : cmds
    },
    CartSheetStep: ({ sheet, message }) => {
      const cmds = Command.mapMessages(
        Sheet.update(heldSheet(sheet), message).commands ?? [],
        cartSheet.wrap,
      )
      const closed = isSheetDialogMessage(message) && isCompletedCloseDialog(message.message)
      return closed ? [...cmds, FocusCartButton()] : cmds
    },
  },
  fallback: (model, message) => own(model, message as Own),
})

const placements = Page.assemble(
  SearchInUrl.wiring('ChangedUrl'),
  CartInCookie.wiring(),
  Settled,
  Data.wiring(actives, { policy: freshness, grace: '1 minute' }),
)

export const update = placements.update((model, message) => declared.step(model, message))

/**
 * The page at `route` for the search the address names, read at once: the
 * server's first render. A page opened at a row of All Results draws its
 * list from there.
 */
const start = (route: AppRoute, search: Model): Return =>
  placements.initial({
    ...filtersInitial(),
    cart: [],
    route,
    query: search.query,
    tldFilter: search.tldFilter,
    availabilityFilter: search.availabilityFilter,
    sortOrder: search.sortOrder,
    from: search.from,
    settledLabel: queryToMaybeDomainLabel(search.query),
    searchLayout: String.isNonEmpty(search.query) ? 'Search' : 'Landing',
    remote: Remote.initial,
    resultsList: initResultsList(search.from),
  })

/**
 * The page at `url`, as the server renders it before it reads the prices
 * and the cart's cookie (`server/entry.ts`); the browser resumes from it.
 */
export const init = (url: Url): Return => {
  const search = SearchInUrl.reduce(empty, url)
  // A form posted without scripts names its filters with an empty `q` too.
  return start(routeOf(url), String.isEmpty(search.query) ? unfiltered(search) : search)
}

export const subscriptions = placements.subscriptions()

/** The search box: what it shows, and the Messages typing into it and Enter send. */
export const SearchBox = App.surface('SearchBox', {
  model: ({ model }) => ({ query: model.query }),
  messages: [Message.UpdatedSearch, Message.SubmittedSearch],
})

/**
 * The cart's controls: the Messages a form posts when no script runs, which
 * `SSR.handle` answers by running `update` on the server.
 */
export const CartControls = App.surface('CartControls', {
  model: ({ model }) => ({ cart: model.cart }),
  messages: [Message.ClickedAddDomain, Message.ClickedRemoveDomain],
})

/**
 * Whether this build's page loads `foldkit-ssr/loader` (`vite.config.ts`, with
 * `DOMAINS_PLUS_LOADER=1`). Read with `?.`: a module tsx runs has no
 * `import.meta.env`.
 */
const loaderBuild =
  import.meta.env?.DOMAINS_PLUS_LOADER === '1' || import.meta.env?.DOMAINS_PLUS_BINDER === '1'

/**
 * What crosses from the server's render to the browser, which starts from it
 * instead of running `init`. The debounce starts empty in the browser. The
 * server reads every price the page shows before it renders
 * (`server/entry.ts`), and Remote's part sends what the reading Surfaces
 * read, so the page is whole without a script and the browser asks for none
 * of it again. The search mirror is read again in the browser, so the envelope
 * does not carry it; the cart's cookie holds names only, which the server
 * prices, so the cart crosses.
 */
export const plan = resumePlan(
  { owner: App.owner, Message, initial: empty },
  {
    id: 'domains',
    state: Projection.pick(
      App.model.route,
      App.model.settledLabel,
      App.model.searchLayout,
      // What the reading Surfaces follow, so the browser reads what the server read.
      App.model.resultsList,
      // The cart's cookie holds names only, which the server prices again: the
      // browser cannot rebuild it, so it crosses.
      App.model.cart,
    ),
    restored: [
      App.model.query,
      App.model.tldFilter,
      App.model.availabilityFilter,
      App.model.sortOrder,
      App.model.from,
    ],
    restore: model => SearchInUrl.reduce(model, window.location.href),
    local: [App.model.search],
    surfaces: [
      Surface.at(SearchBox, undefined),
      Surface.at(CartControls, undefined),
      actives.top,
      actives.visible,
      actives.whole,
    ],
    parts: [Remote.resume(Data)],
    // A cart form posts its Message to the page when no script runs.
    fallback: 'server',
    // Under the loader the runtime starts when the browser is idle or a
    // person is about to press. The mirrors may start then: the page arrives
    // at the address and cookie its Model shows, and before the runtime runs
    // the browser alone navigates or posts.
    ...(loaderBuild
      ? { start: 'idle' as const, deferrable: ['search.mirror', 'cart.mirror'] }
      : {}),
  },
)

/** Foldkit's link and address handlers. */
export const routing = {
  onUrlRequest: (request: UrlRequest) => Message.ClickedLink({ request }),
  onUrlChange: (url: Url) => Message.ChangedUrl({ url }),
}
