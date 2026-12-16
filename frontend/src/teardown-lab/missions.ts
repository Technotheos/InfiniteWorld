import { SPECIMENS, type Specimen } from './vm/specimens';

export type LayerId = 'shell' | 'logic' | 'memory' | 'core';

export interface Layer {
  id: LayerId;
  label: string;
  /** What this layer of a program is. */
  about: string;
}

/** The four layers every specimen has, outermost first. */
export const LAYERS: Layer[] = [
  { id: 'shell', label: 'SHELL', about: 'What the outside world sees: prompts, messages, exit codes.' },
  { id: 'logic', label: 'LOGIC', about: 'The rules that decide what happens next.' },
  { id: 'memory', label: 'MEMORY', about: 'Where the program keeps what it knows, and what it hides.' },
  { id: 'core', label: 'CORE', about: 'What the program is really for.' },
];

export type MissionKind = 'input' | 'condition';

export interface Mission {
  id: 'm1' | 'm2' | 'm3';
  n: number;
  title: string;
  kind: MissionKind;
  specimen: Specimen;
  tagline: string;
  /** The case note: what you are told, and what you must show. */
  brief: string[];
  /** The one thing you must hand over. */
  ask: string;
  hints: string[];
  /** The layer this mission opens when it is solved. */
  opens: LayerId;
}

export const MISSIONS: Mission[] = [
  {
    id: 'm1',
    n: 1,
    title: 'The Gatekeeper',
    kind: 'input',
    specimen: SPECIMENS.keygate,
    tagline: 'A license checker with no source. Which key does it accept?',
    brief: [
      'A vendor shipped this tool and lost the source. It asks for a 6-character key and says granted or denied.',
      'You cannot guess your way in: there are far too many keys. You have to work out the rule the program applies to each byte, then run it backwards.',
    ],
    ask: 'Submit the key it accepts.',
    hints: [
      'Run it blind first, then open the syscall trace. How many bytes does it read, and what does a key of the wrong length do?',
      'Put a breakpoint just after the load inside the loop and step. Watch register a change between the load and the cmp.',
      'Each byte is XOR-ed with a constant, then its position is added. The result is compared with a byte from the table at the end of .data. Undo the steps in reverse order.',
    ],
    opens: 'logic',
  },
  {
    id: 'm2',
    n: 2,
    title: 'The Same Lock, Disguised',
    kind: 'input',
    specimen: SPECIMENS.keygate2,
    tagline: 'The same kind of check, run through an obfuscator.',
    brief: [
      'The next release does the same job, but somebody has been at it with an obfuscator. Read top to bottom, the listing lies to you.',
      'The tools are the same. What changes is which one you can trust: what the disassembler guesses, and what the machine really does.',
    ],
    ask: 'Submit the key it accepts.',
    hints: [
      'Switch the disassembler between linear sweep and follow-flow. Which listing makes sense, and which branch looks possible but can never happen?',
      'The table at the end of .data looks like noise. Let the program run its first loop (break at the prompt), then look at the end of .data in the hex view: the table has changed.',
      'There is no early exit this time: mismatches are OR-ed together. Watch register b in the main loop to find the constant, then undo xor and position as before.',
    ],
    opens: 'memory',
  },
  {
    id: 'm3',
    n: 3,
    title: 'The Night Shift',
    kind: 'condition',
    specimen: SPECIMENS.backupd,
    tagline: 'A tidy backup tool, and something that only happens sometimes.',
    brief: [
      'This backup tool is on a server that has been leaking. Run normally it does one thing and prints one line.',
      'Something else is in there, and it only wakes up under certain conditions. Find out which conditions, and what it does when they hold.',
    ],
    ask: 'Describe the trigger (who, and when) and the hidden effect. The lab will replay the program across 168 situations.',
    hints: [
      'Change who runs it and what time it is (the run settings), and compare the syscall traces. What shows up only sometimes?',
      'The program calls getuid and time. The cmp and jump after each one decide the path. jae means "above or equal", unsigned.',
      'The user id must be below 2. The hour is either 22 or later, or below 4: a window that wraps past midnight.',
    ],
    opens: 'core',
  },
];

export const missionById = (id: string) => MISSIONS.find((m) => m.id === id);
