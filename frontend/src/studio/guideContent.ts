/* The studio manual, written once. The in-app Guide (Guide.tsx) shows it, and scripts/make-manual.mjs turns it
 * into docs/STUDIO_MANUAL.md, so the two can never disagree. When a control changes, change it here.
 * Button and menu names are written exactly as they appear on screen, in bold. */

export type Block =
  | { t: 'p'; text: string }
  | { t: 'steps'; items: string[] }
  | { t: 'list'; items: string[] }
  | { t: 'tip'; text: string }
  | { t: 'warn'; text: string }
  | { t: 'table'; head: string[]; rows: string[][] };

export interface Topic {
  id: string;
  title: string;
  /** One line shown under the title and in the topic list. */
  lead: string;
  blocks: Block[];
}

export const GUIDE: Topic[] = [
  {
    id: 'start',
    title: 'Quick start: your first loop',
    lead: 'Ten minutes from an empty room to a finished sad loop you can download.',
    blocks: [
      { t: 'p', text: 'Follow these in order the first time. Each step names the panel it happens in, and the panels are numbered 01 to 07 along the top rail.' },
      {
        t: 'steps',
        items: [
          '**Board the deck.** Press **Board the deck** on the first screen. Sound only starts after you press it, and drum kits and instruments load at that moment.',
          '**Check your role.** If you see a **Host controls** panel at the bottom of the page, you are the host. Producers can edit the music but cannot press play or change the tempo. Listeners can only watch.',
          '**Set the tempo and press Play (host).** In **Host controls** at the bottom of the page, drag **Tempo** to about 70 for a slow, sad loop, then press **Play**.',
          '**01 Beat Bay: make a drum pattern.** Each row is one sound and each of the 16 pads is a sixteenth note, so 4 pads is one beat. Counting pads from the left, try Kick on pads 1 and 11, Clap on pad 9, and Hat on every second pad.',
          '**02 Piano Roll: pick the key.** Under **Key** choose **A** and **Minor**, and leave **Key lock** on. Now every note you place is in the key, so nothing can sound wrong.',
          '**Add chords.** Open **Chord tools** under the roll and press a preset such as **Sad minor loop**. It fills the Chords track for you.',
          '**Add an 808.** Still in Chord tools, press **Bass follows the chords**.',
          '**Draw a melody.** Press **Melody** above the roll, then click empty squares to place notes. Drag the right edge of a note to make it longer.',
          '**03 Space: make it big.** Raise **Reverb** on the Chords and Melody tracks. A little echo on the melody makes it feel lonely.',
          '**05 Record (optional).** Press **Record a take** and sing or play over the loop.',
          '**07 Export.** Press **Render the mix**, then click the file name to download your WAV.',
        ],
      },
      { t: 'tip', text: 'If nothing makes a sound, you have not pressed **Board the deck**, or the host has not pressed **Play**, or your device volume is down. See Troubleshooting.' },
    ],
  },
  {
    id: 'room',
    title: 'The room and who can do what',
    lead: 'Roles, the studio code, and the host controls.',
    blocks: [
      { t: 'p', text: 'A studio is a shared room. Everyone in it sees the same grid, notes and mix at the same time, and notes are coloured by whoever placed them.' },
      {
        t: 'table',
        head: ['Role', 'Can do'],
        rows: [
          ['Host', 'Everything a producer can, plus play and pause, tempo, clear the grid, pattern length, locking the room, inviting, muting, changing roles and closing the studio.'],
          ['Producer', 'Edit the beat, notes, key, instruments, mix and space settings, record takes, and publish with consent.'],
          ['Listener', 'Watch and listen. Controls are greyed out. Ask the host to make you a producer.'],
        ],
      },
      { t: 'p', text: 'The short code in the top bar is the studio code. Share it so people can join. The host can switch on **Lock (no new arrivals)**, **Invite-only (private session)** or **Friends only**, and can invite someone by username.' },
      { t: 'p', text: '**Mute** in the people list silences someone\'s microphone and stops them recording. **Remove** takes them out of the room. These are host-only.' },
      { t: 'tip', text: 'Solo (**S**) only changes what you hear. Mute (**M**) changes what everyone hears. Use Solo when you want to check one part without disturbing the others.' },
    ],
  },
  {
    id: 'beats',
    title: '01 Beat Bay',
    lead: 'The drum and sound grid: 8 rows by 16 steps.',
    blocks: [
      { t: 'p', text: 'The rows are Kick, Snare, Clap, Hat, Open hat, Bass, Lead and Perc. Click a pad to switch it on and click again to switch it off. The pad lights as the playhead passes it.' },
      {
        t: 'table',
        head: ['Control', 'What it does'],
        rows: [
          ['Place / Velocity', '**Place** adds and removes pads. **Velocity** lets you drag a lit pad up or down to set how hard it hits. Arrow keys also work on a focused pad.'],
          ['Auto, Ghost, Normal, Accent', 'How hard new pads hit. **Auto** keeps every pad at normal strength, except hats off the beat, which are softer. **Ghost** is very quiet, **Accent** is loud.'],
          ['Swing', '50 is perfectly straight. About 60 to 66 gives a bouncy, triplet feel.'],
          ['M and S', 'Mute for everyone, or solo for you only.'],
          ['Slider on each row', 'That row\'s volume.'],
          ['Kit menu', 'Which set of drum sounds a row uses. If a kit fails to load, the built-in sounds play instead and a notice appears.'],
        ],
      },
      { t: 'tip', text: 'Hats are what make trap rolling and bounce. Switch on every second pad, then add Ghost hats between them at low velocity.' },
    ],
  },
  {
    id: 'roll',
    title: '02 Piano Roll',
    lead: 'Where chords, melody and the 808 are written.',
    blocks: [
      { t: 'p', text: 'The roll has three tracks: **Chords**, **Melody** and **Bass / 808**. Switch tracks with the buttons above the grid. Notes from the other tracks show faintly behind, so you can write a melody that fits the chords. Time runs left to right, one bar is 16 squares, and higher pitches are higher up.' },
      {
        t: 'steps',
        items: [
          'Choose the **Key** and **Scale**. With **Key lock** on, the roll only lets you place notes inside the key. Rows outside the key are dimmed.',
          'With the **Draw** tool, click an empty square to add a note. Click and drag sideways to set its length as you place it.',
          'Drag a note to move it, or drag its right edge to stretch it. Double-click a note to delete it.',
          'Click the ruler above the grid to set the cursor flag. Chords and pastes land there.',
        ],
      },
      { t: 'p', text: '**The three tools.** **Draw** adds notes. **Select** drags a box around notes. **Erase** deletes the note you click.' },
      {
        t: 'table',
        head: ['Group', 'What it does'],
        rows: [
          ['Undo / Redo', 'Undo your own last change. It never undoes anyone else\'s edit. If someone has changed the note since, the undo skips it and tells you.'],
          ['▲ Octave / ▼ Octave', 'Scrolls the view up or down an octave. The number in brackets is how many of your notes are out of sight in that direction.'],
          ['− / % / +', 'Zoom out, reset, zoom in. Zoom is 50% to 200%.'],
          ['Follow playhead', 'Scrolls the roll to follow the moving line while playing.'],
          ['Select: All, In key, None', 'Selects every note on the track, every note that belongs to the key, or nothing.'],
          ['Clipboard: Copy, Cut, Paste, Duplicate, Bar →, Delete', '**Paste** lands at the cursor flag and then moves the flag along. **Duplicate** copies the selection right after itself. **Bar →** copies the cursor\'s bar into the next bar.'],
          ['Shape: Snap, Strength, Quantize', '**Snap** sets the grid for drawing and moving (1/4, 1/8, 1/16). **Quantize** pulls notes onto that grid. **Strength** 100% is exact, 50% moves them halfway so some feel stays.'],
          ['Transpose', '**↑ ↓** moves by one step of the scale (or one semitone if Key lock is off). **8va** moves an octave.'],
          ['Feel: Humanize', 'Varies the loudness of notes a little, like a human hand. It does not change timing.'],
        ],
      },
      { t: 'p', text: 'Select, Transpose, Quantize and Humanize work on your selection. If nothing is selected they work on the whole track.' },
      { t: 'p', text: '**The strip under the roll.** **Instrument** chooses the sound for this track. **Vol** sets the track level, **M** mutes it for everyone, **S** solos it for you. **Reverb** and **Delay** send the track into the shared effects.' },
      { t: 'p', text: '**The Vel lane** at the bottom shows one bar per note. Click or drag inside a bar to set how hard that note is played.' },
      { t: 'warn', text: 'The roll refuses a note that overlaps another note of the same pitch, sits outside the key while Key lock is on, or would go beyond the end of the pattern. When a whole group of notes would be refused, a message appears in the panel header telling you so.' },
      { t: 'tip', text: 'Pattern length is set by the host under **Length**. Pasting or duplicating into a bar that does not exist is not possible, so make the pattern longer first.' },
    ],
  },
  {
    id: 'chords',
    title: 'Chord tools and the 808',
    lead: 'Fill a progression in one click, or build it chord by chord.',
    blocks: [
      { t: 'p', text: 'Open **Chord tools** under the roll. **Length** is how long each chord lasts. **Block** plays all notes together and **Strum** staggers them. **Inversion** rearranges the chord so it sounds smoother next to its neighbours. **7ths** adds the fourth note for a richer, more emotional sound.' },
      {
        t: 'steps',
        items: [
          'Click a chord button under **Chords in this key**. It drops at the cursor flag, then the flag moves along so you can click the next one.',
          'Or click a preset under **Progressions**, such as **Sad minor loop**, **Heartbreak** or **Rainy day**. It fills the track from the start. If the host presses it, the pattern lengthens to fit.',
          'Press **Bass follows the chords** to write one 808 note on each chord\'s root. It replaces whatever was on the Bass / 808 track.',
        ],
      },
      { t: 'tip', text: 'For a sad sound, stay in a Minor key and use presets from the minor family. Switch on **7ths** and use the 1st inversion for a softer, more emotional chord.' },
      { t: 'warn', text: 'Pentatonic and Blues keys lack some notes that chords need, so some chord buttons are greyed out while Key lock is on. Turn Key lock off, or pick Major, Minor or a mode.' },
    ],
  },
  {
    id: 'space',
    title: '03 Space',
    lead: 'One shared reverb, echo and filter for the whole room.',
    blocks: [
      { t: 'p', text: 'Reverb makes a sound feel like it is in a big room. Echo (delay) repeats it. The **Filter** sweep rounds off the top of the whole mix. All the way right is fully open.' },
      {
        t: 'list',
        items: [
          '**Delay time** is synced to the tempo, so echoes always land in rhythm. Dotted ⅛ gives a classic rolling feel.',
          '**Delay feedback** is how many times the echo repeats. Too high and it builds up into a wash.',
          '**Sends for every track** (open it to see the table) is where you choose how much of each track goes into the reverb and the echo.',
        ],
      },
      { t: 'tip', text: 'The shared reverb is what makes a piano loop sound huge. Try the Chords track at about a third reverb and the Melody with some reverb and a little echo.' },
    ],
  },
  {
    id: 'rig',
    title: '04 Rig',
    lead: 'The DAW layer: browse and hot-swap sounds, jam on your keyboard, shape the master and catch happy accidents.',
    blocks: [
      { t: 'p', text: 'Everything in the Rig is **yours alone**, like Solo. It changes what you hear and what your own export renders, never the room\'s mix. The Rig remembers its settings **on this device**: your Rack, favourites, synth knobs, octave and repeat, the sounds you swapped in each room, and your imported audio. Press **Board the deck** first: sound cannot start before a click.' },
      { t: 'p', text: 'The Rig has five tabs: **Sounds**, **Jam**, **Rack**, **Signal** and **Logger**. Press **Arm keys** to let the computer keyboard play notes and run hot-swap. It is off by default so typing in chat is never hijacked, and **Esc** never needs it for anything else.' },
      { t: 'p', text: '**Sounds.** About forty original sounds are analysed when you open the tab and labelled with a role (kick, snare, hat...) and feel tags (punchy, dark, airy...). The role is a best guess from the shape of the sound, so you can always search by name too. Click a sound to hear it on the **Cue** bus, which goes straight to your speakers with no effects, level-matched so a louder file does not just sound better.' },
      {
        t: 'steps',
        items: [
          '**Pick a Target.** Choose a drum track: Kick, Snare, Clap, Hat, Open hat or Perc. Bass and Lead are synthesised, so they are not swappable.',
          '**Turn on Hot-swap.** Press **HOT-SWAP · Q** or the **Q** key. The list narrows to sounds that fit the track.',
          '**Step through sounds while the loop plays.** Press **↑** and **↓** (or **‹** and **›**). Each sound is on the track straight away, with a tiny fade so there are no clicks.',
          '**Keep or revert.** **Enter** or **Keep** keeps it. **Esc** or **Revert** puts the old sound back. **Back to room kit** returns the track to the room\'s own kit sound.',
        ],
      },
      { t: 'p', text: '**≈** finds sounds that are acoustically similar to one you like. **★** marks favourites, which are remembered on this device. **＋ Import audio** (or drop files) adds your own sounds. They are analysed in your browser and never uploaded. They are saved on this device (up to 48 sounds, 120 MB and 300 seconds in total) and come back next visit. **✕** removes one and **Remove all imports** clears them. Each file is limited to 30 seconds and 25 MB. Anyone using this browser profile can see them. **Roll kit** picks a mood and gives every drum track a fresh sound. Tick **also replace room beat** only if you want it to overwrite the room\'s drum rows with a seed pattern.' },
      { t: 'p', text: '**Jam.** With keys armed, **A S D F G H J K L** are the white keys and **W E T Y U O P** the black ones, by physical position so it works on any keyboard layout. **Z** and **X** change octave, **C** and **V** change velocity. If **Key lock** is on in the Piano Roll, every note snaps into the room\'s key. The **Macro synth** has six knobs: **Shape**, **Cutoff**, **Resonance**, **Env** (pluck to pad), **Drive** and **Space** (the shared reverb). **NOTE REPEAT** retriggers a held key on the room\'s clock at 1/4 to 1/32.' },
      { t: 'p', text: '**Rack.** A six-band **EQ** with a live spectrum, a **Saturator**, a **Glue comp** that can run in parallel with lookahead, a **Kick duck** (sidechain) for chosen channels, and a **Limiter** that holds the peak under its ceiling. The master switch **RACK ONLINE** bypasses the whole chain. When the compressor has lookahead, the dry path is delayed by the same amount automatically (plugin delay compensation), so the blend does not smear.' },
      { t: 'p', text: '**Signal** draws the real signal flow, including the delay each device adds. **Logger** always keeps the last 60 seconds of what you hear (including jam notes) in this tab, and **Save last 15 s / 30 s / 60 s** writes it as a 24-bit WAV, so a happy accident is never lost.' },
      { t: 'table', head: ['Key', 'What it does (keys armed)'], rows: [['A S D F G H J K L / W E T Y U O P', 'Play notes'], ['Z / X', 'Octave down / up'], ['C / V', 'Velocity down / up'], ['Q', 'Hot-swap on or off (keeps the sound)'], ['↑ / ↓', 'Next or previous sound while hot-swapping'], ['Enter / Esc', 'Keep / revert the swapped sound'], ['Space', 'Play or pause (host only)']] },
      { t: 'tip', text: 'Your export uses your Rack and your swapped sounds, so the file matches what you monitored. The Limiter is on by default at −1 dBFS; turn it off in the **Rack** tab if you want the old behaviour.' },
      { t: 'warn', text: 'The Limiter guarantees the sample peak. It does not oversample, which is why the default ceiling leaves 1 dB of room for peaks between samples. Jam notes are not added to the room\'s Piano Roll.' },
    ],
  },
  {
    id: 'record',
    title: '05 Record',
    lead: 'Record a take on your own device, then share it with the room.',
    blocks: [
      { t: 'steps', items: [
        'Press **Record a take**. Your browser asks for microphone permission the first time. It happens only because you pressed the button.',
        'Perform over the loop. The take snaps to the beat it started on. Press stop when you finish.',
        'The take is on your device only. Name it, tick **This is my own recording, or I have the right to share it here**, then press **Transmit to the deck**.',
        'Or press **Discard** to throw it away.',
      ] },
      { t: 'p', text: 'Use headphones, or the microphone will pick up the loop and record it too.' },
      { t: 'warn', text: 'The Transmit button stays off until you tick the ownership box. Do not record or share other people\'s music.' },
      { t: 'p', text: 'You cannot record while the host has muted you, and the Record panel is hidden for listeners.' },
    ],
  },
  {
    id: 'mixer',
    title: '06 Mixer Timeline',
    lead: 'Everyone\'s takes laid out against the loop.',
    blocks: [
      { t: 'list', items: [
        'Each take is a ribbon on a timeline of the loop, with its name, who recorded it, how long it is and the beat it started on. Takes snap to the beat they were recorded on.',
        '**Mute for me** silences a take for you only, and the button then reads **Unmute for me**.',
        '**Delete** removes a take. You can delete your own, and the host can delete any.',
        '**Report** flags someone else\'s take to a moderator. Choose a reason and add details if you like.',
        '**Publish…** asks for everyone\'s consent to publish the take. Each person is asked **I agree** or **No**.',
        '**Withdraw my consent** lets you take back an **I agree** you already gave.',
      ] },
    ],
  },
  {
    id: 'export',
    title: '07 Export',
    lead: 'Turn the loop into audio files you can use anywhere.',
    blocks: [
      { t: 'p', text: 'Export renders on your own device, faster than real time. Nothing is uploaded and what you hear is not interrupted.' },
      {
        t: 'table',
        head: ['Setting', 'Meaning'],
        rows: [
          ['Full mix / Stems', '**Full mix** is one stereo file. **Stems** is one file per channel, for mixing in another program. Stems skip the master compressor to keep headroom, so they will not add up to exactly the same as the mix.'],
          ['Play the loop', 'How many times the pattern repeats. A 4-bar loop at 2× is 8 bars.'],
          ['Loudness', '**Leave the level alone** exports what you hear. **Streaming (-14 LUFS)** and **Loud (-9 LUFS)** raise the level toward that target, but never past -1 dBFS, so it may fall short if your peaks are high.'],
          ['Depth', '**16-bit** is standard. **24-bit** gives more room for further mixing.'],
          ['Include takes', 'Takes are everyone\'s recordings. Only share the file if everyone agreed.'],
        ],
      },
      { t: 'p', text: 'After rendering, each file shows its **peak**, its **loudness** in LUFS and any **clipping**, with a plain-language verdict. Click the file name to download. With stems, **Download all** saves each one.' },
      { t: 'warn', text: 'If you see a clipping warning, turn down the loudest channel (usually the 808) or the master, then render again. Clipping is harsh distortion that cannot be repaired afterwards.' },
      { t: 'tip', text: '**Render** stays off until you have boarded the deck and the drum kits have finished loading, so the file uses the same sounds you hear.' },
    ],
  },
  {
    id: 'lounge',
    title: 'Booth and Lounge',
    lead: 'Talking to the room, and listening to music together.',
    blocks: [
      { t: 'list', items: [
        '**The Booth** is voice chat. Cyan marks someone who is talking and red-gold marks someone who is recording. Sending voice needs a secure (HTTPS) connection. You can still listen without it.',
        '**The Listening Lounge** is a shared queue. House loops are generated here and royalty-free. Uploads (WAV, MP3, OGG, FLAC or WebM, up to 24 MB) are yours, so only upload what you own.',
      ] },
    ],
  },
  {
    id: 'keys',
    title: 'Keyboard shortcuts',
    lead: 'Everything you can do without the mouse.',
    blocks: [
      { t: 'p', text: 'On Mac, use Cmd in place of Ctrl.' },
      {
        t: 'table',
        head: ['Keys', 'Action'],
        rows: [
          ['Ctrl+Z', 'Undo'],
          ['Ctrl+Shift+Z or Ctrl+Y', 'Redo'],
          ['Ctrl+A', 'Select all notes on this track'],
          ['Ctrl+C, Ctrl+X, Ctrl+V', 'Copy, cut, paste'],
          ['Ctrl+D', 'Duplicate the selection'],
          ['Delete or Backspace', 'Delete the selected notes'],
          ['Esc', 'Clear the selection, or close a menu'],
          ['Shift-click or Ctrl-click a note', 'Add it to or remove it from the selection'],
          ['Arrow keys on a note', 'Up and Down change pitch. Left and Right move it in time.'],
          ['Shift + Left or Right on a note', 'Shorten or lengthen it'],
          ['Arrow keys on an empty grid', 'Move the keyboard cursor. Shift jumps a whole beat.'],
          ['Enter or Space on the grid', 'Place a note at the cursor'],
          ['Menus: Up, Down, Home, End', 'Move through the options. Enter chooses and Esc closes. Typing jumps to a matching option.'],
        ],
      },
    ],
  },
  {
    id: 'help',
    title: 'Troubleshooting',
    lead: 'The things that go wrong most often, and the fix.',
    blocks: [
      {
        t: 'table',
        head: ['What you see', 'Why, and what to do'],
        rows: [
          ['No sound at all', 'Press **Board the deck** if the first screen is still showing. Then check the host has pressed **Play** and that your device is not muted. The top bar says "paused" while the host has paused.'],
          ['Everything is greyed out', 'You are a listener. Ask the host to make you a producer.'],
          ['A note will not place', 'It would overlap another note of the same pitch, it is outside the key while Key lock is on, or it runs past the end of the pattern. Move it, turn off Key lock, or make the pattern longer.'],
          ['"This track is full"', 'Each track holds up to 256 notes, and the whole pattern up to 768. Delete some notes.'],
          ['Nothing happened when I pressed Paste', 'Nothing was copied, or there is no room at the cursor flag. Click the ruler to move the flag, then try again.'],
          ['"Still applying your last edit"', 'You asked for a big change while the last one was still being sent. Wait a second and try again.'],
          ['Transpose says out of range or out of key', 'One of the notes would leave the playable range or the key, so nothing moved. Turn off Key lock for semitone moves, or use octave moves.'],
          ['A chord button is greyed out', 'The chord has notes outside the key, or you are a listener. See Chord tools.'],
          ['The Export button is off', 'Board the deck first, wait for the kits to load, and make sure the pattern has notes, beats or a take.'],
          ['Export sounds different from the room', 'It should match. If a recorded instrument or kit had not loaded, the built-in sound is used. Wait for "Loading…" to disappear and render again.'],
          ['Record is not available', 'Listeners cannot record, and nobody can while the host has muted them. The browser must also allow the microphone.'],
          ['Kit files did not load', 'The built-in sounds play instead. Check your connection and reload the page.'],
        ],
      },
    ],
  },
];
