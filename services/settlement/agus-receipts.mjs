import {
  AccountRole, address, appendTransactionMessageInstructions, createTransactionMessage, getAddressEncoder,
  getBase64EncodedWireTransaction, getProgramDerivedAddress, getSignatureFromTransaction, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners,
} from '@solana/kit';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import idl from '../../programs/agus-receipts/idl.json' with { type: 'json' };
import { assertAmount, sendRpc } from './chain.mjs';

export async function receiptRpc(request) {
  for (let attempt = 0; ; attempt++) {
    try { return await sendRpc(request); }
    catch (error) {
      if (error.context?.statusCode !== 429 || attempt >= 5) throw error;
      await delay((attempt + 1) * 2_000);
    }
  }
}

export const PROGRAM_ID = address(idl.address);
const system = address('11111111111111111111111111111111');
const addressBytes = key => getAddressEncoder().encode(address(key));
const instructionTag = name => Buffer.from(idl.instructions.find(entry => entry.name === name).discriminator);
const accountTag = name => Buffer.from(idl.accounts.find(entry => entry.name === name).discriminator);
const writable = key => ({ address: key, role: AccountRole.WRITABLE });
const signerAccount = (signer, write) => ({ address: signer.address, signer,
  role: write ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER });
const readOnly = key => ({ address: key, role: AccountRole.READONLY });

function uuidDigest(scope, value) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) {
    throw new Error('Invalid AGUS campaign or assignment identity');
  }
  return createHash('sha256').update(`agus:${scope}:v1:${value}`).digest();
}

function digestBytes(hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/.test(hex)) throw new Error('Invalid SHA-256 commitment');
  return Buffer.from(hex, 'hex');
}

function atomsBytes(value) {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(assertAmount(value));
  return bytes;
}

const pda = async (...seeds) => (await getProgramDerivedAddress({ programAddress: PROGRAM_ID, seeds }))[0];

export async function initializeCampaignInstruction(commitment, authority, verifier) {
  const id = uuidDigest('campaign', commitment.campaignId);
  const data = Buffer.concat([
    id, digestBytes(commitment.requirementsDigest),
    createHash('sha256').update(commitment.fundingSignature).digest(),
    addressBytes(commitment.mint), atomsBytes(commitment.budgetAtoms), atomsBytes(commitment.maxRewardAtoms),
  ]);
  const campaign = await pda('campaign', addressBytes(authority.address), id);
  return {
    campaign,
    expected: Buffer.concat([accountTag('Campaign'), addressBytes(authority.address), addressBytes(verifier.address), data]),
    instruction: {
      programAddress: PROGRAM_ID,
      accounts: [signerAccount(authority, true), signerAccount(verifier, false), writable(campaign), readOnly(system)],
      data: Buffer.concat([instructionTag('initialize_campaign'), data]),
    },
  };
}

export async function registerReceiptInstruction(campaign, commitment, verifier, expectedVerifier = verifier.address) {
  const id = uuidDigest('assignment', commitment.assignmentId);
  const evidenceDigest = digestBytes(commitment.evidenceDigest);
  const data = Buffer.concat([id, digestBytes(commitment.apkDigest), evidenceDigest, addressBytes(commitment.payoutWallet),
    atomsBytes(commitment.rewardAtoms)]);
  const receipt = await pda('receipt', addressBytes(campaign), id);
  const evidence = await pda('evidence', addressBytes(campaign), evidenceDigest);
  return {
    receipt,
    expected: Buffer.concat([accountTag('ExecutionReceipt'), addressBytes(campaign), addressBytes(expectedVerifier), data, Buffer.of(0)]),
    instruction: {
      programAddress: PROGRAM_ID,
      accounts: [signerAccount(verifier, true), writable(campaign), writable(receipt), writable(evidence), readOnly(system)],
      data: Buffer.concat([instructionTag('register_receipt'), data]),
    },
  };
}

export function closeCampaignInstruction(campaign, authority) {
  return {
    programAddress: PROGRAM_ID, accounts: [signerAccount(authority, false), writable(campaign)],
    data: instructionTag('close_campaign'),
  };
}

export async function readCommitment(rpc, account, expected, extra = 0) {
  const { value } = await receiptRpc(rpc.getAccountInfo(account, { commitment: 'finalized', encoding: 'base64' }));
  if (!value) return false;
  const bytes = Buffer.from(value.data[0], 'base64');
  if (value.owner !== PROGRAM_ID || bytes.length !== expected.length + extra
    || !bytes.subarray(0, expected.length).equals(expected)) throw new Error(`Conflicting program state at ${account}`);
  return true;
}

export async function signInstruction(rpc, payer, instruction) {
  const { value: lifetime } = await receiptRpc(rpc.getLatestBlockhash({ commitment: 'confirmed' }));
  let message = createTransactionMessage({ version: 'legacy' });
  message = setTransactionMessageFeePayerSigner(payer, message);
  message = setTransactionMessageLifetimeUsingBlockhash(lifetime, message);
  const transaction = await signTransactionMessageWithSigners(appendTransactionMessageInstructions([instruction], message));
  return { wire: getBase64EncodedWireTransaction(transaction), signature: getSignatureFromTransaction(transaction), lifetime };
}

export async function sendInstruction(rpc, payer, instruction) {
  const { wire, signature, lifetime } = await signInstruction(rpc, payer, instruction);
  const { value: simulation } = await receiptRpc(rpc.simulateTransaction(wire, {
    encoding: 'base64', commitment: 'confirmed', sigVerify: true,
  }));
  if (simulation.err) throw new Error(`Simulation rejected the instruction: ${JSON.stringify(simulation.err)}`);
  const submitted = await receiptRpc(rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: 'confirmed' }));
  if (submitted !== signature) throw new Error('The RPC returned a different signature');
  for (let attempt = 0; attempt < 45; attempt++) {
    const { value: [status] } = await receiptRpc(rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }));
    if (status?.confirmationStatus === 'finalized') {
      if (status.err) throw new Error(`Failed transaction ${signature}`);
      return signature;
    }
    if (!status && await receiptRpc(rpc.getBlockHeight({ commitment: 'confirmed' })) > lifetime.lastValidBlockHeight) break;
    await delay(1_000);
  }
  throw new Error(`Confirmation is unknown for ${signature}. Inspect finality before retrying.`);
}
