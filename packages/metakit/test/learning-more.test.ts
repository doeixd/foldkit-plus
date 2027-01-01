/**
 * W12 item 74 (h), row 319 E: learning more never reverses an answer. For the
 * readers that answer from part of a value (`Expr.judge`,
 * `Expr.residualize`, `can`), over item 74's own terms, steps and values
 * (`support/smallTerms.ts`, `support/smallMachines.ts`): each value `covers`
 * admits is shown in every part, and each pair of parts where one holds the
 * other is compared. No reference is needed, only two answers of one reader.
 *
 * A True that becomes False, or a False that becomes True, is a wrong answer.
 * A decided answer that becomes Unknown is a loss: each class of loss is
 * listed here with its reason, and a listed one that no longer happens fails.
 */
import { Option, Result, Schema } from 'effect'
import { describe, expect, it } from 'vitest'
import { Arr, Expr, Node, Ord, Path, Transition, Verdict } from '@doeixd/metakit'
import { Abstract } from '@doeixd/metakit/abstract'
import { covers } from '../src/abstract/domain.js'
import { valueKey } from '../src/conformanceValues.js'
import { sameAnswer } from '../src/ops/sameAnswer.js'
import { portableSteps, refusalSteps, smallSteps, smallValues } from './support/smallMachines.js'
import {
  portabilityFamilies,
  readFormFamilies,
  refusalFamilies,
  type Family,
} from './support/smallTerms.js'

// ---------------------------------------------------------------------------
// The parts of a value

/**
 * A part of a value: what it holds, and the places it holds. One part holds
 * another where its places are among the other's.
 */
interface Part {
  readonly value: unknown
  readonly places: ReadonlySet<string>
}

const isStruct = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' &&
  value !== null &&
  Object.getPrototypeOf(value) === Object.prototype &&
  !('_tag' in value)

const splitAtMost = 3

/**
 * Every part of `value` at `at`: a record's key left out or a list's position
 * left a hole, at any depth. Only the first three places of one record or list
 * are left out: an `Unknown` atom holds ten, and its parts would be a thousand.
 */
const partsOf = (value: unknown, at: string): ReadonlyArray<Part> => {
  const list = Array.isArray(value)
  if (!list && !isStruct(value)) return [{ value, places: new Set() }]
  let built: ReadonlyArray<Part> = [
    { value: list ? new Array(value.length) : {}, places: new Set() },
  ]
  for (const [index, [key, held]] of Object.entries(value).entries()) {
    const place = `${at}.${key}`
    const inner =
      index < splitAtMost ? partsOf(held, place) : [{ value: held, places: new Set<string>() }]
    built = built.flatMap(part => [
      ...(index < splitAtMost ? [part] : []),
      ...inner.map(each => {
        const next = list ? [...(part.value as Array<unknown>)] : { ...(part.value as object) }
        // A spread fills holes with `undefined`: the holes are put back.
        if (list) {
          for (let i = 0; i < (next as Array<unknown>).length; i++)
            if (!(i in (part.value as Array<unknown>))) delete (next as Array<unknown>)[i]
        }
        Reflect.set(next, key, each.value)
        return { value: next, places: new Set([...part.places, place, ...each.places]) }
      }),
    ])
  }
  return built
}

/** What `more` holds beyond what `less` holds, to reduce a residual by the rest. */
const beyond = (more: unknown, less: unknown): unknown => {
  const list = Array.isArray(more)
  if ((!list && !isStruct(more)) || typeof less !== 'object' || less === null) return more
  const out: object = list ? new Array(more.length) : {}
  for (const [key, held] of Object.entries(more)) {
    if (!Object.hasOwn(less, key)) Reflect.set(out, key, held)
    else if (Array.isArray(held) || isStruct(held))
      Reflect.set(out, key, beyond(held, Reflect.get(less, key)))
  }
  return out
}

const holds = (more: Part, less: Part): boolean =>
  more.places.size > less.places.size && [...less.places].every(place => more.places.has(place))

// ---------------------------------------------------------------------------
// Answers

/** What a reader said: nothing, or an answer that more knowledge may not change. */
type Said =
  | { readonly decided: false }
  | { readonly decided: true; readonly answer: unknown; readonly shown: string }

const unknown: Said = { decided: false }
const said = (answer: unknown, shown: string): Said => ({ decided: true, answer, shown })

/** A verdict as an answer: a False with a refusal is that refusal. */
const ofVerdict = (verdict: Verdict.Verdict<Node.Refusal>): Said =>
  Verdict.match(verdict, {
    True: () => said(true, 'True'),
    False: ({ witness }) =>
      witness._tag === 'Some'
        ? said(witness.value, `False (${witness.value.reason})`)
        : said(false, 'False'),
    Unknown: () => unknown,
  })

/** A residual that is a literal has decided the term. */
const ofResidual = (node: Node.Node): Said =>
  Node.$is('Lit')(node) ? said(node.value, `the literal ${String(node.value)}`) : unknown

interface Found {
  readonly reader: string
  readonly program: string
  readonly size: number
}

interface Tally {
  readonly reversals: Array<Found>
  readonly losses: Array<Found>
  readonly split: Array<Found>
  /** Pairs whose first answer was decided, by reader. */
  readonly pairs: Map<string, number>
}

const tally = (): Tally => ({ reversals: [], losses: [], split: [], pairs: new Map() })

const show = (value: unknown): string =>
  Array.isArray(value)
    ? `[${Array.from(value, (each, i) => (i in value ? show(each) : '_')).join(', ')}]`
    : isStruct(value)
      ? `{ ${Object.entries(value)
          .map(([key, each]) => `${key}: ${show(each)}`)
          .join(', ')} }`
      : typeof value === 'string'
        ? JSON.stringify(value)
        : Object.is(value, -0)
          ? '-0'
          : String(value)

/** Compares every pair of `parts` where one holds the other, by what `ask` says of each. */
const monotone = (
  tallied: Tally,
  reader: string,
  label: string,
  parts: ReadonlyArray<Part>,
  answers: ReadonlyArray<Said>,
): void => {
  parts.forEach((less, i) => {
    const first = answers[i]!
    if (!first.decided) return
    parts.forEach((more, j) => {
      if (!holds(more, less)) return
      tallied.pairs.set(reader, (tallied.pairs.get(reader) ?? 0) + 1)
      const then = answers[j]!
      if (then.decided && sameAnswer(first.answer, then.answer)) return
      const found = {
        reader,
        program: `${label}: ${first.shown} from ${show(less.value)}, then ${then.decided ? then.shown : 'Unknown'} from ${show(more.value)}`,
        size: more.places.size,
      }
      ;(then.decided ? tallied.reversals : tallied.losses).push(found)
    })
  })
}

// ---------------------------------------------------------------------------
// The readers of a term

/** `valueKey` of a part: it keys a hole as nothing, and `[_]` is not `[]`. */
const partKey = (part: unknown): string =>
  Array.isArray(part)
    ? `[${Array.from(part, (each, i) => (i in part ? partKey(each) : '_')).join()};${part.length}]`
    : isStruct(part)
      ? `{${Object.entries(part)
          .map(([key, each]) => `${JSON.stringify(key)}:${partKey(each)}`)
          .join()}}`
      : valueKey(part)

/** A reader's answer of each part, asked once: many values share their parts. */
const once = <A>(ask: (part: unknown) => A) => {
  const asked = new Map<string, A>()
  return (part: unknown): A => {
    const key = partKey(part)
    let answer = asked.get(key)
    if (answer === undefined) {
      answer = ask(part)
      asked.set(key, answer)
    }
    return answer
  }
}

/** The readers of one term, each asked without facts and with them. */
const readersOf = <Env>(
  node: Node.Node,
  predicate: boolean,
  facts: Expr.PartialOptions<Env>['facts'] & {},
) =>
  (
    [
      ['', undefined],
      [' with facts', { facts }],
    ] as const
  ).map(([suffix, options]) => {
    const expr = Expr.fromNode<Env, unknown>(node)
    const reduce = (of: Expr.Expr<Env, unknown>, known: unknown) =>
      options === undefined
        ? Expr.residualize(of, known as never)
        : Expr.residualize(of, known as never, options).expr
    const residual = once(part => reduce(expr, part))
    const rest = new Map<string, Expr.Expr<Env, unknown>>()
    return {
      judge: predicate
        ? Option.some({
            reader: `judge${suffix}`,
            said: once(part =>
              ofVerdict(Expr.judge(expr as Expr.Expr<Env, boolean>, part as never, options)),
            ),
          })
        : Option.none(),
      reader: `residualize${suffix}`,
      residual,
      /** The residual of `less` reduced by what `more` holds beyond it. */
      twice: (less: Part, more: Part) => {
        const key = `${partKey(less.value)} ${partKey(more.value)}`
        let reduced = rest.get(key)
        if (reduced === undefined) {
          reduced = reduce(residual(less.value), beyond(more.value, less.value))
          rest.set(key, reduced)
        }
        return reduced
      },
    }
  })

/** Every pair of parts of one value, by one term's readers. */
const askTerm = <Env>(
  tallied: Tally,
  label: string,
  readers: ReturnType<typeof readersOf<Env>>,
  value: Env,
  parts: ReadonlyArray<Part>,
): void => {
  for (const { judge, reader, residual, twice } of readers) {
    if (Option.isSome(judge)) {
      const { said: ask } = judge.value
      monotone(
        tallied,
        judge.value.reader,
        label,
        parts,
        parts.map(part => ask(part.value)),
      )
    }
    const residuals = parts.map(part => residual(part.value))
    monotone(
      tallied,
      reader,
      label,
      parts,
      residuals.map(each => ofResidual(Path.nodeOf(each))),
    )
    // Reducing by one part and then by the rest gives what reducing by both at once gives.
    parts.forEach((less, i) => {
      parts.forEach((more, j) => {
        if (!holds(more, less)) return
        const atOnce = Result.merge(Expr.evalResult(residuals[j]!, value))
        const stepped = Result.merge(Expr.evalResult(twice(less, more), value))
        if (!sameAnswer(atOnce, stepped)) {
          tallied.split.push({
            reader,
            program: `${label}: by ${show(less.value)} then the rest of ${show(more.value)} gives ${show(stepped)}, at once ${show(atOnce)}`,
            size: more.places.size,
          })
        }
      })
    })
  }
}

const askFamily = (tallied: Tally, family: Family): void => {
  const inDomain = covers(family.env)
  const facts = Abstract.facts(family.env)
  const values = smallValues(family.env, family.valueSize)
    .filter(inDomain)
    .filter(isStruct)
    .map(value => ({ value, parts: partsOf(value, '$') }))
  for (const each of family.terms) {
    const readers = readersOf(each.node, each.predicate, facts)
    for (const { value, parts } of values) {
      askTerm(tallied, `${family.label} ${each.label}`, readers, value, parts)
    }
  }
}

// ---------------------------------------------------------------------------
// `can`, over the steps

const askSteps = (tallied: Tally): void => {
  for (const step of [...smallSteps(2), ...refusalSteps(), ...portableSteps()]) {
    step.use((transition, typed) => {
      // A step with no guard is True of every part: there is nothing for `can` to reverse.
      if (Node.$is('Lit')(Path.nodeOf(transition.when))) return
      const inState = covers(typed.state)
      const inInput = covers(typed.input)
      const states = smallValues(typed.state, 1).filter(inState)
      const inputs = smallValues(typed.input, 1).filter(inInput)
      // cast: a part of a value, of a shape chosen at run time
      const ask = once(part => ofVerdict(Transition.can(transition, part as never)))
      for (const state of states) {
        for (const input of inputs) {
          const parts = partsOf({ state, input, supplied: {} }, '$')
          monotone(
            tallied,
            'can',
            step.label,
            parts,
            parts.map(part => ask(part.value)),
          )
        }
      }
    })
  }
}

// ---------------------------------------------------------------------------
// The one loss that needs a fact between two places, which no enumerated Schema declares

const askRelation = (tallied: Tally): void => {
  const env = Schema.Struct({
    x: Schema.Int,
    y: Schema.Int,
    rows: Schema.Array(Schema.Int),
  }).pipe(Expr.refine($ => Ord.lt($.x, $.y)))
  const $ = Path.from(env)
  const every = Arr.every($.rows, () => Ord.lt($.x, $.y))
  const value = { x: 0, y: 1, rows: [0] }
  expect(covers(env)(value)).toBe(true)
  askTerm(
    tallied,
    'x < y, every(rows, x < y)',
    readersOf(Path.nodeOf(every), true, Abstract.facts(env)),
    value,
    partsOf(value, '$'),
  )
}

// ---------------------------------------------------------------------------
// The losses known

interface Loss {
  readonly reader: string
  readonly why: string
  readonly is: (program: string) => boolean
}

/**
 * Inside a list's body `ops/judge.ts` and `ops/residualize.ts` ask the facts
 * only about the term with what is known of the outside filled in, no longer
 * about the term as written: with `x < y`, `every(rows, x < y)` is decided
 * from the rows alone, and no longer once `y` is known beside them.
 */
const losses: ReadonlyArray<Loss> = ['judge with facts', 'residualize with facts'].map(reader => ({
  reader,
  why: 'a list body asks the facts about the filled-in term only',
  is: program =>
    program.startsWith('x < y, every(rows, x < y): ') && program.includes('then Unknown'),
}))

/** The smallest of each reader's, so a failure prints a program to read. */
const smallest = (found: ReadonlyArray<Found>): ReadonlyArray<string> => {
  const by = new Map<string, Found>()
  for (const each of found) {
    const held = by.get(each.reader)
    if (held === undefined || each.size < held.size) by.set(each.reader, each)
  }
  return [...by.values()].map(each => `${each.reader}: ${each.program}`)
}

describe('learning more never reverses an answer', () => {
  const tallied = tally()

  it('asks the terms, the steps and the one related pair', () => {
    askRelation(tallied)
    askSteps(tallied)
    for (const family of [
      ...portabilityFamilies(1),
      ...readFormFamilies(2, 1),
      ...refusalFamilies(2, 1),
    ])
      askFamily(tallied, family)
  }, 120_000)

  it('never turns True into False, nor False into True', () => {
    expect(smallest(tallied.reversals)).toEqual([])
  })

  it('gives by two reductions what one gives', () => {
    expect(smallest(tallied.split)).toEqual([])
  })

  it('loses a decided answer only in a listed way, and each listed way still happens', () => {
    const unlisted = tallied.losses.filter(
      found => !losses.some(loss => loss.reader === found.reader && loss.is(found.program)),
    )
    expect(smallest(unlisted)).toEqual([])
    const gone = losses.filter(
      loss => !tallied.losses.some(found => found.reader === loss.reader && loss.is(found.program)),
    )
    expect(gone.map(loss => `${loss.reader}: ${loss.why}`)).toEqual([])
  })

  it('compared decided answers for every reader', () => {
    for (const reader of [
      'judge',
      'judge with facts',
      'residualize',
      'residualize with facts',
      'can',
    ]) {
      expect(tallied.pairs.get(reader) ?? 0, reader).toBeGreaterThan(0)
    }
  })
})
