import { InvalidMessageError } from './errors.js';

/** A minimal protobuf codec for the handful of messages this package reads and writes. */
export class ProtoWriter {
  private readonly bytes: number[] = [];

  private varint(value: bigint | number): void {
    let v = BigInt(value);
    if (v < 0n) v = BigInt.asUintN(64, v);
    while (v >= 0x80n) {
      this.bytes.push(Number(v & 0x7fn) | 0x80);
      v >>= 7n;
    }
    this.bytes.push(Number(v));
  }

  private tag(field: number, wireType: number): void {
    this.varint((field << 3) | wireType);
  }

  uint(field: number, value: number | undefined): this {
    if (value === undefined) return this;
    this.tag(field, 0);
    this.varint(value);
    return this;
  }

  bool(field: number, value: boolean | undefined): this {
    return value === undefined ? this : this.uint(field, value ? 1 : 0);
  }

  bytesField(field: number, value: Uint8Array | undefined): this {
    if (value === undefined) return this;
    this.tag(field, 2);
    this.varint(value.length);
    for (const b of value) this.bytes.push(b);
    return this;
  }

  string(field: number, value: string | undefined): this {
    return value === undefined ? this : this.bytesField(field, new TextEncoder().encode(value));
  }

  fixed64(field: number, value: number | undefined): this {
    if (value === undefined) return this;
    this.tag(field, 1);
    let v = BigInt.asUintN(64, BigInt(value));
    for (let i = 0; i < 8; i++) {
      this.bytes.push(Number(v & 0xffn));
      v >>= 8n;
    }
    return this;
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

type FieldValue = bigint | Uint8Array;

/** Decoded fields by number, in wire order. Unknown fields are kept and ignored. */
export class ProtoFields {
  private readonly fields = new Map<number, FieldValue[]>();

  constructor(buffer: Uint8Array) {
    let offset = 0;
    const readVarint = (): bigint => {
      let result = 0n;
      for (let shift = 0n; ; shift += 7n) {
        if (offset >= buffer.length || shift > 63n) throw new InvalidMessageError('truncated varint');
        const b = buffer[offset++]!;
        result |= BigInt(b & 0x7f) << shift;
        if ((b & 0x80) === 0) return result;
      }
    };
    const take = (length: number): Uint8Array => {
      if (length < 0 || offset + length > buffer.length) throw new InvalidMessageError('truncated field');
      const out = buffer.slice(offset, offset + length);
      offset += length;
      return out;
    };
    while (offset < buffer.length) {
      const key = readVarint();
      const field = Number(key >> 3n);
      const wireType = Number(key & 7n);
      if (field === 0) throw new InvalidMessageError('field number 0');
      let value: FieldValue;
      if (wireType === 0) value = readVarint();
      else if (wireType === 1) value = take(8).reduceRight((acc, b) => (acc << 8n) | BigInt(b), 0n);
      else if (wireType === 2) value = take(Number(readVarint()));
      else if (wireType === 5) value = take(4).reduceRight((acc, b) => (acc << 8n) | BigInt(b), 0n);
      else throw new InvalidMessageError('unsupported wire type ' + wireType);
      const list = this.fields.get(field);
      if (list) list.push(value);
      else this.fields.set(field, [value]);
    }
  }

  has(field: number): boolean {
    return this.fields.has(field);
  }

  private last(field: number): FieldValue | undefined {
    const list = this.fields.get(field);
    return list?.[list.length - 1];
  }

  private scalar(field: number): bigint | undefined {
    const value = this.last(field);
    if (value === undefined) return undefined;
    if (typeof value !== 'bigint') throw new InvalidMessageError('field ' + field + ' is not a number');
    return value;
  }

  uint32(field: number): number | undefined {
    const v = this.scalar(field);
    return v === undefined ? undefined : Number(BigInt.asUintN(32, v));
  }

  int32(field: number): number | undefined {
    const v = this.scalar(field);
    return v === undefined ? undefined : Number(BigInt.asIntN(32, v));
  }

  uint64(field: number): number | undefined {
    const v = this.scalar(field);
    return v === undefined ? undefined : Number(BigInt.asUintN(64, v));
  }

  bool(field: number): boolean | undefined {
    const v = this.scalar(field);
    return v === undefined ? undefined : v !== 0n;
  }

  bytes(field: number): Uint8Array | undefined {
    const value = this.last(field);
    if (value === undefined) return undefined;
    if (!(value instanceof Uint8Array)) throw new InvalidMessageError('field ' + field + ' is not bytes');
    return value;
  }

  string(field: number): string | undefined {
    const value = this.bytes(field);
    return value === undefined ? undefined : new TextDecoder().decode(value);
  }

  repeatedBytes(field: number): Uint8Array[] {
    return (this.fields.get(field) ?? []).map((value) => {
      if (!(value instanceof Uint8Array)) throw new InvalidMessageError('field ' + field + ' is not bytes');
      return value;
    });
  }
}
