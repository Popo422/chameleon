import { Trophy } from 'lucide-react';
import { cellLabel } from '../../shared/game.js';
import { Avatar, PlayerRow } from './ui';

/** Clue-giving order. The first player starts. */
export function ClueOrder({ order, players, youId }) {
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  return (
    <ol className="list clue-order">
      {order.map((id, i) => {
        const p = byId[id];
        if (!p) return null;
        return (
          <PlayerRow
            key={id}
            player={p}
            isYou={id === youId}
            offline={p.connected === false}
            tag={<span className="order-num">{i === 0 ? 'Starts' : `#${i + 1}`}</span>}
          />
        );
      })}
    </ol>
  );
}

export function Scoreboard({ players, delta = {}, youId }) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  return (
    <ol className="list scoreboard">
      {sorted.map((p, i) => (
        <PlayerRow
          key={p.id}
          player={p}
          isYou={p.id === youId}
          tag={
            <span className="score">
              {delta[p.id] > 0 && <span className="score-delta">+{delta[p.id]}</span>}
              <strong>{p.score}</strong>
              {i === 0 && p.score > 0 && <Trophy size={15} className="score-trophy" />}
            </span>
          }
        />
      ))}
    </ol>
  );
}

/**
 * End-of-round reveal: what happened, who the chameleon was, the word, the
 * guess and (online) who voted for whom.
 */
export function RoundSummary({ outcome, chameleon, secret, guess, tally, votes, players, youId, names }) {
  const byId = Object.fromEntries(players.map((p) => [p.id, p]));
  // `names` (online) remembers players who left after the round ended.
  const name = (id) => byId[id]?.name ?? names?.[id] ?? 'Someone who left';
  const youWereChameleon = chameleon?.id === youId;

  let title;
  let detail;
  if (outcome === 'escaped') {
    title = 'The Chameleon got away';
    if (tally?.tie) detail = 'The vote was tied, so nobody was singled out.';
    else if (tally?.accusedId) detail = `The group accused ${name(tally.accusedId)}, who wasn't the Chameleon.`;
    else detail = 'Nobody voted.';
    detail += ' Chameleon +2.';
  } else if (outcome === 'guessed') {
    title = 'Caught, but guessed the word';
    detail = youWereChameleon
      ? 'You were caught but guessed the secret word. +1 for you.'
      : 'The Chameleon was caught but guessed the secret word. Chameleon +1.';
  } else {
    title = 'Chameleon caught';
    const who = youWereChameleon ? 'You' : 'They';
    detail = guess ? `${who} guessed “${guess.word}”, which is wrong. Everyone else +2.` : 'No guess was made. Everyone else +2.';
  }

  const voteEntries = votes ? Object.entries(votes).filter(([voter]) => byId[voter] || names?.[voter]) : [];

  return (
    <div className="summary">
      <div className={`outcome outcome--${outcome}`}>
        <span className="eyebrow">{youWereChameleon ? 'You were the Chameleon' : 'Round over'}</span>
        <h2>{title}</h2>
        <p>{detail}</p>
      </div>

      <dl className="facts">
        <div className="fact">
          <dt>Chameleon</dt>
          <dd>
            {chameleon && <Avatar name={chameleon.name} size="sm" />}
            {chameleon?.name ?? 'Unknown'}
          </dd>
        </div>
        <div className="fact">
          <dt>Secret word</dt>
          <dd>
            {secret.word} <span className="muted">· {cellLabel(secret.row, secret.col)}</span>
          </dd>
        </div>
        {guess && (
          <div className="fact">
            <dt>Their guess</dt>
            <dd>{guess.word}</dd>
          </div>
        )}
      </dl>

      {voteEntries.length > 0 && (
        <details className="votes-detail">
          <summary>Who voted for whom</summary>
          <ul className="votes-list">
            {voteEntries.map(([voter, target]) => (
              <li key={voter}>
                <strong>{name(voter)}</strong> → {name(target)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
