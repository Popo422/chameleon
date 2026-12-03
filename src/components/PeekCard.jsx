import { useEffect, useRef, useState } from 'react';
import { cellLabel } from '../../shared/game.js';

const HOLD_MS = 450;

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
 */
export default function PeekCard({ card, category, onPeek, hint = 'Hold the chameleon to see your card' }) {
  const [holding, setHolding] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const timer = useRef(null);
  const onPeekRef = useRef(onPeek);
  useEffect(() => {
    onPeekRef.current = onPeek;
  }, [onPeek]);

  const release = () => {
    clearTimeout(timer.current);
    setHolding(false);
    setRevealed(false);
  };

  const press = () => {
    if (!card) return;
    clearTimeout(timer.current);
    setHolding(true);
    timer.current = setTimeout(() => {
      setRevealed(true);
      onPeekRef.current?.();
    }, HOLD_MS);
  };

  // Hide again if the app is backgrounded mid-hold.
  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current);
      setHolding(false);
      setRevealed(false);
    };
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      clearTimeout(timer.current);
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

  return (
    <div
      className={`peek ${holding ? 'is-holding' : ''} ${revealed ? 'is-revealed' : ''} ${card ? '' : 'is-disabled'}`}
      role="button"
      tabIndex={card ? 0 : -1}
      aria-label={card ? 'Hold to see your card' : 'You are not in this round'}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        press();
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
        <div className="peek-badge">
          <svg className="peek-ring" viewBox="0 0 100 100" aria-hidden="true">
            <rect className="peek-ring-track" x="3" y="3" width="94" height="94" rx="27" pathLength="100" />
            <rect
              className="peek-ring-fill"
              x="3"
              y="3"
              width="94"
              height="94"
              rx="27"
              pathLength="100"
              style={{ transitionDuration: holding ? `${HOLD_MS}ms` : '0ms' }}
            />
          </svg>
          <img src="/chameleon.png" alt="" draggable="false" />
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
