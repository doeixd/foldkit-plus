# MetaKit in algebraic terms

Suppose two discounts combine by addition up to a cap. Does swapping them change the result? If you know algebraic specification, you might write the equation *combine(x, y) = combine(y, x)* and ask which models satisfy it.

In MetaKit you can give the operation a name, declare commutativity and test a JavaScript implementation against that claim. The [discount example](../../../docs/guides/write-a-language.md#define-a-primitive-operation-and-check-its-laws) does this with a cap of 10,000. The tests pass. That gives you evidence about the inputs tried, leaving a proof for all inputs open.

## Where does each part of the specification go?

| Algebraic specification | MetaKit |
| --- | --- |
| Sort | An Effect Schema describes the values, such as `Schema.Int` for integers. |
| Signature | `Language.make` groups operations. `Operation.define` declares their input and result Schemas. |
| Term | An expression, `Expr.Expr<Env, A>`, reads an environment `Env` to compute a result of type `A`. |
| Law | `Operation.Claims` lists properties. `Conformance.checkOperation` reports evidence for claims. |
| Candidate model | `Operation.implement` gives one operation a function. `Language.complete` checks coverage. |
| Interpretation | A reader gives terms meaning. `Expr.evalResult` evaluates a term in a given environment. `Expr.judge` assesses a predicate with partial information. |

For example, calling the declared discount operation builds a term. To evaluate it, give the reader a table of functions built with `Operation.implementations`. Checking that the table covers the signature leaves open whether swapping the discounts preserves the result.

## Where does the correspondence stop?

**Operations can be partial.** Across readers, four outcomes matter. With all inputs supplied, `Expr.evalResult` returns a concrete value or `null` for absence on success. A refusal, such as arithmetic outside the safe integer range, is a failure. A reader with incomplete information, such as `Expr.judge` on a predicate, can answer `Unknown`. That describes what the reader knows. A missing input may still turn out to hold a value.

**There is one kind of binder.** A fold names the current element for its body. For example, `Arr.every` checks a predicate with each element in turn. List writes that take a body use the same binding rule. Calling a function built with `Fn.make` substitutes argument terms into its body when you build the call, so evaluation needs no new scope for parameters.

**A transforming Schema describes a conversion.** A carrier is the set of values an operation works on. `Schema.NumberFromString` decodes text such as `"42"` to the number `42`. For an operation on numbers, decode the text before the call and declare `Schema.Number`. `Operation.validate` rejects a transforming Schema in the signature.

## What can I check next?

- [Which claims can I test on a custom operation?](../../../docs/guides/custom-operations.md)
- [How do readers handle absence and refusals?](./semantics.md#1-value-domain--observable-outcomes)
