async function applyPushLike(firestore, messageRef, uid, senderId) {
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(messageRef);
    if (!snapshot.exists || snapshot.get('senderId') !== senderId) {
      const error = new Error('The message for this notification could not be found.');
      error.status = 404;
      throw error;
    }

    const currentReactions = snapshot.get('reactions');
    const updatedReactions = currentReactions && typeof currentReactions === 'object'
      && !Array.isArray(currentReactions)
      ? { ...currentReactions }
      : {};
    updatedReactions[uid] = '👍';
    transaction.update(messageRef, { reactions: updatedReactions });
    return updatedReactions;
  });
}

module.exports = { applyPushLike };
