import { Fragment } from 'react';
import { COLS } from '../../shared/game.js';

/**
 * The 4×4 topic grid with board-game coordinates (A–D across, 1–4 down).
 *
 * It renders identically for every player during a round — no highlight for
 * people who know the word — so a glance at someone's screen gives nothing
 * away. Marks are only used once the round is over (or for the guess picker).
 *
 * marks:      { "row-col": 'secret' | 'wrong' | 'picked' }
 * onSelect:   when set, cells become buttons (chameleon's guess)
 */
export default function Board({ words, category, marks = {}, onSelect, compact = false }) {
  if (!words) return null;
  const selectable = typeof onSelect === 'function';

  return (
    <section className={`board ${compact ? 'board--compact' : ''}`} aria-label={`Topic board: ${category}`}>
      {category && (
        <header className="board-head">
          <span className="eyebrow">Topic</span>
          <h2 className="board-title">{category}</h2>
        </header>
      )}
      <div className="board-grid">
        <span className="board-axis board-corner" aria-hidden="true" />
        {COLS.map((c) => (
          <span key={c} className="board-axis" aria-hidden="true">
            {c}
          </span>
        ))}
        {words.map((row, r) => (
          <Fragment key={r}>
            <span className="board-axis" aria-hidden="true">
              {r + 1}
            </span>
            {row.map((word, c) => {
              const mark = marks[`${r}-${c}`];
              const cls = `cell ${mark ? `cell--${mark}` : ''}`;
              const label = `${COLS[c]}${r + 1}`;
              const style = { '--chars': Math.max(4, ...word.split(/\s+/).map((w) => w.length)) };
              return selectable ? (
                <button
                  key={c}
                  type="button"
                  className={`${cls} cell--button`}
                  onClick={() => onSelect(r, c)}
                  aria-pressed={mark === 'picked'}
                  aria-label={`${label}: ${word}`}
                  style={style}
                >
                  <span className="cell-word">{word}</span>
                </button>
              ) : (
                <div key={c} className={cls} title={label} style={style}>
                  <span className="cell-word">{word}</span>
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
    </section>
  );
}
