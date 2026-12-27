/**
 * Every way a program stores a value it read whole: a term given to a place, or a write of its own.
 * `stored-parts.test.ts` runs each in every reader. A function of a namespace below that is used by
 * no way, and not said to store no part of what it is given, fails its census.
 */
import * as Core from '@doeixd/metakit'
import * as Compile from '@doeixd/metakit/compile'
import * as Fn from '@doeixd/metakit/fn'
import * as Keyed from '@doeixd/metakit/keyed'
import * as MachineNs from '@doeixd/metakit/machine'
import * as Migration from '@doeixd/metakit/migration'
import * as Operation from '@doeixd/metakit/operation'
import { Formatter, Option, Result, Schema, SchemaAST } from 'effect'

const used = new Set<string>()
/** The namespace, each name noted in `used` when a way takes it. */
const noted = <N extends object>(name: string, namespace: N): N =>
  new Proxy(
    { ...namespace },
    {
      get: (names, key) => {
        used.add(`${name}.${String(key)}`)
        return Reflect.get(names, key)
      },
    },
  )
const Arr = noted('Arr', Core.Arr)
const Expr = noted('Expr', Core.Expr)
const Opt = noted('Opt', Core.Opt)
const Rec = noted('Rec', Core.Rec)
const Sets = noted('Sets', Core.Sets)
const Transition = noted('Transition', Core.Transition)
const Machine = noted('Machine', MachineNs)

const namespaces: Readonly<Record<string, object>> = {
  Arr: Core.Arr,
  Expr: Core.Expr,
  Opt: Core.Opt,
  Rec: Core.Rec,
  Sets: Core.Sets,
  Transition: Core.Transition,
  Machine: MachineNs,
}
/** Every function of those namespaces but the operators' own records, which are no functions. */
export const storingFunctions = (): ReadonlyArray<string> =>
  Object.entries(namespaces).flatMap(([name, namespace]) =>
    Object.entries(namespace).flatMap(([key, value]) =>
      typeof value === 'function' ? [`${name}.${key}`] : [],
    ),
  )
export const usedByAWay = (name: string): boolean => used.has(name)

const { Array: List, Int, NullOr, Struct, TaggedStruct, Union } = Schema
const { some } = Option

/** The record the types see. A drawn one, of the same two fields under other Schemas, takes its place at run. */
export const Seen = Struct({ n: Schema.Option(NullOr(Int)), k: Int })
export type Seen = typeof Seen.Type

/** The places a way reads and writes, all of the record `S`. */
const placesOf = (S: typeof Seen) => {
  const Holder = Struct({ v: S, z: Int })
  const Row = Struct({ id: Schema.String, v: S, z: Int })
  const Rows = Arr.keyed(Row, row => row.id)
  const Tagged = Union([TaggedStruct('A', { v: S }), TaggedStruct('B', { z: Int })])
  const State = Struct({
    a: S,
    w: S,
    yes: Schema.Boolean,
    which: Schema.Literals(['p', 'q']),
    there: NullOr(S),
    nothing: NullOr(S),
    maybe: Schema.Option(S),
    list: List(S),
    empty: List(S),
    holder: Holder,
    holds: Holder,
    holders: List(Holder),
    tagged: Tagged,
    rows: Rows,
    noRows: Rows,
    plainRows: List(Row),
    set: Sets.of(S),
    others: Sets.of(S),
  })
  return { Holder, Row, Rows, Tagged, State }
}
type Places = ReturnType<typeof placesOf>
export type State = Places['State']
type From = Core.Path.PathAccessor<State['Type'], State['Type']>

/** What a reader made of a way: the stored value, or the text it refused with. */
export type Outcome =
  | { readonly _tag: 'Stored'; readonly value: unknown }
  | { readonly _tag: 'Refused'; readonly why: string }
const stored = (value: unknown): Outcome => ({ _tag: 'Stored', value })
const refused = (why: unknown): Outcome => ({ _tag: 'Refused', why: Formatter.formatJson(why) })

/** What a way stores, and what each reader makes of it. */
export interface Way {
  readonly want: unknown
  readonly readers: Readonly<Record<string, () => Outcome>>
}

/** A transition's field `at` after a step, and after a compiled one. */
const stepped = <State, Input extends object>(
  transition: () => Core.Transition.Transition<State, Input>,
  state: NoInfer<State>,
  input: NoInfer<Input>,
  at: (state: State) => unknown,
  foreign?: Core.Node.ForeignImplementations,
): Way['readers'] => ({
  step: () =>
    Result.match(
      Transition.step(transition(), state, input, {}, foreign === undefined ? {} : { foreign }),
      { onFailure: refused, onSuccess: after => stored(at(after.state)) },
    ),
  ...(foreign === undefined
    ? {
        'compiled step': () => {
          // cast: the compiled step takes and gives the state as it is held, which these values are
          const run = Compile.transition(transition()) as unknown as (
            state: State,
            input: Input,
          ) => { readonly ok: true; readonly state: State } | { readonly ok: false }
          const after = run(state, input)
          return after.ok ? stored(at(after.state)) : refused(after)
        },
      }
    : {}),
})

/** Whether a value of `ast` may be a list, which an operation of one's own neither takes nor answers. */
const holdsList = (ast: SchemaAST.AST): boolean =>
  SchemaAST.isArrays(ast) || (SchemaAST.isUnion(ast) && ast.types.some(holdsList))

/** The ways for records of `S`, over a state holding `held` and `none`, two values of it. */
export const waysOf = (S: typeof Seen, held: Seen, none: Seen) => {
  const { Holder, Row, Rows, State } = placesOf(S)
  const row = (id: string, v: Seen, z = 1) => ({ id, v, z })
  const state: State['Type'] = {
    a: held,
    w: none,
    yes: true,
    which: 'p',
    there: held,
    nothing: null,
    maybe: some(held),
    list: [none, held],
    empty: [],
    holder: { v: none, z: 1 },
    holds: { v: held, z: 1 },
    holders: [{ v: held, z: 1 }],
    tagged: { _tag: 'A', v: held },
    rows: Keyed.make(Rows, [row('a', none), row('b', held)]),
    noRows: Keyed.make(Rows, []),
    plainRows: [],
    set: new Set([held]),
    others: new Set([none]),
  }
  const Alone = Struct({ v: S })
  const Nothing = Struct({})
  const term = (given: Schema.Top, read: (from: From) => unknown, want: unknown): Way => {
    // cast: a reader gives any term to the place of its Schema, whose type is taken to be the record's
    const into = given as typeof S
    // cast: the term fits that place whatever its type, and the path it is given holds the state's fields
    const value = read as (from: unknown) => never
    const box = Struct({ o: into })
    const start = { ...state, out: null }
    const inPart = () =>
      Transition.make({
        state: Struct({ ...State.fields, out: NullOr(box) }),
        input: Nothing,
        apply: ({ state: from }) => [Transition.set(from.out, Rec.make(box, { o: value(from) }))],
      })
    const migration = () =>
      Migration.make({
        from: State,
        to: box,
        transform: ({ from }) => Rec.make(box, { o: value(from) }),
      })
    const outOf = (after: { readonly out: { readonly o: unknown } | null }) => after.out?.o
    const { step, 'compiled step': compiled } = stepped(inPart, start, {}, outOf)
    const inParts: Way['readers'] = {
      'a step, in a part': step!,
      'a compiled step, in a part': compiled!,
      migration: () =>
        Result.match(Migration.run(migration(), state), {
          onFailure: refused,
          onSuccess: to => stored(to.o),
        }),
      'compiled migration': () => {
        const to = Compile.migration(migration())(state)
        return to.ok ? stored(to.value.o) : refused(to)
      },
    }
    // An Option of the record and a field that may be absent are places in a record alone.
    if (SchemaAST.isOptional(into.ast) || Option.isSome(Core.Path.optionInner(into.ast)))
      return { want, readers: inParts }
    const whole = Struct({ ...State.fields, out: NullOr(into) })
    const set = (through: (value: never) => never, foreign?: Core.Node.ForeignImplementations) =>
      stepped(
        () =>
          Transition.make({
            state: whole,
            input: Nothing,
            apply: ({ state: from }) => [Transition.set(from.out, through(value(from)))],
          }),
        start,
        {},
        after => after.out,
        foreign,
      )
    const operation = () =>
      Operation.define({
        id: 'test/same',
        version: 1,
        args: [into],
        returns: into,
        nulls: 'strict',
      })
    const derived = () =>
      Operation.derived({
        id: 'test/derived',
        version: 1,
        definition: Fn.make({ x: into }, ({ x }) => x).returns(into),
        args: ({ x }) => [x],
      })
    const returned = () => Fn.make({ from: State }, ({ from }) => value(from)).returns(into)
    const readers: Way['readers'] = {
      ...inParts,
      ...set(same => same),
      'a step of what is left where a part is known': () => {
        // cast: the term left is given to the place the term is
        const left = (given: never) =>
          Expr.residualize(given, { state: { yes: true, which: 'p' } } as never) as never
        return set(left).step!()
      },
      'a step of what is left where all is known': () => {
        // cast: as above
        const left = (given: never) => Expr.residualize(given, { state } as never) as never
        return set(left).step!()
      },
      'a result': () =>
        Result.match(
          Fn.runChecked(returned(), { from: { ...state, rows: state.rows.toArray(), noRows: [] } }),
          {
            onFailure: ({ message }) => refused(message),
            onSuccess: stored,
          },
        ),
    }
    if (holdsList(into.ast)) return { want, readers }
    return {
      want,
      readers: {
        ...readers,
        'an operation': () => {
          const same = operation()
          // cast: the result of the operation fits the place as its argument does
          const through = (given: never) => same(given) as never
          const impl = Operation.implement(same, x => x)
          return set(through, Operation.implementations('test', impl)).step!()
        },
        'a derived operation': () => {
          const same = derived()
          // cast: as above
          const through = (given: never) => same(given) as never
          return set(through, Operation.implementations('test', same.implementation)).step!()
        },
      },
    }
  }
  const terms: Readonly<Record<string, Way>> = {
    'the value itself': term(S, $ => $.a, held),
    'to a place that may be null': term(NullOr(S), $ => $.a, held),
    'to an Option': term(Schema.Option(S), $ => $.a, some(held)),
    'to a field that may be absent': term(Schema.optionalKey(S), $ => $.a, held),
    'to a union with a text': term(Union([S, Schema.String]), $ => $.a, held),
    'to a record that says more': term(
      Struct({ ...S.fields, more: Schema.optionalKey(Schema.String) }),
      $ => $.a,
      held,
    ),
    'from an Option': term(NullOr(S), $ => $.maybe, held),
    'a list': term(List(S), $ => $.list, [none, held]),
    'a list to a NonEmptyArray': term(Schema.NonEmptyArray(S), $ => $.list, [none, held]),
    'a list to a list with a check': term(List(S).check(Schema.isMaxLength(9)), $ => $.list, [
      none,
      held,
    ]),
    'a keyed list to a plain list': term(List(Row), $ => $.rows, [row('a', none), row('b', held)]),
    'a union': term(NullOr(placesOf(S).Tagged), $ => $.tagged, { _tag: 'A', v: held }),
    'Expr.when': term(S, $ => Expr.when($.yes, { then: $.a, else: $.w }), held),
    'Expr.match': term(S, $ => Expr.match($.which, { p: $.a, q: $.w }), held),
    'Expr.matchOrElse': term(S, $ => Expr.matchOrElse($.which, { q: $.w }, $.a), held),
    'Expr.matchTags': term(S, $ => Expr.matchTags($.tagged, { A: at => at.v }, $.w), held),
    'Expr.matchTagsExhaustive': term(
      S,
      $ => Expr.matchTagsExhaustive($.tagged, { A: at => at.v, B: () => $.w }),
      held,
    ),
    'Opt.getOrElse of what is there': term(S, $ => Opt.getOrElse($.there, $.w), held),
    'Opt.getOrElse of nothing': term(S, $ => Opt.getOrElse($.nothing, $.a), held),
    'Opt.map': term(NullOr(Alone), $ => Opt.map($.there, v => Rec.make(Alone, { v })), { v: held }),
    'Opt.match': term(S, $ => Opt.match($.there, { onNone: () => $.w, onSome: v => v }), held),
    'Opt.filter': term(NullOr(S), $ => Opt.filter($.there, () => $.yes), held),
    'Rec.make': term(Alone, $ => Rec.make(Alone, { v: $.a }), { v: held }),
    'Rec.make of a computed part': term(
      Alone,
      $ => Rec.make(Alone, { v: Opt.getOrElse($.there, $.w) }),
      { v: held },
    ),
    'Rec.get of a made record': term(
      S,
      $ => Rec.get(Rec.make(Alone, { v: $.a }), made => made.v),
      held,
    ),
    'Rec.get of a chosen record': term(
      S,
      $ => Rec.get(Expr.when($.yes, { then: $.holds, else: $.holder }), each => each.v),
      held,
    ),
    'Rec.with that part': term(Holder, $ => Rec.with($.holder, { v: $.a }), { v: held, z: 1 }),
    'Rec.with another part': term(Holder, $ => Rec.with($.holds, { z: 2 }), { v: held, z: 2 }),
    'Rec.pick': term(Alone, $ => Rec.pick($.holds, each => [each.v]), { v: held }),
    'Rec.omit': term(Alone, $ => Rec.omit($.holds, each => [each.z]), { v: held }),
    'Rec.merge': term(
      Holder,
      $ =>
        Rec.merge(
          $.holder,
          Rec.pick($.holds, each => [each.v]),
        ),
      { v: held, z: 1 },
    ),
    'Arr.make': term(List(S), $ => Arr.make(List(S), [$.a, $.w]), [held, none]),
    'Arr.make of a tuple': term(
      Schema.Tuple([S, S]),
      $ => Arr.make(Schema.Tuple([S, S]), [$.a, $.w]),
      [held, none],
    ),
    'Arr.at': term(NullOr(S), $ => Arr.at($.list, 1), held),
    'Arr.at of a row, changed': term(
      NullOr(Holder),
      $ => Opt.map(Arr.at($.holders, 0), each => Rec.with(each, { z: 3 })),
      { v: held, z: 3 },
    ),
    'Arr.with': term(NullOr(List(S)), $ => Arr.with($.list, 0, $.a), [held, held]),
    'Arr.keep': term(List(S), $ => Arr.keep($.list, () => $.yes), [none, held]),
    'Arr.keep of a keyed list': term(List(Row), $ => Arr.keep($.rows, () => $.yes), [
      row('a', none),
      row('b', held),
    ]),
    'Arr.find': term(
      NullOr(S),
      $ =>
        Arr.find(
          $.holders,
          () => $.yes,
          each => each.v,
        ),
      held,
    ),
    'Arr.the': term(NullOr(S), $ => Arr.the($.holders, each => each.v), held),
    'Arr.the row, changed': term(
      NullOr(Holder),
      $ => Arr.the($.holders, each => Rec.with(each, { z: 3 })),
      { v: held, z: 3 },
    ),
    'Expr.lift': term(S, $ => Expr.lift($.holds, Core.Path.from(Holder).v), held),
    'Expr.opaque': term(S, $ => Expr.opaque({ name: 'same', reads: [$.a] }, () => held), held),
    'Arr.byKey': term(NullOr(Row), $ => Arr.byKey($.rows, 'b'), row('b', held)),
  }

  const Given = Struct({ given: S })
  const write = <Input extends object>(
    at: keyof State['Type'],
    want: unknown,
    transition: () => Core.Transition.Transition<State['Type'], Input>,
    input: NoInfer<Input>,
  ): Way => ({ want, readers: stepped(transition, state, input, after => after[at]) })
  const child = () =>
    Transition.make({
      state: Row,
      input: Given,
      apply: ({ state, input }) => [Transition.set(state.v, input.given)],
    })
  const replaced = () =>
    Transition.make({
      state: Row,
      input: Given,
      apply: ({ state, input }) => [
        Transition.replace(state, Row, { id: state.id, v: input.given, z: 4 }),
      ],
    })
  const aside = () =>
    Transition.make({
      state: Row,
      input: Nothing,
      apply: ({ state }) => [Transition.set(state.z, 4)],
    })
  const eachRow = () =>
    Machine.each(
      Core.Path.from(State).rows,
      Machine.make({
        state: Row,
        transitions: { child: child(), replaced: replaced(), aside: aside() },
      }),
    ).transitions
  const inHolder = () =>
    Transition.make({
      state: Holder,
      input: Given,
      apply: ({ state, input }) => [Transition.set(state.v, input.given)],
    })
  const lifted = () =>
    Machine.lift(
      Core.Path.from(State).holder,
      Machine.make({ state: Holder, transitions: { inHolder: inHolder() } }),
    )
  const writes: Readonly<Record<string, Way>> = {
    'Transition.set of an input': write(
      'w',
      held,
      () =>
        Transition.make({
          state: State,
          input: Given,
          apply: ({ state, input }) => [Transition.set(state.w, input.given)],
        }),
      { given: held },
    ),
    'a set whole': write(
      'set',
      new Set([none]),
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.set(state.set, state.others)],
        }),
      {},
    ),
    'Transition.opaque': write(
      'w',
      held,
      () =>
        Transition.opaque({
          name: 'same',
          state: State,
          input: Nothing,
          reads: ({ state }) => [state.a],
          writes: ({ state }) => [state.w],
          run: at => ({ ...at, w: at.a }),
        }),
      {},
    ),
    'Machine.compose': write(
      'holder',
      { v: held, z: 1 },
      () =>
        Machine.compose({ state: State, transitions: {}, children: { part: lifted() } }).transitions
          .partinHolder,
      { given: held },
    ),
    'Transition.set of a field': write(
      'holder',
      { v: held, z: 1 },
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.set(state.holder.v, state.a)],
        }),
      {},
    ),
    'Transition.replace': write(
      'holder',
      { v: held, z: 4 },
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.replace(state.holder, Holder, { v: state.a, z: 4 })],
        }),
      {},
    ),
    'Transition.append': write(
      'empty',
      [held],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.append(state.empty, state.a)],
        }),
      {},
    ),
    'Transition.append beside others': write(
      'list',
      [none, held, none],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.append(state.list, state.w)],
        }),
      {},
    ),
    'Transition.append of a made row': write(
      'holders',
      [
        { v: held, z: 1 },
        { v: held, z: 2 },
      ],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.append(state.holders, { v: state.a, z: 2 })],
        }),
      {},
    ),
    'Transition.setAt': write(
      'list',
      [held, held],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.setAt(state.list, 0, state.a)],
        }),
      {},
    ),
    'Transition.removeWhere': write(
      'list',
      [none, held],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [
            Transition.removeWhere(state.list, () => Core.Bool.not(state.yes)),
          ],
        }),
      {},
    ),
    'Transition.patchWhere of that part': write(
      'holders',
      [{ v: none, z: 1 }],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [
            Transition.patchWhere(
              state.holders,
              () => state.yes,
              () => ({ v: state.w }),
            ),
          ],
        }),
      {},
    ),
    'Transition.patchWhere of another part': write(
      'holders',
      [{ v: held, z: 5 }],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [
            Transition.patchWhere(
              state.holders,
              () => state.yes,
              () => ({ z: 5 }),
            ),
          ],
        }),
      {},
    ),
    'a keyed list whole': write(
      'noRows',
      [row('a', none), row('b', held)],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.set(state.noRows, state.rows)],
        }),
      {},
    ),
    'Transition.insert': write(
      'rows',
      [row('a', none), row('b', held), row('c', held, 3)],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.insert(state.rows, { id: 'c', v: state.a, z: 3 })],
        }),
      {},
    ),
    'Transition.patch of that part': write(
      'rows',
      [row('a', held), row('b', held)],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.patch(state.rows, 'a', () => ({ v: state.a }))],
        }),
      {},
    ),
    'Transition.patch of another part': write(
      'rows',
      [row('a', none), row('b', held, 5)],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.patch(state.rows, 'b', () => ({ z: 5 }))],
        }),
      {},
    ),
    'Transition.remove': write(
      'rows',
      [row('b', held)],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.remove(state.rows, 'a')],
        }),
      {},
    ),
    'Transition.move': write(
      'rows',
      [row('b', held), row('a', none)],
      () =>
        Transition.make({
          state: State,
          input: Nothing,
          apply: ({ state }) => [Transition.move(state.rows, 'a', 1)],
        }),
      {},
    ),
    'Machine.each, a part': write('rows', [row('a', held), row('b', held)], () => eachRow().child, {
      id: 'a',
      given: held,
    }),
    'Machine.each, the row': write(
      'rows',
      [row('a', held, 4), row('b', held)],
      () => eachRow().replaced,
      {
        id: 'a',
        given: held,
      },
    ),
    'Machine.each, another part': write(
      'rows',
      [row('a', none), row('b', held, 4)],
      () => eachRow().aside,
      {
        id: 'b',
      },
    ),
    'Machine.lift': write('holder', { v: held, z: 1 }, () => lifted().transitions.inHolder, {
      given: held,
    }),
    'Transition.lift': write(
      'holder',
      { v: held, z: 1 },
      () => Transition.lift(Core.Path.from(State).holder, inHolder()),
      { given: held },
    ),
  }
  return { ...terms, ...writes }
}
