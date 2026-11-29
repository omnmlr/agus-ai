import { createMemoryAdapter, PollarClient } from '@pollar/core';
import { solanaWalletStandardAdapters } from '@pollar/solana-wallet-standard-adapter';

const devnet = 'solana:devnet';
const failure = new Set(['error', 'wallet_not_installed', 'cancelled']);

export { solanaWalletStandardAdapters };

function pollarLogin(client, provider) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer);
      unsubscribe();
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('Pollar wallet authorization timed out.')), 60_000);
    const unsubscribe = client.onAuthStateChange(state => {
      if (state.step === 'authenticated') queueMicrotask(() => finish());
      if (failure.has(state.step)) queueMicrotask(() => finish(new Error('Pollar could not authorize this wallet.')));
    });
    client.login({ provider });
  });
}

export async function authorizeFundingWallet(adapter, funder, pollarKey) {
  const assertFunder = address => {
    if (address !== funder) throw new Error('Select the wallet verified on this AGUS funding quote.');
  };
  if (!pollarKey) {
    assertFunder((await adapter.connect()).address);
    return {
      sign: async encoded => btoa(String.fromCharCode(...await adapter.signSolanaTransaction(
        Uint8Array.from(atob(encoded), character => character.charCodeAt(0)), devnet))),
      close: () => {},
    };
  }
  if (!/^pub_testnet_[A-Za-z0-9_-]+$/.test(pollarKey)) throw new Error('A Pollar testnet app is required.');
  const client = new PollarClient({ apiKey: pollarKey, stellarNetwork: 'testnet',
    walletAdapters: [adapter], storage: createMemoryAdapter(), logLevel: 'silent' });
  try {
    await client.ready();
    await pollarLogin(client, adapter.type);
    assertFunder(await adapter.getPublicKey());
    if (client.getNetwork() !== 'testnet' || !client.getWallets().some(wallet =>
      wallet.chain === 'SOLANA' && wallet.address === funder && wallet.custody === 'external')) {
      throw new Error('Pollar must authorize the quoted external Solana Devnet wallet.');
    }
    return { sign: encoded => client.signSolanaTransaction(encoded), close: () => client.destroy() };
  } catch (error) {
    client.destroy();
    throw error;
  }
}
