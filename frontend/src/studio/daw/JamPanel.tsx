import { HudSlider, HudSwitch } from './Hud';
import { REPEAT_DIVS, SHORTCUTS, KEY_SEMITONE } from './jamKeys';
import type { Macros } from './synthMap';
import { noteName } from '../theory';

interface Props {
  macros: Macros;
  setMacros: (m: Macros) => void;
  octave: number;
  velocity: number;
  repeat: boolean;
  setRepeat: (v: boolean) => void;
  div: string;
  setDiv: (d: string) => void;
  held: ReadonlySet<string>;
  scaleLock: boolean;
  keyLabel: string;
  armed: boolean;
  boarded: boolean;
}

const WHITE = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'];
const BLACK: [string, number][] = [['KeyW', 0], ['KeyE', 1], ['KeyT', 3], ['KeyY', 4], ['KeyU', 5], ['KeyO', 7], ['KeyP', 8]];
const LABEL: Record<string, string> = { Semicolon: ';' };

export function JamPanel(p: Props) {
  const set = (k: keyof Macros) => (v: number) => p.setMacros({ ...p.macros, [k]: v });
  return (
    <div className="dw-jam">
      {!p.boarded && <p className="dw-note">Press <b>Board the deck</b> first, then arm the keys.</p>}
      <p className={`dw-note${p.armed ? '' : ' warn'}`} role="status">
        {p.armed ? `KEYS LIVE · play the computer keyboard · octave ${p.octave} (C${p.octave}) · velocity ${p.velocity}` : 'Keys are off. Press “Arm keys” above so typing elsewhere is never hijacked.'}
        {p.scaleLock ? ` · locked to ${p.keyLabel}` : ' · scale lock is off in the Piano Roll key, so every note plays'}
      </p>

      <div className="dw-keys" aria-hidden="true">
        {WHITE.map((k) => (
          <div key={k} className={`dw-key w${p.held.has(k) ? ' down' : ''}`}><span>{LABEL[k] ?? k.replace('Key', '')}</span></div>
        ))}
        {BLACK.map(([k, pos]) => (
          <div key={k} className={`dw-key b${p.held.has(k) ? ' down' : ''}`} style={{ left: `calc(${(pos + 1) * 10}% - 1.4%)` }}><span>{k.replace('Key', '')}</span></div>
        ))}
      </div>

      <div className="dw-dev jam" aria-label="Macro synth">
        <header><h3>Macro synth <small>2 osc · unison · filter · LFO 1/8</small></h3></header>
        <div className="dw-macros">
          <HudSlider label="Shape" value={p.macros.shape} min={0} max={100} hint="Saw to square, and how wide the unison spreads." onChange={set('shape')} />
          <HudSlider label="Cutoff" value={p.macros.cutoff} min={0} max={100} onChange={set('cutoff')} />
          <HudSlider label="Resonance" value={p.macros.resonance} min={0} max={100} onChange={set('resonance')} />
          <HudSlider label="Env" value={p.macros.env} min={0} max={100} hint="Short and plucky on the left, slow and padlike on the right." onChange={set('env')} />
          <HudSlider label="Drive" value={p.macros.drive} min={0} max={100} onChange={set('drive')} />
          <HudSlider label="Space" value={p.macros.space} min={0} max={100} hint="Send into the room's shared reverb." onChange={set('space')} />
        </div>
      </div>

      <div className="dw-repeat">
        <HudSwitch on={p.repeat} onChange={p.setRepeat} label="Note repeat">{p.repeat ? 'NOTE REPEAT ON' : 'NOTE REPEAT'}</HudSwitch>
        <div role="group" aria-label="Repeat rate">
          {REPEAT_DIVS.map((d) => (
            <button key={d.id} type="button" className={`dw-chip${p.div === d.id ? ' on' : ''}`} aria-pressed={p.div === d.id} onClick={() => p.setDiv(d.id)}>{d.id}</button>
          ))}
        </div>
        <small>Hold a key and it retriggers in time with the room's clock.</small>
      </div>

      <table className="dw-shortcuts">
        <caption>Keyboard</caption>
        <tbody>{SHORTCUTS.map((s) => <tr key={s.keys}><th scope="row"><kbd>{s.keys}</kbd></th><td>{s.does}</td></tr>)}</tbody>
      </table>
      <p className="dw-note-inline">Notes played here are heard by you and caught by the logger. They are not added to the room's Piano Roll. Lowest key plays {noteName((p.octave + 1) * 12 + (KEY_SEMITONE.KeyA ?? 0))}.</p>
    </div>
  );
}
