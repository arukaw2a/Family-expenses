import 'fast-text-encoding';
import { fromByteArray } from 'base64-js';
import { CryptoDigestAlgorithm, digest, getRandomValues } from 'expo-crypto';

// Supabase uses SHA-256 and secure random bytes for PKCE. Hermes may lack Web Crypto.
if (!globalThis.crypto?.getRandomValues) {
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true, value: Object.assign(globalThis.crypto ?? {}, { getRandomValues }),
  });
}
if (!globalThis.crypto.subtle?.digest) {
  Object.defineProperty(globalThis.crypto, 'subtle', {
    configurable: true,
    value: {
      digest(algorithm: string, bytes: Uint8Array<ArrayBuffer>) {
        if (algorithm !== 'SHA-256') throw new Error('Unsupported digest');
        return digest(CryptoDigestAlgorithm.SHA256, bytes);
      },
    },
  });
}

if (typeof globalThis.btoa !== 'function') {
  globalThis.btoa = (binary) => fromByteArray(Uint8Array.from(binary, (character) => {
    const byte = character.charCodeAt(0);
    if (byte > 255) throw new TypeError('Expected a binary string');
    return byte;
  }));
}
