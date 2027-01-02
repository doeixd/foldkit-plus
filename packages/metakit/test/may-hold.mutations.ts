/** `pnpm mutate packages/metakit/test/may-hold.mutations.ts`: each reader of `mayHold` takes the declared answer again. */
const tests = ['packages/metakit/test/may-hold.test.ts']

const mutation = (name: string, file: string, find: string, replace: string) => ({
  name,
  edits: [{ file: `../src/${file}`, find, replace }],
  tests,
})

export default [
  {
    name: 'a foreign law excludes only absence declared by an argument Schema',
    edits: [
      {
        file: '../src/ops/lawsSchema.ts',
        find: "import { mayHold } from '../mayHold.js'",
        replace: "import { absenceOf } from '../absence.js'",
      },
      {
        file: '../src/ops/lawsSchema.ts',
        find: 'if (!allowNull && mayHold(source).noValue) return false',
        replace: 'if (!allowNull && absenceOf(source).declaresAbsence) return false',
      },
    ],
    tests,
  },
  {
    name: 'distinct count assumes a nullable related field is present unless its Schema declares null',
    edits: [
      {
        file: '../src/prove/lowerRows.ts',
        find: "import { mayHold } from '../mayHold.js'",
        replace: "import { absenceOf } from '../build.js'",
      },
      {
        file: '../src/prove/lowerRows.ts',
        find: 'if (mayHold(ast).noValue) return false',
        replace: 'if (absenceOf(ast).declaresAbsence) return false',
      },
    ],
    tests,
  },
  mutation(
    'commutativity assumes a path is non-null unless its Schema declares null',
    'transitionCommutesReasons.ts',
    'own => !mayHold(own).noValue',
    'own => !absenceOf(own).declaresAbsence',
  ),
  mutation(
    'a form a check gives no answer for is stored before one the Schema takes',
    'mayHold.ts',
    'absentWriteOf(ast, takenForms(ast), heldForms,',
    'absentWriteOf(ast, heldForms, heldForms,',
  ),
  mutation(
    'a null written where the declared form is refused by a check around it fits, says the checker',
    'abstract/fits.ts',
    'return acceptsNull && takesExactly(info.ast, storedAbsence(absentWrite))',
    'return acceptsNull',
  ),
  mutation(
    'a null is taken where a check refuses it',
    'typeAdmits.ts',
    "admits(SchemaAST.toType(ast), absence, noOther) ? 'fits'",
    "nodeAdmits(SchemaAST.toType(ast), absence, noOther) ? 'fits'",
  ),
  mutation(
    'a check that throws on an absence is one that refuses it',
    'typeAdmits.ts',
    "  } catch {\n    return 'unknown'\n",
    "  } catch {\n    return 'refused'\n",
  ),
  mutation(
    'a check around a Void is asked of the null it was given',
    'typeAdmits.ts',
    "ast._tag === 'Void' && unread('a Void')",
    "ast._tag === 'Void'",
  ),
  mutation(
    'a union asks a member after the one that settles it',
    'typeAdmits.ts',
    "mode === 'oneOf' ? 2 : 1",
    "mode === 'oneOf' ? 2 : 0",
  ),
  mutation(
    'a place whose check gives no answer for a null holds a value',
    'mayHold.ts',
    "declared || answer !== 'refused'",
    "declared || answer === 'fits'",
  ),
  mutation(
    'a null whose check gives no answer is surely taken',
    'mayHold.ts',
    "answer === 'fits' || (declared",
    "answer !== 'refused' || (declared",
  ),
  mutation(
    'a write of a null whose check gives no answer fits',
    'mayHold.ts',
    "storedAbsence(absentWrite)) === 'unknown'\n    ? 'unknown'",
    "storedAbsence(absentWrite)) === 'unknown'\n    ? 'fits'",
  ),
  mutation(
    'the checker says a null its check gives no answer for is refused',
    'abstract/fits.ts',
    "if (nullWrite === 'unknown') {",
    'if (false) {',
  ),
  mutation(
    'the prover says a null its check gives no answer for is refused',
    'prove/fits.ts',
    "if (info.nullWrite === 'unknown') throw",
    'if (false) throw',
  ),
  mutation(
    'a struct copied onto a place its check gives no answer for asks for a value there',
    'prove/transition.ts',
    "      if (info.nullWrite === 'unknown') throw nullUnsaid(info.segments)\n",
    '',
  ),
  mutation(
    'an artifact says a null fits a union whose first member gives no answer',
    'artifactResult.ts',
    "if (value === null && nullWriteOf(declared) === 'unknown') return undefined",
    '',
  ),
  mutation(
    'the abstract checker takes a field to hold a value unless its Schema declares otherwise',
    'abstract/fields.ts',
    'const nullable = under || noValue || optional',
    'const nullable = under || absence.declaresAbsence || optional',
  ),
  mutation(
    'the prover takes a field to hold a value unless its Schema declares otherwise',
    'prove/shape.ts',
    'const { noValue, absentWrite } = mayHold(ast)',
    'const { absentWrite } = mayHold(ast)\n  const noValue = kernel.declaresAbsence',
  ),
  mutation(
    'a migration in SQL drops the row whose Schema takes the null it holds',
    'sqlMigrationPrep.ts',
    "import { mayHold } from './build.js'",
    "import { absenceOf } from './build.js'\nconst mayHold = (ast: SchemaAST.AST) => ({ noValue: absenceOf(ast).declaresAbsence })",
  ),
  mutation(
    'an artifact takes a read to give no null unless its Schema declares one',
    'artifactResult.ts',
    'place: path => placeOfAst(readOf(path))',
    'place: path => ({ ast: readOf(path), mayBeNull: Option.exists(readOf(path), ast => absenceOf(ast).declaresAbsence) })',
  ),
  mutation(
    'a proof kept under an earlier evaluator is believed',
    'proofKey.ts',
    'evaluation: EVALUATION_VERSION',
    'evaluation: 0',
  ),
]
