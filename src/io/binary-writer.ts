export class BinaryWriter {
  private buffer: ArrayBuffer;
  private view: DataView;
  size = 0;

  constructor(capacity = 1024) {
    this.buffer = new ArrayBuffer(capacity);
    this.view = new DataView(this.buffer);
  }

  reserve(length: number): number {
    const start = this.size;
    const end = start + length;
    if (end > this.buffer.byteLength) {
      const buffer = new ArrayBuffer(Math.max(end, this.buffer.byteLength * 2));
      new Uint8Array(buffer).set(new Uint8Array(this.buffer, 0, start));
      this.buffer = buffer;
      this.view = new DataView(buffer);
    }
    this.size = end;
    return start;
  }

  bytes(value: Uint8Array) {
    const start = this.reserve(value.length);
    new Uint8Array(this.buffer, start, value.length).set(value);
  }

  u8(value: number) { const start = this.reserve(1); this.view.setUint8(start, value); }
  u32(value: number) { this.setU32(this.reserve(4), value); }
  i32(value: number) { const start = this.reserve(4); this.view.setInt32(start, value, true); }
  i64(value: bigint) { const start = this.reserve(8); this.view.setBigInt64(start, value, true); }
  f32(value: number) { const start = this.reserve(4); this.view.setFloat32(start, value, true); }
  f64(value: number) { const start = this.reserve(8); this.view.setFloat64(start, value, true); }
  setU32(offset: number, value: number) { this.view.setUint32(offset, value, true); }
  finish(): ArrayBuffer { return this.buffer.slice(0, this.size); }
}
