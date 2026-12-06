import { useEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { Check, Clock, Play, Settings, Vote } from 'lucide-react';
import { sfx } from '../../lib/audio';
import { revealMarks } from '../../lib/marks';
import Board from '../../components/Board';
import PeekCard from '../../components/PeekCard';
import { ClueOrder, RoundSummary, Scoreboard } from '../../components/RoundParts';
import { Avatar, Screen, TopBar } from '../../components/ui';

/** Phases clues → voting → guess → results. Same layout for every player. */
export default function RoundScreen(props) {
  const { state, leave } = props;
  const { round, phase } = state;
  const [guessPick, setGuessPick] = useState(null);

  const iAmGuessing = phase === 'guess' && round.chameleonId === state.you;
  const marks =
    phase === 'results'
      ? revealMarks(round.secret, round.result?.guess)
      : iAmGuessing && guessPick
        ? { [`${guessPick.row}-${guessPick.col}`]: 'picked' }
        : {};

  const board = (
    <div className="panel panel--board">
      <Board
        words={round.words}
        category={round.category}
        marks={marks}
        onSelect={iAmGuessing ? (row, col) => setGuessPick({ row, col, word: round.words[row][col] }) : undefined}
      />
    </div>
  );

  // Once the Chameleon is caught (guess) or the round is over, the card has nothing left to hide.
  const card = (phase === 'clues' || phase === 'voting') && (
    <div className="panel panel--card">
      <PeekCard card={round.card} category={round.category} compact />
    </div>
  );

  let panel;
  if (phase === 'clues') panel = <CluesPanel {...props} />;
  else if (phase === 'voting') panel = <VotingPanel {...props} />;
  else if (phase === 'guess') panel = <GuessPanel {...props} pick={guessPick} />;
  else panel = <ResultsPanel {...props} />;

  // The host's next step, pinned to the bottom of the screen so it's never a scroll away.
  let cta = null;
  if (props.canControl && phase === 'clues') {
    cta = (
      <button
        type="button"
        className="btn btn--primary btn--lg btn--block"
        onClick={() => {
          sfx.click();
          props.send('startVoting');
        }}
      >
        <Vote size={20} /> Everyone’s done, vote
      </button>
    );
  } else if (props.canControl && phase === 'results') {
    cta = (
      <button
        type="button"
        className="btn btn--primary btn--lg btn--block"
        onClick={() => {
          sfx.success();
          props.send('start');
        }}
      >
        <Play size={20} /> Next round
      </button>
    );
  }

  // Mobile order puts the thing you need to act on first; wide screens use a 2-column grid.
  const actionFirst = phase === 'voting' || phase === 'results' || iAmGuessing;

  return (
    <Screen className={`round round--${phase}`}>
      <TopBar
        onBack={leave}
        backLabel="Leave room"
        title={
          <span className="round-title">
            <span className="mono">{state.code}</span>
            <span className="muted">· Round {round.no}</span>
          </span>
        }
      />
      <div className="round-grid">
        <div className="round-main">{board}</div>
        <div className={`round-side ${actionFirst ? 'action-first' : ''}`}>
          {card}
          {panel}
          {cta && <div className="action-bar">{cta}</div>}
        </div>
      </div>
    </Screen>
  );
}

function CluesPanel({ state, send, host, canControl }) {
  const { round } = state;
  const starter = state.players.find((p) => p.id === round.order[0]);
  return (
    <section className="panel phase-panel">
      <span className="eyebrow">Clue round</span>
      <h2>{starter?.id === state.you ? 'You go first' : `${starter?.name ?? 'Someone'} goes first`}</h2>
      <p className="muted">Each player says one word linked to the secret word, in this order. The Chameleon has to bluff.</p>
      <ClueOrder order={round.order} players={state.players} youId={state.you} />
      {canControl ? (
        <button
          type="button"
          className="btn btn--ghost btn--sm"
          onClick={() => window.confirm('Cancel this round and go back to the lobby? No points are scored.') && send('toLobby')}
        >
          Cancel round
        </button>
      ) : (
        <p className="waiting">
          <span className="dots" aria-hidden="true" /> {host?.name ?? 'The host'} starts the vote when clues are done
        </p>
      )}
    </section>
  );
}

function useCountdown(endsAt, clockOffset) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!endsAt) return undefined;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [endsAt]);
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - (now + clockOffset)) / 1000));
}

function VotingPanel({ state, send, canControl, clockOffset }) {
  const { round } = state;
  const secondsLeft = useCountdown(round.voteEndsAt, clockOffset);
  const inRound = round.order.includes(state.you);
  const candidates = round.order.filter((id) => id !== state.you).map((id) => state.players.find((p) => p.id === id)).filter(Boolean);
  const voted = new Set(round.votedIds);

  return (
    <section className="panel phase-panel">
      <div className="vote-head">
        <div>
          <span className="eyebrow">Vote</span>
          <h2>Who’s the Chameleon?</h2>
        </div>
        {secondsLeft !== null && (
          <span className={`timer ${secondsLeft <= 10 ? 'timer--urgent' : ''}`} aria-label={`${secondsLeft} seconds left`}>
            <Clock size={16} /> {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
          </span>
        )}
      </div>
      <p className="muted">
        {inRound ? 'Tap a player. You can change your vote until voting closes.' : "You're not in this round. Watch the vote."}{' '}
        <strong>
          {voted.size}/{round.order.length} voted
        </strong>
      </p>

      <ul className="list vote-list">
        {candidates.map((p) => {
          const mine = round.myVote === p.id;
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`vote-option ${mine ? 'is-picked' : ''}`}
                disabled={!inRound}
                aria-pressed={mine}
                onClick={() => {
                  sfx.click();
                  send('vote', { targetId: p.id });
                }}
              >
                <Avatar name={p.name} />
                <span className="player-name">{p.name}</span>
                {voted.has(p.id) && <span className="pill">voted</span>}
                <span className="vote-check">{mine && <Check size={18} />}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {inRound && !voted.has(state.you) && <p className="hint">You haven’t voted yet.</p>}

      {canControl && (
        <button type="button" className="btn btn--secondary btn--block" onClick={() => send('endVoting')}>
          Close voting now
        </button>
      )}
    </section>
  );
}

function GuessPanel({ state, send, canControl, isAway, pick }) {
  const { round } = state;
  const chameleon = state.players.find((p) => p.id === round.chameleonId);
  const mine = round.chameleonId === state.you;
  const alerted = useRef(false);
  useEffect(() => {
    if (!alerted.current) {
      alerted.current = true;
      sfx.alert();
    }
  }, []);

  return (
    <section className="panel phase-panel phase-panel--alert">
      <span className="eyebrow">Caught</span>
      <h2>{mine ? 'They found you!' : `${chameleon?.name ?? 'The Chameleon'} was the Chameleon`}</h2>
      {mine ? (
        <>
          <p className="muted">You get one guess. Tap the word on the board you think is the secret word.</p>
          <button
            type="button"
            className="btn btn--primary btn--lg btn--block"
            disabled={!pick}
            onClick={() => send('guess', { row: pick.row, col: pick.col })}
          >
            {pick ? `Lock in “${pick.word}”` : 'Pick a word on the board'}
          </button>
        </>
      ) : (
        <>
          <p className="muted">They get one guess at the secret word. Get it right and they still score.</p>
          <p className="waiting">
            <span className="dots" aria-hidden="true" /> Waiting for their guess
          </p>
          {canControl && chameleon && isAway(chameleon) && (
            <button type="button" className="btn btn--secondary btn--block" onClick={() => send('skipGuess')}>
              They’re offline. Skip their guess.
            </button>
          )}
        </>
      )}
    </section>
  );
}

function ResultsPanel({ state, send, host, canControl }) {
  const { round } = state;
  const result = round.result;
  const leftName = round.names?.[round.chameleonId]; // the Chameleon may have left since
  const chameleon =
    state.players.find((p) => p.id === round.chameleonId) ?? (leftName ? { id: round.chameleonId, name: leftName } : null);
  const celebrated = useRef(false);

  useEffect(() => {
    if (celebrated.current || !result) return;
    celebrated.current = true;
    const iWasChameleon = round.chameleonId === state.you;
    const won = iWasChameleon ? result.outcome !== 'caught' : result.outcome === 'caught';
    if (won) {
      sfx.success();
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        confetti({ particleCount: 90, spread: 70, origin: { y: 0.35 }, colors: ['#1aa3cf', '#e9f06b', '#ffffff'] });
      }
    }
  }, [result, round.chameleonId, state.you]);

  return (
    <>
      <section className="panel phase-panel">
        <RoundSummary
          outcome={result.outcome}
          chameleon={chameleon}
          secret={round.secret}
          guess={result.guess}
          tally={round.tally}
          votes={round.votes}
          players={state.players}
          youId={state.you}
          names={round.names}
        />
      </section>
      <section className="panel">
        <div className="panel-head">
          <h2>Scores</h2>
        </div>
        <Scoreboard players={state.players} delta={result.delta} youId={state.you} />
        {canControl ? (
          <button type="button" className="btn btn--ghost btn--block" onClick={() => send('toLobby')}>
            <Settings size={18} /> Change settings
          </button>
        ) : (
          <p className="waiting">
            <span className="dots" aria-hidden="true" /> Waiting for {host?.name ?? 'the host'} to deal the next round
          </p>
        )}
      </section>
    </>
  );
}
