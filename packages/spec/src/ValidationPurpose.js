import { ValidationError } from './ValidationError.js';
import { CODES } from './errorCodes.js';

// WHICH question a validation is asking. Rules that exist to answer one
// question are skipped when a different one is being asked; every rule about
// the spec's own shape runs under all of them. An unknown purpose is refused at
// the door, never treated as a weaker question.
//
//   REGISTRATION — this spec is being submitted to the network. It must say how
//     many copies run and where, so the placement family applies in full, and it
//     is about to be broadcast, so the confidentiality rules apply: fields that
//     must never travel in the clear are refused unless the caller states that
//     the spec will be sealed.
//
//   SESSION — one copy on one node (the playground). The placement question has
//     no meaning, and nothing is broadcast, so the confidentiality rules have
//     nothing to protect.
//
//   INSPECTION — reading a document that already exists: a stored spec, a
//     relayed one, the cleartext that came out of an envelope, or a draft on an
//     operator's disk. Not an acceptance decision, so submission-only rules do
//     not run. Refusing to parse a document does not unpublish it.
//
// The distinction matters because the confidentiality rules take an `encrypted`
// answer from the caller, and only REGISTRATION is a caller that has one. Under
// the other two the question is not asked, so nothing has to invent an answer.
export const ValidationPurpose = Object.freeze({
  REGISTRATION: 'registration',
  SESSION: 'session',
  INSPECTION: 'inspection',
});

/**
 * Refuse a purpose this library does not define. An unknown purpose is never
 * treated as a weaker question: every door that reads `context.purpose` asks
 * this before reading it.
 *
 * @param {unknown} purpose - any value: `context.purpose`, or undefined for the default
 * @throws {ValidationError} UNKNOWN_VALIDATION_PURPOSE
 */
export function assertKnownPurpose(purpose) {
  if (purpose === undefined || Object.values(ValidationPurpose).includes(/** @type {typeof ValidationPurpose[keyof typeof ValidationPurpose]} */ (purpose))) return;
  throw new ValidationError([{
    path: [],
    code: CODES.UNKNOWN_VALIDATION_PURPOSE,
    message: `Unknown validation purpose "${purpose}"`,
    meta: { purpose, allowed: Object.values(ValidationPurpose) },
    value: purpose,
  }]);
}
