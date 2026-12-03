import { topicsFor } from '../../shared/game.js';
import { Segmented } from './ui';

const TIMER_OPTIONS = [
  { value: 0, label: 'Off' },
  { value: 30, label: '30s' },
  { value: 60, label: '60s' },
  { value: 90, label: '90s' },
  { value: 120, label: '2m' },
];

/** Round settings. Shared by the online lobby and pass-and-play setup. */
export default function SettingsForm({ settings, onChange, disabled = false, showTimer = true }) {
  const topics = topicsFor(settings.lang);

  return (
    <div className="settings">
      <div className="field">
        <span className="field-label">Word list</span>
        <Segmented
          label="Word list"
          value={settings.lang}
          disabled={disabled}
          onChange={(lang) => onChange({ lang })}
          options={[
            { value: 'en', label: 'English' },
            { value: 'fil', label: 'Filipino' },
          ]}
        />
      </div>

      <label className="field">
        <span className="field-label">Topic</span>
        <select
          className="input"
          value={settings.topicIndex ?? 'random'}
          disabled={disabled}
          onChange={(e) => onChange({ topicIndex: e.target.value === 'random' ? null : Number(e.target.value) })}
        >
          <option value="random">Random each round</option>
          {topics.map((t, i) => (
            <option key={t.category} value={i}>
              {t.category}
            </option>
          ))}
        </select>
      </label>

      {showTimer && (
        <div className="field">
          <span className="field-label">Voting timer</span>
          <Segmented
            label="Voting timer"
            value={settings.voteSeconds}
            disabled={disabled}
            onChange={(voteSeconds) => onChange({ voteSeconds })}
            options={TIMER_OPTIONS}
          />
        </div>
      )}

      <div className="field">
        <span className="field-label">Cards show</span>
        <Segmented
          label="Cards show"
          value={settings.cardStyle}
          disabled={disabled}
          onChange={(cardStyle) => onChange({ cardStyle })}
          options={[
            { value: 'word', label: 'The word' },
            { value: 'coords', label: 'Square only' },
          ]}
        />
        <span className="field-hint">
          {settings.cardStyle === 'coords'
            ? 'Cards only show a square like “B3”, so everyone has to look it up on the board, like the Chameleon does.'
            : 'Cards show the secret word and its square.'}
        </span>
      </div>
    </div>
  );
}
