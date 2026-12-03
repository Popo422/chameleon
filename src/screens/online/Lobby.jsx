import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { Check, Copy, Play, Share2, X } from 'lucide-react';
import { MAX_PLAYERS, MIN_PLAYERS } from '../../../shared/game.js';
import { sfx } from '../../lib/audio';
import SettingsForm from '../../components/SettingsForm';
import { PlayerRow, Screen, TopBar } from '../../components/ui';

export default function Lobby({ state, send, host, canControl, leave }) {
  const [copied, setCopied] = useState(false);
  const { code, players, settings } = state;
  const link = `${location.origin}/room/${code}`;
  const enough = players.length >= MIN_PLAYERS;

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      toast.success(`${what} copied`);
    } catch {
      toast.error("Couldn't copy. Long-press to copy it instead.");
    }
  };

  const share = async () => {
    sfx.click();
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Chameleon', text: `Join my Chameleon game: room ${code}`, url: link });
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    copy(link, 'Invite link');
  };

  const kick = (p) => {
    if (window.confirm(`Remove ${p.name} from the room?`)) send('kick', { playerId: p.id });
  };

  return (
    <Screen className="lobby">
      <TopBar onBack={leave} backLabel="Leave room" title="Lobby" />

      <div className="lobby-grid">
        <section className="panel code-card">
          <span className="eyebrow">Room code</span>
          <button type="button" className="room-code-big mono" onClick={() => copy(code, 'Room code')} title="Copy code">
            {code}
            <span className="code-copy">{copied ? <Check size={18} /> : <Copy size={18} />}</span>
          </button>
          <p className="muted">Friends join at this site with the code, or with your link.</p>
          <button type="button" className="btn btn--secondary" onClick={share}>
            <Share2 size={18} /> Invite link
          </button>
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Players</h2>
            <span className="muted">
              {players.length}/{MAX_PLAYERS}
            </span>
          </div>
          <ul className="list">
            {players.map((p) => (
              <PlayerRow
                key={p.id}
                player={p}
                isYou={p.id === state.you}
                isHost={p.id === state.hostId}
                offline={!p.connected}
                tag={p.score > 0 ? <span className="score"><strong>{p.score}</strong> pts</span> : null}
              >
                {canControl && p.id !== state.you && (
                  <button type="button" className="icon-btn icon-btn--sm" onClick={() => kick(p)} aria-label={`Remove ${p.name}`} title={`Remove ${p.name}`}>
                    <X size={16} />
                  </button>
                )}
              </PlayerRow>
            ))}
          </ul>
          {!enough && <p className="hint">Need at least {MIN_PLAYERS} players. Waiting for {MIN_PLAYERS - players.length} more.</p>}
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Settings</h2>
            {!canControl && <span className="muted">Host picks these</span>}
          </div>
          <SettingsForm
            settings={settings}
            disabled={!canControl}
            onChange={(patch) => {
              sfx.click();
              send('settings', { settings: patch });
            }}
          />
        </section>
      </div>

      <div className="action-bar">
        {canControl ? (
          <button
            type="button"
            className="btn btn--primary btn--lg btn--block"
            disabled={!enough}
            onClick={() => {
              sfx.success();
              send('start');
            }}
          >
            <Play size={20} /> Deal the cards
          </button>
        ) : (
          <p className="waiting">
            <span className="dots" aria-hidden="true" /> Waiting for {host?.name ?? 'the host'} to start
          </p>
        )}
      </div>
    </Screen>
  );
}
