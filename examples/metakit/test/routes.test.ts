/**
 * The typed route language (W5 step 2): a union of routes with Schemas for
 * path parameters and search, one parser and one printer, held to agree by
 * two laws over generated values and URLs.
 *
 * - `parse(print(r))` is `r` for every route value the Schemas admit and the
 *   printer accepts. The printer refuses the values whose parameter text is
 *   empty, "." or ".." (no URL carries it as a segment) or holds a lone
 *   surrogate (it has no percent-encoding), and no others.
 * - `print(parse(u))` is the URL's canonical form for every URL the parser
 *   accepts, and the canonical form is a fixed point of both.
 */
import { Expr, Path, Str } from '@doeixd/metakit'
import * as Operation from '@doeixd/metakit/operation'
import * as Conformance from '@doeixd/metakit/conformance'
import * as Syntax from '@doeixd/metakit/syntax'
import { generator } from '@doeixd/metakit/temporal'
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import * as Route from '../src/routes/index.js'
import { App, File, Home, Search, User, escape, js } from '../src/routes/app.js'

type Value = typeof App.schema.Type

const url = (value: Value) => {
  const printed = App.print(value)
  if (Result.isFailure(printed)) throw printed.failure
  return printed.success
}
const parsed = (text: string) => {
  const found = App.parse(text)
  if (Result.isFailure(found)) throw found.failure
  return found.success
}

describe('the printer and the parser, by hand', () => {
  const table: ReadonlyArray<readonly [Value, string]> = [
    [Home.schema.make({}), '/'],
    [User.schema.make({ id: 7, tab: Option.none() }), '/users/7'],
    [User.schema.make({ id: 7, tab: Option.some('likes') }), '/users/7?tab=likes'],
    [
      Search.schema.make({
        q: Option.some('a b&c=d'),
        page: Option.some(2),
        tag: ['x', 'y z', 'x'],
      }),
      '/search?q=a%20b%26c%3Dd&page=2&tag=x&tag=y%20z&tag=x',
    ],
    [
      File.schema.make({ owner: 'a/b', name: '日本 ü' }),
      '/files/a%2Fb/%E6%97%A5%E6%9C%AC%20%C3%BC',
    ],
    [File.schema.make({ owner: '...', name: '%41' }), '/files/.../%2541'],
  ]

  it.each(table)('prints %j as %s and reads it back', (value, text) => {
    expect(url(value)).toBe(text)
    expect(parsed(text)).toEqual(value)
  })

  // Each row: what is written, what it canonically is.
  const canonical: ReadonlyArray<readonly [string, string]> = [
    ['/users/7/', '/users/7'],
    ['/users/7#top', '/users/7'],
    ['/users/7?tab=posts#top', '/users/7?tab=posts'],
    ['/users/7?junk=1&tab=posts&other', '/users/7?tab=posts'],
    ['/users/7?&&tab=posts&&', '/users/7?tab=posts'],
    ['/search?tag=b&page=3&tag=a&q=x+y', '/search?q=x%20y&page=3&tag=b&tag=a'],
    ['/search?q', '/search?q='],
    ['/search?q=%7e', '/search?q=~'],
    ['/files/%e6%97%a5/n', '/files/%E6%97%A5/n'],
    ['/files/a+b/c', '/files/a%2Bb/c'],
    ['/files/a%2Bb/c', '/files/a%2Bb/c'],
    ['/', '/'],
    ['/?', '/'],
  ]

  it.each(canonical)('reads %s as the canonical %s', (written, expected) => {
    expect(url(parsed(written))).toBe(expected)
  })

  it('keeps a repeated key in order and does not merge scalars', () => {
    expect(parsed('/search?tag=b&tag=a&tag=b')).toEqual(
      Search.schema.make({ q: Option.none(), page: Option.none(), tag: ['b', 'a', 'b'] }),
    )
    const refused = App.parse('/users/7?tab=posts&tab=likes')
    expect(Result.isFailure(refused) && refused.failure.reasons).toEqual([
      'User: "tab" is given more than once',
    ])
  })
})

describe('what the parser refuses, and why', () => {
  const reasons = (text: string) => {
    const found = App.parse(text)
    if (Result.isSuccess(found)) throw new Error(`${text} parsed`)
    return found.failure.reasons
  }

  it.each([
    ['users/7', ['a URL starts with "/"']],
    ['/users//7', ['a path has no empty segment']],
    ['//', ['a path has no empty segment']],
    ['/files/a/..', ['a path has no dot segment']],
    ['/files/%2e%2E/b', ['a path has no dot segment']],
    ['/files/./b', ['a path has no dot segment']],
    ['/users/%zz', ['"%zz" is not a valid percent-encoding']],
    ['/users/%E0%A4', ['"%E0%A4" is not a valid percent-encoding']],
    ['/nowhere', ['no route has this shape']],
    ['/users/7/posts', ['no route has this shape']],
  ])('refuses %s', (text, why) => {
    expect(reasons(text)).toEqual(why)
  })

  it.each(['/users/0', '/users/-1', '/users/7.5', '/users/abc', '/users/1e400', '/users/%37x'])(
    'names the route whose parameter fails its Schema: %s',
    text => {
      const [reason] = reasons(text)
      expect(reason).toMatch(/^User: /)
    },
  )

  it('lets a later route read a URL an earlier route refused on its Schema', () => {
    const fallback = Route.make('Fallback', {
      params: {},
      path: ['users', 'me'],
      one: {},
      many: {},
    })
    const both = Route.routes([User, fallback])
    expect(Result.isSuccess(both.parse('/users/me'))).toBe(true)
    expect(Result.isSuccess(both.parse('/users/7'))).toBe(true)
  })

  it('refuses a search value that fails its Schema, naming the route', () => {
    expect(reasons('/users/7?tab=nope')[0]).toMatch(/^User: /)
    expect(reasons('/search?page=0')[0]).toMatch(/^Search: /)
  })
})

describe('what the printer refuses', () => {
  it.each(['', '.', '..'])('the parameter %j, which a URL cannot carry as a segment', owner => {
    const printed = App.print(File.schema.make({ owner, name: 'x' }))
    expect(Result.isFailure(printed) && printed.failure.reason).toMatch(/"owner" is empty/)
  })

  it('a lone surrogate, which has no percent-encoding', () => {
    const printed = App.print(File.schema.make({ owner: '\uD800', name: 'x' }))
    expect(Result.isFailure(printed) && printed.failure.reason).toMatch(/lone surrogate/)
    const inSearch = App.print(
      Search.schema.make({ q: Option.some('\uDC00'), page: Option.none(), tag: [] }),
    )
    expect(Result.isFailure(inSearch)).toBe(true)
  })

  it('a value that is not a route value, or a route the union lacks', () => {
    expect(Result.isFailure(App.print({ id: 7 }))).toBe(true)
    expect(Result.isFailure(App.print({ _tag: 'Nowhere' }))).toBe(true)
    expect(Result.isFailure(App.print({ _tag: 'User', id: -3, tab: Option.none() }))).toBe(true)
  })
})

describe('what a definition refuses before any URL is read', () => {
  const token = Route.param(Schema.String)
  const other = Route.param(Schema.String)
  const refusal = (define: () => unknown) => {
    try {
      define()
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return 'defined'
  }

  it.each([
    [
      'a parameter first',
      () => Route.make('R', { params: { a: token }, path: [token], one: {}, many: {} }),
      /a param segment at position 0 is not allowed here; it takes literal/,
    ],
    [
      'a parameter missing from the path',
      () => Route.make('R', { params: { a: token }, path: ['x'], one: {}, many: {} }),
      /parameter "a" is written exactly once/,
    ],
    [
      'a parameter written twice',
      () => Route.make('R', { params: { a: token }, path: ['x', token, token], one: {}, many: {} }),
      /parameter "a" is written exactly once/,
    ],
    [
      'a token that is not in params',
      () => Route.make('R', { params: { a: token }, path: ['x', token, other], one: {}, many: {} }),
      /the path holds a parameter not in params/,
    ],
    [
      'an empty fixed segment',
      () => Route.make('R', { params: {}, path: ['x', ''], one: {}, many: {} }),
      /not empty/,
    ],
    [
      'a slash in a fixed segment',
      () => Route.make('R', { params: {}, path: ['x/y'], one: {}, many: {} }),
      /holds no "\/"/,
    ],
    [
      'a search key that is also a parameter',
      () =>
        Route.make('R', {
          params: { a: token },
          path: ['x', token],
          one: { a: Schema.String },
          many: {},
        }),
      /"a" names two fields/,
    ],
    [
      'a search key in both lists',
      () =>
        Route.make('R', {
          params: {},
          path: ['x'],
          one: { k: Schema.String },
          many: { k: Schema.String },
        }),
      /"k" names two fields/,
    ],
    [
      'a search key named _tag',
      () => Route.make('R', { params: {}, path: ['x'], one: { _tag: Schema.String }, many: {} }),
      /"_tag" names two fields/,
    ],
    ['two routes with one tag', () => Route.routes([Home, Home]), /two routes share a tag/],
    [
      'two routes with one fixed path',
      () =>
        Route.routes([
          Search,
          Route.make('Other', { params: {}, path: ['search'], one: {}, many: {} }),
        ]),
      /same fixed path/,
    ],
  ])('%s', (_name, define, message) => {
    expect(refusal(define)).toMatch(message)
  })
})

// A seeded walk: the same seed draws the same values everywhere.
const awkward = [
  '',
  ' ',
  'a b',
  'a/b',
  '%',
  '%41',
  '%2F',
  '+',
  'a+b',
  '?',
  '&',
  '=',
  '#',
  'x=1&y=2',
  '..',
  '.',
  '~',
  'ünï',
  '日本',
  '😀',
  '\u0000',
  '\n',
  'é',
  'é',
]
const alphabet = [...'abcXYZ019 -._~/?&=#%+é日😀']

describe('the laws, over generated values and URLs', () => {
  const pick = <A>(next: () => number, from: ReadonlyArray<A>): A =>
    from[Math.floor(next() * from.length)]!
  const text = (next: () => number): string =>
    next() < 0.5
      ? pick(next, awkward)
      : Array.from({ length: Math.floor(next() * 6) }, () => pick(next, alphabet)).join('')
  const some = <A>(next: () => number, make: () => A): Option.Option<A> =>
    next() < 0.5 ? Option.none() : Option.some(make())

  const valueOf = (next: () => number): Value => {
    const route = Math.floor(next() * 4)
    if (route === 0) return Home.schema.make({})
    if (route === 1) {
      return User.schema.make({
        id: 1 + Math.floor(next() * 2 ** 31),
        tab: some(next, () => pick(next, ['posts', 'likes'] as const)),
      })
    }
    if (route === 2) {
      return Search.schema.make({
        q: some(next, () => text(next)),
        page: some(next, () => 1 + Math.floor(next() * 1000)),
        tag: Array.from({ length: Math.floor(next() * 4) }, () => text(next)),
      })
    }
    return File.schema.make({ owner: text(next), name: text(next) })
  }

  it('parse(print(r)) is r, and print refuses exactly the parameter no URL carries', () => {
    const next = generator(2026)
    let printable = 0
    let refused = 0
    for (let i = 0; i < 4000; i++) {
      const value = valueOf(next)
      const printed = App.print(value)
      const unwritable = (text: string) => text === '' || text === '.' || text === '..'
      const refusedValue =
        value._tag === 'File' && (unwritable(value.owner) || unwritable(value.name))
      expect(Result.isFailure(printed), JSON.stringify(value)).toBe(refusedValue)
      if (Result.isFailure(printed)) {
        refused += 1
        continue
      }
      printable += 1
      const back = App.parse(printed.success)
      expect(Result.isSuccess(back), printed.success).toBe(true)
      expect(Result.isSuccess(back) && back.success, printed.success).toEqual(value)
    }
    expect(printable).toBeGreaterThan(3000)
    expect(refused).toBeGreaterThan(20)
  })

  const pathPieces = [
    'users',
    'search',
    'files',
    '7',
    '007',
    '0',
    '-1',
    '7.5',
    '1e0',
    'x',
    '%41',
    '%2F',
    '%zz',
    '%E6%97%A5',
    '%ed%a0%80',
    'a+b',
    '..',
    '',
  ]
  const queryPieces = [
    'tab=posts',
    'tab=likes',
    'tab=nope',
    'tab',
    'tab=posts&tab=likes',
    'q=a+b',
    'q=%20',
    'q=%26',
    'q',
    'q=1&q=2',
    'page=2',
    'page=0',
    'page=x',
    'tag=x',
    'tag=y&tag=z',
    'tag=%E6%97%A5',
    'junk=1',
    '',
    '=',
    '%',
  ]

  const urlOf = (next: () => number): string => {
    const segments = Array.from({ length: Math.floor(next() * 4) }, () => pick(next, pathPieces))
    const head = next() < 0.9 ? '/' : ''
    const trailing = next() < 0.2 ? '/' : ''
    const queries = Array.from({ length: Math.floor(next() * 4) }, () => pick(next, queryPieces))
    const query = queries.length > 0 || next() < 0.1 ? `?${queries.join('&')}` : ''
    const hash = next() < 0.1 ? '#frag' : ''
    return `${head}${segments.join('/')}${trailing}${query}${hash}`
  }

  it('print(parse(u)) is canonical for every URL parse accepts, and a fixed point', () => {
    const next = generator(7)
    let accepted = 0
    let refused = 0
    const routesSeen = new Set<string>()
    for (let i = 0; i < 6000; i++) {
      const written = urlOf(next)
      const read = App.parse(written)
      if (Result.isFailure(read)) {
        refused += 1
        expect(read.failure.reasons.length, written).toBeGreaterThan(0)
        continue
      }
      accepted += 1
      routesSeen.add(read.success._tag)
      const canon = App.print(read.success)
      expect(Result.isSuccess(canon), written).toBe(true)
      if (Result.isFailure(canon)) continue
      const c = canon.success
      expect(c.includes('#') || c.includes('+'), c).toBe(false)
      expect(c === '/' || !/(\/|\?)$/.test(c), c).toBe(true)
      const again = App.parse(c)
      expect(Result.isSuccess(again) && again.success, written).toEqual(read.success)
      const twice = Result.isSuccess(again) && App.print(again.success)
      expect(twice && Result.isSuccess(twice) && twice.success, written).toBe(c)
    }
    expect(accepted).toBeGreaterThan(400)
    expect(refused).toBeGreaterThan(400)
    expect([...routesSeen].sort()).toEqual(['File', 'Home', 'Search', 'User'])
  })
})

describe('what the language shares with MetaKit, and what it could not', () => {
  const Wire = Schema.Struct({ id: Schema.String })
  const $ = Path.from(Wire)
  // One route's path as an expression over its encoded fields.
  const userPath = Str.concat('/users/', escape($.id))

  it('a segment is an Operation, and an expression over it prints a route with no search', () => {
    const value = User.schema.make({ id: 12, tab: Option.none() })
    expect(Expr.evaluate(userPath, { id: '12' }, { foreign: js })).toBe(url(value))
    expect(Expr.evaluate(userPath, { id: 'a/b' }, { foreign: js })).toBe('/users/a%2Fb')
  })

  it('a lone surrogate is a refusal of the expression, not a string', () => {
    const lone = String.fromCharCode(0xd800)
    const refused = Expr.evalResult(userPath, { id: lone }, { foreign: js })
    expect(Result.isFailure(refused)).toBe(true)
  })

  it('an Operation cannot take a route value: it takes numbers, booleans and text', () => {
    expect(() =>
      Operation.define({
        id: 'route.href',
        version: 1,
        args: [App.schema],
        returns: Schema.String,
      }),
    ).toThrow(/an operation takes and gives numbers, booleans and text/)
  })

  it('checkOperation has nothing to check: no claim says parse undoes print', () => {
    const report = Conformance.checkOperation(escape, js)
    expect(report.failures).toEqual([])
    expect(report.discharges).toEqual([])
  })

  it('grammar validates the order of path kinds and reports where it broke', () => {
    const shape = Syntax.grammar('Start', {
      Start: { literal: 'Literal' },
      Literal: { literal: 'Literal', param: 'Param' },
      Param: { literal: 'Literal', param: 'Param' },
    })
    expect(Result.isSuccess(shape.validate(['literal', 'param', 'param']))).toBe(true)
    const broken = shape.validate(['param'])
    expect(Result.isFailure(broken) && broken.failure.allowed).toEqual(['literal'])
  })

  it('grammar builds in type-state, but a path read from data loses the state', () => {
    const shape = Syntax.grammar('Start', {
      Start: { literal: 'Literal' },
      Literal: { literal: 'Literal', param: 'Param' },
      Param: { literal: 'Literal', param: 'Param' },
    })
    const start = shape.start<ReadonlyArray<string>>([])
    const one = shape.step(start, 'literal', ctx => [...ctx, 'users'])
    const two = shape.step(one, 'param', ctx => [...ctx, ':id'])
    expect(two.context).toEqual(['users', ':id'])
    expect(two.steps).toEqual(['literal', 'param'])
    // @ts-expect-error a path does not begin with a parameter: the state refuses it
    expect(() => shape.step(start, 'param', ctx => ctx)).toThrow(/not allowed in state "Start"/)
  })
})
