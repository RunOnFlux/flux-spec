import { readFileSync } from 'node:fs';
import { CliError } from './errors.js';

/**
 * Read a command's input: the named file, or stdin when no file was given.
 * @param {string} [file]
 * @returns {string}
 */
export function readInput(file) {
  if (file) {
    try {
      return readFileSync(file, 'utf8');
    } catch (e) {
      throw new CliError(`cannot read file "${file}": ${e.message}`);
    }
  }
  try {
    return readFileSync(0, 'utf8');
  } catch {
    throw new CliError('no input provided. Pass a file or pipe JSON to stdin.');
  }
}

/**
 * Parse a command's input as JSON, keeping the parser's own complaint as the detail
 * line — "not valid JSON" alone does not tell an operator where to look.
 * @param {string} raw
 * @returns {*}
 */
export function parseJson(raw) {
  try {
    return JSON.parse(raw.trim());
  } catch (e) {
    throw new CliError('input is not valid JSON', { detail: e.message });
  }
}

/** Read and parse in one step — the shape nearly every command starts with. */
export function readJson(file) {
  return parseJson(readInput(file));
}
