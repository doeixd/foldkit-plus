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
  one: { q: Schema.String, page: Id },
  many: { tag: Schema.String },
})

const owner = Route.param(Schema.String)
const name = Route.param(Schema.String)
export const File = Route.make('File', {
  params: { owner, name },
  path: ['files', owner, name],
  one: {},
  many: {},
})

export const App = Route.routes([Home, User, Search, File])

/**
 * What an Operation can take is numbers, booleans and text, so a route value
 * is not an argument. The text piece of the printer is: percent-encoding one
 * segment, refused for a lone surrogate.
 */
export const escape = Operation.define({
  id: 'route.escape',
  version: 1,
  args: [Schema.String],
  returns: Schema.String,
})

export const js = Operation.implementations(
  'js',
  Operation.implement(escape, text => {
    const escaped = Route.escapeText(text)
    if (Result.isFailure(escaped)) throw escaped.failure
    return escaped.success
  }),
)
