import { useEffect, useState } from 'react';
import { instrumentIsSampled, loadedCredits, onInstrumentChange } from './instruments';
import { INSTRUMENTS } from './theory';

interface Props {
  /** The instruments in use on the three melodic tracks. */
  instr: string[];
}

const labelOf = (id: string) => INSTRUMENTS.find((i) => i.id === id)?.label ?? id;

/** Credits: whatever recorded sounds are in use here, with their licence. Built-in synths need no credit. */
export function CreditsPanel({ instr }: Props) {
  const [, tick] = useState(0);
  useEffect(() => onInstrumentChange(() => tick((n) => n + 1)), []);
  const inUse = new Set(instr);
  const credits = loadedCredits().filter((c) => inUse.has(c.id));
  const sampled = instr.filter((i) => instrumentIsSampled(i));

  return (
    <details className="sp-credits">
      <summary>Sound credits{sampled.length ? ` · ${new Set(sampled).size} recorded` : ''}</summary>
      {credits.length === 0 ? (
        <p className="sp-sub">Every sound in this room is made by the app's own synthesizers, so nothing needs a credit.</p>
      ) : (
        <ul className="sp-creditlist">
          {credits.map((c) => (
            <li key={c.id}>
              <b>{labelOf(c.id)}</b>
              <span>{c.credit || 'No credit text provided.'}</span>
              <em className="sp-tag">{c.license}</em>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
