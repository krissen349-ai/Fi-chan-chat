function registerPrivateChatSocketHandlers({
  io,
  socket,
  users,
  messages,
  getPrivateChatParticipants,
  areFriends,
  onGroupTyping,
  onGroupMessageSeen
}) {
  socket.on('typing', async (data = {}, acknowledge) => {
    if (typeof data.chatId !== 'string' || !data.chatId.includes('--')) {
      onGroupTyping(data, acknowledge);
      return;
    }

    const user = users[socket.id];
    const participants = getPrivateChatParticipants(data.chatId);
    if (!user?.verifiedUid || !participants?.includes(user.verifiedUid)
        || !socket.rooms.has(data.chatId)) {
      return acknowledge?.({ ok: false, error: 'Join this private chat as a verified participant first.' });
    }
    try {
      const peerUid = participants.find(uid => uid !== user.verifiedUid);
      if (!await areFriends(user.verifiedUid, peerUid)) {
        return acknowledge?.({ ok: false, error: 'Accept the friend request before using this private chat.' });
      }
    } catch (error) {
      console.error('Private typing authorization failed:', error.message);
      return acknowledge?.({ ok: false, error: 'Could not verify access to this private chat.' });
    }

    participants
      .filter(uid => uid !== user.verifiedUid)
      .forEach(uid => io.to(uid).emit('user_typing', {
        chatId: data.chatId,
        username: user.username || 'User',
        userId: user.verifiedUid,
        isTyping: Boolean(data.isTyping)
      }));
    acknowledge?.({ ok: true });
  });

  socket.on('messageSeen', async (data = {}, acknowledge) => {
    const { chatId, messageId } = data || {};
    if (typeof chatId !== 'string' || !chatId.includes('--')) {
      onGroupMessageSeen(data || {}, acknowledge);
      return;
    }

    const user = users[socket.id];
    const participants = getPrivateChatParticipants(chatId);
    if (!user?.verifiedUid || !participants?.includes(user.verifiedUid)
        || !socket.rooms.has(chatId) || typeof messageId !== 'string' || !messageId) {
      return acknowledge?.({ ok: false, error: 'Join this private chat as a verified participant first.' });
    }
    try {
      const peerUid = participants.find(uid => uid !== user.verifiedUid);
      if (!await areFriends(user.verifiedUid, peerUid)) {
        return acknowledge?.({ ok: false, error: 'Accept the friend request before using this private chat.' });
      }
    } catch (error) {
      console.error('Private seen authorization failed:', error.message);
      return acknowledge?.({ ok: false, error: 'Could not verify access to this private chat.' });
    }

    const targetMessage = messages[chatId]?.find(message => message.id === messageId);
    if (targetMessage) {
      const seenBy = Array.isArray(targetMessage.seenBy) ? targetMessage.seenBy : [];
      if (!seenBy.includes(user.verifiedUid)) targetMessage.seenBy = [...seenBy, user.verifiedUid];
    }

    participants.forEach(uid => io.to(uid).emit('userSeenUpdate', {
      chatId,
      messageId,
      userId: user.verifiedUid
    }));
    acknowledge?.({ ok: true });
  });
}

module.exports = { registerPrivateChatSocketHandlers };
