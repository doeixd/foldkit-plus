/** The lowering of every primitive operation, one row each. */
import { Option, Result } from 'effect'
import { isAlwaysInteger, isFraction, isIntegerLiteral, isIntegerTerm } from './ops/integerTerm.js'
import { isOnZero, isRoundingMode, isShift } from './ops/num.js'
import { mulScaledChunks } from './sqlMulScaled.js'
import * as Node from './node.js'
import {
  type Sql,
  unsupported,
  q,
  joined,
  literal,
  fractionBesideInteger,
  noFractionBesideInteger,
  flipObserve,
  type InternalLowerer,
  type LoweringContext,
  type SqlUnsupportedError,
} from './sqlPieces.js'
import {
  elementHazards,
  holdsLists,
  isLitBool,
  isNullGuardDisjunction,
  needleKind,
} from './sqlShapes.js'
import { nullTestOf } from './sqlPresence.js'
import { absorb, kindsOf, sameKind } from './sqlRefusal.js'
import {
  both,
  one,
  safeOperand,
  guardOperands,
  writeMulScaled,
  exact,
  numberOrder,
  byDialect,
  guardNul,
  textOrder,
  textEqual,
  listWrite,
  combineChecks,
  operandScreens,
  nonFiniteScreens,
  arrayLength,
  startOfMonthSql,
  addMonthsSql,
  typedArm,
} from './sqlBuilders.js'

/**
 * A time operation over operands that are integers whatever the row holds:
 * evaluation refuses a day or a count with a fraction, where SQL would compute one.
 */
const days =
  (id: Node.CoreOpId, lower: InternalLowerer): InternalLowerer =>
  (args, ctx) =>
    args.every(isAlwaysInteger)
      ? lower(args, ctx)
      : unsupported(
          `${id} needs days and counts that are integers whatever the row holds: a Schema.Int column or an integer literal`,
        )

/**
 * The length of a literal list, which `arr.count` and `arr.isEmpty` answer
 * before SQL is written: Postgres cannot type an empty list a length is asked of.
 */
const literalLength = (node: Node.Node): Option.Option<number> =>
  Node.$is('Lit')(node) && Array.isArray(node.value)
    ? Option.some(node.value.length)
    : Option.none()

/** A list a length is asked of: on Postgres not a list of lists, which it stores without its empty lists. */
const listOfCells = (
  id: Node.CoreOpId,
  list: Node.Node,
  ctx: LoweringContext,
): Result.Result<void, SqlUnsupportedError> =>
  ctx.dialect === 'postgres' && holdsLists(list)
    ? unsupported(
        `${id}: Postgres arrays drop empty inner lists (a list of empty lists is stored as {}), so the length of a list of lists is not what evaluation gives; use SQLite or a list of cells`,
      )
    : Result.succeed(undefined)

/** A comparison of operands that must be of one kind, as `sameKind` holds them. */
const oneKind =
  (id: Node.CoreOpId, lower: InternalLowerer): InternalLowerer =>
  (args, ctx) =>
    Result.flatMap(sameKind(id, kindsOf(id, args)), () => lower(args, ctx))

/** The lowering of every primitive: a new one fails to compile until it has a row here. */
/**
 * `body` where no operand is null, and null where one is. A literal is not null,
 * and its test is left out: Postgres cannot type a parameter that only meets `IS NULL`.
 */
const nullDecides = (operands: ReadonlyArray<readonly [Node.Node, Sql]>, body: Sql): Sql => {
  const checks = operands
    .filter(([node]) => !(Node.$is('Lit')(node) && node.value !== null && node.value !== undefined))
    .map(([, sql]) => q`(${sql}) IS NULL`)
  return checks.length === 0
    ? q`(${body})`
    : q`(CASE WHEN ${joined(checks, ' OR ')} THEN NULL ELSE ${body} END)`
}

/** SQLite's GLOB pattern matching `text` itself: its `*`, `?` and `[` each in a class of its own. */
const globLiteral = (text: Sql): Sql =>
  q`replace(replace(replace(${text}, '[', '[[]'), '*', '[*]'), '?', '[?]')`

/** `text` with U+FFFE and U+FFFF as `a` and `b`, which GLOB reads as U+FFFD. */
const nonCharactersApart = (text: Sql): Sql =>
  q`replace(replace(${text}, char(65534), 'a'), char(65535), 'b')`

/**
 * Whether a `json_each` element of SQLite's list equals the needle as
 * evaluation compares them. A JSON escape of a lone surrogate decodes to bytes
 * no driver writes, which `=` tells from the U+FFFD the driver binds for one
 * and evaluation reads both as (#709 item 6). GLOB reads a surrogate as
 * U+FFFD, but U+FFFE and U+FFFF too; the second GLOB, with those two spelled
 * apart on both sides, tells them from U+FFFD, and the first holds a real `a`
 * or `b` apart from them. A needle only ever null is answered NULL before this.
 */
const hasMatch = (
  kind: ReturnType<typeof needleKind>,
  element: Sql,
  type: Sql,
  needle: Sql,
): Sql => {
  switch (kind) {
    case 'boolean':
      return q`${type} = (CASE WHEN ${needle} THEN 'true' ELSE 'false' END)`
    case 'number':
      return q`${type} IN ('integer', 'real') AND ${element} = ${needle}`
    case 'text':
      return q`${type} = 'text' AND (${element} = ${needle} OR (length(${element}) = length(${needle}) AND ${element} GLOB ${globLiteral(needle)} AND ${nonCharactersApart(element)} GLOB ${globLiteral(nonCharactersApart(needle))}))`
    case 'unknown':
      return q`FALSE`
  }
}

export const internalOps: Readonly<Record<Node.CoreOpId, InternalLowerer>> = {
  'bool.and': (args, ctx) => {
    if (ctx.observe === 'truth') {
      return Result.flatMap(ctx.lower(args[0]!, 'truth'), left =>
        Result.map(ctx.lower(args[1]!, 'truth'), right => q`(${left} AND ${right})`),
      )
    }
    const [leftNode, rightNode] = [args[0]!, args[1]!]
    const checked: Array<Node.Node> = []
    if (!isLitBool(rightNode, true)) checked.push(leftNode)
    if (!isLitBool(leftNode, true)) checked.push(rightNode)
    return absorb('bool.and', checked, ctx, inner =>
      both(args, inner, (left, right) => q`(${left} AND ${right})`),
    )
  },
  'bool.or': (args, ctx) => {
    if (ctx.observe === 'falsity') {
      return Result.flatMap(ctx.lower(args[0]!, 'falsity'), left =>
        Result.map(ctx.lower(args[1]!, 'falsity'), right => q`(${left} OR ${right})`),
      )
    }
    const [leftNode, rightNode] = [args[0]!, args[1]!]
    if (isNullGuardDisjunction(leftNode, rightNode)) {
      return Result.flatMap(ctx.lower(leftNode, 'value'), left =>
        Result.map(ctx.lower(rightNode, ctx.observe), right => q`(${left} OR ${right})`),
      )
    }
    const checked: Array<Node.Node> = []
    if (!isLitBool(rightNode, false)) checked.push(leftNode)
    if (!isLitBool(leftNode, false)) checked.push(rightNode)
    return absorb('bool.or', checked, ctx, inner =>
      both(args, inner, (left, right) => q`(${left} OR ${right})`),
    )
  },
  'bool.not': (args, ctx) =>
    Result.map(ctx.lower(args[0]!, flipObserve(ctx.observe)), inner => q`(NOT ${inner})`),
  'eq.is': oneKind('eq.is', (args, ctx) =>
    absorb('eq.is', args, ctx, inner =>
      textEqual(byDialect('IS NOT DISTINCT FROM', 'IS'))(args, inner),
    ),
  ),
  'eq.in': oneKind('eq.in', (args, ctx) => {
    const list = args[1]!
    if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
      return unsupported('eq.in requires a literal array of candidates in SQL')
    }
    const candidates: ReadonlyArray<unknown> = list.value
    const present = candidates.filter(item => item !== null && item !== undefined)
    if (isIntegerTerm(args[0]!) && present.some(isFraction)) return fractionBesideInteger()
    return absorb('eq.in', [args[0]!], ctx, inner =>
      Result.flatMap(inner.lower(args[0]!), needle => {
        const target =
          ctx.dialect === 'sqlite' && needleKind(args[0]!) === 'text'
            ? q`${needle} COLLATE BINARY`
            : needle
        const items: Array<Sql> = []
        for (const item of present) {
          const lowered = literal(item)
          if (Result.isFailure(lowered)) return lowered
          items.push(lowered.success)
        }
        // Unlike `eq.among`, membership refuses NUL text and NaN even among no candidate.
        const guarded = (body: Sql) =>
          Result.succeed(
            ctx.covered
              ? body
              : guardOperands(ctx.dialect, [[args[0]!, needle]], body, { nul: true, nan: true }),
          )
        if (candidates.length === 0) return guarded(q`FALSE`)
        if (items.length === 0) return guarded(q`(${target} IS NULL)`)
        const among = q`(${target} IN (${joined(items, ', ')}))`
        // `IN` is unknown of a null needle; membership answers false, so `NOT` of it holds.
        return guarded(
          present.length < candidates.length
            ? q`(${among} OR (${target} IS NULL))`
            : q`((${target} IS NOT NULL) AND ${among})`,
        )
      }),
    )
  }),
  'eq.equals': oneKind(
    'eq.equals',
    textEqual(() => '='),
  ),
  'eq.among': oneKind('eq.among', (args, ctx) => {
    const list = args[1]!
    if (!Node.$is('Lit')(list) || !Array.isArray(list.value)) {
      return unsupported('eq.among requires a literal array of candidates in SQL')
    }
    const candidates: ReadonlyArray<unknown> = list.value
    if (candidates.length === 0) {
      // With no candidates, `eq.among` returns false before NUL/NaN screening
      // (matching SQL `IN ()`), while a needle computation that refuses must still
      // yield NULL rather than FALSE.
      return absorb('eq.among', [args[0]!], ctx, inner =>
        Result.map(inner.lower(args[0]!), () => q`FALSE`),
      )
    }
    return Result.flatMap(ctx.lower(args[0]!), needle => {
      const target =
        ctx.dialect === 'sqlite' && needleKind(args[0]!) === 'text'
          ? q`${needle} COLLATE BINARY`
          : needle
      if (isIntegerTerm(args[0]!) && candidates.some(isFraction)) return fractionBesideInteger()
      const items: Array<Sql> = []
      for (const item of candidates) {
        const lowered = literal(item)
        if (Result.isFailure(lowered)) return lowered
        items.push(lowered.success)
      }
      if (ctx.covered) return Result.succeed(q`(${target} IN (${joined(items, ', ')}))`)
      return Result.succeed(
        guardOperands(
          ctx.dialect,
          [[args[0]!, needle]],
          q`(${target} IN (${joined(items, ', ')}))`,
          { nul: true, nan: true },
        ),
      )
    })
  }),
  'null.isNull': (args, ctx) =>
    Result.flatMap(nullTestOf(args[0]!), tested => {
      const read = [tested]
      // In `falsity` context (e.g., `NOT (x IS NULL)` in WHERE/guard), a refusal's NULL
      // makes `IS NULL` TRUE and `NOT TRUE` FALSE, so it does not hold — matching evaluation.
      return ctx.observe === 'falsity'
        ? one(read, ctx, inner => q`(${inner} IS NULL)`)
        : absorb('null.isNull', read, ctx, inner =>
            one(read, inner, value => q`(${value} IS NULL)`),
          )
    }),
  // Evaluation answers the first operand whenever it has a value, whatever the fallback is;
  // only the first operand's refusal can be absorbed by COALESCE turning NULL into the fallback.
  'null.coalesce': oneKind('null.coalesce', (args, ctx) =>
    Result.flatMap(noFractionBesideInteger(args[0]!, args[1]!), () =>
      absorb('null.coalesce', [args[0]!], ctx, inner =>
        Result.flatMap(inner.lower(args[0]!, 'value'), value =>
          Result.map(
            inner.lower(args[1]!, ctx.observe),
            fallback => q`COALESCE(${value}, ${fallback})`,
          ),
        ),
      ),
    ),
  ),
  // Postgres's `C` collation lowers/uppers A to Z alone, as SQLite's `lower`/`upper` do.
  'str.lowerAscii': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(
        ctx,
        [[args[0]!, s]],
        ctx.dialect === 'postgres' ? q`lower(${s} COLLATE "C")` : q`lower(${s})`,
      ),
    ),
  'str.upperAscii': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(
        ctx,
        [[args[0]!, s]],
        ctx.dialect === 'postgres' ? q`upper(${s} COLLATE "C")` : q`upper(${s})`,
      ),
    ),
  'str.trim': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(
        ctx,
        [[args[0]!, s]],
        ctx.dialect === 'postgres'
          ? q`btrim(${s}, chr(32) || chr(9) || chr(10) || chr(13))`
          : q`trim(${s}, char(32, 9, 10, 13))`,
      ),
    ),
  'str.concat': (args, ctx) =>
    both(args, ctx, (a, b) =>
      guardNul(
        ctx,
        [
          [args[0]!, a],
          [args[1]!, b],
        ],
        q`(${a} || ${b})`,
      ),
    ),
  'str.lt': textOrder('<'),
  'str.lte': textOrder('<='),
  'str.gt': textOrder('>'),
  'str.gte': textOrder('>='),
  'ord.lt': numberOrder('<'),
  'ord.lte': numberOrder('<='),
  'ord.gt': numberOrder('>'),
  'ord.gte': numberOrder('>='),
  'num.add': exact('+'),
  'num.sub': exact('-'),
  'num.mul': exact('*'),
  // Postgres negates an `int4` in int4 arithmetic before any later cast, and raises on -2147483648.
  'num.neg': (args, ctx) =>
    ctx.dialect === 'postgres' && isIntegerTerm(args[0]!)
      ? one(
          args,
          ctx,
          inner =>
            q`(CAST((- CAST(${ctx.covered ? inner : safeOperand(ctx.dialect, args[0]!, inner)} AS numeric)) AS bigint))`,
        )
      : one(
          args,
          ctx,
          inner => q`(- ${ctx.covered ? inner : safeOperand(ctx.dialect, args[0]!, inner)})`,
        ),
  'num.mulScaled': (args, ctx) => {
    const shift = args[2]
    if (!Node.$is('Lit')(shift) || !isShift(shift.value)) {
      return unsupported('num.mulScaled: the shift is not a literal number of places')
    }
    const places = shift.value
    if (![args[0]!, args[1]!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
      return unsupported(
        'num.mulScaled needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
      )
    }
    return both(args, ctx, (left, right) =>
      writeMulScaled(mulScaledChunks(ctx.dialect, places, ctx.covered), left, right),
    )
  },
  'num.div': (args, ctx) => {
    const [nNode, dNode, modeNode, onZeroNode] = args
    if (!Node.$is('Lit')(modeNode) || !isRoundingMode(modeNode.value)) {
      return unsupported('num.div: rounding mode is not a literal')
    }
    if (!Node.$is('Lit')(onZeroNode) || !isOnZero(onZeroNode.value)) {
      return unsupported('num.div: onZero policy is not a literal')
    }
    if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
      return unsupported(
        'num.div needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
      )
    }
    const mode = modeNode.value
    const onZero = onZeroNode.value
    const literalDivisor =
      Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
        ? dNode.value
        : undefined
    if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
      return unsupported('num.div with a non-literal divisor requires { onZero: "null" } in SQL')
    }
    return both([nNode!, dNode!], ctx, (rawN, rawD) => {
      const wideN = ctx.dialect === 'postgres' ? q`CAST(${rawN} AS bigint)` : rawN
      const wideD = ctx.dialect === 'postgres' ? q`CAST(${rawD} AS bigint)` : rawD
      const n =
        literalDivisor !== undefined && literalDivisor > 0
          ? wideN
          : q`(CASE WHEN ${wideD} < 0 THEN (- ${wideN}) ELSE ${wideN} END)`
      const d =
        literalDivisor !== undefined && literalDivisor > 0
          ? wideD
          : q`(CASE WHEN ${wideD} < 0 THEN (- ${wideD}) ELSE ${wideD} END)`
      const r = q`(((${n} % ${d}) + ${d}) % ${d})`
      const qFloor = q`((${n} - ${r}) / ${d})`
      const body =
        mode === 'floor'
          ? qFloor
          : mode === 'ceiling'
            ? q`(${qFloor} + (CASE WHEN ${r} = 0 THEN 0 ELSE 1 END))`
            : mode === 'toward-zero'
              ? q`((${n} - (${n} % ${d})) / ${d})`
              : mode === 'half-even'
                ? q`(${qFloor} + (CASE WHEN (2 * ${r}) > ${d} THEN 1 WHEN (2 * ${r}) = ${d} AND (${qFloor} % 2) != 0 THEN 1 ELSE 0 END))`
                : q`(${qFloor} + (CASE WHEN (2 * ${r}) > ${d} THEN 1 WHEN (2 * ${r}) = ${d} AND ${n} >= 0 THEN 1 ELSE 0 END))`
      if (literalDivisor !== undefined && literalDivisor !== 0) return body
      return q`(CASE WHEN ${wideD} = 0 THEN NULL ELSE ${body} END)`
    })
  },
  'num.rem': (args, ctx) => {
    const [nNode, dNode, onZeroNode] = args
    const onZero =
      Node.$is('Lit')(onZeroNode) && isOnZero(onZeroNode.value) ? onZeroNode.value : 'refuse'
    if (![nNode!, dNode!].every(arg => isIntegerTerm(arg) || isIntegerLiteral(arg))) {
      return unsupported(
        'num.rem needs operands that are integers whatever the row holds: a Schema.Int, Decimal or Money column, or an integer literal',
      )
    }
    const literalDivisor =
      Node.$is('Lit')(dNode) && typeof dNode.value === 'number' && Number.isSafeInteger(dNode.value)
        ? dNode.value
        : undefined
    if (onZero === 'refuse' && (literalDivisor === undefined || literalDivisor === 0)) {
      return unsupported('num.rem with a non-literal divisor requires { onZero: "null" } in SQL')
    }
    return both([nNode!, dNode!], ctx, (left, right) =>
      literalDivisor !== undefined && literalDivisor !== 0
        ? q`(${left} % ${right})`
        : q`(CASE WHEN ${right} = 0 THEN NULL ELSE (${left} % ${right}) END)`,
    )
  },
  'time.addDays': days('time.addDays', exact('+')),
  'time.daysBetween': days('time.daysBetween', exact('-')),
  // A literal is cast `bigint` on Postgres, which cannot type a parameter beside `BETWEEN` alone.
  'time.startOfMonth': days('time.startOfMonth', (args, ctx) =>
    one(args, ctx, d => startOfMonthSql(ctx.dialect, typedArm(ctx.dialect, args[0]!, d))),
  ),
  'time.addMonths': days('time.addMonths', (args, ctx) =>
    both(args, ctx, (d, n) =>
      addMonthsSql(
        ctx.dialect,
        typedArm(ctx.dialect, args[0]!, d),
        typedArm(ctx.dialect, args[1]!, n),
      ),
    ),
  ),
  'time.overlaps': days('time.overlaps', (args, ctx) => {
    const [s1, e1, s2, e2] = args
    if (s1 === undefined || e1 === undefined || s2 === undefined || e2 === undefined) {
      return unsupported('time.overlaps takes 4 arguments')
    }
    if (args.some(arg => Node.$is('Lit')(arg) && (arg.value === null || arg.value === undefined))) {
      return Result.succeed(q`NULL`)
    }
    return Result.flatMap(ctx.lower(s1), a =>
      Result.flatMap(ctx.lower(e1), b =>
        Result.flatMap(ctx.lower(s2), c =>
          Result.map(ctx.lower(e2), d => {
            // Skip `IS NULL` on non-null literals so Postgres never sees an untyped `($n) IS NULL`.
            const checks = (
              [
                [s1, a],
                [e1, b],
                [s2, c],
                [e2, d],
              ] as const
            )
              .filter(([node]) => !Node.$is('Lit')(node))
              .map(([, sql]) => q`(${sql}) IS NULL`)
            const cmp = q`((${a}) < (${d}) AND (${c}) < (${b}))`
            return checks.length === 0
              ? cmp
              : q`(CASE WHEN ${joined(checks, ' OR ')} THEN NULL ELSE ${cmp} END)`
          }),
        ),
      ),
    )
  }),
  'str.len': (args, ctx) =>
    one(args, ctx, s =>
      guardNul(ctx, [[args[0]!, s]], q`${byDialect('char_length', 'length')(ctx.dialect)}(${s})`),
    ),
  'str.startsWith': (args, ctx) =>
    both(args, ctx, (s, prefix) =>
      guardNul(
        ctx,
        [
          [args[0]!, s],
          [args[1]!, prefix],
        ],
        ctx.dialect === 'postgres'
          ? q`(LEFT(${s}, char_length(${prefix})) = ${prefix})`
          : q`(substr(${s}, 1, length(${prefix})) COLLATE BINARY = ${prefix})`,
      ),
    ),
  'str.endsWith': (args, ctx) =>
    both(args, ctx, (s, suffix) =>
      guardNul(
        ctx,
        [
          [args[0]!, s],
          [args[1]!, suffix],
        ],
        ctx.dialect === 'postgres'
          ? q`(RIGHT(${s}, char_length(${suffix})) = ${suffix})`
          : q`(CASE WHEN (${s}) IS NULL OR (${suffix}) IS NULL THEN NULL ELSE (length(${suffix}) = 0 OR substr(${s}, -length(${suffix})) COLLATE BINARY = ${suffix}) END)`,
      ),
    ),
  'str.contains': (args, ctx) =>
    both(args, ctx, (s, sub) =>
      guardNul(
        ctx,
        [
          [args[0]!, s],
          [args[1]!, sub],
        ],
        q`(${byDialect('strpos', 'instr')(ctx.dialect)}(${s}, ${sub}) > 0)`,
      ),
    ),
  'arr.count': (args, ctx) =>
    Option.match(literalLength(args[0]!), {
      onSome: length => literal(length),
      onNone: () =>
        Result.flatMap(listOfCells('arr.count', args[0]!, ctx), () =>
          one(args, ctx, a => arrayLength(ctx.dialect, a)),
        ),
    }),
  'arr.isEmpty': (args, ctx) =>
    Option.match(literalLength(args[0]!), {
      onSome: length => literal(length === 0),
      onNone: () =>
        Result.flatMap(listOfCells('arr.isEmpty', args[0]!, ctx), () =>
          one(args, ctx, a => q`(${arrayLength(ctx.dialect, a)} = 0)`),
        ),
    }),
  // Evaluation refuses a needle or any element holding a NUL or a number that is not
  // finite, wherever a match is (#709 items 2 and 5): those are tested before the match.
  'arr.has': oneKind('arr.has', (args, ctx) =>
    both(args, ctx, (list, value) => {
      const hazards = elementHazards(args[0]!)
      const needleRefuses = combineChecks([
        ...operandScreens(ctx.dialect, [[args[1]!, value]], { nul: true, nan: false }),
        ...nonFiniteScreens(ctx.dialect, [[args[1]!, value]]),
      ])
      const refusing = (elementRefuses: Sql, answer: Sql) =>
        needleRefuses.length === 0 && elementRefuses.length === 0
          ? answer
          : q`(CASE${needleRefuses.length === 0 ? [] : q` WHEN ${needleRefuses} THEN NULL`}${
              elementRefuses.length === 0 ? [] : q` WHEN ${elementRefuses} THEN NULL`
            } ELSE ${answer} END)`
      if (ctx.dialect === 'postgres') {
        // Postgres stores no NUL; a `double precision[]` holds infinities and NaN.
        const elementRefuses = hazards.nonFinite
          ? q`EXISTS (SELECT 1 FROM unnest(${list}) AS "__each"("value") WHERE "__each"."value" IN ('Infinity'::float8, '-Infinity'::float8, 'NaN'::float8))`
          : []
        return nullDecides(
          [
            [args[0]!, list],
            [args[1]!, value],
          ],
          refusing(elementRefuses, q`COALESCE(${value} = ANY(${list}), FALSE)`),
        )
      }
      // `json_each` has columns of its own (`value`, `key`, `type`, `json`, `path` and more),
      // which an unqualified column of the row's would name inside the subquery, its
      // argument included. The row's list and needle are read in a derived table that
      // has no FROM of its own, so they name the row's columns, and the rest is qualified.
      const needle = q`"__has"."needle"`
      const element = q`"__each"."value"`
      const type = q`"__each"."type"`
      const each = (where: Sql) =>
        q`EXISTS (SELECT 1 FROM (SELECT ${list} AS "list", ${value} AS "needle") AS "__has", json_each("__has"."list") AS "__each" WHERE ${where})`
      const elementRefuses = [
        ...(hazards.nul ? [q`(${type} = 'text' AND instr(${element}, char(0)) > 0)`] : []),
        ...(hazards.nonFinite ? [q`(${type} = 'real' AND abs(${element}) = 9e999)`] : []),
      ]
      return q`(CASE WHEN (${list}) IS NULL OR (${value}) IS NULL THEN NULL ELSE ${refusing(
        elementRefuses.length === 0 ? [] : each(joined(elementRefuses, ' OR ')),
        each(hasMatch(needleKind(args[1]!), element, type, needle)),
      )} END)`
    }),
  ),
  'arr.append': () => listWrite('arr.append'),
  'arr.include': () => listWrite('arr.include'),
  'arr.exclude': () => listWrite('arr.exclude'),
  'arr.move': () => listWrite('arr.move'),
  'arr.at': () =>
    unsupported(
      'arr.at: an element of a list held in a column at an index is not read by SQL; read the list in memory, or keep the elements in columns of their own',
    ),
  'arr.with': () => listWrite('arr.with'),
  'rec.make': () =>
    unsupported(
      'rec.make: a record is held in no column; SQL writes one only where a write replaces a struct or a variant whole',
    ),
  'rec.get': () =>
    unsupported(
      'rec.get: a field read off a record expression is not lowered to SQL; read a struct path directly or evaluate in memory',
    ),
  'set.union': () => listWrite('set.union'),
  'set.intersect': () => listWrite('set.intersect'),
  'set.difference': () => listWrite('set.difference'),
}
