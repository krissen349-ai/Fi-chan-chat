import React, { useCallback, useEffect, useRef } from 'react';
import './SurvivalGames.css';
import GameFullscreenButton from './GameFullscreenButton';

const bridgeSceneUrl = '/games/high_altitude_glass_bridge_3d_squid_game.html';
const ROWS = 16;

const GlassBridge = ({ gameState, playerIndex, onAction, onClose, currentUser, activeChat, actionError }) => {
  const shellRef = useRef(null);
  const iframeRef = useRef(null);

  const me = gameState?.players?.[playerIndex];
  const opponentIndex = 1 - playerIndex;
  const opponent = gameState?.players?.[opponentIndex];
  const myName = me?.username || currentUser?.username || `Player ${playerIndex + 1}`;
  const opponentName = opponent?.username || activeChat?.name || `Player ${opponentIndex + 1}`;
  const rematchRequests = gameState?.rematchRequests || [false, false];
  const isFinished = gameState?.status === 'finished';
  const rowCount = gameState?.rowCount || ROWS;
  const result = gameState?.winner === 'BOTH' ? 'BOTH PLAYERS WON'
    : gameState?.winner === 'GAME_OVER' ? 'GAME OVER'
      : gameState?.winner === playerIndex ? 'YOU WON'
        : 'YOU LOST';

  const postToFrame = useCallback(data => {
    iframeRef.current?.contentWindow?.postMessage(data, window.location.origin);
  }, []);

  const postGameState = useCallback(() => {
    postToFrame({
      type: 'FICHAN_BRIDGE_STATE',
      playerIndex,
      players: gameState?.players?.map(player => player.username) || [],
      state: gameState
    });
  }, [gameState, playerIndex, postToFrame]);

  useEffect(() => {
    postGameState();
  }, [postGameState]);

  useEffect(() => {
    if (actionError) postToFrame({ type: 'FICHAN_BRIDGE_ACTION_ERROR' });
  }, [actionError, postToFrame]);

  useEffect(() => {
    const handleFrameMessage = event => {
      if (event.source !== iframeRef.current?.contentWindow || event.origin !== window.location.origin) return;
      if (event.data?.type === 'FICHAN_BRIDGE_FALL') {
        onAction({ type: 'fall' });
        return;
      }
      if (event.data?.type === 'FICHAN_BRIDGE_JUMP' && [0, 1].includes(event.data.side)) {
        onAction({ type: 'jump-panel', side: event.data.side });
      }
    };

    window.addEventListener('message', handleFrameMessage);
    return () => window.removeEventListener('message', handleFrameMessage);
  }, [onAction]);

  const handleIframeLoad = () => postGameState();

  return (
    <section
      className="survival-game-shell glass-bridge-shell"
      ref={shellRef}
      style={{ height: '82dvh', minHeight: '520px' }}
    >
      <header className="survival-hud" style={{ padding: '10px 14px' }}>
        <div>
          <span className="survival-eyebrow">1V1 SKY BRIDGE · 3D</span>
          <h2 style={{ fontSize: '16px' }}>{myName} vs {opponentName}</h2>
        </div>
        <div className="survival-hud-stats">
          <span>YOU <strong>{me?.progress || 0}/{rowCount}</strong></span>
          <span>RIVAL <strong>{opponent?.progress || 0}/{rowCount}</strong></span>
          <span>YOU FALLS <strong>{me?.falls || 0}</strong></span>
          <span>RIVAL FALLS <strong>{opponent?.falls || 0}</strong></span>
        </div>
      </header>

      <div className="glass-scene-wrap" style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <iframe
          ref={iframeRef}
          onLoad={handleIframeLoad}
          src={`${bridgeSceneUrl}?fichan=1`}
          title="Glass Bridge 3D Sky Survival"
          allow="autoplay; fullscreen"
          style={{ width: '100%', height: '100%', border: 'none', display: 'block' }}
        />
      </div>

      <footer className="survival-game-footer" style={{ padding: '8px 14px' }}>
        <span>LEFT / RIGHT to jump · Falling resets to Row 0</span>
        <GameFullscreenButton targetRef={shellRef} />
      </footer>

      {isFinished && (
        <div className="survival-result-overlay">
          <div className="survival-result-card">
            <span className="survival-eyebrow">BRIDGE COMPLETE</span>
            <h2>{result}</h2>
            <p>{myName} vs {opponentName}</p>
            {rematchRequests[opponentIndex] && !rematchRequests[playerIndex] ? (
              <div className="survival-result-actions">
                <button onClick={() => onAction({ type: 'rematch-request' })}>Accept rematch</button>
                <button className="result-secondary" onClick={() => onAction({ type: 'rematch-decline' })}>Decline</button>
              </div>
            ) : gameState.rematchDeclined ? (
              <p>Your opponent declined the rematch.</p>
            ) : (
              <button disabled={rematchRequests[playerIndex]} onClick={() => onAction({ type: 'rematch-request' })}>
                {rematchRequests[playerIndex] ? 'Rematch requested · waiting…' : 'Play again'}
              </button>
            )}
            <button className="result-secondary" onClick={onClose}>Return to chat</button>
          </div>
        </div>
      )}
    </section>
  );
};

export default GlassBridge;
