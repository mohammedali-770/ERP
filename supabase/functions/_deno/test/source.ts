/**
 * A sign-in source for a test: a fresh 64-hex value each call, as the edge's keyed hash of an
 * address would be (0171). Fresh, so no suite's wrong PINs count against another's sign-ins.
 */
export function testSource(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
}
