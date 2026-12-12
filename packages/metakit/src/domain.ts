/**
 * Domain Schemas & symbolic ops (`@doeixd/metakit/domain`):
 *   - `Money` (fixed-scale integer minor units + compile-time currency safety)
 *   - `Decimal` (fixed-scale integer units + compile-time scale safety + half-even rounding)
 *   - `CalendarDay` (timezone-free epoch days)
 *   - `OrderedEnum` (totally ordered string literal enums lowered to integer ranks)
 *   - `Text` (text holding no NUL, which the checkers can prove rules over)
 *   - `Domain` annotation reader (`domainOf`)
 */
export * as Domain from './domain/annotation.js'
export * as Decimal from './domain/decimal.js'
export * as Money from './domain/money.js'
export * as CalendarDay from './domain/calendarDay.js'
export * as Id from './domain/id.js'
export * as OrderedEnum from './domain/orderedEnum.js'
export * as Ordinal from './domain/ordinal.js'
export * as Text from './domain/text.js'
export type { CalendarDayValue } from './domain/calendarDay.js'
export type { DecimalValue } from './domain/decimal.js'
export type { IdOptions, IdValue, KeyId } from './domain/id.js'
export type { MoneyValue } from './domain/money.js'
export type { OrderedEnum as OrderedEnumDef } from './domain/orderedEnum.js'
export type { OrdinalValue } from './domain/ordinal.js'
