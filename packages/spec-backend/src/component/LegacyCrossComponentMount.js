import { CrossComponentMount } from '@runonflux/flux-spec';

/** @import { LegacyCrossMount } from '../conversion/types.js' */

/**
 * A mount string's share of a sibling's source. The string says whether the
 * source is a file or a directory, and may name one the sibling never
 * declares, which v9 refuses: what it says is then all there is to go by.
 */
export class LegacyCrossComponentMount extends CrossComponentMount {
  /** @type {'directory'|'file'} */
  #type;

  /**
   * @param {LegacyCrossMount} data
   * @returns {LegacyCrossComponentMount}
   * @override
   */
  static from(data) {
    return new LegacyCrossComponentMount(data);
  }

  /** @param {LegacyCrossMount} data */
  constructor(data) {
    super(data);
    this.#type = data.type ?? 'directory';
  }

  /** @returns {'directory'|'file'} what the string calls the source */
  get type() { return this.#type; }
}
