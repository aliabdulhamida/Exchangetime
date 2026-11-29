'use client';

import { useState } from 'react';

import { Input } from '@/components/ui/input';
import {
  backtestScenariosKey,
  savedBacktestScenariosSchema,
  type BacktestScenario,
} from '@/lib/backtest-scenarios';

import RecordError from './record-error';
import { useLocalRecords } from './use-local-records';

export default function BacktestScenarios({
  busy,
  getScenario,
  load,
}: {
  busy: boolean;
  getScenario: () => BacktestScenario | string;
  load: (scenario: BacktestScenario) => void;
}) {
  const { records, save, ready, error } = useLocalRecords(
    backtestScenariosKey,
    savedBacktestScenariosSchema,
  );
  const [name, setName] = useState('');
  const [notice, setNotice] = useState('');
  const [validationError, setValidationError] = useState('');
  const title = name.trim();
  const existing = records.find((record) => record.name === title);
  const readOnly = busy || !ready || !!error;

  return (
    <details className="data-details backtest-scenarios">
      <summary>Saved scenarios{ready && ` (${records.length})`}</summary>
      <form
        className="backtest-scenario-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (!title || readOnly) return;
          const scenario = getScenario();
          setNotice('');
          setValidationError(typeof scenario === 'string' ? scenario : '');
          if (typeof scenario === 'string') return;
          if (existing && !window.confirm(`Replace the saved scenario “${title}”?`)) return;
          if (
            save([...records.filter((record) => record.name !== title), { name: title, scenario }])
          ) {
            setNotice(`Saved ${title}.`);
          }
        }}
      >
        <Input
          aria-label="Scenario name"
          placeholder="Scenario name"
          maxLength={64}
          required
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setValidationError('');
            setNotice('');
          }}
        />
        <button className="terminal-button" type="submit" disabled={!title || readOnly}>
          {existing ? 'Update scenario' : 'Save scenario'}
        </button>
      </form>
      {validationError && <p role="alert">{validationError}</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <RecordError message={error} />}
      {records.length > 0 && (
        <ul className="backtest-saved-list">
          {records.map(({ name: savedName, scenario }) => (
            <li key={savedName}>
              <div>
                <strong>{savedName}</strong>
                <small>
                  {scenario.symbols.join(', ')} · {scenario.currency} · {scenario.start} to{' '}
                  {scenario.end}
                </small>
              </div>
              <div className="backtest-scenario-actions">
                <button
                  className="terminal-button"
                  type="button"
                  disabled={readOnly}
                  aria-label={`Load ${savedName}`}
                  onClick={() => {
                    load(scenario);
                    setName(savedName);
                    setValidationError('');
                    setNotice(`Loaded ${savedName}.`);
                  }}
                >
                  Load
                </button>
                <button
                  className="terminal-button"
                  type="button"
                  disabled={readOnly}
                  aria-label={`Remove ${savedName}`}
                  onClick={() => {
                    if (
                      window.confirm(`Remove the saved scenario “${savedName}”?`) &&
                      save(records.filter((record) => record.name !== savedName))
                    ) {
                      setValidationError('');
                      setNotice(`Removed ${savedName}.`);
                    }
                  }}
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
