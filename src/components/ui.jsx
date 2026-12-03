import { ArrowLeft, Crown, Volume2, VolumeX, WifiOff } from 'lucide-react';
import { toggleSound, useSoundEnabled } from '../lib/audio';

// FNV-1a hash → hue, spread by the golden angle so similar names
// ("Player 1", "Player 2") still get clearly different colours.
const hue = (name) => {
  let h = 2166136261;
  for (const ch of name) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return Math.round(((h >>> 0) % 360) * 137.508) % 360;
};

const initial = (name) => name.match(/^Player (\d+)$/)?.[1] ?? [...name][0]?.toUpperCase();

export function Avatar({ name, size = 'md' }) {
  return (
    <span className={`avatar avatar--${size}`} style={{ '--h': hue(name) }} aria-hidden="true">
      {initial(name)}
    </span>
  );
}

/** A player row: avatar, name, tags, and an optional trailing slot. */
export function PlayerRow({ player, isYou, isHost, offline, tag, children, className = '' }) {
  return (
    <li className={`player-row ${isYou ? 'is-you' : ''} ${offline ? 'is-offline' : ''} ${className}`}>
      <Avatar name={player.name} />
      <span className="player-name">
        {player.name}
        {isYou && <span className="you">you</span>}
      </span>
      {isHost && (
        <span className="pill pill--host" title="Host">
          <Crown size={13} /> Host
        </span>
      )}
      {offline && (
        <span className="pill pill--off" title="Disconnected">
          <WifiOff size={13} /> Offline
        </span>
      )}
      {tag}
      {children}
    </li>
  );
}

export function SoundToggle() {
  const on = useSoundEnabled();
  return (
    <button type="button" className="icon-btn" onClick={toggleSound} aria-label={on ? 'Mute sound' : 'Unmute sound'}>
      {on ? <Volume2 size={18} /> : <VolumeX size={18} />}
    </button>
  );
}

export function TopBar({ onBack, backLabel = 'Back', title, children }) {
  return (
    <header className="topbar">
      <div className="topbar-side">
        {onBack && (
          <button type="button" className="icon-btn" onClick={onBack} aria-label={backLabel} title={backLabel}>
            <ArrowLeft size={18} />
          </button>
        )}
      </div>
      <div className="topbar-title">{title}</div>
      <div className="topbar-side topbar-side--end">
        {children}
        <SoundToggle />
      </div>
    </header>
  );
}

export function Segmented({ value, options, onChange, disabled, label }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'is-on' : ''}
          onClick={() => onChange(o.value)}
          disabled={disabled}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Screen({ children, className = '' }) {
  return <main className={`screen ${className}`}>{children}</main>;
}

export function CenterMessage({ title, children, actions }) {
  return (
    <Screen className="screen--center">
      <div className="panel center-message">
        <img src="/chameleon-sticker.png" alt="" className="center-logo" />
        <h1>{title}</h1>
        {children && <div className="muted">{children}</div>}
        {actions && <div className="stack">{actions}</div>}
      </div>
    </Screen>
  );
}

export function Spinner({ label }) {
  return (
    <Screen className="screen--center">
      <div className="spinner-wrap" role="status">
        <span className="spinner" />
        <span className="muted">{label}</span>
      </div>
    </Screen>
  );
}
