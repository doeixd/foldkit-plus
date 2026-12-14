import { Data, Match, Result, Schema, Struct } from 'effect'

/** What a URL holds is text, so a parameter's Schema decodes from a string. */
export type Wire = Schema.Codec<unknown, string>

/** The place in a path where one parameter is written. Each `param` call is its own token. */
export interface Param<S extends Wire = Wire> {
  readonly schema: S
}
export const param = <S extends Wire>(schema: S): Param<S> => ({ schema })

/** One piece of a route's path: fixed text, or the place a parameter is written. */
export type Segment = Data.TaggedEnum<{
  Literal: { readonly text: string }
  Param: { readonly key: string }
}>
export const Segment = Data.taggedEnum<Segment>()

/** The URL names no route: why each route of its shape refused it. */
export class UrlRefused extends Data.TaggedError('UrlRefused')<{
  readonly url: string
  readonly reasons: ReadonlyArray<string>
}> {}

/** The route value cannot be written as a URL. */
export class ValueRefused extends Data.TaggedError('ValueRefused')<{
  readonly reason: string
}> {}

interface ParamSchema extends Struct.Lambda {
  <S extends Wire>(token: Param<S>): S
  readonly '~lambda.out': this['~lambda.in'] extends Param<infer S> ? S : never
}
interface OneField extends Struct.Lambda {
  <S extends Wire>(schema: S): Schema.OptionFromOptionalKey<S>
  readonly '~lambda.out': this['~lambda.in'] extends Wire
    ? Schema.OptionFromOptionalKey<this['~lambda.in']>
    : never
}
interface ManyField extends Struct.Lambda {
  <S extends Wire>(schema: S): Schema.$Array<S>
  readonly '~lambda.out': this['~lambda.in'] extends Wire
    ? Schema.$Array<this['~lambda.in']>
    : never
}
const paramSchema = Struct.lambda<ParamSchema>(token => token.schema)
const oneField = Struct.lambda<OneField>(schema => Schema.OptionFromOptionalKey(schema))
const manyField = Struct.lambda<ManyField>(schema => Schema.Array(schema))

type Fields = Readonly<Record<string, Wire>>

export interface RouteSpec<
  P extends Readonly<Record<string, Param>>,
  One extends Fields,
  Many extends Fields,
> {
  /** The parameters, each written once in `path`. */
  readonly params: P
  /** Fixed text and parameters. The first segment is fixed text. */
  readonly path: ReadonlyArray<string | P[keyof P]>
  /** Search keys that appear at most once: absent is `Option.none()`. */
  readonly one: One
  /** Search keys that may repeat: absent is `[]`. */
  readonly many: Many
}

/** A route: its tag, the Schema of its values, and where each field sits in the URL. */
export interface Route<S extends Schema.Codec<unknown, unknown> = Schema.Codec<unknown, unknown>> {
  readonly tag: string
  readonly schema: S
  readonly segments: ReadonlyArray<Segment>
  readonly one: ReadonlyArray<string>
  readonly many: ReadonlyArray<string>
}

const wellFormed = (text: string): boolean => {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false
      i += 1
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false
    }
  }
  return true
}

const unwritable = (text: string) => text === '' || text === '.' || text === '..'

const hasNul = (text: string): boolean => text.includes(String.fromCharCode(0))

/** Text a URL and a MetaKit operation can carry in a search value: well-formed Unicode with no lone surrogate or NUL. */
export const UrlText = Schema.String.check(
  Schema.makeFilter(text => wellFormed(text) && !hasNul(text), {
    identifier: 'UrlText',
    description: 'portable text with no lone surrogate or NUL',
  }),
)

/** Text a URL can carry as a path segment: well-formed Unicode and not empty, "." or "..". */
export const SegmentText = UrlText.check(
  Schema.isMinLength(1),
  Schema.makeFilter(text => !unwritable(text), {
    identifier: 'SegmentText',
    description: 'a path segment (not empty, "." or "..")',
  }),
)

const fixedTexts = (segments: ReadonlyArray<Segment>) =>
  segments.filter(Segment.$is('Literal')).map(s => s.text)
const paramKeys = (segments: ReadonlyArray<Segment>) =>
  segments.filter(Segment.$is('Param')).map(s => s.key)

/** Define a route. One that could not print or parse is refused here, not on a URL. */
export const make = <
  const Tag extends string,
  const P extends Readonly<Record<string, Param>>,
  const One extends Fields,
  const Many extends Fields,
>(
  tag: Tag,
  spec: RouteSpec<P, One, Many>,
) => {
  const schema = Schema.TaggedStruct(tag, {
    ...Struct.map(spec.params, paramSchema),
    ...Struct.map(spec.one, oneField),
    ...Struct.map(spec.many, manyField),
  })
  const names = Object.keys(spec.params)
  const segments = spec.path.map(item => {
    if (typeof item === 'string') return Segment.Literal({ text: item })
    const key = names.find(name => spec.params[name] === item)
    if (key === undefined)
      throw new Error(`[routes] ${tag}: the path holds a parameter not in params`)
    return Segment.Param({ key })
  })
  const one = Object.keys(spec.one)
  const many = Object.keys(spec.many)

  const refuse = (why: string): never => {
    throw new Error(`[routes] ${tag}: ${why}`)
  }
  for (const text of fixedTexts(segments)) {
    if (unwritable(text) || text.includes('/'))
      refuse(
        `a fixed segment is not empty, "." or "..", and holds no "/" (${JSON.stringify(text)})`,
      )
  }
  // A parameter cannot come first, so no route swallows every URL.
  if (segments[0] !== undefined && Segment.$is('Param')(segments[0]))
    refuse('a param segment at position 0 is not allowed here; it takes literal')
  const written = paramKeys(segments)
  for (const key of names) {
    if (written.filter(k => k === key).length !== 1)
      refuse(`parameter "${key}" is written exactly once in the path`)
  }
  const all = [...names, ...one, ...many, '_tag']
  for (const key of all) {
    if (all.filter(k => k === key).length > 1) refuse(`"${key}" names two fields`)
  }
  const route: Route<typeof schema> = { tag, schema, segments, one, many }
  return route
}

type Value<R extends ReadonlyArray<Route>> = R[number]['schema']['Type']

const Wire = Schema.Record(Schema.String, Schema.Unknown)
const Tagged = Schema.Struct({ _tag: Schema.String })

const decodeText = (part: string): Result.Result<string, string> =>
  Result.try({
    try: () => decodeURIComponent(part),
    catch: () => `"${part}" is not a valid percent-encoding`,
  })

/** Percent-encodes one piece of a URL; a lone surrogate has no encoding. */
export const escapeText = (text: string): Result.Result<string, ValueRefused> =>
  Result.try({
    try: () => encodeURIComponent(text),
    catch: () => new ValueRefused({ reason: `${JSON.stringify(text)} has a lone surrogate` }),
  })

interface Parts {
  readonly path: ReadonlyArray<string>
  readonly query: ReadonlyMap<string, ReadonlyArray<string>>
}

/** `/a/b?x=1&x=2#frag` as decoded path segments and decoded query values by key. */
const split = (url: string): Result.Result<Parts, string> =>
  Result.gen(function* () {
    if (!url.startsWith('/')) return yield* Result.fail('a URL starts with "/"')
    const noHash = url.split('#', 1)[0]!
    const mark = noHash.indexOf('?')
    const pathText = mark < 0 ? noHash : noHash.slice(0, mark)
    const queryText = mark < 0 ? '' : noHash.slice(mark + 1)
    const raw = pathText.slice(1).split('/')
    if (raw[raw.length - 1] === '') raw.pop()
    if (raw.includes('')) return yield* Result.fail('a path has no empty segment')
    const path: Array<string> = []
    for (const part of raw) {
      const text = yield* decodeText(part)
      if (text === '.' || text === '..') return yield* Result.fail('a path has no dot segment')
      path.push(text)
    }
    const query = new Map<string, Array<string>>()
    for (const pair of queryText.split('&')) {
      if (pair === '') continue
      const eq = pair.indexOf('=')
      const key = yield* decodeText((eq < 0 ? pair : pair.slice(0, eq)).replaceAll('+', ' '))
      const value = yield* decodeText((eq < 0 ? '' : pair.slice(eq + 1)).replaceAll('+', ' '))
      query.set(key, [...(query.get(key) ?? []), value])
    }
    return { path, query }
  })

/** A union of routes with one parser and one printer that agree. */
export const routes = <const R extends readonly [Route, ...ReadonlyArray<Route>]>(list: R) => {
  const tags = list.map(route => route.tag)
  if (new Set(tags).size !== tags.length) throw new Error('[routes] two routes share a tag')
  // A printed value's tag comes from outside, so it is looked up, never compared as a string.
  const byTag = new Map<string, Route>(list.map(route => [route.tag, route]))
  const fixedPaths = list
    .filter(route => route.segments.every(Segment.$is('Literal')))
    .map(route => fixedTexts(route.segments).join('/'))
  if (new Set(fixedPaths).size !== fixedPaths.length) {
    throw new Error('[routes] two routes have the same fixed path, so the second is unreachable')
  }
  const members: Array<R[number]['schema']> = []
  for (const route of list) members.push(route.schema)
  const schema = Schema.Union(members)
  const valueSchema = Schema.toType(schema)

  /** The decoded fields a route reads from one URL, or why this URL is not its. */
  const given = (route: Route, parts: Parts): Result.Result<Record<string, unknown>, string> => {
    const { path, query } = parts
    const fields: Record<string, unknown> = { _tag: route.tag }
    for (const [i, segment] of route.segments.entries()) {
      const text = path[i]
      if (text === undefined) return Result.fail('shape')
      const fits = Match.valueTags(segment, {
        Literal: l => l.text === text,
        Param: p => {
          fields[p.key] = text
          return true
        },
      })
      if (!fits) return Result.fail('shape')
    }
    for (const key of route.one) {
      const values = query.get(key) ?? []
      if (values.length > 1) return Result.fail(`"${key}" is given more than once`)
      if (values[0] !== undefined) fields[key] = values[0]
    }
    for (const key of route.many) fields[key] = query.get(key) ?? []
    return Result.succeed(fields)
  }

  const parse = (url: string): Result.Result<Value<R>, UrlRefused> => {
    const parts = split(url)
    if (Result.isFailure(parts))
      return Result.fail(new UrlRefused({ url, reasons: [parts.failure] }))
    const reasons: Array<string> = []
    for (const route of list) {
      if (route.segments.length !== parts.success.path.length) continue
      const fields = given(route, parts.success)
      if (Result.isFailure(fields)) {
        if (fields.failure !== 'shape') reasons.push(`${route.tag}: ${fields.failure}`)
        continue
      }
      const decoded = Schema.decodeUnknownResult(route.schema)(fields.success)
      if (Result.isSuccess(decoded)) return Result.succeed(decoded.success)
      reasons.push(`${route.tag}: ${decoded.failure.message}`)
    }
    return Result.fail(
      new UrlRefused({ url, reasons: reasons.length > 0 ? reasons : ['no route has this shape'] }),
    )
  }

  const text = (value: unknown, key: string): Result.Result<string, ValueRefused> => {
    const found = Schema.decodeUnknownResult(Schema.String)(value)
    return Result.isFailure(found)
      ? Result.fail(new ValueRefused({ reason: `"${key}" has no text` }))
      : escapeText(found.success)
  }

  const print = (value: unknown): Result.Result<string, ValueRefused> =>
    Result.gen(function* () {
      const tagged = Schema.decodeUnknownResult(Tagged)(value)
      if (Result.isFailure(tagged))
        return yield* Result.fail(new ValueRefused({ reason: 'not a route value' }))
      const route = byTag.get(tagged.success._tag)
      if (route === undefined)
        return yield* Result.fail(new ValueRefused({ reason: `no route ${tagged.success._tag}` }))
      const encoded = Schema.encodeUnknownResult(route.schema)(value)
      if (Result.isFailure(encoded))
        return yield* Result.fail(new ValueRefused({ reason: encoded.failure.message }))
      const wire = Schema.decodeUnknownResult(Wire)(encoded.success)
      if (Result.isFailure(wire))
        return yield* Result.fail(new ValueRefused({ reason: 'encoded value is not a record' }))
      const fields = wire.success
      const pieces: Array<string> = []
      for (const segment of route.segments) {
        pieces.push(
          yield* Match.valueTags(segment, {
            Literal: l => escapeText(l.text),
            Param: p =>
              fields[p.key] === '' || fields[p.key] === '.' || fields[p.key] === '..'
                ? Result.fail(
                    new ValueRefused({
                      reason: `"${p.key}" is empty, "." or "..", which a URL cannot carry as a segment`,
                    }),
                  )
                : text(fields[p.key], p.key),
          }),
        )
      }
      const pairs: Array<string> = []
      for (const key of route.one) {
        if (fields[key] === undefined) continue
        pairs.push(`${yield* escapeText(key)}=${yield* text(fields[key], key)}`)
      }
      for (const key of route.many) {
        const values = Schema.decodeUnknownResult(Schema.Array(Schema.String))(fields[key])
        if (Result.isFailure(values))
          return yield* Result.fail(new ValueRefused({ reason: `"${key}" has no texts` }))
        for (const each of values.success) {
          pairs.push(`${yield* escapeText(key)}=${yield* text(each, key)}`)
        }
      }
      return `/${pieces.join('/')}${pairs.length > 0 ? `?${pairs.join('&')}` : ''}`
    })

  return { schema, valueSchema, parse, print, list }
}
