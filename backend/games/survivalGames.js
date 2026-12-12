const RED_LIGHT_GREEN_LIGHT = 'red-light-green-light';
const GLASS_BRIDGE = 'glass-bridge';
const GLASS_BRIDGE_ROWS = 16;
const GLASS_BRIDGE_ROW_SPACING = 3.1;
const RED_LIGHT_MATCH_MS = 120000;
const GLASS_BRIDGE_MATCH_MS = 180000;
const GLASS_BRIDGE_JUMP_MS = 420;
const GLASS_BRIDGE_FALL_MS = 1550;
const GLASS_BRIDGE_BURN_RESPAWN_MS = 700;

const randomBetween = (min, max, random) => min + Math.floor(random() * (max - min + 1));

const createPlayerState = (index) => ({
  x: index === 0 ? -0.75 : 0.75,
  y: 0,
  z: 2.2,
  progress: 0,
  falls: 0,
  finished: false,
  jumping: false,
  jumpEndsAt: 0,
  jumpId: 0,
  lastJump: null,
  falling: false,
  respawnAt: null,
  disconnectedUntil: null,
  playerIndex: index
});

const settleResult = (state) => {
  const active = state.players.filter((player) => !player.eliminated && !player.finished);
  if (active.length) return;

  const finishers = state.players
    .map((player, index) => player.finished ? index : -1)
    .filter((index) => index >= 0);

  state.status = 'finished';
  state.winner = finishers.length === 2 ? 'BOTH' : finishers.length === 1 ? finishers[0] : 'GAME_OVER';
};

const createRedLightState = (players, now = Date.now(), random = Math.random) => ({
  gameId: RED_LIGHT_GREEN_LIGHT,
  phase: 'green',
  phaseEndsAt: now + randomBetween(3000, 7000, random),
  endsAt: now + RED_LIGHT_MATCH_MS,
  lastTickAt: now,
  lastBroadcastAt: now,
  positions: [0, 0],
  inputs: [0, 0],
  eliminated: [false, false],
  finished: [false, false],
  players: players.map((player) => ({ username: player.username || 'Player', disconnectedUntil: null })),
  rematchRequests: [false, false],
  rematchDeclined: false,
  status: 'playing',
  winner: null
});

const createGlassBridgeState = (players, now = Date.now(), random = Math.random) => ({
  gameId: GLASS_BRIDGE,
  rowCount: GLASS_BRIDGE_ROWS,
  rowSpacing: GLASS_BRIDGE_ROW_SPACING,
  finishZ: -(GLASS_BRIDGE_ROWS * GLASS_BRIDGE_ROW_SPACING) - GLASS_BRIDGE_ROW_SPACING - 3.4 + 1.4,
  safeSides: Array.from({ length: GLASS_BRIDGE_ROWS }, () => (random() < 0.5 ? 0 : 1)),
  revealedPanels: Array(GLASS_BRIDGE_ROWS).fill(null),
  endsAt: now + GLASS_BRIDGE_MATCH_MS,
  lastTickAt: now,
  lastBroadcastAt: now,
  players: players.map((player, index) => ({
    ...createPlayerState(index),
    username: player.username || 'Player'
  })),
  rematchRequests: [false, false],
  rematchDeclined: false,
  status: 'playing',
  winner: null
});

const createSurvivalState = (gameId, players, now = Date.now(), random = Math.random) => {
  if (gameId === RED_LIGHT_GREEN_LIGHT) return createRedLightState(players, now, random);
  if (gameId === GLASS_BRIDGE) return createGlassBridgeState(players, now, random);
  return null;
};

const setRedLightInput = (state, playerIndex, value) => {
  if (state.status !== 'playing' || state.eliminated[playerIndex] || state.finished[playerIndex]) return false;
  const input = Math.max(-1, Math.min(1, Number(value) || 0));
  state.inputs[playerIndex] = input;

  if (state.phase === 'red' && Math.abs(input) > 0.08) {
    state.eliminated[playerIndex] = true;
    settleResult(state);
  }
  return true;
};

const advanceRedLightState = (state, now = Date.now(), random = Math.random) => {
  if (state.status !== 'playing') return false;
  const elapsed = Math.min(0.1, Math.max(0, (now - state.lastTickAt) / 1000));
  state.lastTickAt = now;
  let changed = false;

  if (now >= state.endsAt) {
    state.players?.forEach((_, index) => {
      if (!state.finished[index]) state.eliminated[index] = true;
    });
    state.status = 'finished';
    const finishers = state.finished.map((finished, index) => finished ? index : -1).filter(index => index >= 0);
    state.winner = finishers.length === 2 ? 'BOTH' : finishers.length === 1 ? finishers[0] : 'GAME_OVER';
    return true;
  }

  for (let index = 0; index < 2; index += 1) {
    if (state.players[index].disconnectedUntil && now >= state.players[index].disconnectedUntil) {
      state.eliminated[index] = true;
      state.players[index].disconnectedUntil = null;
      changed = true;
    }
    if (state.eliminated[index] || state.finished[index]) continue;
    const input = state.inputs[index];
    if (state.phase === 'red' && Math.abs(input) > 0.08) {
      state.eliminated[index] = true;
      changed = true;
    } else if (state.phase === 'green' && input !== 0) {
      const next = Math.max(0, Math.min(100, state.positions[index] + input * elapsed * 14));
      if (next !== state.positions[index]) {
        state.positions[index] = next;
        changed = true;
      }
      if (next >= 100) {
        state.finished[index] = true;
        state.inputs[index] = 0;
        changed = true;
      }
    }
  }

  if (now >= state.phaseEndsAt && state.status === 'playing') {
    state.phase = state.phase === 'green' ? 'red' : 'green';
    state.phaseEndsAt = now + (state.phase === 'green'
      ? randomBetween(3000, 7000, random)
      : randomBetween(2500, 4500, random));
    changed = true;
  }

  const living = state.finished.map((finished, index) => finished || state.eliminated[index]);
  if (state.eliminated.some(Boolean) || living.every(Boolean)) {
    const finishers = state.finished.map((finished, index) => finished ? index : -1).filter(index => index >= 0);
    state.status = 'finished';
    state.winner = finishers.length === 2
      ? 'BOTH'
      : finishers.length === 1
        ? finishers[0]
        : state.eliminated.every(Boolean)
          ? 'GAME_OVER'
          : state.eliminated[0] ? 1 : 0;
    changed = true;
  }
  return changed;
};

const setGlassBridgeInput = (state, playerIndex, action, now = Date.now()) => {
  if (state.status !== 'playing') return false;
  advanceGlassBridgeState(state, now);
  const player = state.players[playerIndex];
  if (
    action.type === 'fall'
    && state.status === 'playing'
    && player
    && !player.finished
    && !player.falling
  ) {
    player.falls += 1;
    player.falling = true;
    player.jumping = false;
    player.jumpEndsAt = 0;
    player.respawnAt = now + GLASS_BRIDGE_BURN_RESPAWN_MS;
    player.lastFall = { startedAt: now, reason: 'burn' };
    return true;
  }

  if (action.type !== 'jump-panel') return false;

  const side = action.side;
  if (
    state.status !== 'playing'
    || !player
    || player.finished
    || player.falling
    || player.jumping
    || !Number.isInteger(side)
    || (side !== 0 && side !== 1)
  ) return false;

  const row = player.progress;
  const from = { x: player.x, y: player.y, z: player.z };
  const to = row >= state.rowCount
    ? { x: 0, y: 0, z: state.finishZ + 1.8 }
    : { x: side === 0 ? -1.32 : 1.32, y: 0, z: -(row + 1) * GLASS_BRIDGE_ROW_SPACING };
  const safe = row >= state.rowCount || state.safeSides[row] === side;

  if (row < state.rowCount) {
    const reveal = state.revealedPanels[row] || { safeSide: state.safeSides[row], brokenSides: [] };
    if (!safe && !reveal.brokenSides.includes(side)) reveal.brokenSides.push(side);
    state.revealedPanels[row] = reveal;
  }

  player.jumpId += 1;
  player.lastJump = { id: player.jumpId, row, side, safe, startedAt: now, from, to };
  player.lastFall = null;
  player.x = to.x;
  player.y = to.y;
  player.z = to.z;
  player.jumping = true;
  player.jumpEndsAt = now + GLASS_BRIDGE_JUMP_MS;

  if (!safe) {
    player.respawnAt = null;
    player.lastFall = null;
  } else if (row >= state.rowCount) {
    player.finished = true;
  } else {
    player.progress += 1;
  }

  return true;
};

const advanceGlassBridgeState = (state, now = Date.now()) => {
  if (state.status !== 'playing') return false;
  state.lastTickAt = now;
  let changed = false;

  if (now >= state.endsAt) {
    const finishers = state.players.map((player, index) => player.finished ? index : -1).filter(index => index >= 0);
    state.status = 'finished';
    state.winner = finishers.length === 2 ? 'BOTH' : finishers.length === 1 ? finishers[0] : 'GAME_OVER';
    return true;
  }

  state.players.forEach((player, index) => {
    if (player.disconnectedUntil && now >= player.disconnectedUntil) {
      state.status = 'finished';
      state.winner = state.players[1 - index].finished ? 1 - index : 'GAME_OVER';
      return;
    }
    if (player.disconnectedUntil) return;

    if (player.jumping && now >= player.jumpEndsAt) {
      player.jumping = false;
      if (player.lastJump && !player.lastJump.safe && !player.falling) {
        player.falls += 1;
        player.falling = true;
        player.respawnAt = now + GLASS_BRIDGE_FALL_MS;
        player.lastFall = { startedAt: now, reason: 'glass' };
      }
      changed = true;
    }

    if (player.falling && player.respawnAt && now >= player.respawnAt) {
      player.x = player.playerIndex === 0 ? -0.75 : 0.75;
      player.y = 0;
      player.z = 2.2;
      player.progress = 0;
      player.falling = false;
      player.respawnAt = null;
      player.jumping = false;
      player.jumpEndsAt = 0;
      changed = true;
      return;
    }
    if (player.finished) return;
  });

  if (state.players.every(player => player.finished && !player.jumping)) {
    state.status = 'finished';
    state.winner = 'BOTH';
    changed = true;
  }
  return changed;
};

const getPublicSurvivalState = (state) => {
  if (state.gameId === RED_LIGHT_GREEN_LIGHT) {
    const { lastTickAt, lastBroadcastAt, inputs, ...publicState } = state;
    return { ...publicState, inputs: undefined, players: state.players.map(player => ({ ...player })) };
  }

  const { lastTickAt, lastBroadcastAt, safeSides, players, ...publicState } = state;
  return {
    ...publicState,
    players: players.map(({ jumpEndsAt, playerIndex, ...player }) => ({ ...player }))
  };
};

const startRematch = (game, now = Date.now(), random = Math.random) => {
  const next = createSurvivalState(game.gameId, game.players, now, random);
  return next;
};

module.exports = {
  GLASS_BRIDGE,
  RED_LIGHT_GREEN_LIGHT,
  advanceGlassBridgeState,
  advanceRedLightState,
  createSurvivalState,
  getPublicSurvivalState,
  setGlassBridgeInput,
  setRedLightInput,
  startRematch
};
