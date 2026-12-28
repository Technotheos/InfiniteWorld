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
