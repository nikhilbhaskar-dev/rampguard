// Available in Node and browsers, but not part of the ES2023 type library. Declaring just this
// avoids pulling in the DOM or Node types, which would also allow fetch, fs and so on.
declare const TextEncoder: new () => { encode(text: string): Uint8Array };

const encoder = new TextEncoder();

function rotateLeft(value: number, bits: number): number {
  return (value << bits) | (value >>> (32 - bits));
}

function mixBlock(block: number): number {
  return Math.imul(rotateLeft(Math.imul(block, 0xcc9e2d51), 15), 0x1b873593);
}

/**
 * MurmurHash3 (x86, 32-bit) of the text's UTF-8 bytes, as an unsigned 32-bit integer.
 * Spreads similar inputs evenly. It is not secure, so never use it for passwords or keys.
 *
 * Math.imul multiplies as 32-bit integers. Plain `*` would lose the low bits of large results.
 */
export function murmur3(text: string, seed = 0): number {
  const bytes = encoder.encode(text);
  const byteAt = (index: number): number => bytes[index] ?? 0;
  const tailStart = bytes.length - (bytes.length % 4);
  let hash = seed;

  // Mix in four bytes at a time.
  for (let i = 0; i < tailStart; i += 4) {
    const block =
      byteAt(i) | (byteAt(i + 1) << 8) | (byteAt(i + 2) << 16) | (byteAt(i + 3) << 24);
    hash = Math.imul(rotateLeft(hash ^ mixBlock(block), 13), 5) + 0xe6546b64;
  }

  // Mix in the last one to three bytes. Missing bytes read as 0, which changes nothing.
  const tail = byteAt(tailStart) | (byteAt(tailStart + 1) << 8) | (byteAt(tailStart + 2) << 16);
  hash ^= mixBlock(tail);

  // Final scramble, so a small input change affects every output bit.
  hash ^= bytes.length;
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}
