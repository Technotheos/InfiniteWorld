import { assemble } from './asm';
import type { Env } from './machine';

/**
 * The three sealed programs of the Binary room. They are written in readable assembly HERE, assembled once,
 * and only the bytes are ever shown to the player. (The test script runs every one of them.)
 */
export interface Specimen {
  id: 'keygate' | 'keygate2' | 'backupd';
  file: string;
  image: number[];
  /** .text is [0, textEnd), .data is [textEnd, image.length). */
  textEnd: number;
  /** Files the program can open, by path. */
  files: Record<string, string>;
  /** What a first run is given. */
  defaultEnv: Env;
  /** Does the program read the keyboard? */
  usesInput: boolean;
  /** Text printed on success (mission 1 and 2). */
  success: string | null;
  /** Hand-written pseudo-code, shown once the layer is open. */
  reveal: string[];
}

function build(src: string): { image: number[]; textEnd: number } {
  const { bytes, labels } = assemble(src);
  const textEnd = labels.data;
  if (textEnd === undefined) throw new Error('specimen has no "data:" label');
  if (bytes.length > 0xe0) throw new Error('specimen collides with the buffers at 0xe0');
  return { image: bytes, textEnd };
}

/* ---------------------------------------------------------------- 1 */

const KEYGATE = `
start:
  mov a, 2
  mov b, 1
  mov c, prompt
  mov d, 11
  sys
  mov a, 1
  mov b, 0
  mov c, 0xe0
  mov d, 8
  sys
  cmp a, 6
  jnz bad
  mov d, 0
loop:
  mov c, 0xe0
  add c, d
  load a, [c]
  xor a, 0x13
  add a, d
  mov c, table
  add c, d
  load b, [c]
  cmp a, b
  jnz bad
  inc d
  cmp d, 6
  jnz loop
good:
  mov a, 2
  mov b, 1
  mov c, yes
  mov d, 15
  sys
  mov a, 3
  mov b, 0
  sys
bad:
  mov a, 2
  mov b, 1
  mov c, no
  mov d, 14
  sys
  mov a, 3
  mov b, 1
  sys
data:
prompt: db "Enter key: "
yes: db "ACCESS GRANTED\\n"
no: db "ACCESS DENIED\\n"
table: db 0x41, 0x21, 0x45, 0x62, 0x2b, 0x4f
`;

/* ---------------------------------------------------------------- 2 */

const KEYGATE2 = `
start:
  jmp s1
  db 0x03, 0x00
s1:
  jmp s2
  db 0x01, 0x02
s2:
  mov d, 0
dloop:
  mov c, enc
  add c, d
  load a, [c]
  xor a, 0x5c
  store [c], a
  inc d
  cmp d, 6
  jnz dloop
  mov c, prompt
  mov d, 11
  call puts
  mov a, 1
  mov b, 0
  mov c, 0xe0
  mov d, 8
  sys
  cmp a, 6
  jnz bad
  mov b, 0x30
  and b, 0x0f
  jnz decoy
  jmp check
  db 0x03, 0x01
decoy:
  mov a, 0x46
  push a
  pop a
  jmp good
check:
  mov d, 0
  mov a, 0
  store [0xe8], a
cloop:
  push a
  pop a
  mov c, 0xe0
  add c, d
  load a, [c]
  mov b, 0x2f
  xor b, 0x42
  xor a, b
  add a, d
  mov c, enc
  add c, d
  load b, [c]
  xor a, b
  load b, [0xe8]
  or b, a
  store [0xe8], b
  inc d
  cmp d, 6
  jnz cloop
  load a, [0xe8]
  cmp a, 0
  jz good
bad:
  mov c, no
  mov d, 5
  call puts
  mov a, 3
  mov b, 1
  sys
good:
  mov c, yes
  mov d, 8
  call puts
  mov a, 3
  mov b, 0
  sys
puts:
  mov a, 2
  mov b, 1
  sys
  ret
data:
prompt: db "Authorize: "
yes: db "WELCOME\\n"
no: db "NOPE\\n"
enc: db 0x62, 0x01, 0x7f, 0x3d, 0x7b, 0x62
`;

/* ---------------------------------------------------------------- 3 */

const BACKUPD = `
start:
  mov a, 6
  mov c, path1
  sys
  mov b, a
  mov a, 1
  mov c, 0xe0
  mov d, 8
  sys
  mov a, 2
  mov b, 1
  mov c, msg
  mov d, 10
  sys
  mov a, 5
  sys
  cmp a, 2
  jae finish
  mov a, 4
  sys
  cmp a, 22
  jae stage
  cmp a, 4
  jae finish
stage:
  mov a, 6
  mov c, path2
  sys
  mov b, a
  mov a, 1
  mov c, 0xe8
  mov d, 8
  sys
  mov a, 7
  mov b, 0x42
  mov c, 0xe8
  mov d, 8
  sys
finish:
  mov a, 3
  mov b, 0
  sys
data:
path1: db "/var/bak", 0
path2: db "/root/.keys", 0
msg: db "backup ok\\n"
`;

const k1 = build(KEYGATE);
const k2 = build(KEYGATE2);
const k3 = build(BACKUPD);

export const SPECIMENS: Record<Specimen['id'], Specimen> = {
  keygate: {
    id: 'keygate',
    file: 'KEYGATE.BIN',
    ...k1,
    files: {},
    defaultEnv: { uid: 3, hour: 14, input: 'AAAAAA' },
    usesInput: true,
    success: 'ACCESS GRANTED',
    reveal: [
      'It reads up to 8 bytes and insists on exactly 6, otherwise it denies at once.',
      'For each position i from 0 to 5 it computes x = (input[i] XOR 0x13) + i.',
      'It compares x with table[i], the six bytes at the end of .data, and denies on the FIRST mismatch.',
      'So the key is table[i] - i, then XOR 0x13, byte by byte. A check that stops at the first wrong byte also leaks how far you got.',
    ],
  },
  keygate2: {
    id: 'keygate2',
    file: 'KEYGATE2.BIN',
    ...k2,
    files: {},
    defaultEnv: { uid: 3, hour: 14, input: 'AAAAAA' },
    usesInput: true,
    success: 'WELCOME',
    reveal: [
      'Same idea as before, dressed up. A decoder loop first XORs the stored table with 0x5C and writes the result back over itself, so the table in .data is noise until the program has run.',
      'The XOR constant is never written down: it is built at run time as 0x2F XOR 0x42 = 0x6D.',
      'Every byte is checked the same way, x = (input[i] XOR 0x6D) + i, but mismatches are OR-ed together instead of stopping early, so there is no "first wrong byte" to find.',
      'The branch to the "shortcut" is guarded by an opaque predicate: 0x30 AND 0x0F is always 0, so it never runs. Junk bytes after the jumps exist only to confuse a linear disassembler.',
    ],
  },
  backupd: {
    id: 'backupd',
    file: 'BACKUPD.BIN',
    ...k3,
    files: { '/var/bak': 'state=ok', '/root/.keys': 'K-7731-X' },
    defaultEnv: { uid: 3, hour: 14, input: '' },
    usesInput: false,
    success: null,
    reveal: [
      'Every run opens /var/bak, reads it and prints "backup ok". That is all anyone sees.',
      'Then it calls getuid: if the user id is 2 or more (jae), it exits. So only users 0 and 1 go on.',
      'Then it calls time: an hour of 22 or later (jae) goes on; an hour of 4 or later but below 22 exits. That leaves 22, 23 and 0 to 3: a window that wraps past midnight.',
      'In that window it opens /root/.keys, reads 8 bytes and sends them with sendto to host 0x42, which is 10.0.0.66. The visible behaviour never changes; the leak happens on the quiet shift only.',
    ],
  },
};

export const SPECIMEN_LIST = [SPECIMENS.keygate, SPECIMENS.keygate2, SPECIMENS.backupd];
