# Schema.Array, Effect's Array and Arr: which one for a list

You have a list on your state, order lines say, and a rule about it: "some line asks for more than the stock holds". Three things in your imports can touch that list: `Schema.Array` and the `Array` module, both from Effect, and `Arr`, from `@doeixd/metakit`. They look like rivals, and they are not. Each answers a different question about the list. Pick the wrong one for a rule and you cannot ask "is the Submit button allowed yet?" before the user finishes, write the same rule as a database constraint, or ask a solver whether the rule can ever break (that last check is called proving the rule).

In short: `Schema.Array` says what a list is, Effect's `Array` runs code over a list now, and `Arr` writes a question about a list as data that other tools can read. MetaKit (`@doeixd/metakit`) is the package that holds `Arr`. The rest of this page shows each doing the same job and what you get from it.

## The same rule with Effect's `Array` and with `Arr`

Effect's `Array.some` takes a real array and a function, runs the function on each element and returns the answer. `Arr.any` takes a path into your state (`Path.from(Order)` gives one typed accessor per field of a Schema, so `state.lines` points at the list) and a function, and returns an expression: a piece of data that describes the question. `Ord.gt` is MetaKit's "greater than", written as data too. This block runs both on the same order, and the comments show what each line returns:

```ts
import { Array, Schema } from 'effect'
import { Arr, Expr, Ord, Path } from '@doeixd/metakit'

const Line = Schema.Struct({ sku: Schema.String, qty: Schema.Int, stock: Schema.Int })
const Order = Schema.Struct({ lines: Schema.Array(Line) })
const order = { lines: [{ sku: 'A', qty: 5, stock: 3 }] }

const state = Path.from(Order)
const overStock = Arr.any(state.lines, each => Ord.gt(each.qty, each.stock))

Array.some(order.lines, line => line.qty > line.stock) // true
Expr.eval(overStock, order) // true
Expr.show(overStock) // 'any(lines where (element.qty > element.stock))'
```

`Expr.eval` runs an expression on a value. `Array.some` and `Expr.eval` both return `true`. `Expr.show` is the part Effect's `Array` cannot give you: `overStock` is not a result, it is a description you can print.

What happened: the arrow you gave `Arr.any` ran once, while `overStock` was built, not once per line. It received `each`, a stand-in for "an element" that records which fields you read. `Ord.gt(each.qty, each.stock)` recorded "this field is greater than that field" and returned. `Expr.eval` then walks the recorded question over the real order. The arrow you give `Array.some` is a closure, and nothing but running it can tell you what it does.

## What you can do with the description

Because `overStock` is data, anything can read it. Each of these is a call you can make today.

```ts
import * as Compile from '@doeixd/metakit/compile'

Expr.reads(overStock) // Option.some([['lines', '*', 'qty'], ['lines', '*', 'stock']])
Expr.judge(overStock, {}) // Unknown: missing environment lines.*.qty, lines.*.stock
Expr.judge(overStock, { lines: [] }) // False
Compile.expr(overStock)(order) // { ok: true, value: true }
```

- `Expr.reads` returns the fields the question reads (the `*` means "every element"). A page can use it to ship only the fields a rule needs.
- `Expr.judge` decides a question from partial data, an object that may leave fields out. It returns a `Verdict`: `True`, `False` or `Unknown`. `Unknown` means "cannot tell yet", not "no": with nothing known the answer could still be either. With `lines: []` it is `False`, since no line can be over stock. You use this to disable a Submit button before the user has filled the form.
- `Compile.expr` returns a plain function over plain objects. `Compile.source` prints the same function as a JavaScript module that imports no Effect, so a page can carry it without the library.
- `Sql.toWhere` and `Sql.toCheck` (`@doeixd/metakit/sql`) write a rule as SQL for a database. They apply to rules over the rows of a table; a list stored inside a single column is refused with an error that names it.
- `Prove.invariant` and `Prove.transition` (`@doeixd/metakit/prove`) ask a solver, a program that searches for a counterexample, whether a rule can ever break. `Expr.explain` says which part of a question decides a verdict.

None of this works on `Array.some(order.lines, line => line.qty > line.stock)`. A JavaScript closure cannot be sent to a database, proved against, judged on partial data or asked which fields it reads. So a rule that is part of your definition of the application (a guard, the condition that must hold before a state change; a value derived from the state; a policy) is written with `Arr`.

## Why Effect's `Array` stays

Plain code runs over real arrays all the time: formatting a list for display, sorting rows for a table, grouping a response. That code wants the answer now, with any JavaScript in the closure, and `Arr` cannot format a string or sort by a custom comparison. Effect's `Array` is the right tool there, and `Arr` does not replace it.

## What Schema.Array does that neither does

`Schema.Array(Line)` describes a value: what a list of lines looks like, how it decodes from JSON, encodes back, and what it checks. It does not ask a question about one list. A length limit is an ordinary Schema check:

```ts
const Cart = Schema.Array(Line).check(Schema.isMaxLength(2))
Schema.decodeUnknownOption(Cart)([])
```

MetaKit builds on Schema and does not replace it: your Schemas stay the one authority on the shape of data, and `Path.from(Order)` read `Order` above to type `state.lines`.

When the rows of a list are unique by a key, say one line per SKU, declare that with `Arr.keyed(Line, each => each.sku)`. It is itself a Schema: an array declaration with a uniqueness check, decoding into a `Keyed` list, which finds, adds and removes a row by key without copying the others. Add a length check the same way as any array.

```ts
import * as Keyed from '@doeixd/metakit/keyed'

const Lines = Arr.keyed(Line, each => each.sku).check(Schema.isMaxLength(2))
const decode = Schema.decodeUnknownOption(Lines)
const row = (sku: string) => ({ sku, qty: 1, stock: 1 })

decode([row('A'), row('B')])
decode([row('A'), row('A')])
decode([row('A'), row('B'), row('C')])
Keyed.toArray(Schema.decodeUnknownSync(Lines)([row('A')]))
```

The first decode succeeds, the second returns `None` because `A` appears twice, and the third returns `None` because three rows pass the bound of two. The last line returns the plain array of rows, `[{ sku: 'A', qty: 1, stock: 1 }]`. `Arr.any(state.lines, ...)` reads a keyed list like any other, so the same rule works on `Lines`.

## How they meet

They are not three separate worlds. `Arr`'s readers read your Schema's checks: the prover reads the `isMaxLength` above, so it can tell you whether an `append` to a bounded keyed list can pass the bound, with a counterexample if it can. And because the key is declared on the Schema, a transition that appends a row whose key a row already holds is refused as a duplicate, which a prover can also use.

## Where `Arr` differs from Effect's `Array`

`Arr` keeps Effect's names and shapes: `any`, `every`, `count`, `find`, `keep` (Effect's `filter`), `reduce`. Each works data-first (`Arr.any(list, test)`) or with Effect’s `pipe` (`pipe(list, Arr.any(test))`), as Effect's functions do through `Function.dual`. `Ord.order(schema)` and `Eq.equivalence(schema)` give you Effect `Order` and `Equivalence` values derived from MetaKit's own operators, so ordinary Effect code and a definition agree on what "less than" means.

It differs in four ways, each so every reader gives one answer:

- **Absence is three-valued.** If the list itself is `null`, `Arr.any`, `Arr.sum` and the other folds give `null`, not `false` or `0`: `Expr.eval` returns `null`, and no error is thrown. If a test returns `null` for one element, that element does not count as passing. Handle absence first with `Opt.isNone` or `Opt.getOrElse`.
- **`NaN` and text holding a NUL character (`\u0000`) are refused.** Ordering or equality over them gives a refusal, an answer that says "I will not answer this" and names a reason, because databases disagree on what they mean. `Expr.evalResult` returns the refusal; `Expr.eval` throws it.
- **Sums are checked.** `Arr.sum` refuses a total past the safe integers (±(2^53−1)) instead of returning a rounded number.
- **A reader can say it does not know.** Over partial data the answer is a value, `null`, a refusal, or `Unknown`, and `Unknown` is never confused with `null`.

[Core semantics](./semantics.md) has the rules for all four and what each reader does with a refusal.

## Which do I use?

| You are writing | Use |
| --- | --- |
| The shape of a list, how it decodes and what it checks | `Schema.Array` |
| A list whose rows are unique by a key | `Arr.keyed` |
| Host code that only runs: display, sorting, grouping | Effect's `Array` |
| A guard, derived value, policy or write over a list | `Arr` |

If a rule might ever run in a database, a form or a prover, write it with `Arr` from the start: rewriting a closure later means writing the rule twice.

## Next

- Want the other list and record operators, `For`, `Rec` and `Opt`? Read [Rules over records and lists](./records-and-lists.md).
- Want to see one rule reach SQL, a form and a proof? Read [Getting started](./getting-started.md).
- Want the exact rules for null, refusal and `Unknown`? Read [Core semantics](./semantics.md).
