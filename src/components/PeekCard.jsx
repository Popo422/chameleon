import { useEffect, useRef, useState } from 'react';
import { cellLabel } from '../../shared/game.js';

const HOLD_MS = 450;
// Wait a moment before showing the hold animation, so a finger that is just
// scrolling past the card doesn't make the ring flicker.
const ARM_MS = 90;
// Moving further than this before the card opens counts as a scroll, not a hold.
const MOVE_SLOP = 10;

/**
 * Your secret card, hidden until you press and hold the chameleon.
 *
 * Anti-tell design:
 *  - Hidden by default for everyone, revealed only while held, so nothing sits
 *    on screen for a neighbour to read.
 *  - Chameleon and non-chameleon cards share the exact same size, colours and
 *    layout. Only the words differ.
 *  - The secret text isn't in the DOM at all until you're holding.
 *  - No sound or vibration on reveal.
 *
 * Touch: a swipe that starts on the card still scrolls the page (touch-action:
 * pan-y). Only a finger held still opens the card, and once it is open the
 * page is locked so a small drift doesn't scroll it away.
 *
 * compact: a short horizontal strip for round screens, where the board and
 * the clue list need the room.
 */
export default function PeekCard({ card, category, onPeek, compact = false, hint = 'Hold the chameleon to see your card' }) {
  const [holding, setHolding] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const node = useRef(null);
  const armTimer = useRef(null);
  const revealTimer = useRef(null);
  const origin = useRef(null);
  const revealedRef = useRef(false);
  const onPeekRef = useRef(onPeek);
  useEffect(() => {
    onPeekRef.current = onPeek;
  }, [onPeek]);

  const release = () => {
    clearTimeout(armTimer.current);
    clearTimeout(revealTimer.current);
    origin.current = null;
    revealedRef.current = false;
    setHolding(false);
    setRevealed(false);
  };

  const press = (x = null, y = null) => {
    if (!card) return;
    clearTimeout(armTimer.current);
    clearTimeout(revealTimer.current);
    origin.current = x === null ? null : { x, y };
    armTimer.current = setTimeout(() => setHolding(true), ARM_MS);
    revealTimer.current = setTimeout(() => {
      revealedRef.current = true;
      setHolding(true);
      setRevealed(true);
      onPeekRef.current?.();
    }, HOLD_MS);
  };

  // React registers touchmove as passive, so lock scrolling with a native listener.
  useEffect(() => {
    const el = node.current;
    if (!el) return undefined;
    const onTouchMove = (e) => {
      if (revealedRef.current && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    return () => el.removeEventListener('touchmove', onTouchMove);
  }, []);

  // Hide again if the app is backgrounded mid-hold.
  useEffect(() => {
    const hide = () => {
      clearTimeout(armTimer.current);
      clearTimeout(revealTimer.current);
      revealedRef.current = false;
      setHolding(false);
      setRevealed(false);
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      clearTimeout(armTimer.current);
      clearTimeout(revealTimer.current);
    };
  }, []);

  let face = null;
  if (revealed && card) {
    if (card.chameleon) {
      face = { kicker: 'Your card', main: "You're the Chameleon", sub: "You don't know the word. Blend in." };
    } else if (card.word) {
      face = { kicker: 'Secret word', main: card.word, sub: `Square ${cellLabel(card.row, card.col)} · ${category}` };
    } else {
      face = { kicker: 'Secret square', main: cellLabel(card.row, card.col), sub: 'Find it on the board' };
    }
  }

  const ringMs = HOLD_MS - ARM_MS;

  return (
    <div
      ref={node}
      className={`peek ${compact ? 'peek--compact' : ''} ${holding ? 'is-holding' : ''} ${revealed ? 'is-revealed' : ''} ${card ? '' : 'is-disabled'}`}
      role="button"
      tabIndex={card ? 0 : -1}
      aria-label={card ? 'Hold to see your card' : 'You are not in this round'}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        press(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        const o = origin.current;
        if (!o || revealedRef.current) return;
        if (Math.hypot(e.clientX - o.x, e.clientY - o.y) > MOVE_SLOP) release();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
          e.preventDefault();
          press();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') release();
      }}
    >
      <div className="peek-cover" aria-hidden={revealed}>
        <div className="peek-badge" style={{ '--hold': holding ? `${ringMs}ms` : '0ms' }}>
          <svg className="peek-ring" viewBox="0 0 100 100" aria-hidden="true">
            <circle className="peek-ring-track" cx="50" cy="50" r="47" />
            <circle className="peek-ring-fill" cx="50" cy="50" r="47" pathLength="100" />
          </svg>
          <img src="/chameleon-sticker.png" alt="" draggable="false" />
        </div>
        <div className="peek-copy">
          <strong>{card ? hint : "You're not in this round"}</strong>
          <span>{card ? 'Let go to hide it again' : 'You joined after the cards were dealt'}</span>
        </div>
      </div>

      {face && (
        <div className="peek-face">
          <span className="eyebrow">{face.kicker}</span>
          <span className="peek-main">{face.main}</span>
          <span className="peek-sub">{face.sub}</span>
        </div>
      )}
    </div>
  );
}
