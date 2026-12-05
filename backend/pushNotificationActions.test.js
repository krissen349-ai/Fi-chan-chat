const test = require('node:test');
const assert = require('node:assert/strict');
const { applyPushLike } = require('./pushNotificationActions');

const createFirestore = ({ exists = true, senderId = 'sender-uid', reactions = {} } = {}) => {
  const updates = [];
  const messageRef = { id: 'message-ref' };
  const snapshot = {
    exists,
    get(field) {
      return { senderId, reactions }[field];
    }
  };
  const firestore = {
    async runTransaction(callback) {
      return callback({
        get: async ref => {
          assert.equal(ref, messageRef);
          return snapshot;
        },
        update: (ref, data) => updates.push({ ref, data })
      });
    }
  };
  return { firestore, messageRef, updates };
};

test('push like adds the authenticated recipient reaction and preserves existing reactions', async () => {
  const initialReactions = { 'other-uid': '❤️' };
  const { firestore, messageRef, updates } = createFirestore({ reactions: initialReactions });

  const reactions = await applyPushLike(firestore, messageRef, 'recipient-uid', 'sender-uid');

  assert.deepEqual(reactions, {
    'other-uid': '❤️',
    'recipient-uid': '👍'
  });
  assert.deepEqual(updates, [{
    ref: messageRef,
    data: { reactions }
  }]);
});

test('push like is idempotent when the same notification action is repeated', async () => {
  const { firestore, messageRef } = createFirestore({
    reactions: { 'recipient-uid': '👍' }
  });

  const reactions = await applyPushLike(firestore, messageRef, 'recipient-uid', 'sender-uid');

  assert.deepEqual(reactions, { 'recipient-uid': '👍' });
});

test('push like refuses a message not authored by the notification sender', async () => {
  const { firestore, messageRef } = createFirestore({ senderId: 'different-sender' });

  await assert.rejects(
    applyPushLike(firestore, messageRef, 'recipient-uid', 'sender-uid'),
    { status: 404 }
  );
});
