const test = require('node:test');
const assert = require('node:assert/strict');
const { registerPrivateChatSocketHandlers } = require('./privateChatSocketHandlers');

const createSocket = ({
  user,
  rooms = [],
  areFriends = async () => true,
  onGroupTyping = () => {},
  onGroupMessageSeen = () => {}
} = {}) => {
  const listeners = {};
  const registrations = {};
  const emissions = [];
  const io = {
    to(room) {
      return {
        emit(eventName, data) {
          emissions.push({ room, eventName, data });
        }
      };
    }
  };
  const socket = {
    id: 'socket-a',
    rooms: new Set(['socket-a', ...rooms]),
    on(eventName, handler) {
      registrations[eventName] = (registrations[eventName] || 0) + 1;
      listeners[eventName] = handler;
    },
    to(room) {
      return {
        emit(eventName, data) {
          emissions.push({ room, eventName, data });
        }
      };
    }
  };
  const users = user ? { [socket.id]: user } : {};
  const messages = {};

  registerPrivateChatSocketHandlers({
    io,
    socket,
    users,
    messages,
    onGroupTyping,
    onGroupMessageSeen,
    areFriends,
    getPrivateChatParticipants: chatId => {
      const participants = chatId.split('--');
      return participants.length === 2 ? participants : null;
    }
  });

  return { listeners, registrations, emissions, messages, socket };
};

test('private typing relays to the other participant UID room using verified identity', async () => {
  const chatId = 'uid-a--uid-b';
  const { listeners, emissions } = createSocket({
    user: { verifiedUid: 'uid-a', username: 'Verified Alice' },
    rooms: [chatId]
  });
  let acknowledgement;

  await listeners.typing(
    { chatId, username: 'Spoofed Name', isTyping: true },
    result => { acknowledgement = result; }
  );

  assert.deepEqual(acknowledgement, { ok: true });
  assert.deepEqual(emissions, [{
    room: 'uid-b',
    eventName: 'user_typing',
    data: { chatId, username: 'Verified Alice', userId: 'uid-a', isTyping: true }
  }]);
});

test('private typing rejects an unverified user or a socket outside the room', async () => {
  const chatId = 'uid-a--uid-b';
  const unverified = createSocket({
    user: { uid: 'uid-a', username: 'Alice' },
    rooms: [chatId]
  });
  const notJoined = createSocket({
    user: { verifiedUid: 'uid-a', username: 'Alice' }
  });

  for (const { listeners, emissions } of [unverified, notJoined]) {
    let acknowledgement;
    await listeners.typing({ chatId, isTyping: true }, result => { acknowledgement = result; });
    assert.equal(acknowledgement?.ok, false);
    assert.equal(emissions.length, 0);
  }
});

test('private seen receipts use verified UID and acknowledge the sender', async () => {
  const chatId = 'uid-a--uid-b';
  const { listeners, emissions, messages } = createSocket({
    user: { verifiedUid: 'uid-a' },
    rooms: [chatId]
  });
  messages[chatId] = [{ id: 'message-1', seenBy: ['uid-b'] }];
  let acknowledgement;

  await listeners.messageSeen(
    { chatId, messageId: 'message-1', userId: 'uid-b' },
    result => { acknowledgement = result; }
  );

  assert.deepEqual(acknowledgement, { ok: true });
  assert.deepEqual(messages[chatId][0].seenBy, ['uid-b', 'uid-a']);
  assert.deepEqual(emissions, [{
    room: 'uid-a',
    eventName: 'userSeenUpdate',
    data: { chatId, messageId: 'message-1', userId: 'uid-a' }
  }, {
    room: 'uid-b',
    eventName: 'userSeenUpdate',
    data: { chatId, messageId: 'message-1', userId: 'uid-a' }
  }]);
});

test('private typing and seen events reject users who are not friends', async () => {
  const chatId = 'uid-a--uid-b';
  const { listeners, emissions } = createSocket({
    user: { verifiedUid: 'uid-a', username: 'Alice' },
    rooms: [chatId],
    areFriends: async () => false
  });

  let typingAcknowledgement;
  let seenAcknowledgement;
  await listeners.typing({ chatId, isTyping: true }, result => {
    typingAcknowledgement = result;
  });
  await listeners.messageSeen({ chatId, messageId: 'message-1' }, result => {
    seenAcknowledgement = result;
  });

  assert.equal(typingAcknowledgement?.ok, false);
  assert.equal(seenAcknowledgement?.ok, false);
  assert.equal(emissions.length, 0);
});

test('typing and seen events each use one listener and preserve group routing', () => {
  const groupEvents = [];
  const { listeners, registrations } = createSocket({
    onGroupTyping: (data, acknowledge) => {
      groupEvents.push({ type: 'typing', data });
      acknowledge?.({ ok: true });
    },
    onGroupMessageSeen: (data, acknowledge) => {
      groupEvents.push({ type: 'seen', data });
      acknowledge?.({ ok: true });
    }
  });

  assert.equal(registrations.typing, 1);
  assert.equal(registrations.messageSeen, 1);

  let typingAcknowledgement;
  let seenAcknowledgement;
  listeners.typing({ chatId: 'public-room', isTyping: true }, result => {
    typingAcknowledgement = result;
  });
  listeners.messageSeen({ chatId: 'public-room', messageId: 'message-1' }, result => {
    seenAcknowledgement = result;
  });

  assert.deepEqual(typingAcknowledgement, { ok: true });
  assert.deepEqual(seenAcknowledgement, { ok: true });
  assert.deepEqual(groupEvents, [
    { type: 'typing', data: { chatId: 'public-room', isTyping: true } },
    { type: 'seen', data: { chatId: 'public-room', messageId: 'message-1' } }
  ]);
});
