import { useNavigate } from 'react-router-dom';
import { ArrowRight, Smartphone, Users, Wifi } from 'lucide-react';
import { sfx } from '../lib/audio';
import { getLastRoom } from '../lib/session';
import { Screen, SoundToggle } from '../components/ui';

export default function Home() {
  const navigate = useNavigate();
  const lastRoom = getLastRoom();
  const go = (path) => {
    sfx.click();
    navigate(path);
  };

  return (
    <Screen className="home">
      <div className="home-sound">
        <SoundToggle />
      </div>

      <header className="hero">
        <img src="/chameleon-sticker.png" alt="" className="hero-logo" />
        <h1>Chameleon</h1>
        <p className="muted">Everyone knows the secret word except one player. Find the Chameleon.</p>
      </header>

      {lastRoom && (
        <button type="button" className="banner" onClick={() => go(`/room/${lastRoom}`)}>
          <span>
            Rejoin room <strong className="mono">{lastRoom}</strong>
          </span>
          <ArrowRight size={18} />
        </button>
      )}

      <div className="mode-grid">
        <button type="button" className="mode-card" onClick={() => go('/local')}>
          <span className="mode-icon">
            <Smartphone size={28} />
          </span>
          <span className="mode-text">
            <strong>Pass &amp; Play</strong>
            <span>One phone, passed around the table</span>
          </span>
          <span className="mode-meta">
            <Users size={14} /> 3–8 players
          </span>
        </button>

        <button type="button" className="mode-card mode-card--online" onClick={() => go('/online')}>
          <span className="mode-icon">
            <Wifi size={28} />
          </span>
          <span className="mode-text">
            <strong>Online</strong>
            <span>Everyone on their own phone, in the same room or not</span>
          </span>
          <span className="mode-meta">
            <Users size={14} /> 3–8 players · room code
          </span>
        </button>
      </div>

      <details className="panel rules">
        <summary>How to play</summary>
        <ol>
          <li>Everyone secretly checks their card. All but one see the secret word from the board. The Chameleon only sees “You’re the Chameleon”.</li>
          <li>Going around in order, each player says <strong>one word</strong> related to the secret word. Too obvious and the Chameleon learns it. Too vague and you look suspicious.</li>
          <li>Vote on who the Chameleon is. If the group singles them out, the Chameleon gets one guess at the word to escape.</li>
          <li>Scoring: Chameleon escapes +2, caught but guesses the word +1, caught and wrong means everyone else +2.</li>
        </ol>
      </details>
    </Screen>
  );
}
