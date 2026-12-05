const { randomInt } = require('crypto');

const USER_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const USER_ID_PATTERN = /^FC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const MAX_FRIENDS = 500;
const MAX_PENDING_REQUESTS = 100;

function generatePermanentUserId() {
  const raw = Array.from({ length: 12 }, () => USER_ID_ALPHABET[randomInt(USER_ID_ALPHABET.length)]).join('');
  return `FC-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

function createUserDirectoryService(firestore) {
  const directory = firestore.collection('user_directory');
  const userIds = firestore.collection('user_id_index');
  const profiles = firestore.collection('users');

  const readProfile = async uid => {
    const snapshot = await profiles.doc(uid).get();
    const profile = snapshot.exists ? snapshot.data() : {};
    return {
      uid,
      username: typeof profile.username === 'string' ? profile.username.slice(0, 50) : 'User',
      bio: typeof profile.bio === 'string' ? profile.bio.slice(0, 100) : '',
      pfp: typeof profile.pfp === 'string' ? profile.pfp.slice(0, 700000) : ''
    };
  };

  const readDirectory = async uid => {
    const snapshot = await directory.doc(uid).get();
    return snapshot.exists ? snapshot.data() : null;
  };

  async function ensure(uid) {
    if (typeof uid !== 'string' || !uid) throw new Error('A verified Firebase UID is required.');
    const userRef = directory.doc(uid);

    return firestore.runTransaction(async transaction => {
      const currentSnapshot = await transaction.get(userRef);
      const current = currentSnapshot.exists ? currentSnapshot.data() : null;
      const currentId = current?.userId;
      let idToUse = typeof currentId === 'string' && USER_ID_PATTERN.test(currentId)
        ? currentId
        : null;
      let indexRef = idToUse ? userIds.doc(idToUse) : null;
      let indexSnapshot = indexRef ? await transaction.get(indexRef) : null;

      if (indexSnapshot?.exists && indexSnapshot.data().uid !== uid) {
        throw new Error('The saved User ID index conflicts with this account.');
      }

      if (!idToUse) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
          const candidate = generatePermanentUserId();
          const candidateRef = userIds.doc(candidate);
          const candidateSnapshot = await transaction.get(candidateRef);
          if (!candidateSnapshot.exists) {
            idToUse = candidate;
            indexRef = candidateRef;
            break;
          }
        }
      }

      if (!idToUse || !indexRef) {
        throw new Error('Could not allocate a unique permanent User ID. Please retry.');
      }

      const record = {
        uid,
        userId: idToUse,
        friends: Array.isArray(current?.friends) ? current.friends : [],
        incomingRequests: Array.isArray(current?.incomingRequests) ? current.incomingRequests : [],
        outgoingRequests: Array.isArray(current?.outgoingRequests) ? current.outgoingRequests : []
      };
      transaction.set(userRef, record, { merge: true });
      transaction.set(indexRef, { uid }, { merge: true });
      return record;
    });
  }

  async function getState(uid) {
    const record = await readDirectory(uid);
    if (!record) return null;

    return {
      userId: record.userId,
      friends: (record.friends || []).map(friendUid => ({ uid: friendUid })),
      incomingRequests: (record.incomingRequests || []).map(fromUid => ({ uid: fromUid })),
      outgoingRequests: record.outgoingRequests || []
    };
  }

  async function search(uid, userId) {
    const cleanId = typeof userId === 'string' ? userId.trim().toUpperCase() : '';
    if (!USER_ID_PATTERN.test(cleanId)) return null;
    const indexSnapshot = await userIds.doc(cleanId).get();
    if (!indexSnapshot.exists) return null;

    const targetUid = indexSnapshot.data().uid;
    if (!targetUid || targetUid === uid) return null;
    const [me, target, profile] = await Promise.all([
      ensure(uid),
      readDirectory(targetUid),
      readProfile(targetUid)
    ]);
    if (!target) return null;

    return {
      ...profile,
      userId: target.userId,
      isAlreadyFriend: me.friends.includes(targetUid) && target.friends.includes(uid),
      isPendingOut: me.outgoingRequests.includes(targetUid),
      isPendingIn: me.incomingRequests.includes(targetUid)
    };
  }

  async function sendRequest(uid, userId) {
    const cleanId = typeof userId === 'string' ? userId.trim().toUpperCase() : '';
    if (!USER_ID_PATTERN.test(cleanId)) return { ok: false, error: 'Enter a valid User ID.' };

    return firestore.runTransaction(async transaction => {
      const indexRef = userIds.doc(cleanId);
      const indexSnapshot = await transaction.get(indexRef);
      if (!indexSnapshot.exists) return { ok: false, error: 'User ID not found.' };

      const targetUid = indexSnapshot.data().uid;
      if (!targetUid || targetUid === uid) {
        return { ok: false, error: 'You cannot send a friend request to yourself.' };
      }
      const myRef = directory.doc(uid);
      const targetRef = directory.doc(targetUid);
      const [mySnapshot, targetSnapshot] = await Promise.all([
        transaction.get(myRef),
        transaction.get(targetRef)
      ]);
      if (!mySnapshot.exists || !targetSnapshot.exists) {
        return { ok: false, error: 'User directory is temporarily unavailable.' };
      }

      const me = mySnapshot.data();
      const target = targetSnapshot.data();
      const myFriends = me.friends || [];
      const targetFriends = target.friends || [];
      if (myFriends.includes(targetUid) && targetFriends.includes(uid)) {
        return { ok: false, error: 'This user is already your friend.' };
      }
      if (me.outgoingRequests?.includes(targetUid) || target.incomingRequests?.includes(uid)) {
        return { ok: false, error: 'Friend request is already pending.' };
      }
      if (me.incomingRequests?.includes(targetUid) || target.outgoingRequests?.includes(uid)) {
        return { ok: false, error: 'This user has already requested you. Accept their request below.' };
      }
      if ((me.outgoingRequests || []).length >= MAX_PENDING_REQUESTS
          || (target.incomingRequests || []).length >= MAX_PENDING_REQUESTS) {
        return { ok: false, error: 'This account has reached its pending request limit.' };
      }

      transaction.set(myRef, {
        outgoingRequests: [...(me.outgoingRequests || []), targetUid]
      }, { merge: true });
      transaction.set(targetRef, {
        incomingRequests: [...(target.incomingRequests || []), uid]
      }, { merge: true });
      return { ok: true, targetUid };
    });
  }

  async function respond(uid, fromUid, accept) {
    if (typeof fromUid !== 'string' || !fromUid || typeof accept !== 'boolean') {
      return { ok: false, error: 'Invalid friend request response.' };
    }

    return firestore.runTransaction(async transaction => {
      const myRef = directory.doc(uid);
      const requesterRef = directory.doc(fromUid);
      const [mySnapshot, requesterSnapshot] = await Promise.all([
        transaction.get(myRef),
        transaction.get(requesterRef)
      ]);
      if (!mySnapshot.exists || !mySnapshot.data().incomingRequests?.includes(fromUid)) {
        return { ok: false, error: 'Friend request not found.' };
      }
      const me = mySnapshot.data();
      const requester = requesterSnapshot.exists ? requesterSnapshot.data() : null;
      if (accept && !requester) {
        return { ok: false, error: 'The requesting account is no longer available.' };
      }
      const nextIncoming = (me.incomingRequests || []).filter(requestUid => requestUid !== fromUid);
      const nextFriends = Array.from(new Set([...(me.friends || []), fromUid]));
      const requesterFriends = requester
        ? Array.from(new Set([...(requester.friends || []), uid]))
        : [];
      if (accept) {
        if (nextFriends.length > MAX_FRIENDS || requesterFriends.length > MAX_FRIENDS) {
          return { ok: false, error: 'Friend list limit reached.' };
        }
      }
      transaction.set(myRef, {
        incomingRequests: nextIncoming,
        ...(accept ? { friends: nextFriends } : {})
      }, { merge: true });
      if (requester) {
        transaction.set(requesterRef, {
          outgoingRequests: (requester.outgoingRequests || []).filter(requestUid => requestUid !== uid),
          ...(accept ? { friends: requesterFriends } : {})
        }, { merge: true });
      }
      return { ok: true, accepted: accept, requesterExists: Boolean(requester) };
    });
  }

  async function areFriends(uidA, uidB) {
    if (!uidA || !uidB || uidA === uidB) return false;
    const [first, second] = await Promise.all([
      readDirectory(uidA),
      readDirectory(uidB)
    ]);
    return Boolean(first?.friends?.includes(uidB) && second?.friends?.includes(uidA));
  }

  return {
    ensure,
    getState,
    search,
    sendRequest,
    respond,
    areFriends
  };
}

module.exports = {
  USER_ID_PATTERN,
  createUserDirectoryService,
  generatePermanentUserId
};
