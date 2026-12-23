import { Expr, type Node } from '@doeixd/metakit'
import { Facts } from '@doeixd/metakit/build'
import { type Option, Schema, type SchemaAST } from 'effect'
import { expectTypeOf } from 'vitest'

const term = Expr.lit(1).node
const ast = Schema.Int.ast

expectTypeOf(Facts.kindOf(term)).toEqualTypeOf<Option.Option<Node.ValueKind>>()
expectTypeOf(Facts.cannotRefuse(term)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isSafeRead(term)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isPortableRead(term)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isIntegerTerm(term)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isAlwaysInteger(term)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isIntegerLiteral(term)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.fractionBesideInteger(term)).toEqualTypeOf<boolean>()

expectTypeOf(Facts.membersOf(ast)).toEqualTypeOf<Facts.Members>()
expectTypeOf(Facts.membersOf(ast).members).toEqualTypeOf<ReadonlyArray<SchemaAST.AST>>()
expectTypeOf(Facts.membersOf(ast).checks).toEqualTypeOf<ReadonlyArray<SchemaAST.Check<unknown>>>()
expectTypeOf(Facts.membersDroppingChecks(ast)).toEqualTypeOf<ReadonlyArray<SchemaAST.AST>>()
expectTypeOf(Facts.isFiniteNumber(ast)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isInteger(ast)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isText(ast)).toEqualTypeOf<boolean>()
expectTypeOf(Facts.textChecksOf(ast)).toEqualTypeOf<Facts.TextChecks>()
expectTypeOf(Facts.maxAbsOfAst(ast)).toEqualTypeOf<Option.Option<number>>()
expectTypeOf<Facts.TextChecks>().toEqualTypeOf<{
  readonly minLength: number
  readonly maxLength: number
  readonly nulFree: boolean
  readonly modelled: boolean
}>()

expectTypeOf(Facts.isSafeNumber('1')).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isPortableValue('1')).toEqualTypeOf<boolean>()
expectTypeOf(Facts.isFraction('1')).toEqualTypeOf<boolean>()

// @ts-expect-error kindOf needs a node
Facts.kindOf(ast)
// @ts-expect-error cannotRefuse needs a node
Facts.cannotRefuse(ast)
// @ts-expect-error isSafeRead needs a node
Facts.isSafeRead(ast)
// @ts-expect-error isPortableRead needs a node
Facts.isPortableRead(ast)
// @ts-expect-error isIntegerTerm needs a node
Facts.isIntegerTerm(ast)
// @ts-expect-error isAlwaysInteger needs a node
Facts.isAlwaysInteger(ast)
// @ts-expect-error isIntegerLiteral needs a node
Facts.isIntegerLiteral(ast)
// @ts-expect-error fractionBesideInteger needs a node
Facts.fractionBesideInteger(ast)
// @ts-expect-error membersOf needs a Schema AST
Facts.membersOf(term)
// @ts-expect-error membersDroppingChecks needs a Schema AST
Facts.membersDroppingChecks(term)
// @ts-expect-error isFiniteNumber needs a Schema AST
Facts.isFiniteNumber(term)
// @ts-expect-error isInteger needs a Schema AST
Facts.isInteger(term)
// @ts-expect-error isText needs a Schema AST
Facts.isText(term)
// @ts-expect-error textChecksOf needs a Schema AST
Facts.textChecksOf(term)
// @ts-expect-error maxAbsOfAst needs a Schema AST
Facts.maxAbsOfAst(term)
// @ts-expect-error TextChecks also reports whether all checks are modelled
const missingCheck: Facts.TextChecks = { minLength: 0, maxLength: 10, nulFree: true }
void missingCheck
// @ts-expect-error isSafeNumber requires a value
Facts.isSafeNumber()
// @ts-expect-error isPortableValue requires a value
Facts.isPortableValue()
// @ts-expect-error isFraction requires a value
Facts.isFraction()
// @ts-expect-error facts used by the reference readers internally stay private
Facts.callCannotRefuse
