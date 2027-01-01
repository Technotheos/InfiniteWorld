// Original artwork: a warm gala for the Inside, a glowing blueprint for the Voice.
// The art never depends on the hidden answer.

const GOOSE = 'M60 78C40 78 30 66 34 54L18 46 40 48C52 44 64 50 70 50 80 48 74 30 76 20 78 8 94 8 96 18L110 24 96 27C90 30 94 50 96 58 98 72 82 78 60 78ZM56 78V90H48M72 78V90H64';

const PROPS: Record<string, string> = {
  van: 'M15 30H80V72H15ZM80 44H100L112 58V72H80M30 72a8 8 0 1 0 .1 0M94 72a8 8 0 1 0 .1 0M26 40H60V56H26Z',
  door: 'M35 92V28Q62 2 90 28V92ZM62 14V92M54 56h.1M70 56h.1',
  vault: 'M25 15H105V90H25ZM65 30a22 22 0 1 0 .1 0M65 36V68M49 52H81',
  goose: GOOSE,
  getaway: 'M30 10V92M60 10V92M30 25H60M30 42H60M30 59H60M30 76H60M75 55H112L98 42M112 55L98 68',
  clue: 'M25 15H60L52 35 62 55 50 88H25ZM68 15H105V88H58L70 55 60 35Z',
};
const ALIAS: Record<string, string> = { gate: 'door', lock: 'vault', honk: 'goose' };

export function SceneArt({ scene, role }: { scene: string; role: 'inside' | 'voice' }) {
  const prop = PROPS[ALIAS[scene] ?? scene] ?? GOOSE;
  const gala = role === 'inside';
  return (
    <svg className="gj-art" viewBox="0 0 320 170" role="img" aria-label={gala ? 'The gala hall' : 'The blueprint in the van'}>
      {gala ? (
        <>
          <rect width="320" height="170" fill="#6b2d38" />
          {[14, 118, 222].map((x) => <path key={x} d={`M${x} 135V55Q${x + 42} 10 ${x + 84} 55V135Z`} fill="#a45a3c" stroke="#e8bd5a" strokeWidth="3" />)}
          <path d="M0 135H320V170H0Z" fill="#2b1620" />
          <path d="M120 135H200L240 170H80Z" fill="#a3281c" />
          <g className="gj-glow" stroke="#ffe3a0" strokeWidth="2" fill="#ffe3a0">
            <path d="M160 0V22M128 30Q160 52 192 30" fill="none" />
            {[128, 144, 160, 176, 192].map((x, i) => <circle key={x} cx={x} cy={i % 4 === 0 ? 28 : i === 2 ? 42 : 38} r="4" />)}
          </g>
          {[30, 290].map((x) => <g key={x} fill="#140c18"><circle cx={x} cy="95" r="11" /><path d={`M${x - 18} 150Q${x} 85 ${x + 18} 150Z`} /></g>)}
          <ellipse cx="160" cy="142" rx="55" ry="8" fill="#0006" />
        </>
      ) : (
        <>
          <rect width="320" height="170" fill="#0b2a4a" />
          <path d={Array.from({ length: 16 }, (_, i) => `M${i * 20} 0V170M0 ${i * 20}H320`).join('')} stroke="#5fd3ff22" />
          <g fill="none" stroke="#5fd3ff" strokeWidth="1.5">
            <path d="M12 12H308V158H12ZM90 12V60M90 90V158M230 12V80M230 110V158M12 85H60M260 95H308" />
            <circle cx="45" cy="45" r="12" /><circle cx="275" cy="130" r="12" />
            <path className="gj-wire" d="M45 45H110V140H275M275 45H215V25H45" strokeDasharray="6 5" />
          </g>
          <circle className="gj-glow" cx="45" cy="45" r="4" fill="#ff7a6b" />
        </>
      )}
      <path transform="translate(96 40)" d={prop} strokeLinejoin="round" strokeLinecap="round" strokeWidth="3"
        fill={gala && (prop === GOOSE) ? '#f4c84a' : gala ? '#e8bd5acc' : 'none'} stroke={gala ? '#2b1620' : '#bdf0ff'} />
    </svg>
  );
}

export function Poster() {
  return (
    <svg className="gj-art gj-mug" viewBox="0 0 130 100" role="img" aria-label="The golden goose">
      <path d="M0 20H130M0 40H130M0 60H130M0 80H130" stroke="#7a532055" />
      <path d={GOOSE} fill="#e8bd5a" stroke="#2b1d0e" strokeWidth="2.5" strokeLinejoin="round" />
      <circle cx="87" cy="17" r="2.5" fill="#2b1d0e" />
    </svg>
  );
}
