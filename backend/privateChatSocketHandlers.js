function registerPrivateChatSocketHandlers({
  io,
  socket,
  users,
  messages,
  getPrivateChatParticipants,
  onGroupTyping,
  onGroupMessageSeen
}) {
  socket.on('typing', (data = {}, acknowledge) => {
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

  socket.on('messageSeen', (data = {}, acknowledge) => {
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
