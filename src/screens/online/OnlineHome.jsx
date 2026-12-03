import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, Plus } from 'lucide-react';
import { CODE_LENGTH, NAME_MAX, cleanName, isRoomCode, normalizeRoomCode } from '../../../shared/game.js';
import { createRoom, roomInfo } from '../../lib/api';
import { getLastName, getSession, newToken, saveSession } from '../../lib/session';
import { sfx } from '../../lib/audio';
import { Screen, TopBar } from '../../components/ui';

export default function OnlineHome() {
  const navigate = useNavigate();
  const [name, setName] = useState(getLastName);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(null); // 'create' | 'join'
  const [error, setError] = useState('');

  const cleaned = cleanName(name);

  const onCreate = async () => {
    if (!cleaned) return setError('Enter your name first.');
    sfx.click();
    setBusy('create');
    setError('');
    try {
      const newCode = await createRoom(cleaned);
      navigate(`/room/${newCode}`);
    } catch (err) {
      setError(err.message);
      setBusy(null);
    }
  };

  const onJoin = async (e) => {
    e.preventDefault();
    if (!cleaned) return setError('Enter your name first.');
    if (!isRoomCode(code)) return setError(`Room codes are ${CODE_LENGTH} letters.`);
    sfx.click();
    setBusy('join');
    setError('');
    try {
      const info = await roomInfo(code);
      if (!info.exists) throw new Error(`There's no room ${code}. Check the code.`);
      // Already have a seat in this room (e.g. joined before on this phone)? Just go back in.
      const existing = getSession(code);
      if (!existing) {
        if (!info.joinable) {
          throw new Error(info.players >= 8 ? 'That room is full.' : 'That room is mid-round. Try again when the round ends.');
        }
        saveSession(code, { token: newToken(), name: cleaned });
      } else if (existing.name !== cleaned) {
        saveSession(code, { ...existing, name: cleaned }); // same seat, new name
      }
      navigate(`/room/${code}`);
    } catch (err) {
      setError(err.message);
      setBusy(null);
    }
  };

  return (
    <Screen className="screen--narrow">
      <TopBar onBack={() => navigate('/')} title="Online" />

      <div className="panel stack">
        <label className="field">
          <span className="field-label">Your name</span>
          <input
            className="input input--lg"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Sam"
            maxLength={NAME_MAX}
            autoComplete="nickname"
            enterKeyHint="done"
          />
        </label>

        <button type="button" className="btn btn--primary btn--lg" onClick={onCreate} disabled={!!busy}>
          <Plus size={20} />
          {busy === 'create' ? 'Creating…' : 'Create a room'}
        </button>

        <div className="divider">
          <span>or join one</span>
        </div>

        <form className="join-row" onSubmit={onJoin}>
          <input
            className="input input--lg input--code mono"
            value={code}
            onChange={(e) => setCode(normalizeRoomCode(e.target.value))}
            placeholder="CODE"
            aria-label="Room code"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck="false"
            inputMode="text"
            enterKeyHint="go"
          />
          <button type="submit" className="btn btn--secondary btn--lg" disabled={!!busy}>
            <LogIn size={20} />
            {busy === 'join' ? 'Joining…' : 'Join'}
          </button>
        </form>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Screen>
  );
}
