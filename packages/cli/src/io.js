import { readFileSync } from 'node:fs';
import { CliError } from './errors.js';

/**
 * Read a command's input: the named file, or the command's stdin when no file
 * was given.
 * @param {string} [file]
 * @param {import('./output.js').Writer} w - the command's stdin is read through it
 * @returns {string}
 */
export function readInput(file, w) {
  if (file) {
    try {
      return readFileSync(file, 'utf8');
    } catch (e) {
      throw new CliError(`cannot read file "${file}": ${e.message}`);
    }
  }
  try {
    return w.input();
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

/**
 * Read and parse in one step — the shape nearly every command starts with.
 * @param {string} [file]
 * @param {import('./output.js').Writer} w
 * @returns {*}
 */
export function readJson(file, w) {
  return parseJson(readInput(file, w));
}
