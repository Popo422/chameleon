import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import { LogIn } from 'lucide-react';
import { NAME_MAX, OFFLINE_GRACE_MS, cleanName, isRoomCode, normalizeRoomCode } from '../../../shared/game.js';
import { leaveRoom, roomInfo } from '../../lib/api';
import { clearSession, forgetLastRoom, getLastName, getSession, newToken, saveSession } from '../../lib/session';
import { useRoomSocket } from '../../lib/useRoomSocket';
import { setMusicWanted, sfx } from '../../lib/audio';
import { CenterMessage, Screen, Spinner, TopBar } from '../../components/ui';
import Lobby from './Lobby';
import RoundScreen from './RoundScreen';

/** /room/:code: join if needed, then stay connected and render the current phase. */
export default function Room() {
  const { code: raw } = useParams();
  const code = normalizeRoomCode(raw);
  const [session, setSession] = useState(() => getSession(code));
  const [joinError, setJoinError] = useState('');
  const navigate = useNavigate();

  if (!isRoomCode(code)) {
    return (
      <CenterMessage
        title="That's not a room code"
        actions={
          <button className="btn btn--primary" onClick={() => navigate('/online')}>
            Go to Online
          </button>
        }
      >
        Room codes are 4 letters, like <span className="mono">KTZW</span>.
      </CenterMessage>
    );
  }

  if (!session) {
    return (
      <JoinForm
        code={code}
        initialError={joinError}
        onJoined={(s) => {
          setJoinError('');
          setSession(s);
        }}
      />
    );
  }

  return (
    <ConnectedRoom
      key={session.token}
      code={code}
      session={session}
      onJoinRejected={(message) => {
        clearSession(code);
        setJoinError(message);
        setSession(null);
      }}
    />
  );
}

function ConnectedRoom({ code, session, onJoinRejected }) {
  const navigate = useNavigate();
  const { state, status, ended, send, clockOffset } = useRoomSocket(code, session);
  const [now, setNow] = useState(() => Date.now());

  // Someone who drops gets a grace period before others may act for them.
  // Re-render when the next one runs out (the server sends no push for that).
  useEffect(() => {
    const ends = (state?.players ?? [])
      .filter((p) => !p.connected)
      .map((p) => (p.offlineAt ?? 0) + OFFLINE_GRACE_MS - clockOffset);
    if (ends.length === 0) return undefined;
    const timers = ends.map((at) => setTimeout(() => setNow(Date.now()), Math.max(0, at - Date.now()) + 50));
    return () => timers.forEach(clearTimeout);
  }, [state, clockOffset]);

  useEffect(() => {
    setMusicWanted(true);
    return () => setMusicWanted(false);
  }, []);

  // Each phase puts what you need at the top, so start it scrolled to the top.
  const phaseKey = state ? `${state.phase}:${state.round?.no ?? 0}` : null;
  useEffect(() => {
    if (phaseKey) window.scrollTo(0, 0);
  }, [phaseKey]);

  useEffect(() => {
    if (!ended) return;
    if (ended.type === 'join_error') onJoinRejected(ended.message);
    else if (ended.type === 'left') {
      clearSession(code);
      navigate('/online', { replace: true });
    } else if (ended.type === 'kicked' && ended.banned) {
      forgetLastRoom(code); // keep the token: removed from the lobby means removed for good
    } else {
      clearSession(code); // removed mid-round, or the room is gone
    }
  }, [ended, code, navigate, onJoinRejected]);

  if (ended?.type === 'kicked') {
    return (
      <CenterMessage title="You were removed" actions={<HomeButtons />}>
        The host removed you from room <span className="mono">{code}</span>.
      </CenterMessage>
    );
  }
  if (ended?.type === 'fatal') {
    return (
      <CenterMessage title="Room closed" actions={<HomeButtons />}>
        {ended.message}
      </CenterMessage>
    );
  }
  if (!state) return <Spinner label={status === 'reconnecting' ? 'Reconnecting…' : 'Connecting to room…'} />;

  const me = state.players.find((p) => p.id === state.you);
  const host = state.players.find((p) => p.id === state.hostId);
  const isAway = (p) => !p.connected && now + clockOffset >= (p.offlineAt ?? 0) + OFFLINE_GRACE_MS;
  const ctx = {
    state,
    send,
    me,
    host,
    isHost: state.you === state.hostId,
    // If the host stays gone past the grace period, anyone can drive so the room never gets stuck.
    canControl: state.you === state.hostId || !host || isAway(host),
    isAway,
    clockOffset,
    leave: async () => {
      if (!window.confirm('Leave this room?')) return;
      sfx.click();
      // Over HTTP, so it works with a dead socket and fails loudly when offline.
      try {
        await leaveRoom(code, session.token);
      } catch {
        toast.error("Couldn't leave: no connection to the game server. Try again in a moment.");
        return;
      }
      clearSession(code);
      navigate('/online', { replace: true });
    },
  };

  return (
    <>
      {status === 'reconnecting' && (
        <div className="conn-banner" role="status">
          <span className="spinner spinner--sm" /> Reconnecting…
        </div>
      )}
      {state.phase === 'lobby' ? <Lobby {...ctx} /> : <RoundScreen key={state.round?.no} {...ctx} />}
    </>
  );
}

function HomeButtons() {
  const navigate = useNavigate();
  return (
    <button className="btn btn--primary" onClick={() => navigate('/online', { replace: true })}>
      Back to Online
    </button>
  );
}

function JoinForm({ code, initialError, onJoined }) {
  const navigate = useNavigate();
  const [info, setInfo] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [name, setName] = useState(getLastName);
  const [error, setError] = useState(initialError);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    roomInfo(code)
      .then((i) => !cancelled && setInfo(i))
      .catch((err) => !cancelled && setLoadError(err.message));
    return () => {
      cancelled = true;
    };
  }, [code, reload]);

  if (loadError) {
    return (
      <CenterMessage title="Can't reach the server" actions={<button className="btn btn--primary" onClick={() => { setLoadError(''); setReload((n) => n + 1); }}>Try again</button>}>
        {loadError}
      </CenterMessage>
    );
  }
  if (!info) return <Spinner label="Finding room…" />;
  if (!info.exists) {
    return (
      <CenterMessage title={`No room ${code}`} actions={<HomeButtons />}>
        It may have expired, or the code is wrong.
      </CenterMessage>
    );
  }

  const submit = (e) => {
    e.preventDefault();
    const cleaned = cleanName(name);
    if (!cleaned) return setError('Enter your name.');
    sfx.click();
    const s = { token: newToken(), name: cleaned };
    saveSession(code, s);
    onJoined(s);
  };

  return (
    <Screen className="screen--narrow">
      <TopBar onBack={() => navigate('/online')} title={<span className="mono">{code}</span>} />
      <form className="panel stack" onSubmit={submit}>
        <div>
          <span className="eyebrow">Joining room</span>
          <h1 className="mono room-code-big">{code}</h1>
          <p className="muted">
            {info.players} player{info.players === 1 ? '' : 's'} here
          </p>
        </div>
        {info.joinable ? (
          <>
            <label className="field">
              <span className="field-label">Your name</span>
              <input
                className="input input--lg"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={NAME_MAX}
                autoComplete="nickname"
                placeholder="e.g. Sam"
                enterKeyHint="go"
              />
            </label>
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="btn btn--primary btn--lg" type="submit">
              <LogIn size={20} /> Join game
            </button>
          </>
        ) : (
          <>
            <p className="error">{info.players >= 8 ? 'This room is full.' : 'A round is in progress. You can join when it ends.'}</p>
            <button type="button" className="btn btn--secondary" onClick={() => { setInfo(null); setReload((n) => n + 1); }}>
              Check again
            </button>
          </>
        )}
      </form>
    </Screen>
  );
}
