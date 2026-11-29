import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyEvent } from 'react';
import { GUIDE, type Block, type Topic } from './guideContent';

const OPEN_EVENT = 'sp-guide';

/** Open the guide from anywhere, optionally on a topic. */
export const openGuide = (topic?: string) => window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: topic }));

/** The small "?" in a panel header: opens the guide on that panel's topic. */
export function GuideLink({ topic, label }: { topic: string; label?: string }) {
  const name = GUIDE.find((t) => t.id === topic)?.title ?? 'the guide';
  return (
    <button type="button" className="sp-helpbtn" onClick={() => openGuide(topic)} aria-label={`Help: ${label ?? name}`} title={`How this works: ${label ?? name}`}>
      ?
    </button>
  );
}

/** **bold** in the manual text becomes real bold, the same way on screen and in the Markdown file. */
function Rich({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g);
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}

function BlockView({ b }: { b: Block }) {
  switch (b.t) {
    case 'p':
      return <p><Rich text={b.text} /></p>;
    case 'steps':
      return (
        <ol className="sp-g-steps">
          {b.items.map((x, i) => (
            <li key={i}><Rich text={x} /></li>
          ))}
        </ol>
      );
    case 'list':
      return (
        <ul className="sp-g-list">
          {b.items.map((x, i) => (
            <li key={i}><Rich text={x} /></li>
          ))}
        </ul>
      );
    case 'tip':
      return <p className="sp-g-note tip"><span>Tip</span><Rich text={b.text} /></p>;
    case 'warn':
      return <p className="sp-g-note warn"><span>Careful</span><Rich text={b.text} /></p>;
    case 'table':
      return (
        <div className="sp-g-table" role="region" tabIndex={0} aria-label="Table">
          <table>
            <thead>
              <tr>{b.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (j === 0 ? <th key={j} scope="row"><Rich text={c} /></th> : <td key={j}><Rich text={c} /></td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

const plain = (t: Topic) =>
  [t.title, t.lead, ...t.blocks.flatMap((b) => (b.t === 'steps' || b.t === 'list' ? b.items : b.t === 'table' ? [...b.head, ...b.rows.flat()] : [b.text]))].join(' ').toLowerCase();

/** The studio manual, as a panel that slides in over the studio. */
export function Guide() {
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(GUIDE[0]!.id);
  const [q, setQ] = useState('');
  const closeBtn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<string | undefined>).detail;
      from.current = document.activeElement as HTMLElement | null;
      if (t && GUIDE.some((x) => x.id === t)) setId(t);
      setQ('');
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, on);
    return () => window.removeEventListener(OPEN_EVENT, on);
  }, []);

  useEffect(() => {
    if (open) closeBtn.current?.focus();
  }, [open]);
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [id]);

  const close = () => {
    setOpen(false);
    from.current?.focus?.();
  };

  const found = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? GUIDE.filter((t) => plain(t).includes(s)) : GUIDE;
  }, [q]);

  if (!open) return null;
  const topic = GUIDE.find((t) => t.id === id) ?? GUIDE[0]!;
  const idx = GUIDE.indexOf(topic);

  const keys = (e: RKeyEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab') return;
    const f = panel.current?.querySelectorAll<HTMLElement>('button, input, [href], [tabindex]:not([tabindex="-1"])');
    if (!f?.length) return;
    const first = f[0]!;
    const last = f[f.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div className="sp-guide-wrap" onKeyDown={keys}>
      <div className="sp-guide-scrim" onClick={close} aria-hidden="true" />
      <div className="sp-guide" role="dialog" aria-modal="true" aria-label="Studio guide" ref={panel}>
        <header className="sp-guide-h">
          <span className="sp-idx" aria-hidden="true">?</span>
          <h2>Studio guide</h2>
          <input className="sp-input sp-guide-q" type="search" placeholder="Search the guide…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the guide" />
          <button type="button" className="sp-btn ghost small" ref={closeBtn} onClick={close}>Close</button>
        </header>
        <div className="sp-guide-main">
          <nav className="sp-guide-nav" aria-label="Guide topics">
            {found.length === 0 && <p className="sp-sub">Nothing matches "{q}".</p>}
            {found.map((t) => (
              <button key={t.id} type="button" className={t.id === topic.id ? 'on' : ''} aria-current={t.id === topic.id ? 'page' : undefined} onClick={() => setId(t.id)}>
                <b>{t.title}</b>
                <span>{t.lead}</span>
              </button>
            ))}
          </nav>
          <article className="sp-guide-body" ref={body} tabIndex={-1}>
            <h3>{topic.title}</h3>
            <p className="sp-g-lead">{topic.lead}</p>
            {topic.blocks.map((b, i) => (
              <BlockView key={i} b={b} />
            ))}
            <div className="sp-g-pager">
              {idx > 0 ? <button type="button" className="sp-btn ghost small" onClick={() => setId(GUIDE[idx - 1]!.id)}>← {GUIDE[idx - 1]!.title}</button> : <span />}
              {idx < GUIDE.length - 1 && <button type="button" className="sp-btn ghost small" onClick={() => setId(GUIDE[idx + 1]!.id)}>{GUIDE[idx + 1]!.title} →</button>}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
