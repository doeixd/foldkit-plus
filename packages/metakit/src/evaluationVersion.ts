/**
 * The version of what `evalNode` gives for a term: bump it where a change to
 * evaluation could change an outcome (a value, a null or a refusal's reason),
 * so a stored proof or lowering about outcomes is not served for the new evaluator.
 * Kept in its own shared module so `Target.identity` does not pull the evaluator.
 */
export const EVALUATION_VERSION = 36
