const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GLASS_BRIDGE,
  RED_LIGHT_GREEN_LIGHT,
  advanceGlassBridgeState,
  advanceRedLightState,
  createSurvivalState,
  getPublicSurvivalState,
  setGlassBridgeInput,
  setRedLightInput
} = require('./survivalGames');

const players = [{ username: 'A' }, { username: 'B' }];

test('Red Light, Green Light moves only during green and eliminates movement during red', () => {
  const state = createSurvivalState(RED_LIGHT_GREEN_LIGHT, players, 1000, () => 0);
  setRedLightInput(state, 0, 1);
  advanceRedLightState(state, 1100, () => 0);
  assert.ok(Math.abs(state.positions[0] - 1.4) < 1e-9);

  advanceRedLightState(state, 4000, () => 0);
  assert.equal(state.phase, 'red');
  setRedLightInput(state, 0, 0.5);
  advanceRedLightState(state, 4050, () => 0);
  assert.equal(state.eliminated[0], true);
  assert.equal(state.winner, 1);
});

test('Red Light, Green Light ends in a draw when both players finish', () => {
  const state = createSurvivalState(RED_LIGHT_GREEN_LIGHT, players, 1000, () => 0);
  state.positions = [99, 99];
  setRedLightInput(state, 0, 1);
  setRedLightInput(state, 1, 1);
  advanceRedLightState(state, 1100, () => 0);
  assert.equal(state.status, 'finished');
  assert.equal(state.winner, 'BOTH');
});

test('a disconnected player forfeits after the reconnect grace period', () => {
  const state = createSurvivalState(RED_LIGHT_GREEN_LIGHT, players, 1000, () => 0);
  state.players[0].disconnectedUntil = 1100;
  advanceRedLightState(state, 1100, () => 0);

  assert.equal(state.status, 'finished');
  assert.equal(state.winner, 1);
});

test('Glass Bridge reveals the selected panel and advances a safe jump', () => {
  const state = createSurvivalState(GLASS_BRIDGE, players, 1000, () => 0);
  state.safeSides[0] = 0;
  assert.equal('safeSides' in getPublicSurvivalState(state), false);

  const player = state.players[0];
  assert.equal(setGlassBridgeInput(state, 0, { type: 'move', x: 0, z: 1 }, 1000), false);
  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump' }, 1000), false);
  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 0 }, 1000), true);

  assert.equal(state.revealedPanels[0].safeSide, 0);
  assert.deepEqual(state.revealedPanels[0].brokenSides, []);
  assert.equal(player.progress, 1);
  assert.equal(player.falls, 0);
  assert.equal(player.jumping, true);
  advanceGlassBridgeState(state, 1420);
  assert.equal(player.jumping, false);
});

test('Glass Bridge accepts a retry when the jump ends before the next timer tick', () => {
  const state = createSurvivalState(GLASS_BRIDGE, players, 1000, () => 0);
  state.safeSides[0] = 0;
  state.safeSides[1] = 1;
  const player = state.players[0];

  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 0 }, 1000), true);
  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 1 }, 1420), true);
  assert.equal(player.lastJump.row, 1);
  assert.equal(player.lastJump.side, 1);
  assert.equal(player.jumping, true);
});

test('Glass Bridge respawns a player who jumps on fragile glass and keeps their fall count', () => {
  const state = createSurvivalState(GLASS_BRIDGE, players, 1000, () => 0);
  state.safeSides[0] = 0;
  const player = state.players[0];
  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 1 }, 1000), true);

  assert.equal(state.revealedPanels[0].safeSide, 0);
  assert.deepEqual(state.revealedPanels[0].brokenSides, [1]);
  assert.equal(player.progress, 0);
  assert.equal(player.falls, 0);
  assert.equal(player.falling, false);
  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 0 }, 1200), false);

  advanceGlassBridgeState(state, 1420);
  assert.equal(player.falls, 1);
  assert.equal(player.falling, true);
  assert.equal(player.respawnAt, 2970);
  advanceGlassBridgeState(state, 2969);
  assert.equal(player.falling, true);
  advanceGlassBridgeState(state, 2970);

  assert.equal(player.falling, false);
  assert.equal(player.finished, false);
  assert.equal(player.progress, 0);
  assert.equal(player.falls, 1);
  assert.equal(player.x, -0.75);
  assert.equal(player.z, 2.2);
  assert.equal('eliminated' in player, false);
});

test('Glass Bridge accepts a jump at the exact respawn time before the timer tick', () => {
  const state = createSurvivalState(GLASS_BRIDGE, players, 1000, () => 0);
  state.safeSides[0] = 0;
  const player = state.players[0];

  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 1 }, 1000), true);
  advanceGlassBridgeState(state, 1420);
  assert.equal(player.falling, true);
  assert.equal(player.respawnAt, 2970);

  assert.equal(setGlassBridgeInput(state, 0, { type: 'jump-panel', side: 0 }, 2970), true);
  assert.equal(player.falling, false);
  assert.equal(player.falls, 1);
  assert.equal(player.progress, 1);
  assert.equal(player.lastJump.row, 0);
});

test('Glass Bridge dragon fire respawns a player without eliminating them', () => {
  const state = createSurvivalState(GLASS_BRIDGE, players, 1000, () => 0);
  const player = state.players[0];

  assert.equal(setGlassBridgeInput(state, 0, { type: 'fall' }, 1000), true);
  assert.equal(setGlassBridgeInput(state, 0, { type: 'fall' }, 1100), false);
  assert.equal(player.falls, 1);
  assert.equal(player.falling, true);

  advanceGlassBridgeState(state, 1699);
  assert.equal(player.falling, true);
  advanceGlassBridgeState(state, 1700);
  assert.equal(player.falling, false);
  assert.equal(player.progress, 0);
  assert.equal(player.x, -0.75);
  assert.equal(player.z, 2.2);
  assert.equal('eliminated' in player, false);
});
