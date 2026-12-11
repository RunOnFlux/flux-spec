import { InMemoryStorageProvider } from '../../src/testing/InMemoryStorageProvider.js';
import { stateWritesBehaviour } from '../helpers/stateWritesBehaviour.js';

// The store's writes, reads and sync answers on the in-memory provider; the
// same on MongoDB is test/mongo's.

describe('AppStateEvents writes, in memory', () => {
  stateWritesBehaviour(async () => new InMemoryStorageProvider());
});
