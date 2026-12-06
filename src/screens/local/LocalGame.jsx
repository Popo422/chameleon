import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Eye, Play, Plus, RotateCcw, Settings, Trash2, Vote } from 'lucide-react';
import {
  DEFAULT_SETTINGS,
  MAX_PLAYERS,
  MIN_PLAYERS,
  NAME_MAX,
  cleanName,
  dealRound,
  getTopic,
  isCorrectGuess,
  mergeSettings,
  randomId,
  scoreRound,
  secretWord,
} from '../../../shared/game.js';
import { setMusicWanted, sfx } from '../../lib/audio';
import { revealMarks } from '../../lib/marks';
import Board from '../../components/Board';
import PeekCard from '../../components/PeekCard';
import SettingsForm from '../../components/SettingsForm';
import { ClueOrder, RoundSummary, Scoreboard } from '../../components/RoundParts';
import { Avatar, Screen, TopBar } from '../../components/ui';

// Pass & Play: one device, passed around. Uses the same rules module as online.
// Saved to localStorage so an accidental refresh doesn't wipe the game.

const STORE = 'chameleon.local';
const defaultPlayers = () => Array.from({ length: 4 }, (_, i) => ({ id: randomId(), name: `Player ${i + 1}`, score: 0 }));
const initial = () => ({ step: 'setup', players: defaultPlayers(), settings: { ...DEFAULT_SETTINGS }, round: null, passIndex: 0 });

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE));
    if (saved?.players?.length && saved.step) return saved;
  } catch {
    // ignore corrupt saves
  }
  return initial();
}

const cardFor = (round, playerId) =>
  playerId === round.chameleonId
    ? { chameleon: true }
    : { chameleon: false, row: round.row, col: round.col, word: round.cardStyle === 'coords' ? null : secretWord(round) };

export default function LocalGame() {
  const navigate = useNavigate();
  const [game, setGame] = useState(load);

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify(game));
  }, [game]);

  // New step or next player: start at the top of the screen.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [game.step, game.passIndex]);

  useEffect(() => {
    setMusicWanted(game.step !== 'setup');
    return () => setMusicWanted(false);
  }, [game.step]);

  const update = (patch) => setGame((g) => ({ ...g, ...patch }));
  const { step, players, round } = game;
  const topic = round ? getTopic(round.lang, round.topicIndex) : null;
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));

  const deal = () => {
    sfx.success();
    const r = dealRound(players.map((p) => p.id), game.settings);
    update({ step: 'pass', passIndex: 0, round: { ...r, no: (round?.no ?? 0) + 1, accusedId: null, tie: false, result: null } });
  };

  const finish = (outcome, guess = null) => {
    const delta = scoreRound(outcome, round.chameleonId, players.map((p) => p.id));
    setGame((g) => ({
      ...g,
      step: 'results',
      players: g.players.map((p) => ({ ...p, score: p.score + (delta[p.id] ?? 0) })),
      round: { ...g.round, result: { outcome, delta, guess } },
    }));
  };

  const goHome = () => {
    if (step === 'setup' || window.confirm('Leave this game? It stays saved on this phone and you can continue later.')) navigate('/');
  };

  const title = round && step !== 'setup' ? `Pass & Play · Round ${round.no}` : 'Pass & Play';

  return (
    <Screen className={`local local--${step}`}>
      <TopBar onBack={goHome} backLabel="Home" title={title}>
        {step !== 'setup' && (
          <button
            type="button"
            className="icon-btn"
            aria-label="Edit players & settings"
            title="Edit players & settings"
            onClick={() => window.confirm('Back to setup? The current round is dropped. Scores are kept.') && update({ step: 'setup', round: null })}
          >
            <Settings size={18} />
          </button>
        )}
      </TopBar>

      {step === 'setup' && <Setup game={game} setGame={setGame} onStart={deal} />}

      {step === 'pass' && (
        <PassStep
          key={game.passIndex}
          player={byId[round.order[game.passIndex]]}
          next={byId[round.order[game.passIndex + 1]]}
          index={game.passIndex}
          total={round.order.length}
          card={cardFor(round, round.order[game.passIndex])}
          category={topic.category}
          onDone={() => (game.passIndex + 1 < round.order.length ? update({ passIndex: game.passIndex + 1 }) : update({ step: 'clues' }))}
        />
      )}

      {step === 'clues' && (
        <CluesStep round={round} topic={topic} players={players} onVote={() => update({ step: 'vote' })} />
      )}

      {step === 'vote' && (
        <VoteStep
          round={round}
          players={players}
          onAccuse={(accusedId) => {
            sfx.click();
            const tie = accusedId === null;
            setGame((g) => ({ ...g, round: { ...g.round, accusedId, tie } }));
            if (!tie && accusedId === round.chameleonId) update({ step: 'guess' });
            else finish('escaped');
          }}
        />
      )}

      {step === 'guess' && (
        <GuessStep
          topic={topic}
          chameleon={byId[round.chameleonId]}
          onGuess={(row, col) => finish(isCorrectGuess(round, row, col) ? 'guessed' : 'caught', { row, col, word: topic.words[row][col] })}
        />
      )}

      {step === 'results' && (
        <ResultsStep round={round} topic={topic} players={players} onNext={deal} onSetup={() => update({ step: 'setup', round: null })} />
      )}
    </Screen>
  );
}

// --------------------------------------------------------------- Setup ----

function Setup({ game, setGame, onStart }) {
  const { players, settings } = game;
  const setPlayers = (fn) => setGame((g) => ({ ...g, players: fn(g.players) }));
  const names = players.map((p) => cleanName(p.name).toLowerCase());
  const dupes = names.some((n, i) => n && names.indexOf(n) !== i);
  const hasScores = players.some((p) => p.score > 0);

  const start = () => {
    // Blank names fall back to "Player N".
    setPlayers((ps) => ps.map((p, i) => ({ ...p, name: cleanName(p.name) || `Player ${i + 1}` })));
    onStart();
  };

  return (
    <div className="setup-grid">
      <section className="panel">
        <div className="panel-head">
          <h2>Players</h2>
          <span className="muted">
            {players.length}/{MAX_PLAYERS}
          </span>
        </div>
        <p className="muted small">Cards are dealt in this order. Sit in this order so the phone goes around the table.</p>
        <ol className="list name-list">
          {players.map((p, i) => (
            <li key={p.id} className="name-row">
              <Avatar name={cleanName(p.name) || `Player ${i + 1}`} />
              <input
                className="input"
                value={p.name}
                maxLength={NAME_MAX}
                placeholder={`Player ${i + 1}`}
                aria-label={`Player ${i + 1} name`}
                onChange={(e) => setPlayers((ps) => ps.map((q) => (q.id === p.id ? { ...q, name: e.target.value } : q)))}
                onFocus={(e) => e.target.select()}
              />
              <button
                type="button"
                className="icon-btn icon-btn--sm"
                disabled={players.length <= MIN_PLAYERS}
                onClick={() => setPlayers((ps) => ps.filter((q) => q.id !== p.id))}
                aria-label={`Remove ${p.name || `player ${i + 1}`}`}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ol>
        <div className="row">
          <button
            type="button"
            className="btn btn--secondary"
            disabled={players.length >= MAX_PLAYERS}
            onClick={() => setPlayers((ps) => [...ps, { id: randomId(), name: `Player ${ps.length + 1}`, score: 0 }])}
          >
            <Plus size={18} /> Add player
          </button>
          {hasScores && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => window.confirm('Reset everyone’s score to 0?') && setPlayers((ps) => ps.map((p) => ({ ...p, score: 0 })))}
            >
              <RotateCcw size={16} /> Reset scores
            </button>
          )}
        </div>
        {dupes && <p className="error">Two players have the same name.</p>}
      </section>

      <section className="panel">
        <div className="panel-head">
          <h2>Settings</h2>
        </div>
        <SettingsForm
          settings={settings}
          showTimer={false}
          onChange={(patch) => setGame((g) => ({ ...g, settings: mergeSettings(g.settings, patch) }))}
        />
      </section>

      <div className="action-bar">
        <button type="button" className="btn btn--primary btn--lg btn--block" disabled={dupes} onClick={start}>
          <Play size={20} /> Deal the cards
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Pass ----

function PassStep({ player, next, index, total, card, category, onDone }) {
  const [peeked, setPeeked] = useState(false);
  const last = index + 1 >= total;

  return (
    <div className="pass">
      <div className="pass-head">
        <span className="eyebrow">
          Card {index + 1} of {total}
        </span>
        <h1 className="pass-name">
          <Avatar name={player.name} size="lg" />
          {player.name}
        </h1>
        <p className="muted">Take the phone and keep the screen to yourself.</p>
      </div>

      <div className="panel panel--card">
        <PeekCard card={card} category={category} onPeek={() => setPeeked(true)} />
      </div>

      <div className="dots-progress" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={i < index ? 'done' : i === index ? 'now' : ''} />
        ))}
      </div>

      <div className="action-bar">
        <button
          type="button"
          className="btn btn--primary btn--lg btn--block"
          disabled={!peeked}
          onClick={() => {
            sfx.click();
            onDone();
          }}
        >
          {!peeked ? (
            'Check your card first'
          ) : last ? (
            <>
              Everyone’s seen their card <ArrowRight size={18} />
            </>
          ) : (
            <>
              Done, pass to {next?.name} <ArrowRight size={18} />
            </>
          )}
        </button>
      </div>
    </div>
  );
}

// --------------------------------------------------------------- Clues ----

function CluesStep({ round, topic, players, onVote }) {
  const [checking, setChecking] = useState(null); // player id re-checking their card
  const starter = players.find((p) => p.id === round.order[0]);
  const checker = players.find((p) => p.id === checking);

  return (
    <div className="round-grid">
      <div className="round-main">
        <div className="panel panel--board">
          <Board words={topic.words} category={topic.category} />
        </div>
      </div>
      <div className="round-side">
        <section className="panel phase-panel">
          <span className="eyebrow">Clue round</span>
          <h2>{starter?.name} goes first</h2>
          <p className="muted">Each player says one word linked to the secret word, in this order. The Chameleon has to bluff.</p>
          <ClueOrder order={round.order} players={players} />
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Forgot your card?</h2>
          </div>
          {checker ? (
            <div className="stack">
              <p className="muted">
                Hand the phone to <strong>{checker.name}</strong>.
              </p>
              <PeekCard card={cardFor(round, checker.id)} category={topic.category} compact />
              <button type="button" className="btn btn--secondary btn--block" onClick={() => setChecking(null)}>
                Done
              </button>
            </div>
          ) : (
            <div className="chip-row">
              {round.order.map((id) => {
                const p = players.find((q) => q.id === id);
                return (
                  <button key={id} type="button" className="chip" onClick={() => setChecking(id)}>
                    <Eye size={14} /> {p?.name}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <div className="action-bar">
          <button
            type="button"
            className="btn btn--primary btn--lg btn--block"
            onClick={() => {
              sfx.click();
              onVote();
            }}
          >
            <Vote size={20} /> Everyone’s done, vote
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Vote ----

function VoteStep({ round, players, onAccuse }) {
  return (
    <section className="panel phase-panel narrow-panel">
      <span className="eyebrow">Vote</span>
      <h2>Who’s the Chameleon?</h2>
      <p className="muted">
        Count down from three, then everyone points at a suspect at the same time. Who got the <strong>most</strong> fingers?
      </p>
      <ul className="list vote-list">
        {round.order.map((id) => {
          const p = players.find((q) => q.id === id);
          return (
            <li key={id}>
              <button type="button" className="vote-option" onClick={() => window.confirm(`Accuse ${p.name}?`) && onAccuse(id)}>
                <Avatar name={p.name} />
                <span className="player-name">{p.name}</span>
                <ArrowRight size={18} />
              </button>
            </li>
          );
        })}
      </ul>
      <button type="button" className="btn btn--secondary btn--block" onClick={() => window.confirm('A tie means the Chameleon gets away. Continue?') && onAccuse(null)}>
        It’s a tie
      </button>
    </section>
  );
}

// --------------------------------------------------------------- Guess ----

function GuessStep({ topic, chameleon, onGuess }) {
  const [pick, setPick] = useState(null);
  const marks = pick ? { [`${pick.row}-${pick.col}`]: 'picked' } : {};

  return (
    <div className="round-grid">
      <div className="round-main">
        <div className="panel panel--board">
          <Board words={topic.words} category={topic.category} marks={marks} onSelect={(row, col) => setPick({ row, col })} />
        </div>
      </div>
      <div className="round-side action-first">
        <section className="panel phase-panel phase-panel--alert">
          <span className="eyebrow">Caught</span>
          <h2>{chameleon.name} was the Chameleon</h2>
          <p className="muted">
            Hand the phone to <strong>{chameleon.name}</strong>. They get one guess. Tap the word you think is the secret word.
          </p>
          <button
            type="button"
            className="btn btn--primary btn--lg btn--block"
            disabled={!pick}
            onClick={() => onGuess(pick.row, pick.col)}
          >
            {pick ? `Lock in “${topic.words[pick.row][pick.col]}”` : 'Pick a word on the board'}
          </button>
        </section>
      </div>
    </div>
  );
}

// ------------------------------------------------------------- Results ----

function ResultsStep({ round, topic, players, onNext, onSetup }) {
  const secret = { row: round.row, col: round.col, word: secretWord(round) };
  const result = round.result;
  const chameleon = players.find((p) => p.id === round.chameleonId);

  useEffect(() => {
    sfx.success();
  }, []);

  return (
    <div className="round-grid">
      <div className="round-main">
        <div className="panel panel--board">
          <Board words={topic.words} category={topic.category} marks={revealMarks(secret, result.guess)} />
        </div>
      </div>
      <div className="round-side action-first">
        <section className="panel phase-panel">
          <RoundSummary
            outcome={result.outcome}
            chameleon={chameleon}
            secret={secret}
            guess={result.guess}
            tally={{ accusedId: round.accusedId, tie: round.tie }}
            players={players}
          />
        </section>
        <section className="panel">
          <div className="panel-head">
            <h2>Scores</h2>
          </div>
          <Scoreboard players={players} delta={result.delta} />
          <button type="button" className="btn btn--ghost btn--block" onClick={onSetup}>
            <Settings size={18} /> Players &amp; settings
          </button>
        </section>

        <div className="action-bar">
          <button type="button" className="btn btn--primary btn--lg btn--block" onClick={onNext}>
            <Play size={20} /> Next round
          </button>
        </div>
      </div>
    </div>
  );
}
