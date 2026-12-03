const signature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc;
});

function chunk(name: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12), view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  bytes.set(new TextEncoder().encode(name), 4);
  bytes.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < bytes.length - 4; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  view.setUint32(bytes.length - 4, crc ^ 0xffffffff);
  return bytes;
}

export async function encodeDataPng(pixels: Uint8Array, size: number) {
  const stride = 4 * size;
  if (!Number.isInteger(size) || size < 1 || pixels.length !== stride * size) throw new Error('Invalid square PNG buffer.');
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, size);
  view.setUint32(4, size);
  header[8] = 8;
  header[9] = 6;
  let remaining = size;
  const rows = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (!remaining) { controller.close(); return; }
      const count = Math.min(32, remaining), tile = new Uint8Array(count * (stride + 1));
      // Independent data channels must survive even when the alpha byte is zero.
      for (let row = 0; row < count; row++) {
        remaining--;
        tile.set(pixels.subarray(remaining * stride, (remaining + 1) * stride), row * (stride + 1) + 1);
      }
      controller.enqueue(tile);
    },
  });
  const compressed = new Uint8Array(await new Response(rows.pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  return new Blob([signature, chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', new Uint8Array())], { type: 'image/png' });
}
