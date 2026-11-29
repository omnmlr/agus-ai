import {
  address, compileTransaction, createNoopSigner, createSolanaRpc, getBase58Decoder,
  getBase64EncodedWireTransaction, getPublicKeyFromAddress, getTransactionDecoder, verifySignature,
} from '@solana/kit';
import {
  assertFinalizedTransfer, assertSignature, associatedTokenAccount, connectDevnet, createCampaignFundingTransaction, createSettlementChain,
  sendRpc,
  DEVNET, readKeypair,
} from './chain.mjs';
import { SettlementError } from './errors.mjs';

export async function campaignChainFromEnv(env, { persistent, pilot }) {
  const cluster = env.AGUS_CAMPAIGN_SETTLEMENT_CLUSTER;
  if (!cluster) return null;
  if (!persistent || !pilot) throw new Error('Campaign settlement requires the isolated product pilot and durable Postgres');
  const payer = await readKeypair(env.AGUS_CAMPAIGN_SETTLEMENT_KEYPAIR_FILE);
  let network, connection;
  if (cluster === 'localnet' && env.NODE_ENV !== 'production') {
    const url = new URL(env.AGUS_CAMPAIGN_SETTLEMENT_RPC_URL);
    if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password
      || url.pathname !== '/' || url.search || url.hash) throw new Error('Campaign Localnet RPC must be loopback');
    const genesis = address(env.AGUS_CAMPAIGN_SETTLEMENT_GENESIS);
    const mint = address(env.AGUS_CAMPAIGN_SETTLEMENT_MINT);
    if (genesis === DEVNET.genesis || genesis === '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d'
      || genesis === '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpGReTQPL') throw new Error('Use a disposable Localnet genesis');
    network = { cluster, genesis, mint, asset: 'TEST-SPL', decimals: 6 };
    connection = createSolanaRpc(url.href);
  } else if (cluster === 'devnet' && env.AGUS_ENABLE_CAMPAIGN_DEVNET === '1') {
    const { rpc: _rpc, ...devnet } = DEVNET;
    network = devnet;
    connection = connectDevnet(env.AGUS_CAMPAIGN_SETTLEMENT_RPC_URL);
  } else throw new Error('Campaign settlement cluster is disabled');

  const chain = createSettlementChain({ connection, payer, network });
  return {
    ...chain, network, depositWallet: payer.address,
    tokenAccount: wallet => associatedTokenAccount(wallet, network),
    fundingTransaction: cluster === 'devnet' ? async quote => {
      await chain.quoteWindow();
      const { value: lifetime } = await sendRpc(connection.getLatestBlockhash({ commitment: 'finalized' }));
      const transaction = compileTransaction(await createCampaignFundingTransaction(quote, lifetime, createNoopSigner(quote.funder)));
      return { unsignedTransaction: getBase64EncodedWireTransaction(transaction),
        lastValidBlockHeight: Number(lifetime.lastValidBlockHeight) };
    } : null,
    async fundingBlockHeight() {
      return Number(await sendRpc(connection.getBlockHeight({ commitment: 'finalized' })));
    },
    validateSignedFunding,
    verifyFunding(signature, quote) { return inspectFunding(this, signature, quote); },
    inspect: async (signature, expected, height) => {
      assertSignature(signature);
      const result = await chain.observe(signature, height);
      if (result.state !== 'finalized') return { state: result.state };
      return { state: 'finalized', receipt: await assertFinalizedTransfer(result.transaction, signature, expected, network) };
    },
  };
}

export async function inspectFunding(chain, signature, quote) {
  const funding = await chain.inspect(signature, {
    payer: quote.funder, recipient: quote.deposit, amountAtoms: quote.amountAtoms, memo: quote.memo,
    afterSlot: quote.afterSlot,
    timeWindow: { from: Math.floor(quote.createdAt / 1000), until: Math.floor(quote.expiresAt / 1000) },
  });
  if (funding.state !== 'finalized') {
    throw new SettlementError('FUNDING_UNCONFIRMED', 'The authorized funding transfer has no successful finalized proof.');
  }
  return funding.receipt;
}

export async function validateSignedFunding(unsigned, signed, funder) {
  try {
    if (typeof signed !== 'string' || signed.length > 1644) throw new Error('Invalid transaction size');
    const bytes = Buffer.from(signed, 'base64');
    if (bytes.toString('base64') !== signed) throw new Error('Invalid transaction encoding');
    const decoder = getTransactionDecoder();
    const transaction = decoder.decode(bytes);
    const expected = decoder.decode(Buffer.from(unsigned, 'base64'));
    const signature = transaction.signatures[funder];
    if (Object.keys(transaction.signatures).length !== 1 || !signature
      || !Buffer.from(transaction.messageBytes).equals(expected.messageBytes)
      || getBase64EncodedWireTransaction(transaction) !== signed
      || !await verifySignature(await getPublicKeyFromAddress(funder), signature, transaction.messageBytes)) {
      throw new Error('Wallet did not authorize the original transaction');
    }
    return getBase58Decoder().decode(signature);
  } catch {
    throw new SettlementError('BAD_FUNDING_TRANSACTION', 'Sign the exact AGUS funding transaction with the quoted wallet.', 400);
  }
}
