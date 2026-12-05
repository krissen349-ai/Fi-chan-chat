const test = require('node:test');
const assert = require('node:assert/strict');
const {
  USER_ID_PATTERN,
  createUserDirectoryService,
  generatePermanentUserId
} = require('./userDirectory');

class FakeFirestore {
  constructor() {
    this.documents = new Map();
  }

  collection(name) {
    const database = this;
    return {
      doc(id) {
        const reference = { path: `${name}/${id}`, id, collection: name };
        reference.get = () => database.get(reference);
        return reference;
      }
    };
  }

  async runTransaction(callback) {
    const pendingWrites = [];
    const result = await callback({
      get: async reference => {
        const value = this.documents.get(reference.path);
        return {
          exists: value !== undefined,
          data: () => value && JSON.parse(JSON.stringify(value))
        };
      },
      set: (reference, value, options = {}) => {
        pendingWrites.push({ reference, value, options });
      }
    });

    pendingWrites.forEach(({ reference, value, options }) => {
      const current = this.documents.get(reference.path) || {};
      this.documents.set(reference.path, options.merge
        ? { ...current, ...JSON.parse(JSON.stringify(value)) }
        : JSON.parse(JSON.stringify(value)));
    });
    return result;
  }

  async get(reference) {
    const value = this.documents.get(reference.path);
    return {
      exists: value !== undefined,
      data: () => value && JSON.parse(JSON.stringify(value))
    };
  }

  seed(collection, id, value) {
    this.documents.set(`${collection}/${id}`, value);
  }
}

test('permanent User IDs use the advertised format and alphabet', () => {
  const userId = generatePermanentUserId();
  assert.match(userId, USER_ID_PATTERN);
  assert.equal(userId.replace(/-/g, '').length, 14);
});

test('directory ID remains stable when the same authenticated user reconnects', async () => {
  const firestore = new FakeFirestore();
  const directory = createUserDirectoryService(firestore);

  const firstLogin = await directory.ensure('uid-a');
  const secondLogin = await directory.ensure('uid-a');

  assert.equal(secondLogin.userId, firstLogin.userId);
  assert.equal(firestore.documents.get(`user_id_index/${firstLogin.userId}`).uid, 'uid-a');
});

test('only an accepted request creates a mutual friendship', async () => {
  const firestore = new FakeFirestore();
  const directory = createUserDirectoryService(firestore);
  firestore.seed('users', 'uid-a', { username: 'Alice' });
  firestore.seed('users', 'uid-b', { username: 'Bob' });
  const alice = await directory.ensure('uid-a');
  const bob = await directory.ensure('uid-b');

  const request = await directory.sendRequest('uid-a', bob.userId);
  assert.equal(request.ok, true);
  assert.equal(await directory.areFriends('uid-a', 'uid-b'), false);

  const accepted = await directory.respond('uid-b', 'uid-a', true);
  assert.equal(accepted.accepted, true);
  assert.equal(await directory.areFriends('uid-a', 'uid-b'), true);

  const aliceState = await directory.getState('uid-a');
  const bobState = await directory.getState('uid-b');
  assert.deepEqual(aliceState.friends.map(friend => friend.uid), ['uid-b']);
  assert.deepEqual(bobState.friends.map(friend => friend.uid), ['uid-a']);
});

test('rejects duplicate and self friend requests', async () => {
  const firestore = new FakeFirestore();
  const directory = createUserDirectoryService(firestore);
  const alice = await directory.ensure('uid-a');
  const bob = await directory.ensure('uid-b');

  assert.equal((await directory.sendRequest('uid-a', alice.userId)).ok, false);
  assert.equal((await directory.sendRequest('uid-a', bob.userId)).ok, true);
  const duplicate = await directory.sendRequest('uid-a', bob.userId);
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.error, /already pending/i);
});

test('declining a request removes both pending entries without creating friendship', async () => {
  const firestore = new FakeFirestore();
  const directory = createUserDirectoryService(firestore);
  const bob = await directory.ensure('uid-b');
  await directory.ensure('uid-a');
  await directory.sendRequest('uid-a', bob.userId);

  const declined = await directory.respond('uid-b', 'uid-a', false);
  assert.equal(declined.ok, true);
  assert.equal(await directory.areFriends('uid-a', 'uid-b'), false);
  assert.deepEqual((await directory.getState('uid-a')).incomingRequests, []);
  assert.deepEqual((await directory.getState('uid-b')).incomingRequests, []);
});
