import { Result, Schema } from 'effect'
import * as Operation from '@doeixd/metakit/operation'
import * as Route from './index.js'

/** A positive integer written in decimal. */
export const Id = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0))
export const Tab = Schema.Literals(['posts', 'likes'])

export const Home = Route.make('Home', { params: {}, path: [], one: {}, many: {} })

const userId = Route.param(Id)
export const User = Route.make('User', {
  params: { id: userId },
  path: ['users', userId],
  one: { tab: Tab },
  many: {},
})

export const Search = Route.make('Search', {
  params: {},
  path: ['search'],
  one: { q: Route.UrlText, page: Id },
  many: { tag: Route.UrlText },
})

const owner = Route.param(Route.SegmentText)
const name = Route.param(Route.SegmentText)
export const File = Route.make('File', {
  params: { owner, name },
  path: ['files', owner, name],
  one: {},
  many: {},
})

export const App = Route.routes([Home, User, Search, File])

/** Percent-encoding one URL segment, refused for a lone surrogate. */
export const escape = Operation.define({
  id: 'route.escape',
  version: 1,
  args: [Schema.String],
  returns: Schema.String,
})

/** Print a route value as its canonical URL. */
export const print = Operation.define({
  id: 'route.print',
  version: 1,
  args: [App.valueSchema],
  returns: Schema.String,
})

/** Parse a URL back into a route value, undoing `print` on every value a URL can carry. */
export const parse = Operation.define({
  id: 'route.parse',
  version: 1,
  args: [Schema.String],
  returns: App.valueSchema,
  claims: { retraction: { of: print } },
})

export const js = Operation.implementations(
  'js',
  Operation.implement(escape, text => {
    const escaped = Route.escapeText(text)
    if (Result.isFailure(escaped)) throw escaped.failure
    return escaped.success
  }),
  Operation.implement(print, value => {
    const printed = App.print(value)
    if (Result.isFailure(printed)) throw printed.failure
    return printed.success
  }),
  Operation.implement(parse, url => {
    const found = App.parse(url)
    if (Result.isFailure(found)) throw found.failure
    return found.success
  }),
)
