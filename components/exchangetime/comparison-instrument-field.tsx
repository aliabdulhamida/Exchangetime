'use client';

import { Search } from 'lucide-react';
import { useId, useState } from 'react';

import { CommandDialog, CommandInput, CommandList } from '@/components/ui/command';

import AssetSearchResults from './asset-search-results';

export default function ComparisonInstrumentField({
  name,
  label,
  searchLabel,
  value,
  otherSymbol,
  onChange,
}: {
  name: 'symbol' | 'against';
  label: string;
  searchLabel: string;
  value: string;
  otherSymbol: string;
  onChange: (symbol: string) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  function changeOpen(next: boolean) {
    setOpen(next);
    if (!next) setQuery('');
  }

  return (
    <div className="planner-field comparison-symbol-field">
      <label htmlFor={id}>{label}</label>
      <div className="comparison-symbol-controls">
        <input
          id={id}
          name={name}
          required
          value={value}
          placeholder="Ticker symbol"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
        />
        <CommandDialog
          title={searchLabel}
          open={open}
          onOpenChange={changeOpen}
          shouldFilter={false}
          trigger={
            <button
              type="button"
              className="terminal-button comparison-search-trigger"
              aria-label={searchLabel}
              title={searchLabel}
            >
              <Search size={17} aria-hidden />
            </button>
          }
        >
          <CommandInput
            aria-label="Search by instrument name or ticker"
            placeholder="Company, fund, index, or ticker…"
            className="pr-9 text-base"
            value={query}
            onValueChange={setQuery}
          />
          <CommandList>
            <AssetSearchResults
              query={query}
              unavailableReason={({ symbol }) =>
                symbol === otherSymbol.trim().toUpperCase() ? 'In the other field' : undefined
              }
              onSelect={({ symbol }) => {
                onChange(symbol);
                changeOpen(false);
              }}
            />
          </CommandList>
        </CommandDialog>
      </div>
    </div>
  );
}
