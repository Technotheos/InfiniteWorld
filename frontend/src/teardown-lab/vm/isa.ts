/**
 * The toy machine's instruction set ("TM-8"): 8-bit registers, 256 bytes of memory, variable-length
 * instructions of 1 to 3 bytes. One table drives the assembler, the disassembler and the CPU, so the
 * three can never disagree. No React and no enums here, so scripts/teardown-lab-test.mjs runs it under plain Node.
 */

export const MEM_SIZE = 256;
export const STACK_TOP = 0xff; // SP starts here; PUSH decrements, then stores
export const REG_NAMES = ['a', 'b', 'c', 'd'] as const;
export type RegName = (typeof REG_NAMES)[number];

/** How the operand bytes after the opcode are read. */
export type Form =
  | 'none' //   op
  | 'r' //      op rr
  | 'r,i' //    op rr ii      register, immediate
  | 'r,r' //    op rr ss      register, register
  | 'r,[m]' //  op rr aa      register, memory at fixed address
  | '[m],r' //  op aa rr
  | 'r,[r]' //  op rr ss      register, memory at the address held in a register
  | '[r],r' //  op dd ss
  | 'addr' //   op aa         jump / call target
  | 'i'; //     op ii

export interface OpInfo {
  op: number;
  mnemonic: string;
  form: Form;
  /** One line for the manual page shown in the bench. */
  doc: string;
}

export const OPS: OpInfo[] = [
  { op: 0x00, mnemonic: 'nop', form: 'none', doc: 'Do nothing.' },
  { op: 0x01, mnemonic: 'mov', form: 'r,i', doc: 'Put a constant into a register.' },
  { op: 0x02, mnemonic: 'mov', form: 'r,r', doc: 'Copy one register into another.' },
  { op: 0x03, mnemonic: 'load', form: 'r,[m]', doc: 'Read the byte at a fixed address into a register.' },
  { op: 0x04, mnemonic: 'store', form: '[m],r', doc: 'Write a register to a fixed address.' },
  { op: 0x05, mnemonic: 'load', form: 'r,[r]', doc: 'Read the byte whose address is held in a register.' },
  { op: 0x06, mnemonic: 'store', form: '[r],r', doc: 'Write a register to the address held in another register.' },
  { op: 0x10, mnemonic: 'add', form: 'r,i', doc: 'Add a constant (wraps at 256; sets carry).' },
  { op: 0x11, mnemonic: 'add', form: 'r,r', doc: 'Add a register (wraps at 256; sets carry).' },
  { op: 0x12, mnemonic: 'sub', form: 'r,i', doc: 'Subtract a constant (carry = borrow).' },
  { op: 0x13, mnemonic: 'sub', form: 'r,r', doc: 'Subtract a register (carry = borrow).' },
  { op: 0x14, mnemonic: 'xor', form: 'r,i', doc: 'Bitwise XOR with a constant.' },
  { op: 0x15, mnemonic: 'xor', form: 'r,r', doc: 'Bitwise XOR with a register.' },
  { op: 0x16, mnemonic: 'and', form: 'r,i', doc: 'Bitwise AND with a constant.' },
  { op: 0x17, mnemonic: 'or', form: 'r,r', doc: 'Bitwise OR with a register.' },
  { op: 0x18, mnemonic: 'shl', form: 'r,i', doc: 'Shift left, dropping the top bits.' },
  { op: 0x19, mnemonic: 'shr', form: 'r,i', doc: 'Shift right, dropping the low bits.' },
  { op: 0x1a, mnemonic: 'inc', form: 'r', doc: 'Add one (no carry).' },
  { op: 0x1b, mnemonic: 'dec', form: 'r', doc: 'Subtract one (no carry).' },
  { op: 0x1c, mnemonic: 'rol', form: 'r,i', doc: 'Rotate left: bits that fall off the top come back at the bottom.' },
  { op: 0x20, mnemonic: 'cmp', form: 'r,i', doc: 'Compare with a constant: a subtract that only sets the flags.' },
  { op: 0x21, mnemonic: 'cmp', form: 'r,r', doc: 'Compare two registers: a subtract that only sets the flags.' },
  { op: 0x30, mnemonic: 'jmp', form: 'addr', doc: 'Jump, always.' },
  { op: 0x31, mnemonic: 'jz', form: 'addr', doc: 'Jump if the last result was zero / equal.' },
  { op: 0x32, mnemonic: 'jnz', form: 'addr', doc: 'Jump if the last result was not zero / not equal.' },
  { op: 0x33, mnemonic: 'jb', form: 'addr', doc: 'Jump if below (unsigned): carry is set.' },
  { op: 0x34, mnemonic: 'jae', form: 'addr', doc: 'Jump if above or equal (unsigned): carry is clear.' },
  { op: 0x40, mnemonic: 'push', form: 'r', doc: 'Push a register onto the stack.' },
  { op: 0x41, mnemonic: 'pop', form: 'r', doc: 'Pop the stack into a register.' },
  { op: 0x42, mnemonic: 'call', form: 'addr', doc: 'Push the return address, then jump.' },
  { op: 0x43, mnemonic: 'ret', form: 'none', doc: 'Pop the return address and jump to it.' },
  { op: 0x50, mnemonic: 'sys', form: 'none', doc: 'Ask the system for something. The number is in a; arguments in b, c, d; the result comes back in a.' },
  { op: 0xff, mnemonic: 'hlt', form: 'none', doc: 'Stop the machine.' },
];

export const BY_OPCODE: Record<number, OpInfo> = Object.fromEntries(OPS.map((o) => [o.op, o]));

export function formLength(f: Form): number {
  switch (f) {
    case 'none': return 1;
    case 'r': case 'addr': case 'i': return 2;
    default: return 3;
  }
}

/** System calls, as the specimen asks for them (number in register a). */
export const SYSCALLS: Record<number, { name: string; doc: string }> = {
  1: { name: 'read', doc: 'read(fd=b, buf=c, len=d) -> a = bytes read. fd 0 is the keyboard.' },
  2: { name: 'write', doc: 'write(fd=b, buf=c, len=d) -> a = bytes written. fd 1 is the screen.' },
  3: { name: 'exit', doc: 'exit(code=b). Ends the program.' },
  4: { name: 'time', doc: 'time() -> a = the hour of the day, 0 to 23.' },
  5: { name: 'getuid', doc: 'getuid() -> a = the id of the user running it (0 is root).' },
  6: { name: 'open', doc: 'open(path=c, a NUL-ended string) -> a = a file descriptor, or 255 if there is no such file.' },
  7: { name: 'sendto', doc: 'sendto(host=b, buf=c, len=d) -> a = bytes sent over the network.' },
};

/** Machines the network knows by number. */
export const HOSTS: Record<number, string> = { 0x08: '8.8.8.8', 0x42: '10.0.0.66', 0x0a: '10.0.0.1' };

export const hex2 = (n: number) => (n & 0xff).toString(16).padStart(2, '0');
export const hexa = (n: number) => '0x' + hex2(n);
