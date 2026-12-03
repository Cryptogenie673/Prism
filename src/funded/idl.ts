import { Buffer } from 'buffer';
import { PublicKey } from '@solana/web3.js';
import generated from '../fuzzy_markets.json' with { type: 'json' };

type IdlType = 'u8' | 'u16' | 'u64' | 'bool' | 'string' | 'pubkey' |
  { array: [IdlType, number] } | { vec: IdlType } | { option: IdlType } | { defined: { name: string } };
type Field = { name: string; type: IdlType };
type Definition = { kind: 'struct'; fields: Field[] } | { kind: 'enum'; variants: { name: string; fields?: never[] }[] };
type IdlEntry = { name: string; discriminator: number[] };
interface FundedIdl {
  address: string;
  instructions: (IdlEntry & { args: Field[]; accounts: { name: string; signer?: boolean; writable?: boolean }[] })[];
  types: { name: string; type: Definition }[];
  accounts: IdlEntry[];
  errors: { name: string; code: number; msg: string }[];
}

export const idl = generated as unknown as FundedIdl;

function typeNamed(name: string): Definition {
  const declared = idl.types.find(item => item.name === name);
  if (!declared) throw new Error('Missing type in the generated funded IDL.');
  return declared.type;
}
function discriminator(entries: IdlEntry[], name: string): Buffer {
  const entry = entries.find(item => item.name === name);
  if (!entry) throw new Error('Missing discriminator in the generated funded IDL.');
  return Buffer.from(entry.discriminator);
}
export function accountDiscriminator(name: string) { return discriminator(idl.accounts, name); }

function integer(value: number | bigint, bytes: number): Buffer {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Invalid integer for the funded IDL.');
  const exact = BigInt(value);
  if (exact < 0n || exact >= (1n << BigInt(bytes * 8))) throw new Error('Integer is outside the funded IDL field range.');
  const result = Buffer.alloc(bytes);
  if (bytes === 8) new DataView(result.buffer, result.byteOffset, bytes).setBigUint64(0, exact, true);
  else result.writeUIntLE(Number(exact), 0, bytes);
  return result;
}

function encodeFields(fields: Field[], values: object): Buffer {
  const record = values as Record<string, unknown>;
  return Buffer.concat(fields.map(field => encode(field.type, record[field.name])));
}
function encode(field: IdlType, value: unknown): Buffer {
  if (typeof field === 'object') {
    if ('array' in field) {
      const [element, length] = field.array;
      if (!Array.isArray(value) || value.length !== length) throw new Error('Invalid fixed array in funded instruction.');
      return Buffer.concat(value.map(item => encode(element, item)));
    }
    if ('vec' in field) {
      if (!Array.isArray(value)) throw new Error('Invalid list in funded instruction.');
      const element = field.vec;
      return Buffer.concat([integer(value.length, 4), ...value.map(item => encode(element, item))]);
    }
    if ('option' in field) return value == null ? integer(0, 1)
      : Buffer.concat([integer(1, 1), encode(field.option, value)]);
    const definition = typeNamed(field.defined.name);
    if (definition.kind === 'struct') return encodeFields(definition.fields, value as object);
    const variants = Object.keys(value as object);
    const index = definition.variants.findIndex(variant => variant.name === variants[0] && !variant.fields?.length);
    if (variants.length !== 1 || index < 0) throw new Error('Invalid funded enum value.');
    return integer(index, 1);
  }
  switch (field) {
    case 'u8': return integer(value as number, 1);
    case 'u16': return integer(value as number, 2);
    case 'u64': return integer(value as bigint, 8);
    case 'bool': return integer(value ? 1 : 0, 1);
    case 'pubkey': return (value as PublicKey).toBuffer();
    case 'string': {
      const bytes = Buffer.from(value as string, 'utf8');
      return Buffer.concat([integer(bytes.length, 4), bytes]);
    }
    default: throw new Error('Unsupported type in the generated funded IDL.');
  }
}

class Reader {
  readonly data: Buffer;
  offset: number;

  constructor(data: Buffer, offset = 0) { this.data = data; this.offset = offset; }

  read(length: number): Buffer {
    const start = this.offset;
    if (length < 0 || start + length > this.data.length) throw new Error('Truncated funded account or quote.');
    this.offset += length;
    return this.data.slice(start, this.offset);
  }

  tag(): number { return this.read(1)[0]; }

  value(field: IdlType): unknown {
    if (typeof field === 'object') {
      if ('array' in field) return Array.from({ length: field.array[1] }, () => this.value(field.array[0]));
      if ('vec' in field) {
        const length = this.read(4).readUInt32LE(0);
        if (length > this.data.length - this.offset) throw new Error('Invalid funded account list length.');
        return Array.from({ length }, () => this.value(field.vec));
      }
      if ('option' in field) {
        const tag = this.tag();
        if (tag > 1) throw new Error('Invalid funded account option.');
        return tag === 1 ? this.value(field.option) : null;
      }
      const definition = typeNamed(field.defined.name);
      if (definition.kind === 'struct') return Object.fromEntries(definition.fields.map(item => [item.name, this.value(item.type)]));
      const variant = definition.variants[this.tag()];
      if (!variant || variant.fields?.length) throw new Error('Invalid funded account enum.');
      return variant.name;
    }
    switch (field) {
      case 'u8': return this.tag();
      case 'u16': return this.read(2).readUInt16LE(0);
      case 'u64': {
        const bytes = this.read(8);
        return new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true);
      }
      case 'bool': {
        const tag = this.tag();
        if (tag > 1) throw new Error('Invalid funded account boolean.');
        return tag === 1;
      }
      case 'pubkey': return new PublicKey(this.read(32));
      case 'string': return new TextDecoder('utf-8', { fatal: true }).decode(this.read(this.read(4).readUInt32LE(0)));
      default: throw new Error('Unsupported type in the generated funded IDL.');
    }
  }
}

export function encodeInstruction(name: string, values: object): Buffer {
  const instruction = idl.instructions.find(item => item.name === name);
  if (!instruction) throw new Error('Missing instruction in the generated funded IDL.');
  return Buffer.concat([Buffer.from(instruction.discriminator), encodeFields(instruction.args, values)]);
}
export function decodeAccount<T>(name: string, data: Buffer): T {
  const tag = accountDiscriminator(name);
  if (!data.slice(0, tag.length).equals(tag)) throw new Error('Unexpected funded account discriminator.');
  return new Reader(data, tag.length).value({ defined: { name } }) as T;
}
export function encodeAccount(name: string, value: object): Buffer {
  return Buffer.concat([accountDiscriminator(name), encode({ defined: { name } }, value)]);
}
export function decodeQuote<T>(data: Buffer): T {
  const reader = new Reader(data);
  const value = reader.value({ defined: { name: 'FundedQuote' } }) as T;
  if (reader.offset !== data.length) throw new Error('Unexpected funded quote length.');
  return value;
}
