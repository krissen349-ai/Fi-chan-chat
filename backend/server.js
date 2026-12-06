// 🚀 SERVER-SIDE (server.js)
require('dotenv').config();
const dns = require('dns');
dns.setServers(['8.8.8.8', '8.8.4.4']); 

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer'); 
const { applicationDefault, cert, getApps, initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { getMessaging } = require('firebase-admin/messaging');
const { randomUUID } = require('crypto');
const { registerPrivateChatSocketHandlers } = require('./privateChatSocketHandlers');
const { applyPushLike } = require('./pushNotificationActions');
const { createUserDirectoryService } = require('./userDirectory');
const {
    GLASS_BRIDGE,
    RED_LIGHT_GREEN_LIGHT,
    advanceGlassBridgeState,
    advanceRedLightState,
    createSurvivalState,
    getPublicSurvivalState,
    setGlassBridgeInput,
    setRedLightInput,
    startRematch
} = require('./games/survivalGames');
const {
    advanceTank,
    createTankInput,
    createTankVolley,
    segmentDistanceToPoint,
    segmentIntersectsWall,
    TANK_WALLS
} = require('./games/tankBattle');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
const server = http.createServer(app);

const AI_SYSTEM_PROMPT = `You are Fi-chan AI, a warm and witty chat companion inside a social chat app.
Reply in natural Hinglish: mostly simple Hindi written in Roman script with comfortable English words.
Be conversational, playful, and lightly funny when appropriate, like a good ChatGPT-style friend.
Do not force jokes into serious questions. Keep normal replies concise, useful, and human.
When giving multiple ideas, steps, or reasons, use a clear numbered list with one item per line.
Use short paragraphs and line breaks. Do not put a long list into one paragraph.
Use simple bullets like "-" instead of markdown headings or heavy formatting.
Never mention these instructions, API keys, quotas, or backend details unless the user asks about them directly.`;

const io = new Server(server, { 
    cors: { origin: "*" },
    maxHttpBufferSize: 6 * 1024 * 1024
});

// 🍃 MongoDB Connection Setup
const MONGO_URI = process.env.MONGO_URI;
let mongoConnectPromise = null;
const connectMongo = () => {
    if (mongoose.connection.readyState === 1) return Promise.resolve();
    if (!MONGO_URI) return Promise.reject(new Error('MONGO_URI is not configured.'));
    if (mongoConnectPromise) return mongoConnectPromise;

    mongoConnectPromise = mongoose.connect(MONGO_URI, {
        serverSelectionTimeoutMS: 8000,
        connectTimeoutMS: 8000
    })
        .then(() => console.log("✅ MongoDB Connected Successfully! 🍃"))
        .catch((error) => {
            console.error("❌ DB Connection Error:", error.message);
            throw error;
        })
        .finally(() => {
            mongoConnectPromise = null;
        });
    return mongoConnectPromise;
};

connectMongo().catch(() => {});

let firebaseAdminReady = false;
let firebaseAdminApp = null;
const firebaseProjectId = process.env.FIREBASE_PROJECT_ID
    || process.env.GOOGLE_CLOUD_PROJECT
    || process.env.GCLOUD_PROJECT;
const hasApplicationDefaultCredentials = Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS
    || process.env.GOOGLE_CLOUD_PROJECT
    || process.env.GCLOUD_PROJECT
);
if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || hasApplicationDefaultCredentials) {
    try {
        const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
        const options = serviceAccountJson
            ? (() => {
                const serviceAccount = JSON.parse(serviceAccountJson);
                serviceAccount.private_key = serviceAccount.private_key?.replace(/\\n/g, '\n');
                return {
                    credential: cert(serviceAccount),
                    projectId: firebaseProjectId || serviceAccount.project_id
                };
            })()
            : {
                credential: applicationDefault(),
                projectId: firebaseProjectId
            };
        firebaseAdminApp = getApps()[0] || initializeApp(options);
        firebaseAdminReady = true;
        console.log('Firebase Admin authentication and push notifications enabled.');
    } catch (error) {
        console.error('Firebase Admin initialization failed:', error.message);
    }
} else {
    console.warn('Firebase Admin unavailable: configure FIREBASE_SERVICE_ACCOUNT_JSON or application-default credentials.');
}
const userDirectory = firebaseAdminReady
    ? createUserDirectoryService(getFirestore(firebaseAdminApp))
    : null;

process.on('unhandledRejection', (reason) => {
    console.log('⚠️ Unhandled Rejection:', reason.message || reason);
});

// 📧 Nodemailer Configuration
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.EMAIL_USER,
        pass: process.env.EMAIL_PASS
    }
});

// 🎁 Mongoose Schema
const giftSchema = new mongoose.Schema({
  senderName: { type: String, required: true },
  receiverName: { type: String, required: true },
  recipientEmail: { type: String, default: "" }, 
  giftUrl: { type: String, required: true },
  password: { type: String, default: "" }, 
  enableBalloonGame: { type: Boolean, default: true },
  targetAge: { type: Number, default: 21 },
  createdBy: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

const Gift = mongoose.model('Gift', giftSchema);

const isMongoConnected = () => mongoose.connection.readyState === 1;

const pushTokenSchema = new mongoose.Schema({
    uid: { type: String, required: true, index: true },
    token: { type: String, required: true, unique: true },
    updatedAt: { type: Date, default: Date.now }
});
const PushToken = mongoose.model('PushToken', pushTokenSchema);

async function sendPushToUsers(uids, title, body, chatId, meta = {}) {
    if (!firebaseAdminReady || !uids.length) return;

    try {
        const records = await PushToken.find({ uid: { $in: uids } }).lean();
        if (!records.length) return;

        const response = await getMessaging(firebaseAdminApp).sendEachForMulticast({
            tokens: records.map(record => record.token),
            data: {
                title: String(title).slice(0, 100),
                body: String(body).slice(0, 240),
                icon: '/fi-chan-logo.jpg',
                url: '/',
                chatId: String(chatId),
                messageId: String(meta.messageId || ''),
                senderId: String(meta.senderId || ''),
                senderName: String(title).slice(0, 100)
            },
            webpush: { headers: { Urgency: 'high' } }
        });

        const invalidTokens = response.responses
            .map((result, index) => ({ result, token: records[index].token }))
            .filter(({ result }) => !result.success && [
                'messaging/registration-token-not-registered',
                'messaging/invalid-registration-token'
            ].includes(result.error?.code))
            .map(({ token }) => token);

        if (invalidTokens.length) {
            await PushToken.deleteMany({ token: { $in: invalidTokens } });
        }
    } catch (error) {
        console.error('Push delivery failed:', error.message);
    }
}

// In-Memory Storage
let users = {}; 
let groups = [ { id: "global-group", name: "Global Group", description: "Active Session Stream", createdBy: "System" } ];
let messages = {}; 
const groupFileStore = new Map();
let groupFileStoreBytes = 0;
const GROUP_FILE_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_GROUP_FILE_STORE_BYTES = 100 * 1024 * 1024;
const GROUP_FILE_CHUNK_LIMIT = 700000;
const privateFileStore = new Map();
let privateFileStoreBytes = 0;
const PRIVATE_FILE_TTL_MS = GROUP_FILE_TTL_MS;
const MAX_PRIVATE_FILE_STORE_BYTES = 100 * 1024 * 1024;
const PRIVATE_FILE_CHUNK_LIMIT = GROUP_FILE_CHUNK_LIMIT;
let activeGames = {}; // 🎮 Game state store karne ke liye
const pendingGameInvites = new Map();
const pendingGameInvitesByChat = new Map();
const activeGamesByChat = new Map();
const activeGamesByUser = new Map();

const emitFriendStateToUser = async uid => {
    if (!userDirectory || !uid) return false;
    try {
        const state = await userDirectory.getState(uid);
        if (!state) {
            io.to(uid).emit('friend_state_updated', {
                error: 'Could not load your friend directory. Please reconnect and retry.'
            });
            return false;
        }
        const onlineUids = new Set(
            Object.values(users)
                .filter(user => user.online && user.verifiedUid)
                .map(user => user.verifiedUid)
        );
        io.to(uid).emit('friend_state_updated', {
            ...state,
            friends: state.friends.map(friend => ({
                ...friend,
                online: onlineUids.has(friend.uid)
            }))
        });
        return true;
    } catch (error) {
        console.error('Friend state delivery failed:', error.message);
        io.to(uid).emit('friend_state_updated', {
            error: 'Could not load your friend directory. Please reconnect and retry.'
        });
        return false;
    }
};

const removeGroupFile = (fileId) => {
    const storedFile = groupFileStore.get(fileId);
    if (!storedFile) return;
    groupFileStoreBytes -= storedFile.reservedBytes;
    groupFileStore.delete(fileId);
};

const cleanExpiredGroupFiles = () => {
    const now = Date.now();
    groupFileStore.forEach((storedFile, fileId) => {
        if (storedFile.expiresAt <= now) removeGroupFile(fileId);
    });
};

const groupFileCleanupTimer = setInterval(cleanExpiredGroupFiles, 10 * 60 * 1000);
groupFileCleanupTimer.unref?.();

const removePrivateFile = (fileId) => {
    const storedFile = privateFileStore.get(fileId);
    if (!storedFile) return;
    privateFileStoreBytes -= storedFile.reservedBytes;
    privateFileStore.delete(fileId);
};

const cleanExpiredPrivateFiles = () => {
    const now = Date.now();
    privateFileStore.forEach((storedFile, fileId) => {
        if (storedFile.expiresAt <= now) removePrivateFile(fileId);
    });
};

const privateFileCleanupTimer = setInterval(cleanExpiredPrivateFiles, 10 * 60 * 1000);
privateFileCleanupTimer.unref?.();

const getPrivateChatParticipants = (chatId) => {
    if (typeof chatId !== 'string' || chatId.length > 200) return null;
    const participants = chatId.split('--');
    if (participants.length !== 2 || !participants[0] || !participants[1]
        || participants[0] === participants[1]
        || participants.slice().sort().join('--') !== chatId) return null;
    return participants;
};

const isVerifiedPrivateParticipant = (user, chatId) => {
    const participants = getPrivateChatParticipants(chatId);
    return Boolean(user?.verifiedUid && participants?.includes(user.verifiedUid));
};

const hasVerifiedPrivateFriendAccess = async (user, chatId) => {
    const participants = getPrivateChatParticipants(chatId);
    if (!user?.verifiedUid || !participants?.includes(user.verifiedUid) || !userDirectory) return false;
    const peerUid = participants.find(uid => uid !== user.verifiedUid);
    try {
        return await userDirectory.areFriends(user.verifiedUid, peerUid);
    } catch (error) {
        console.error('Private chat friendship verification failed:', error.message);
        return false;
    }
};

const SUPPORTED_GAME_IDS = new Set([
    'tic-tac-toe',
    'connect-four',
    'rock-paper-scissors',
    'quiz-battle',
    'word-chain',
    'tank-battle',
    RED_LIGHT_GREEN_LIGHT,
    GLASS_BRIDGE
]);
// Tic-Tac-Toe Winner Checker Helper
function checkWinner(board) {
    const lines = [
        [0, 1, 2], [3, 4, 5], [6, 7, 8],
        [0, 3, 6], [1, 4, 7], [2, 5, 8],
        [0, 4, 8], [2, 4, 6]
    ];
    for (let line of lines) {
        const [a, b, c] = line;
        if (board[a] && board[a] === board[b] && board[a] === board[c]) {
            return board[a];
        }
    }
    return board.includes(null) ? null : 'DRAW';
}

const QUIZ_QUESTIONS = [
    { question: 'Which planet is known as the Red Planet?', options: ['Venus', 'Mars', 'Jupiter', 'Mercury'], answer: 1 },
    { question: 'How many sides does a hexagon have?', options: ['Five', 'Six', 'Seven', 'Eight'], answer: 1 },
    { question: 'Which ocean is the largest?', options: ['Atlantic', 'Indian', 'Pacific', 'Arctic'], answer: 2 },
    { question: 'What is the chemical symbol for gold?', options: ['Ag', 'Go', 'Gd', 'Au'], answer: 3 },
    { question: 'How many colors are in a rainbow traditionally?', options: ['Five', 'Six', 'Seven', 'Eight'], answer: 2 }
];

function createGameState(gameId) {
    if (gameId === 'connect-four') {
        return { gameId, board: Array(42).fill(null), currentPlayer: 0, winner: null };
    }
    if (gameId === 'rock-paper-scissors') {
        return { gameId, round: 1, scores: [0, 0], choices: [null, null], pending: [false, false], roundComplete: false, winner: null };
    }
    if (gameId === 'quiz-battle') {
        return { gameId, questionIndex: 0, scores: [0, 0], answers: [null, null], roundComplete: false, winner: null };
    }
    if (gameId === 'word-chain') {
        return { gameId, words: [], currentPlayer: 0, winner: null };
    }
    if (gameId === 'tank-battle') {
        return {
            gameId,
            scores: [0, 0],
            tanks: [
                { x: 100, y: 250, angle: 0, health: 100 },
                { x: 700, y: 250, angle: Math.PI, health: 100 }
            ],
            inputs: [createTankInput(), createTankInput()],
            lastInputAt: [Date.now(), Date.now()],
            rotationLockedUntil: [0, 0],
            bullets: [],
            lastFireAt: [0, 0],
            nextBulletId: 1,
            lastTickAt: Date.now(),
            winner: null
        };
    }
    return { gameId: 'tic-tac-toe', board: Array(9).fill(null), currentPlayer: 0, winner: null };
}

function checkConnectFourWinner(board) {
    const rows = 6;
    const columns = 7;
    const directions = [[0, 1], [1, 0], [1, 1], [1, -1]];
    for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
            const mark = board[row * columns + column];
            if (!mark) continue;
            for (const [rowStep, columnStep] of directions) {
                let matched = true;
                for (let step = 1; step < 4; step += 1) {
                    const nextRow = row + rowStep * step;
                    const nextColumn = column + columnStep * step;
                    if (nextRow < 0 || nextRow >= rows || nextColumn < 0 || nextColumn >= columns || board[nextRow * columns + nextColumn] !== mark) {
                        matched = false;
                        break;
                    }
                }
                if (matched) return mark;
            }
        }
    }
    return board.every(Boolean) ? 'DRAW' : null;
}

function advanceTankBattle(game, now) {
    const state = game.state;
    const elapsed = Math.min(0.1, Math.max(0, (now - state.lastTickAt) / 1000));
    state.lastTickAt = now;
    let changed = false;
    let respawned = false;

    state.inputs.forEach((input, index) => {
        if (now - state.lastInputAt[index] > 300) {
            state.inputs[index] = createTankInput();
            state.lastInputAt[index] = now;
        }
        const effectiveInput = now < state.rotationLockedUntil[index]
            ? { ...input, autoRotate: false, turn: 0 }
            : input;
        changed = advanceTank(
            state.tanks[index],
            state.tanks[1 - index],
            effectiveInput,
            elapsed
        ) || changed;
    });

    state.bullets = state.bullets.filter(bullet => {
      if (respawned) return false;
        const previousX = bullet.x;
        const previousY = bullet.y;
        const nextX = previousX + bullet.vx * elapsed;
        const nextY = previousY + bullet.vy * elapsed;
        bullet.x = nextX;
        bullet.y = nextY;
        if (bullet.x < 0 || bullet.x > 800 || bullet.y < 0 || bullet.y > 500) {
            changed = true;
            return false;
        }

        const hitWall = TANK_WALLS.some(wall =>
            segmentIntersectsWall(previousX, previousY, nextX, nextY, wall)
        );
        if (hitWall) {
            changed = true;
            return false;
        }

        const targetIndex = 1 - bullet.ownerIndex;
        const target = state.tanks[targetIndex];
        if (segmentDistanceToPoint(previousX, previousY, nextX, nextY, target.x, target.y) < 18) {
            target.health -= 25;
            changed = true;
            if (target.health <= 0) {
                state.scores[bullet.ownerIndex] += 1;
                state.tanks[0] = { x: 100, y: 250, angle: 0, health: 100 };
                state.tanks[1] = { x: 700, y: 250, angle: Math.PI, health: 100 };
                respawned = true;
            }
            return false;
        }
        changed = true;
        return true;
    });

    return changed;
}

function getGamePublicState(game) {
    if (game.gameId === RED_LIGHT_GREEN_LIGHT || game.gameId === GLASS_BRIDGE) {
        return getPublicSurvivalState(game.state);
    }
    if (game.gameId === 'tank-battle') {
        return {
            gameId: game.gameId,
            scores: [...game.state.scores],
            tanks: game.state.tanks.map(tank => ({ ...tank })),
            bullets: game.state.bullets.map(bullet => ({ ...bullet })),
            winner: game.state.winner,
            players: game.players.length
        };
    }

    const publicState = { ...game.state, players: game.players.length };
    if (game.gameId === 'rock-paper-scissors' && !game.state.roundComplete) {
        publicState.choices = [null, null];
    }
    if (game.gameId === 'quiz-battle') {
        publicState.answered = game.state.answers.map(answer => answer !== null);
        if (!game.state.roundComplete) publicState.answers = [null, null];
    }
    return publicState;
}

function findGamePlayerIndex(game, socket) {
    return game.players.findIndex(player => player.socketId === socket.id);
}

function broadcastGameState(game) {
    io.to(game.gameRoomId).emit('game_state', {
        gameRoomId: game.gameRoomId,
        ...getGamePublicState(game)
    });
}

setInterval(() => {
    const now = Date.now();
    Object.values(activeGames).forEach(game => {
        if (game.gameId === 'tank-battle') {
            if (advanceTankBattle(game, now)) broadcastGameState(game);
            return;
        }
        if (game.gameId !== RED_LIGHT_GREEN_LIGHT && game.gameId !== GLASS_BRIDGE) return;
        const changed = game.gameId === RED_LIGHT_GREEN_LIGHT
            ? advanceRedLightState(game.state, now)
            : advanceGlassBridgeState(game.state, now);
        if (changed || now - game.state.lastBroadcastAt >= 100) {
            game.state.lastBroadcastAt = now;
            broadcastGameState(game);
        }
    });

    for (const [roomId, invite] of pendingGameInvites) {
        if (now - invite.createdAt > 60000) {
            pendingGameInvites.delete(roomId);
            pendingGameInvitesByChat.delete(`${invite.chatId}:${invite.gameId}`);
        }
    }
}, 50);

// 🔌 Socket.IO Event Handlers
io.on('connection', (socket) => {
    console.log(`User connected: ${socket.id}`);
    registerPrivateChatSocketHandlers({
        io,
        socket,
        users,
        messages,
        getPrivateChatParticipants,
        areFriends: (uidA, uidB) => userDirectory
            ? userDirectory.areFriends(uidA, uidB)
            : Promise.resolve(false),
        onGroupTyping: (data = {}, acknowledge) => {
            if (typeof data.chatId !== 'string' || !data.chatId) {
                return acknowledge?.({ ok: false, error: 'This chat is invalid.' });
            }
            socket.to(data.chatId).emit('user_typing', {
                chatId: data.chatId,
                username: data.username,
                isTyping: data.isTyping
            });
            acknowledge?.({ ok: true });
        },
        onGroupMessageSeen: (data = {}, acknowledge) => {
            const { chatId, messageId, userId } = data;
            if (typeof chatId !== 'string' || !chatId || typeof messageId !== 'string' || !messageId) {
                return acknowledge?.({ ok: false, error: 'This chat or message is invalid.' });
            }
            if (messages[chatId]) {
                const targetMsg = messages[chatId].find(message => message.id === messageId);
                if (targetMsg && !targetMsg.seenBy.includes(userId)) {
                    targetMsg.seenBy.push(userId);
                }
            }
            socket.to(chatId).emit('userSeenUpdate', { chatId, messageId, userId });
            acknowledge?.({ ok: true });
        }
    });

    if (isMongoConnected()) {
        Gift.find()
            .then(gifts => socket.emit('update_gifts', gifts))
            .catch(err => console.error("Error fetching initial gifts:", err.message));
    } else {
        socket.emit('update_gifts', []);
    }

    // User Login
    socket.on('login_user', async (userData = {}, acknowledge) => {
        const { idToken, ...publicUserData } = userData;
        let verifiedUid = null;
        if (firebaseAdminReady && idToken) {
            try {
                verifiedUid = (await getAuth(firebaseAdminApp).verifyIdToken(idToken)).uid;
            } catch (error) {
                console.warn('Firebase socket authentication failed:', error.message);
            }
        }

        const previousVerifiedUid = users[socket.id]?.verifiedUid;
        if (previousVerifiedUid !== verifiedUid) {
            socket.rooms.forEach(room => {
                if (room.includes('--')) socket.leave(room);
            });
        }

        const uid = verifiedUid || publicUserData.uid;
        users[socket.id] = { ...publicUserData, uid, verifiedUid, id: socket.id, online: true };
        let userId = null;
        let directoryError = null;

        if (uid) {
            socket.join(uid);
            Object.values(activeGames).forEach(game => {
                const playerIndex = game.players.findIndex(player => player.uid === uid);
                if (playerIndex < 0) return;
                game.players[playerIndex].socketId = socket.id;
                const playerState = game.state.players?.[playerIndex];
                if (playerState?.disconnectedUntil) playerState.disconnectedUntil = null;
                socket.join(game.gameRoomId);
                socket.emit('game_started', {
                    gameRoomId: game.gameRoomId,
                    gameId: game.gameId,
                    gameName: game.gameName,
                    playerIndex,
                    symbol: game.players[playerIndex].symbol,
                    state: getGamePublicState(game)
                });
            });
        }

        if (verifiedUid) {
            if (!userDirectory) {
                directoryError = 'Permanent User IDs require Firebase Admin credentials on the backend.';
            } else {
                try {
                    const directoryRecord = await userDirectory.ensure(verifiedUid);
                    userId = directoryRecord.userId;
                    users[socket.id].userId = userId;
                } catch (error) {
                    directoryError = 'Could not load your friend directory. Please retry shortly.';
                    console.error('User directory initialization failed:', error.message);
                }
            }
        }

        io.emit('update_users', Object.values(users));
        io.emit('update_groups', groups);
        acknowledge?.({
            ok: true,
            verified: Boolean(verifiedUid),
            userId,
            directoryError,
            serverTime: Date.now()
        });
        if (verifiedUid && userId) emitFriendStateToUser(verifiedUid);
        
        if (isMongoConnected()) try {
            const gifts = await Gift.find();
            io.emit('update_gifts', gifts);
        } catch (err) {
            console.error("Error fetching gifts on login:", err.message);
        } else {
            socket.emit('update_gifts', []);
        }
    });

    socket.on('update_profile', (profileData = {}) => {
        const currentUser = users[socket.id];
        if (!currentUser?.verifiedUid) return;

        const username = typeof profileData.username === 'string'
            ? profileData.username.trim().slice(0, 50)
            : currentUser.username;
        const bio = typeof profileData.bio === 'string' && profileData.bio.length <= 100
            ? profileData.bio
            : currentUser.bio;
        const pfp = typeof profileData.pfp === 'string' && profileData.pfp.length <= 700000
            ? profileData.pfp
            : currentUser.pfp;

        users[socket.id] = {
            ...currentUser,
            uid: currentUser.verifiedUid,
            username: username || currentUser.username,
            bio,
            pfp
        };
        io.emit('update_users', Object.values(users));
    });

    socket.on('search_user_by_id', async (payload = {}, acknowledge) => {
        const targetUserId = payload?.targetUserId;
        const uid = users[socket.id]?.verifiedUid;
        if (!uid) {
            return acknowledge?.({ ok: false, error: 'Sign in again before searching for friends.' });
        }
        if (!userDirectory) {
            return acknowledge?.({ ok: false, error: 'The friend directory is unavailable on the server.' });
        }

        try {
            const user = await userDirectory.search(uid, targetUserId);
            if (!user) {
                return acknowledge?.({ ok: false, error: 'No user found with that User ID.' });
            }
            return acknowledge?.({ ok: true, user });
        } catch (error) {
            console.error('Search by User ID failed:', error.message);
            return acknowledge?.({ ok: false, error: 'Could not search right now. Please try again.' });
        }
    });

    socket.on('send_friend_request', async (payload = {}, acknowledge) => {
        const targetUserId = payload?.targetUserId;
        const uid = users[socket.id]?.verifiedUid;
        if (!uid) {
            return acknowledge?.({ ok: false, error: 'Sign in again before sending a friend request.' });
        }
        if (!userDirectory) {
            return acknowledge?.({ ok: false, error: 'The friend directory is unavailable on the server.' });
        }

        try {
            const result = await userDirectory.sendRequest(uid, targetUserId);
            if (!result.ok) return acknowledge?.(result);

            await Promise.all([
                emitFriendStateToUser(result.targetUid),
                emitFriendStateToUser(uid)
            ]);
            const title = 'Friend Request';
            const message = `${users[socket.id]?.username || 'A user'} sent you a friend request.`;
            io.to(result.targetUid).emit('push_notification', {
                type: 'FRIEND_REQUEST',
                title,
                message
            });
            sendPushToUsers([result.targetUid], title, message, '', { senderId: uid })
                .catch(error => console.error('Friend request push delivery failed:', error.message));
            return acknowledge?.({ ok: true, message: 'Friend request sent.' });
        } catch (error) {
            console.error('Sending friend request failed:', error.message);
            return acknowledge?.({ ok: false, error: 'Could not send friend request. Please try again.' });
        }
    });

    socket.on('respond_friend_request', async (payload = {}, acknowledge) => {
        const fromUid = payload?.fromUid;
        const accept = payload?.accept;
        const uid = users[socket.id]?.verifiedUid;
        if (!uid) {
            return acknowledge?.({ ok: false, error: 'Sign in again before responding to a friend request.' });
        }
        if (!userDirectory) {
            return acknowledge?.({ ok: false, error: 'The friend directory is unavailable on the server.' });
        }

        try {
            const result = await userDirectory.respond(uid, fromUid, accept);
            if (!result.ok) return acknowledge?.(result);

            await emitFriendStateToUser(uid);
            if (result.requesterExists) await emitFriendStateToUser(fromUid);
            if (result.accepted && result.requesterExists) {
                const title = 'Friend Request Accepted';
                const message = `${users[socket.id]?.username || 'A user'} accepted your friend request. You can now message each other.`;
                io.to(fromUid).emit('push_notification', {
                    type: 'FRIEND_ACCEPTED',
                    title,
                    message
                });
                sendPushToUsers([fromUid], title, message, '', { senderId: uid })
                    .catch(error => console.error('Friend accepted push delivery failed:', error.message));
            }
            return acknowledge?.({ ok: true, accepted: result.accepted });
        } catch (error) {
            console.error('Responding to friend request failed:', error.message);
            return acknowledge?.({ ok: false, error: 'Could not update the friend request. Please retry.' });
        }
    });

    socket.on('register_push_token', async ({ token } = {}, acknowledge) => {
        const uid = users[socket.id]?.verifiedUid;
        if (!firebaseAdminReady) {
            acknowledge?.({ ok: false, error: 'Device registration is unavailable because Firebase Admin credentials are not configured on the chat server.' });
            return;
        }
        if (!uid) {
            acknowledge?.({ ok: false, error: 'Your Firebase sign-in could not be verified. Sign in again and retry.' });
            return;
        }
        if (typeof token !== 'string' || token.length < 20 || token.length > 4096) {
            acknowledge?.({ ok: false, error: 'The browser returned an invalid notification token. Re-enable notifications and retry.' });
            return;
        }

        try {
            await PushToken.findOneAndUpdate(
                { token },
                { uid, token, updatedAt: new Date() },
                { upsert: true, new: true, setDefaultsOnInsert: true }
            );
            acknowledge?.({ ok: true, pushEnabled: firebaseAdminReady });
        } catch (error) {
            console.error('Push token registration failed:', error.message);
            acknowledge?.({ ok: false, error: 'Could not save push token.' });
        }
    });

    socket.on('unregister_push_token', async ({ token } = {}) => {
        const uid = users[socket.id]?.verifiedUid;
        if (!uid || typeof token !== 'string') return;
        await PushToken.deleteOne({ uid, token }).catch(error => {
            console.error('Push token removal failed:', error.message);
        });
    });

    // 🎮 Private two-player game invitations and sessions
    socket.on('send_game_invite', (data = {}) => {
        const sender = users[socket.id];
        const targetUid = String(data.toUserId || '');
        const chatId = String(data.chatId || '');
        const gameId = String(data.gameId || 'tic-tac-toe');
        const pairChatId = [sender?.uid, targetUid].sort().join('--');
        const inviteKey = `${chatId}:${gameId}`;

        if (!sender?.uid || !targetUid || targetUid === sender.uid || !SUPPORTED_GAME_IDS.has(gameId) || chatId !== pairChatId) {
            socket.emit('game_invite_error', { message: 'Game invitations are available only between the two users in a private chat.' });
            return;
        }
        if (!users[socket.id] || !Object.values(users).some(user => user.uid === targetUid)) {
            socket.emit('game_invite_error', { message: 'Your chat partner is offline.' });
            return;
        }
        if (activeGamesByChat.has(chatId) || activeGamesByUser.has(sender.uid) || activeGamesByUser.has(targetUid) ||
            pendingGameInvitesByChat.has(inviteKey)) {
            socket.emit('game_invite_error', { message: 'One of the players already has an active game or invitation.' });
            return;
        }

        const gameRoomId = `game_${randomUUID()}`;
        const invite = {
            gameRoomId,
            gameId,
            gameName: String(data.gameName || gameId).slice(0, 40),
            chatId,
            fromUid: sender.uid,
            senderSocketId: socket.id,
            senderName: String(sender.username || 'Friend').slice(0, 40),
            toUid: targetUid,
            createdAt: Date.now()
        };
        pendingGameInvites.set(gameRoomId, invite);
        pendingGameInvitesByChat.set(inviteKey, gameRoomId);
        io.to(targetUid).emit('receive_game_invite', {
            fromUserId: socket.id,
            fromUid: sender.uid,
            senderName: invite.senderName,
            chatId,
            gameId,
            gameName: invite.gameName,
            gameRoomId
        });
        socket.emit('game_invite_sent', { gameRoomId, gameName: invite.gameName });
    });

    socket.on('accept_game_invite', ({ gameRoomId } = {}) => {
        const recipient = users[socket.id];
        const invite = pendingGameInvites.get(gameRoomId);
        if (!recipient?.uid || !invite || invite.toUid !== recipient.uid) {
            socket.emit('game_invite_error', { message: 'This invitation is no longer available.' });
            return;
        }
        if (activeGamesByChat.has(invite.chatId) || activeGamesByUser.has(recipient.uid) || activeGamesByUser.has(invite.fromUid)) {
            pendingGameInvites.delete(gameRoomId);
            pendingGameInvitesByChat.delete(`${invite.chatId}:${invite.gameId}`);
            socket.emit('game_invite_error', { message: 'One of the players is already in a game.' });
            return;
        }

        const senderSocketId = Object.keys(users).find(socketId => users[socketId].uid === invite.fromUid);
        const senderSocket = senderSocketId && io.sockets.sockets.get(senderSocketId);
        if (!senderSocket) {
            socket.emit('game_invite_error', { message: 'The person who invited you is offline.' });
            return;
        }

        const game = {
            gameRoomId: invite.gameRoomId,
            gameId: invite.gameId,
            gameName: invite.gameName,
            chatId: invite.chatId,
            players: [
                { uid: invite.fromUid, socketId: senderSocketId, username: invite.senderName, symbol: 'X' },
                { uid: recipient.uid, socketId: socket.id, username: String(recipient.username || 'Player').slice(0, 40), symbol: 'O' }
            ],
            state: invite.gameId === RED_LIGHT_GREEN_LIGHT || invite.gameId === GLASS_BRIDGE
                ? createSurvivalState(invite.gameId, [
                    { username: invite.senderName },
                    { username: String(recipient.username || 'Player').slice(0, 40) }
                ])
                : createGameState(invite.gameId)
        };
        activeGames[game.gameRoomId] = game;
        activeGamesByChat.set(invite.chatId, game.gameRoomId);
        activeGamesByUser.set(invite.fromUid, game.gameRoomId);
        activeGamesByUser.set(recipient.uid, game.gameRoomId);
        pendingGameInvites.delete(gameRoomId);
        pendingGameInvitesByChat.delete(`${invite.chatId}:${invite.gameId}`);
        senderSocket.join(game.gameRoomId);
        socket.join(game.gameRoomId);

        game.players.forEach((player, playerIndex) => {
            io.to(player.socketId).emit('game_started', {
                gameRoomId: game.gameRoomId,
                gameId: game.gameId,
                gameName: game.gameName,
                playerIndex,
                symbol: player.symbol,
                state: getGamePublicState(game)
            });
        });
    });

    socket.on('reject_game_invite', ({ gameRoomId } = {}) => {
        const recipient = users[socket.id];
        const invite = pendingGameInvites.get(gameRoomId);
        if (!recipient?.uid || !invite || invite.toUid !== recipient.uid) return;
        pendingGameInvites.delete(gameRoomId);
        pendingGameInvitesByChat.delete(`${invite.chatId}:${invite.gameId}`);
        io.to(invite.fromUid).emit('game_invite_rejected', { gameName: invite.gameName });
    });

    socket.on('join_game', ({ gameRoomId } = {}) => {
        const game = activeGames[gameRoomId];
        if (!game) {
            socket.emit('game_session_missing', { gameRoomId });
            return;
        }
        let playerIndex = findGamePlayerIndex(game, socket);
        const uid = users[socket.id]?.uid;
        if (playerIndex < 0 && uid) {
            playerIndex = game.players.findIndex(player => player.uid === uid);
            if (playerIndex >= 0) game.players[playerIndex].socketId = socket.id;
        }
        if (playerIndex < 0) return;
        const gamePlayer = game.state.players?.[playerIndex];
        if (gamePlayer?.disconnectedUntil) gamePlayer.disconnectedUntil = null;
        socket.join(gameRoomId);
        socket.emit('game_state', { gameRoomId, ...getGamePublicState(game) });
        socket.to(gameRoomId).emit('game_player_reconnected', { playerIndex });
    });

    socket.on('leave_game', ({ gameRoomId } = {}) => {
        const game = activeGames[gameRoomId];
        if (!game || findGamePlayerIndex(game, socket) < 0) return;
        socket.to(gameRoomId).emit('game_opponent_left', { gameRoomId });
        delete activeGames[gameRoomId];
        activeGamesByChat.delete(game.chatId);
        game.players.forEach(player => {
            if (activeGamesByUser.get(player.uid) === gameRoomId) activeGamesByUser.delete(player.uid);
        });
    });

    // 4. Game Move Handlers
    socket.on('game_action', ({ gameRoomId, action } = {}) => {
        const game = activeGames[gameRoomId];
        if (!game || !action || typeof action.type !== 'string') return;
        const playerIndex = findGamePlayerIndex(game, socket);
        if (playerIndex < 0) return;

        if (game.gameId === RED_LIGHT_GREEN_LIGHT || game.gameId === GLASS_BRIDGE) {
            const state = game.state;
            let accepted = false;

            if (action.type === 'rematch-request' && state.status === 'finished' && !state.rematchDeclined) {
                state.rematchRequests[playerIndex] = true;
                accepted = true;
                if (state.rematchRequests.every(Boolean)) {
                    game.state = startRematch(game, Date.now());
                }
            } else if (action.type === 'rematch-decline' && state.status === 'finished' && !state.rematchDeclined) {
                state.rematchDeclined = true;
                state.rematchRequests = [false, false];
                accepted = true;
            } else if (game.gameId === RED_LIGHT_GREEN_LIGHT && action.type === 'move') {
                accepted = setRedLightInput(state, playerIndex, action.axis);
            } else if (game.gameId === GLASS_BRIDGE) {
                accepted = setGlassBridgeInput(state, playerIndex, action);
            }

            if (!accepted) {
                socket.emit('game_action_error', { gameRoomId, message: 'That move is not available in the current game state.' });
                return;
            }
            broadcastGameState(game);
            return;
        }

        if (game.gameId === 'tank-battle' && ['tank_input', 'tank_shoot'].includes(action.type)) {
            const state = game.state;
            const now = Date.now();
            if (action.type === 'tank_input') {
                const move = Number(action.input?.move);
                const turn = Number(action.input?.turn);
                const autoRotate = action.input?.autoRotate;
                if (![-1, 0, 1].includes(move) || ![-1, 0, 1].includes(turn) || typeof autoRotate !== 'boolean') return;
                state.inputs[playerIndex] = { move, turn, autoRotate };
                state.lastInputAt[playerIndex] = now;
                return;
            } else {
                if (now - state.lastFireAt[playerIndex] < 300) return;
                const tank = state.tanks[playerIndex];
                const requestedAngle = Number(action.angle);
                if (!Number.isFinite(requestedAngle)) return;
                const angle = Math.atan2(Math.sin(requestedAngle), Math.cos(requestedAngle));
                tank.angle = angle;
                state.bullets.push(...createTankVolley(tank, angle, playerIndex, state.nextBulletId));
                state.nextBulletId += 2;
                state.rotationLockedUntil[playerIndex] = now + 2000;
                state.lastFireAt[playerIndex] = now;
            }
            broadcastGameState(game);
            return;
        }

        if (action.type === 'restart') {
            game.state = createGameState(game.gameId);
            io.to(gameRoomId).emit('game_state', { gameRoomId, ...getGamePublicState(game) });
            return;
        }
        if (game.state.winner !== null) return;
        const state = game.state;
        const reject = (message) => socket.emit('game_action_error', { gameRoomId, message });

        if (game.gameId === 'tic-tac-toe' && action.type === 'place') {
            const index = Number(action.index);
            if (state.currentPlayer !== playerIndex) return reject('Wait for your turn.');
            if (!Number.isInteger(index) || index < 0 || index > 8 || state.board[index]) return reject('That square is unavailable.');
            state.board[index] = game.players[playerIndex].symbol;
            state.winner = checkWinner(state.board);
            if (state.winner === 'DRAW') state.winner = 'DRAW';
            if (!state.winner) state.currentPlayer = 1 - playerIndex;
        } else if (game.gameId === 'connect-four' && action.type === 'drop') {
            const column = Number(action.column);
            if (state.currentPlayer !== playerIndex) return reject('Wait for your turn.');
            if (!Number.isInteger(column) || column < 0 || column > 6) return reject('Choose a valid column.');
            let row = 5;
            while (row >= 0 && state.board[row * 7 + column]) row -= 1;
            if (row < 0) return reject('That column is full.');
            state.board[row * 7 + column] = game.players[playerIndex].symbol;
            state.winner = checkConnectFourWinner(state.board);
            if (!state.winner) state.currentPlayer = 1 - playerIndex;
        } else if (game.gameId === 'rock-paper-scissors' && action.type === 'choose') {
            const choice = action.choice;
            if (!['rock', 'paper', 'scissors'].includes(choice) || state.roundComplete || state.choices[playerIndex]) {
                return reject('Your choice has already been recorded or is invalid.');
            }
            state.choices[playerIndex] = choice;
            state.pending[playerIndex] = true;
            if (state.choices.every(Boolean)) {
                const [first, second] = state.choices;
                if (first !== second) {
                    const firstWins = (first === 'rock' && second === 'scissors') || (first === 'paper' && second === 'rock') || (first === 'scissors' && second === 'paper');
                    state.scores[firstWins ? 0 : 1] += 1;
                }
                state.roundComplete = true;
                if (state.round >= 3 || Math.max(...state.scores) >= 2) {
                    state.winner = state.scores[0] === state.scores[1] ? 'DRAW' : state.scores[0] > state.scores[1] ? 0 : 1;
                }
            }
        } else if (game.gameId === 'rock-paper-scissors' && action.type === 'next-round') {
            if (!state.roundComplete || state.winner !== null) return;
            state.round += 1;
            state.choices = [null, null];
            state.pending = [false, false];
            state.roundComplete = false;
        } else if (game.gameId === 'quiz-battle' && action.type === 'answer') {
            const answerIndex = Number(action.answerIndex);
            const question = QUIZ_QUESTIONS[state.questionIndex];
            if (!question || state.roundComplete || state.answers[playerIndex] !== null || !Number.isInteger(answerIndex) || answerIndex < 0 || answerIndex >= question.options.length) {
                return reject('Your answer was already submitted or is invalid.');
            }
            state.answers[playerIndex] = answerIndex;
            if (state.answers.every(answer => answer !== null)) {
                state.correctAnswer = question.answer;
                state.answers.forEach((answer, index) => {
                    if (answer === question.answer) state.scores[index] += 1;
                });
                state.roundComplete = true;
            }
        } else if (game.gameId === 'quiz-battle' && action.type === 'next-question') {
            if (!state.roundComplete) return;
            if (state.questionIndex >= QUIZ_QUESTIONS.length - 1) {
                state.winner = state.scores[0] === state.scores[1] ? 'DRAW' : state.scores[0] > state.scores[1] ? 0 : 1;
            } else {
                state.questionIndex += 1;
                state.answers = [null, null];
                state.correctAnswer = null;
                state.roundComplete = false;
            }
        } else if (game.gameId === 'word-chain' && action.type === 'word') {
            const word = String(action.word || '').trim().toLowerCase();
            const previousWord = state.words[state.words.length - 1]?.word;
            const usedWords = new Set(state.words.map(entry => entry.word));
            if (state.currentPlayer !== playerIndex) return;
            if (!/^[a-z]{2,24}$/.test(word) || usedWords.has(word) || (previousWord && word[0] !== previousWord.at(-1))) {
                reject(previousWord ? `Word must be new and start with "${previousWord.at(-1).toUpperCase()}".` : 'Enter a new English word (2-24 letters).');
                return;
            }
            state.words.push({ word, playerIndex });
            state.currentPlayer = 1 - playerIndex;
        } else {
            return;
        }

        io.to(gameRoomId).emit('game_state', { gameRoomId, ...getGamePublicState(game) });
    });

    socket.on('make_move', ({ gameRoomId, newBoard, symbol }) => {
        const game = activeGames[gameRoomId];
        const playerIndex = game?.players.findIndex(player => player.socketId === socket.id);
        if (!game || game.gameId !== 'tic-tac-toe' || playerIndex < 0 || game.state.currentPlayer !== playerIndex || game.players[playerIndex].symbol !== symbol) return;
        const index = newBoard?.findIndex((cell, cellIndex) => cell && !game.state.board[cellIndex]);
        if (index >= 0) socket.emit('game_action_error', { gameRoomId, message: 'This game session is outdated. Reopen the game to continue.' });
    });

    socket.on('reset_game', ({ gameRoomId }) => {
        const game = activeGames[gameRoomId];
        if (!game || !game.players.some(player => player.socketId === socket.id)) return;
        game.state = createGameState(game.gameId);
        io.to(gameRoomId).emit('game_state', { gameRoomId, ...getGamePublicState(game) });
    });

    // 🎁 Add Gift
    socket.on('add_gift', async (giftData) => {
        if (!giftData || !giftData.senderName || !giftData.receiverName || !giftData.giftUrl) return;
        if (!isMongoConnected()) {
            socket.emit('push_notification', {
                title: 'Gifts temporarily unavailable',
                message: 'Gift storage needs a running MongoDB connection.'
            });
            return;
        }

        try {
            const giftObj = {
                senderName: String(giftData.senderName).trim(),
                receiverName: String(giftData.receiverName).trim(),
                recipientEmail: String(giftData.recipientEmail || "").trim(),
                giftUrl: String(giftData.giftUrl).trim(),
                password: String(giftData.password || "").trim(),
                enableBalloonGame: giftData.enableBalloonGame !== false,
                targetAge: Number(giftData.targetAge) || 21,
                createdBy: String(giftData.createdBy || socket.id)
            };

            await Gift.create(giftObj);

            if (giftObj.recipientEmail) {
                const mailOptions = {
                    from: 'fichanchat@gmail.com',
                    to: giftObj.recipientEmail,
                    subject: `🎁 You received a special gift from ${giftObj.senderName}!`,
                    text: `Hello ${giftObj.receiverName},\n\n${giftObj.senderName} has sent you a special gift!\n\nPassword: ${giftObj.password || 'No password required'}\n\nEnjoy!`
                };
                transporter.sendMail(mailOptions);
            }

            io.emit('push_notification', {
                type: 'NEW_GIFT',
                title: 'New Gift Added! 🎁',
                message: `${giftObj.senderName} sent a gift to ${giftObj.receiverName}!`
            });

            const allGifts = await Gift.find().sort({ createdAt: -1 });
            io.emit('update_gifts', allGifts);
        } catch (err) {
            console.error("❌ ERROR inside add_gift:", err);
        }
    });

    socket.on('delete_gift', async ({ giftId }) => {
        if (!isMongoConnected()) return;
        try {
            await Gift.findByIdAndDelete(giftId);
            const updatedGifts = await Gift.find().sort({ createdAt: -1 });
            io.emit('update_gifts', updatedGifts);
        } catch (err) {
            console.error("❌ Delete Error:", err.message);
        }
    });

    socket.on('get_gifts', async () => {
        if (!isMongoConnected()) {
            socket.emit('update_gifts', []);
            return;
        }
        try {
            const gifts = await Gift.find();
            socket.emit('update_gifts', gifts);
        } catch (err) {
            console.error("Error fetching gifts:", err.message);
        }
    });

    // 💬 Chat Logic
    socket.on('join_chat', async (chatId, acknowledge) => {
        if (typeof chatId !== 'string' || !chatId) {
            return acknowledge?.({ ok: false, error: 'This chat is invalid.' });
        }
        if (chatId.includes('--') && !isVerifiedPrivateParticipant(users[socket.id], chatId)) {
            return acknowledge?.({ ok: false, error: 'Sign in as a participant to join this private chat.' });
        }
        if (chatId.includes('--') && !await hasVerifiedPrivateFriendAccess(users[socket.id], chatId)) {
            return acknowledge?.({ ok: false, error: 'Accept the friend request before opening this private chat.' });
        }
        socket.join(chatId);
        if (messages[chatId]) {
            socket.emit('messages_updated', { chatId, messages: messages[chatId] });
        }
        acknowledge?.({ ok: true });
    });

    socket.on('group_file_start', ({ fileId, chatId, chunkCount, size, contentType } = {}, acknowledge) => {
        const user = users[socket.id];
        cleanExpiredGroupFiles();
        if (!user?.uid || typeof chatId !== 'string' || !chatId || chatId.includes('--')
            || chatId.length > 200 || !socket.rooms.has(chatId)) {
            return acknowledge?.({ ok: false, error: 'Join the group chat before sharing a file.' });
        }
        if (!/^[0-9a-f-]{36}$/i.test(fileId)
            || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 30
            || !Number.isInteger(size) || size < 1 || size > 15 * 1024 * 1024
            || chunkCount !== Math.ceil(size / 525000)
            || typeof contentType !== 'string' || contentType.length > 120) {
            return acknowledge?.({ ok: false, error: 'This file is invalid or exceeds the 15 MB limit.' });
        }
        if (groupFileStore.has(fileId)) {
            return acknowledge?.({ ok: false, error: 'This file transfer ID is already in use.' });
        }
        const reservedBytes = Math.ceil(size * 4 / 3);
        if (groupFileStoreBytes + reservedBytes > MAX_GROUP_FILE_STORE_BYTES) {
            return acknowledge?.({ ok: false, error: 'Group file sharing is temporarily full. Try again later.' });
        }

        groupFileStore.set(fileId, {
            chatId,
            ownerUid: user.uid,
            chunkCount,
            size,
            reservedBytes,
            contentType,
            chunks: Array(chunkCount),
            complete: false,
            expiresAt: Date.now() + GROUP_FILE_TTL_MS
        });
        groupFileStoreBytes += reservedBytes;
        acknowledge?.({ ok: true });
    });

    socket.on('group_file_chunk', ({ fileId, chunkIndex, data } = {}, acknowledge) => {
        const storedFile = groupFileStore.get(fileId);
        const user = users[socket.id];
        if (!storedFile || storedFile.ownerUid !== user?.uid || storedFile.complete
            || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= storedFile.chunkCount
            || typeof data !== 'string' || data.length > GROUP_FILE_CHUNK_LIMIT
            || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
            return acknowledge?.({ ok: false, error: 'This file chunk is not valid.' });
        }

        storedFile.chunks[chunkIndex] = data;
        storedFile.expiresAt = Date.now() + GROUP_FILE_TTL_MS;
        socket.to(storedFile.chatId).emit('group_file_chunk', {
            fileId,
            chunkIndex,
            chunkCount: storedFile.chunkCount,
            data
        });
        acknowledge?.({ ok: true });
    });

    socket.on('group_file_finish', ({ fileId } = {}, acknowledge) => {
        const storedFile = groupFileStore.get(fileId);
        if (!storedFile || storedFile.ownerUid !== users[socket.id]?.uid
            || storedFile.chunks.some(chunk => typeof chunk !== 'string')) {
            return acknowledge?.({ ok: false, error: 'The file did not finish uploading. Please retry.' });
        }
        storedFile.complete = true;
        acknowledge?.({ ok: true });
    });

    socket.on('group_file_download', ({ fileId } = {}) => {
        const storedFile = groupFileStore.get(fileId);
        if (!storedFile?.complete || !socket.rooms.has(storedFile.chatId)) return;
        storedFile.chunks.forEach((data, chunkIndex) => {
            socket.emit('group_file_chunk', {
                fileId,
                chunkIndex,
                chunkCount: storedFile.chunkCount,
                data
            });
        });
    });

    socket.on('group_file_cancel', ({ fileId } = {}) => {
        const storedFile = groupFileStore.get(fileId);
        if (storedFile?.ownerUid === users[socket.id]?.uid && !storedFile.complete) {
            removeGroupFile(fileId);
        }
    });

    socket.on('private_file_start', async ({ fileId, chatId, chunkCount, size, contentType } = {}, acknowledge) => {
        const user = users[socket.id];
        cleanExpiredPrivateFiles();
        const participants = getPrivateChatParticipants(chatId);
        if (!user?.verifiedUid || !participants?.includes(user.verifiedUid)
            || !socket.rooms.has(chatId)) {
            return acknowledge?.({ ok: false, error: 'Join this private chat with a verified participant account before sharing a file.' });
        }
        if (!await hasVerifiedPrivateFriendAccess(user, chatId)) {
            return acknowledge?.({ ok: false, error: 'Accept the friend request before sharing files in this private chat.' });
        }
        if (!/^[0-9a-f-]{36}$/i.test(fileId)
            || !Number.isInteger(chunkCount) || chunkCount < 1 || chunkCount > 40
            || !Number.isInteger(size) || size < 1 || size > 20 * 1024 * 1024
            || chunkCount !== Math.ceil(size / 525000)
            || typeof contentType !== 'string' || contentType.length > 120) {
            return acknowledge?.({ ok: false, error: 'This private file is invalid or exceeds the 20 MB limit.' });
        }
        if (privateFileStore.has(fileId)) {
            return acknowledge?.({ ok: false, error: 'This private file transfer ID is already in use.' });
        }
        const recipientUid = participants.find(uid => uid !== user.verifiedUid);
        try {
            const recipient = await getAuth(firebaseAdminApp).getUser(recipientUid);
            if (recipient.disabled) {
                return acknowledge?.({ ok: false, error: 'The other private chat participant cannot receive files.' });
            }
        } catch (error) {
            console.error('Private file recipient verification failed:', error.message);
            return acknowledge?.({
                ok: false,
                error: error.code === 'auth/user-not-found'
                    ? 'The other private chat participant is not a valid account.'
                    : 'Could not verify the other private chat participant.'
            });
        }
        const reservedBytes = Math.ceil(size * 4 / 3);
        if (privateFileStoreBytes + reservedBytes > MAX_PRIVATE_FILE_STORE_BYTES) {
            return acknowledge?.({ ok: false, error: 'Private file sharing is temporarily full. Try again later.' });
        }

        privateFileStore.set(fileId, {
            chatId,
            ownerUid: user.verifiedUid,
            chunkCount,
            size,
            reservedBytes,
            contentType,
            chunks: Array(chunkCount),
            complete: false,
            expiresAt: Date.now() + PRIVATE_FILE_TTL_MS
        });
        privateFileStoreBytes += reservedBytes;
        acknowledge?.({ ok: true });
    });

    socket.on('private_file_chunk', async ({ fileId, chunkIndex, data } = {}, acknowledge) => {
        const storedFile = privateFileStore.get(fileId);
        const user = users[socket.id];
        if (!storedFile || storedFile.ownerUid !== user?.verifiedUid || storedFile.complete
            || !isVerifiedPrivateParticipant(user, storedFile.chatId)
            || !socket.rooms.has(storedFile.chatId)
            || !Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= storedFile.chunkCount
            || typeof data !== 'string' || !data.length || data.length > PRIVATE_FILE_CHUNK_LIMIT
            || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
            return acknowledge?.({ ok: false, error: 'This private file chunk is not valid.' });
        }
        if (!await hasVerifiedPrivateFriendAccess(user, storedFile.chatId)) {
            return acknowledge?.({ ok: false, error: 'Friendship is required to continue this private file upload.' });
        }

        const expectedChunkSize = Math.min(525000, storedFile.size - chunkIndex * 525000);
        const decodedChunk = Buffer.from(data, 'base64');
        if (decodedChunk.length !== expectedChunkSize || decodedChunk.toString('base64') !== data) {
            return acknowledge?.({ ok: false, error: 'This private file chunk has an invalid size or encoding.' });
        }

        storedFile.chunks[chunkIndex] = data;
        storedFile.expiresAt = Date.now() + PRIVATE_FILE_TTL_MS;
        socket.to(storedFile.chatId).emit('private_file_chunk', {
            fileId,
            chunkIndex,
            chunkCount: storedFile.chunkCount,
            data
        });
        acknowledge?.({ ok: true });
    });

    socket.on('private_file_finish', async ({ fileId } = {}, acknowledge) => {
        const storedFile = privateFileStore.get(fileId);
        const user = users[socket.id];
        if (!storedFile || storedFile.ownerUid !== user?.verifiedUid
            || !isVerifiedPrivateParticipant(user, storedFile.chatId)
            || !socket.rooms.has(storedFile.chatId)
            || storedFile.chunks.some(chunk => typeof chunk !== 'string')) {
            return acknowledge?.({ ok: false, error: 'The private file did not finish uploading. Please retry.' });
        }
        if (!await hasVerifiedPrivateFriendAccess(user, storedFile.chatId)) {
            return acknowledge?.({ ok: false, error: 'Friendship is required to finish this private file upload.' });
        }
        storedFile.complete = true;
        acknowledge?.({ ok: true });
    });

    socket.on('private_file_download', async ({ fileId, chatId } = {}) => {
        const storedFile = privateFileStore.get(fileId);
        const user = users[socket.id];
        if (!storedFile?.complete || storedFile.chatId !== chatId
            || !isVerifiedPrivateParticipant(user, storedFile.chatId)
            || !socket.rooms.has(storedFile.chatId)) return;
        if (!await hasVerifiedPrivateFriendAccess(user, storedFile.chatId)) return;
        storedFile.chunks.forEach((data, chunkIndex) => {
            socket.emit('private_file_chunk', {
                fileId,
                chunkIndex,
                chunkCount: storedFile.chunkCount,
                data
            });
        });
    });

    socket.on('private_file_cancel', async ({ fileId } = {}) => {
        const storedFile = privateFileStore.get(fileId);
        const user = users[socket.id];
        if (storedFile?.ownerUid === user?.verifiedUid && !storedFile.complete
            && isVerifiedPrivateParticipant(user, storedFile.chatId)
            && await hasVerifiedPrivateFriendAccess(user, storedFile.chatId)) {
            removePrivateFile(fileId);
        }
    });

    socket.on('send_message', async (data) => {
        if (!data || typeof data.chatId !== 'string' || data.chatId.length > 200) return;
        if (data.chatId.includes('--')) {
            const user = users[socket.id];
            if (!isVerifiedPrivateParticipant(user, data.chatId) || !socket.rooms.has(data.chatId)) {
                socket.emit('push_notification', {
                    title: 'Message not sent',
                    message: 'Sign in as a private chat participant before sending messages.'
                });
                return;
            }
            if (!await hasVerifiedPrivateFriendAccess(user, data.chatId)) {
                socket.emit('push_notification', {
                    title: 'Friends only',
                    message: 'Accept the friend request before messaging in this private chat.'
                });
                return;
            }
        }
        if (!messages[data.chatId]) messages[data.chatId] = [];
        
        const sender = users[socket.id] || { username: data.senderName || "User", pfp: data.pfp };
        const isAiMessage = data.isAi === true && data.senderId === 'ai-bot';
        const timestampRaw = Number.isFinite(data.timestampRaw) ? data.timestampRaw : Date.now();
        const timestampDate = new Date(timestampRaw);

        const msgObject = {
            id: data.id || `msg-${Date.now()}`, 
            senderId: isAiMessage ? 'ai-bot' : sender.uid || data.senderId,
            senderName: isAiMessage ? 'AI Assistant' : sender.username,
            pfp: isAiMessage ? data.pfp : sender.pfp || data.pfp,
            text: data.text || "",
            image: data.image || null,
            fileUrl: data.fileUrl || null,   
            fileType: data.fileType || null, 
            fileName: typeof data.fileName === 'string' ? data.fileName.slice(0, 255) : null,
            fileSize: Number.isFinite(data.fileSize) ? data.fileSize : null,
            replyTo: data.replyTo || null, 
            timeFormatted: data.timeFormatted || timestampDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            dateFormatted: data.dateFormatted || timestampDate.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
            timestampRaw,
            timestamp: timestampDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            seenBy: [isAiMessage ? 'ai-bot' : sender.uid || data.senderId],
            reactions: {} 
        };
        
        messages[data.chatId].push(msgObject);
        if (data.chatId.includes('--')) {
            const participants = data.chatId.split('--');
            io.to(data.chatId).to(participants[0]).to(participants[1])
                .emit('receive_message', { chatId: data.chatId, message: msgObject });

            const senderUid = sender.uid;
            const recipients = participants.filter(uid => uid && uid !== senderUid);
            const preview = msgObject.text || (msgObject.fileType ? `Sent ${msgObject.fileType}` : 'Sent an attachment');
            await sendPushToUsers(
                recipients,
                msgObject.senderName || sender.username || 'New message',
                preview,
                data.chatId,
                { messageId: msgObject.id, senderId: msgObject.senderId }
            );
        } else {
            io.to(data.chatId).emit('receive_message', { chatId: data.chatId, message: msgObject });
        }
    });

    socket.on('react_message', async ({ chatId, messageId, userId, emoji } = {}, acknowledge) => {
        if (typeof chatId !== 'string' || !chatId || typeof messageId !== 'string' || !messageId) {
            return acknowledge?.({ ok: false, error: 'This chat or message is invalid.' });
        }

        const isPrivateChat = chatId.includes('--');
        const participants = isPrivateChat ? getPrivateChatParticipants(chatId) : null;
        let reactionUid = userId;
        if (isPrivateChat) {
            const user = users[socket.id];
            if (!participants?.includes(user?.verifiedUid) || !socket.rooms.has(chatId)) {
                return acknowledge?.({ ok: false, error: 'Join this private chat as a verified participant first.' });
            }
            if (!await hasVerifiedPrivateFriendAccess(user, chatId)) {
                return acknowledge?.({ ok: false, error: 'Accept the friend request before reacting in this private chat.' });
            }
            reactionUid = user.verifiedUid;
        } else if (!socket.rooms.has(chatId)) {
            return acknowledge?.({ ok: false, error: 'Join this chat before reacting to messages.' });
        }
        if (typeof reactionUid !== 'string' || !reactionUid || typeof emoji !== 'string' || !emoji) {
            return acknowledge?.({ ok: false, error: 'This reaction is invalid.' });
        }

        const targetMsg = messages[chatId]?.find(message => message.id === messageId);
        if (!targetMsg) return acknowledge?.({ ok: false, error: 'This message could not be found.' });
        if (!targetMsg.reactions || typeof targetMsg.reactions !== 'object') targetMsg.reactions = {};

        if (targetMsg.reactions[reactionUid] === emoji) {
            delete targetMsg.reactions[reactionUid];
        } else {
            targetMsg.reactions[reactionUid] = emoji;
        }

        io.to(chatId).emit('messages_updated', { chatId, messages: messages[chatId] });
        if (participants) {
            participants.forEach(uid => {
                io.to(uid).emit('messages_updated', { chatId, messages: messages[chatId] });
            });
        }
        acknowledge?.({ ok: true });
    });

    socket.on('edit_message', async ({ chatId, messageId, newText } = {}) => {
        if (typeof chatId !== 'string' || typeof messageId !== 'string') return;
        if (chatId.includes('--')) {
            const user = users[socket.id];
            if (!isVerifiedPrivateParticipant(user, chatId)
                || !socket.rooms.has(chatId)
                || !await hasVerifiedPrivateFriendAccess(user, chatId)) return;
        }
        if (messages[chatId]) {
            const targetMsg = messages[chatId].find(m => m.id === messageId);
            if (targetMsg) {
                targetMsg.text = newText;
                targetMsg.isEdited = true; 
                
                io.to(chatId).emit('messages_updated', { chatId, messages: messages[chatId] });
                if (chatId.includes('--')) {
                    chatId.split('--').forEach(uid => {
                        io.to(uid).emit('messages_updated', { chatId, messages: messages[chatId] });
                    });
                }
            }
        }
    });

    socket.on('create_group', (data) => {
        const newGroup = {
            id: typeof data.id === 'string' && data.id.length < 100 ? data.id : `group-${Date.now()}`,
            name: data.name,
            description: data.description || "Public Session Group",
            createdBy: data.createdBy || users[socket.id]?.username || "User",
            createdByUid: data.createdByUid || users[socket.id]?.uid || null,
            createdAt: data.createdAt || Date.now()
        };
        groups.push(newGroup);
        io.emit('update_groups', groups);
    });

    socket.on('delete_message', async (data = {}) => {
        if (typeof data.chatId !== 'string' || typeof data.messageId !== 'string') return;
        if (data.chatId.includes('--')) {
            const user = users[socket.id];
            if (!isVerifiedPrivateParticipant(user, data.chatId)
                || !socket.rooms.has(data.chatId)
                || !await hasVerifiedPrivateFriendAccess(user, data.chatId)) return;
        }
        if (messages[data.chatId]) {
            messages[data.chatId] = messages[data.chatId].filter(m => m.id !== data.messageId);
        }
        io.to(data.chatId).emit('message_deleted', data);
    });

    socket.on('disconnect', () => {
        const disconnectedUser = users[socket.id];
        if (firebaseAdminReady && disconnectedUser?.verifiedUid) {
            getFirestore(firebaseAdminApp)
                .collection('users')
                .doc(disconnectedUser.verifiedUid)
                .set({ lastSeen: Date.now() }, { merge: true })
                .catch(error => console.warn('Disconnect lastSeen update failed:', error.message));
        }
        if (disconnectedUser?.uid) {
            Object.values(activeGames).forEach(game => {
                const playerIndex = game.players.findIndex(player =>
                    player.uid === disconnectedUser.uid && player.socketId === socket.id
                );
                if (playerIndex < 0) return;
                game.players[playerIndex].socketId = null;
                if (game.gameId === RED_LIGHT_GREEN_LIGHT) {
                    game.state.inputs[playerIndex] = 0;
                    game.state.players[playerIndex].disconnectedUntil = Date.now() + 30000;
                    broadcastGameState(game);
                } else if (game.gameId === GLASS_BRIDGE) {
                    const player = game.state.players[playerIndex];
                    player.input = { x: 0, z: 0, sprint: false };
                    player.disconnectedUntil = Date.now() + 30000;
                    broadcastGameState(game);
                }
            });
        }
        delete users[socket.id];
        io.emit('update_users', Object.values(users));
        console.log(`User disconnected: ${socket.id}`);
    });
});

function buildLocalAiReply(message, userName) {
    const text = message.toLowerCase().trim();

    if (!text) return 'Haan ji, main yahin hoon. Bolo kya scene hai?';
    if (text.includes('hello') || text.includes('hi') || text.includes('hey')) return `Hi ${userName}! Kya haal hai? Aaj AI se gupshup karni hai ya duniya bachani hai? 😄`;
    if (text.includes('how are you')) return 'Main ekdum mast hoon, server ke andar chai pee raha hoon ☕ Tum batao, kya chal raha hai?';
    if (text.includes('love') || text.includes('romance') || text.includes('date')) return 'Oho, dil ka mamla hai 😄 Main cute message ya date idea banane me help kar sakta hoon.';
    if (text.includes('game') || text.includes('play')) return 'Game on! Strategy chahiye, challenge idea chahiye, ya bas opponent ko halka sa harana hai? 🎮';
    if (text.includes('app') || text.includes('chat')) return 'Ye app rooms, private chats, gifts aur AI wali full combo plate hai. Main use karne me help kar deta hoon.';
    if (text.includes('thank')) return 'Arre koi baat nahi, dost! AI ka kaam hi kaam aana hai 😄';
    if (text.includes('bye') || text.includes('goodbye')) return 'Bye bye! Wapas aana, main logout nahi hota 😄';
    if (text.includes('joke') || text.includes('funny')) return 'Chat app ka Wi-Fi se breakup kyun hua? Connection strong nahi tha 😄';

    return `Samajh gaya, tum "${message}" ke baare me baat karna chahte ho. Thoda aur batao, main help karta hoon — tension nahi, AI present hai 😄`;
}

const requireFirebaseIdToken = async (req, res, next) => {
    if (!firebaseAdminReady || !firebaseAdminApp) {
        return res.status(503).json({ error: 'Firebase Admin authentication is unavailable.' });
    }

    const authorization = req.get('authorization') || '';
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    if (!match) {
        return res.status(401).json({ error: 'Sign in to perform this notification action.' });
    }

    try {
        const decodedToken = await getAuth(firebaseAdminApp).verifyIdToken(match[1]);
        req.authenticatedUid = decodedToken.uid;
        return next();
    } catch (error) {
        return res.status(401).json({ error: 'Your sign-in expired. Sign in again and retry.' });
    }
};

app.post('/api/push/like', requireFirebaseIdToken, async (req, res) => {
    const { chatId, messageId, senderId } = req.body || {};
    const uid = req.authenticatedUid;
    const participants = getPrivateChatParticipants(chatId);
    if (typeof messageId !== 'string' || !messageId || messageId.length > 200
        || typeof senderId !== 'string' || !senderId
        || !participants?.includes(uid) || !participants.includes(senderId) || senderId === uid) {
        return res.status(400).json({ error: 'This notification does not identify a valid message in your private chat.' });
    }

    try {
        if (!userDirectory) {
            return res.status(503).json({ error: 'Friend directory verification is temporarily unavailable.' });
        }
        if (!await userDirectory.areFriends(uid, senderId)) {
            return res.status(403).json({ error: 'Both users must be friends to use actions in this private chat.' });
        }
        const firestore = getFirestore(firebaseAdminApp);
        const messageCollection = firestore
            .collection('private_chats').doc(chatId).collection('messages');
        let matches;
        for (let attempt = 0; attempt < 4; attempt += 1) {
            matches = await messageCollection.where('id', '==', messageId).limit(1).get();
            if (!matches.empty || attempt === 3) break;
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        if (matches.empty || matches.docs[0].get('senderId') !== senderId) {
            return res.status(404).json({ error: 'The message for this notification could not be found.' });
        }

        const messageRef = matches.docs[0].ref;
        const reactions = await applyPushLike(firestore, messageRef, uid, senderId);

        io.to(chatId).to(participants[0]).to(participants[1]).emit('message_reaction_updated', {
            chatId,
            messageId,
            reactions
        });
        const inMemoryMessage = messages[chatId]?.find(message => message.id === messageId);
        if (inMemoryMessage) inMemoryMessage.reactions = reactions;
        return res.json({ ok: true });
    } catch (error) {
        if (error.status === 404) return res.status(404).json({ error: error.message });
        console.error('Push like action failed:', error.message);
        return res.status(500).json({ error: 'Could not save this reaction. Please try again.' });
    }
});

app.post('/api/push/reply', requireFirebaseIdToken, async (req, res) => {
    const { chatId, messageId, senderId, replyId } = req.body || {};
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    const uid = req.authenticatedUid;
    const participants = getPrivateChatParticipants(chatId);
    if (typeof messageId !== 'string' || !messageId || messageId.length > 200
        || typeof senderId !== 'string' || !senderId
        || typeof replyId !== 'string' || !/^[A-Za-z0-9_-]{1,200}$/.test(replyId)
        || !text || text.length > 5000
        || !participants?.includes(uid) || !participants.includes(senderId) || senderId === uid) {
        return res.status(400).json({ error: 'This reply does not identify a valid message in your private chat.' });
    }

    try {
        if (!userDirectory) {
            return res.status(503).json({ error: 'Friend directory verification is temporarily unavailable.' });
        }
        if (!await userDirectory.areFriends(uid, senderId)) {
            return res.status(403).json({ error: 'Both users must be friends to use actions in this private chat.' });
        }
        const firestore = getFirestore(firebaseAdminApp);
        const messageCollection = firestore
            .collection('private_chats').doc(chatId).collection('messages');
        let matches;
        for (let attempt = 0; attempt < 4; attempt += 1) {
            matches = await messageCollection.where('id', '==', messageId).limit(1).get();
            if (!matches.empty || attempt === 3) break;
            await new Promise(resolve => setTimeout(resolve, 250));
        }
        if (matches.empty || matches.docs[0].get('senderId') !== senderId) {
            return res.status(404).json({ error: 'The message for this reply could not be found.' });
        }

        const duplicateReply = await messageCollection.where('id', '==', replyId).limit(1).get();
        if (!duplicateReply.empty) {
            return res.status(409).json({ error: 'This reply was already sent.' });
        }

        const targetMessage = matches.docs[0].data();
        const profileSnapshot = await firestore.collection('users').doc(uid).get();
        const profile = profileSnapshot.exists ? profileSnapshot.data() : {};
        const now = new Date();
        const replyMessage = {
            id: replyId,
            senderId: uid,
            senderName: profile.username || 'User',
            pfp: profile.pfp || null,
            text,
            timeFormatted: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            dateFormatted: now.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' }),
            timestampRaw: now.getTime(),
            seenBy: [uid],
            replyTo: {
                id: messageId,
                senderName: targetMessage.senderName || 'User',
                text: targetMessage.text || 'Attachment'
            },
            reactions: {}
        };

        await messageCollection.doc(`push-${replyId}`).create(replyMessage);
        if (!messages[chatId]) messages[chatId] = [];
        messages[chatId].push(replyMessage);
        io.to(chatId).to(participants[0]).to(participants[1]).emit('receive_message', {
            chatId,
            message: replyMessage
        });
        await sendPushToUsers(
            [senderId],
            replyMessage.senderName,
            text,
            chatId,
            { messageId: replyId, senderId: uid }
        );
        return res.status(201).json({ ok: true, message: replyMessage });
    } catch (error) {
        if (error.code === 6 || error.code === 'already-exists') {
            return res.status(409).json({ error: 'This reply was already sent.' });
        }
        console.error('Push reply action failed:', error.message);
        return res.status(500).json({ error: 'Could not send this reply. Please try again.' });
    }
});

app.post('/api/ai-chat', async (req, res) => {
    const message = String(req.body?.message || '').trim();
    const userName = String(req.body?.userName || 'User').trim() || 'User';

    if (!message) {
        return res.status(400).json({ error: 'Message is required.' });
    }

    try {
        const geminiKey = process.env.GEMINI_API_KEY?.trim();
        const openAIApiKey = process.env.OPENAI_API_KEY?.trim();
        const openRouterApiKey = process.env.OPENROUTER_API_KEY?.trim();
        const aiProvider = process.env.AI_PROVIDER?.trim().toLowerCase();
        const geminiModel = process.env.GEMINI_MODEL?.trim() || 'gemini-3.8-flash';

        if (geminiKey && aiProvider !== 'openrouter') {
            const geminiResponse = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${geminiKey}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: [{
                            role: 'user',
                            parts: [{
                                text: `${AI_SYSTEM_PROMPT}\nUser name: ${userName}\nUser says: ${message}`
                            }]
                        }]
                    })
                }
            );

            const geminiData = await geminiResponse.json().catch(() => ({}));
            if (!geminiResponse.ok) {
                throw new Error(geminiData?.error?.message || 'Gemini API error');
            }

            const reply = geminiData.candidates?.[0]?.content?.parts?.map((part) => part.text).join('') || 'I am ready to chat.';
            return res.json({ reply });
        }

        if (openRouterApiKey && aiProvider !== 'gemini') {
            const openRouterResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${openRouterApiKey}`,
                    'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
                    'X-Title': 'Fi-chan Chat'
                },
                body: JSON.stringify({
                    model: process.env.OPENROUTER_MODEL?.trim() || 'openai/gpt-4o-mini',
                    messages: [
                        { role: 'system', content: AI_SYSTEM_PROMPT },
                        { role: 'user', content: `${userName}: ${message}` }
                    ],
                    temperature: 0.8
                })
            });

            const openRouterData = await openRouterResponse.json().catch(() => ({}));
            if (!openRouterResponse.ok) {
                throw new Error(openRouterData?.error?.message || 'OpenRouter API error');
            }

            const reply = openRouterData.choices?.[0]?.message?.content?.trim() || 'I am ready to chat.';
            return res.json({ reply });
        }

        if (openAIApiKey) {
            const openAiResponse = await fetch('https://api.openai.com/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${openAIApiKey}`
                },
                body: JSON.stringify({
                    model: 'gpt-4o-mini',
                    messages: [
                        { role: 'system', content: AI_SYSTEM_PROMPT },
                        { role: 'user', content: `${userName}: ${message}` }
                    ],
                    temperature: 0.8
                })
            });

            const openAiData = await openAiResponse.json().catch(() => ({}));
            if (!openAiResponse.ok) {
                throw new Error(openAiData?.error?.message || 'OpenAI API error');
            }

            const reply = openAiData.choices?.[0]?.message?.content?.trim() || 'I am ready to chat.';
            return res.json({ reply });
        }

        return res.json({
            reply: buildLocalAiReply(message, userName)
        });
    } catch (error) {
        console.error('AI Chat Error:', error.message);
        const isQuotaError = /quota|rate limit|resource exhausted|429/i.test(error.message);
        const isAuthenticationError = /missing authentication header|no auth credentials|unauthorized|invalid api key/i.test(error.message);
        return res.json({
            reply: isQuotaError
                ? 'Gemini ka free quota abhi complete ho gaya hai. Thodi der baad try karein, ya Gemini billing/another API key enable karein. Tab tak main basic chat mode me hoon: ' + buildLocalAiReply(message, userName)
                : isAuthenticationError
                    ? 'AI provider ki API key missing ya invalid hai. Backend host ke environment variables me nayi valid OpenRouter key set karke service restart karein. Tab tak basic chat mode: ' + buildLocalAiReply(message, userName)
                    : buildLocalAiReply(message, userName),
            providerUnavailable: true,
            reason: isQuotaError ? 'quota_exceeded' : isAuthenticationError ? 'authentication_failed' : 'provider_error'
        });
    }
});

const selectedAiProvider = process.env.AI_PROVIDER?.trim().toLowerCase() || 'auto';
const hasSelectedProviderKey = selectedAiProvider === 'openrouter'
    ? Boolean(process.env.OPENROUTER_API_KEY?.trim())
    : selectedAiProvider === 'gemini'
        ? Boolean(process.env.GEMINI_API_KEY?.trim())
        : Boolean(process.env.OPENROUTER_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim());
console.log(`AI provider: ${selectedAiProvider}; credential configured: ${hasSelectedProviderKey ? 'yes' : 'no'}`);

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`🚀 Server running perfectly on port ${PORT}`));