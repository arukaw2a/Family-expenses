import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

export async function sourceHash(value: string) {
  return digestStringAsync(CryptoDigestAlgorithm.SHA256, value);
}
export async function importId(sourceKey: string, index: number) {
  const hash = await sourceHash('family-expenses/import/' + sourceKey + '/' + index);
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '8' + hash.slice(13, 16),
    '8' + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join('-');
}
