/**
 * Payment fees: the rules for every network, with ceilings.
 *
 * Pure functions: the app fetches the raw numbers (base fee, suggested tip, gas price, gas
 * estimate) from the network and planFees() turns them into fee settings for the transaction,
 * or refuses. No outside fee service (Etherscan) is used any more: the raw numbers come from
 * the same nodes the payment is sent to.
 *
 * Why ceilings: fee numbers come from outside. A broken, congested or dishonest node could
 * suggest an absurd tip, gas price or gas limit, and the customer would pay it to the network.
 * Every network therefore has limits on the price per unit of gas, on the gas limit, and on the
 * worst-case total fee. Above them the payment is refused with a clear reason.
 *
 * Why EIP-1559 with headroom (maxFee = 2 x base fee + tip): only base fee + tip is charged; the
 * headroom just keeps the payment valid if the base fee rises before it's included. A payment
 * priced below the base fee waits in the queue, and while it waits the app refuses further
 * payments from that card (double-spend guard), so a too-low price blocks the card.
 */
import { BigNumber, utils } from 'ethers';

export type FeeMode = 'eip1559' | 'legacy';

export interface FeeRule {
  mode: FeeMode;
  /** Tip limits in gwei (EIP-1559 networks). */
  minTipGwei: string;
  maxTipGwei: string;
  /** Tip used when the node doesn't suggest one. */
  defaultTipGwei: string;
  /** Arbitrum ignores tips: always 0. */
  noTip?: boolean;
  /** Ceiling on the price per unit of gas (maxFeePerGas or gasPrice), in gwei. */
  maxGasPriceGwei: string;
  /** Ceiling on the gas limit. Arbitrum counts its Ethereum data cost in gas, so it's higher. */
  maxGasLimit: number;
  /** Ceiling on the worst-case total fee, in the network's own coin. */
  maxTotalFee: string;
  /** OP-stack networks (Base, Optimism) charge an extra Ethereum data fee outside the gas limit. */
  l1DataFee?: boolean;
  /** Legacy networks: headroom on the node's gas price, in percent. */
  legacyHeadroomPct?: number;
}

export const FEE_RULES: Record<string, FeeRule> = {
  // Dec 2026: base fee often ~0.04-0.06 gwei, with busy spells above 1 gwei.
  ethereum: {
    mode: 'eip1559', minTipGwei: '0.01', maxTipGwei: '2', defaultTipGwei: '0.05',
    maxGasPriceGwei: '100', maxGasLimit: 300_000, maxTotalFee: '0.01',
  },
  // Polygon PoS needs a tip of at least 25 gwei (Polygon docs); 30 leaves a margin.
  // The upper limit stops paying for abnormal tip spikes (seen at ~1,300 gwei).
  polygon: {
    mode: 'eip1559', minTipGwei: '30', maxTipGwei: '100', defaultTipGwei: '30',
    maxGasPriceGwei: '3000', maxGasLimit: 300_000, maxTotalFee: '1',
  },
  // Minimum base fee 0.02 gwei since Jan 2026, adjustable between 0.01 and 0.10. Tips are ignored.
  arbitrum: {
    mode: 'eip1559', minTipGwei: '0', maxTipGwei: '0', defaultTipGwei: '0', noTip: true,
    maxGasPriceGwei: '10', maxGasLimit: 4_000_000, maxTotalFee: '0.002',
  },
  // Base: minimum base fee 0.005 gwei (2026). Base and Optimism also charge an Ethereum data
  // fee and (since Isthmus) an operator fee, both outside the gas limit: passed in as l1Fee.
  base: {
    mode: 'eip1559', minTipGwei: '0', maxTipGwei: '0.01', defaultTipGwei: '0.001',
    maxGasPriceGwei: '10', maxGasLimit: 300_000, maxTotalFee: '0.002', l1DataFee: true,
  },
  optimism: {
    mode: 'eip1559', minTipGwei: '0', maxTipGwei: '0.01', defaultTipGwei: '0.001',
    maxGasPriceGwei: '10', maxGasLimit: 300_000, maxTotalFee: '0.002', l1DataFee: true,
  },
  // BNB Chain: legacy pricing; validators' minimum gas price 0.05 gwei since Oct 2025.
  bnb: {
    mode: 'legacy', minTipGwei: '0', maxTipGwei: '0', defaultTipGwei: '0',
    maxGasPriceGwei: '10', maxGasLimit: 300_000, maxTotalFee: '0.005', legacyHeadroomPct: 10,
  },
};

/** Gas units used when the node can't estimate. */
export const FALLBACK_GAS = { native: 21_000, token: 65_000 };
/** Headroom on the gas estimate, in percent. */
export const GAS_LIMIT_HEADROOM_PCT = 20;
/** The OP-stack data fee can move before inclusion: worst case allows this much more, in percent. */
export const L1_FEE_HEADROOM_PCT = 50;

export type FeeErrorCode = 'NO_FEE_DATA' | 'GAS_PRICE_TOO_HIGH' | 'GAS_LIMIT_TOO_HIGH' | 'FEE_TOO_HIGH' | 'UNKNOWN_NETWORK';

export class FeeError extends Error {
  constructor(public code: FeeErrorCode, message: string, public detail: Record<string, string> = {}) {
    super(message);
    this.name = 'FeeError';
  }
}

export interface FeeInputs {
  network: string;
  isToken: boolean;
  /** The node's gas estimate (units), or null if it couldn't estimate. */
  gasEstimate: BigNumber | null;
  /** Latest block's base fee (EIP-1559 networks), or null. */
  baseFee: BigNumber | null;
  /** The node's suggested tip (eth_maxPriorityFeePerGas), or null. */
  rpcTip: BigNumber | null;
  /** The node's gas price (eth_gasPrice), or null. */
  rpcGasPrice: BigNumber | null;
  /** OP-stack extra fees for this transaction (Ethereum data fee + operator fee, wei), or null if unknown. */
  l1Fee?: BigNumber | null;
}

export interface FeePlan {
  mode: FeeMode;
  gasLimit: BigNumber;
  /** EIP-1559 fields */
  maxFeePerGas?: BigNumber;
  maxPriorityFeePerGas?: BigNumber;
  /** Legacy field */
  gasPrice?: BigNumber;
  /** The price per gas most likely to be charged (base fee + tip, or the legacy price). */
  likelyPricePerGas: BigNumber;
  /** Most likely total fee, in wei of the network's coin. */
  likelyFee: BigNumber;
  /** The most it can cost, in wei: used for balance checks and shown as "at most". */
  maxFee: BigNumber;
  /** The OP-stack data fee included above (0 if none or unknown). */
  l1Fee: BigNumber;
  /** True if an OP-stack data fee applies but couldn't be read. */
  l1FeeUnknown: boolean;
}

const gwei = (g: string) => utils.parseUnits(g, 'gwei');
const clamp = (v: BigNumber, lo: BigNumber, hi: BigNumber) => (v.lt(lo) ? lo : v.gt(hi) ? hi : v);
const pct = (v: BigNumber, p: number) => v.mul(100 + p).div(100);
const gweiText = (v: BigNumber) => {
  const s = utils.formatUnits(v, 'gwei');
  const n = parseFloat(s);
  return n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(1) : String(Number(n.toPrecision(2)));
};

export function feeRule(network: string): FeeRule {
  const r = FEE_RULES[network];
  if (!r) throw new FeeError('UNKNOWN_NETWORK', `No fee rules for network ${network}`, { network });
  return r;
}

/**
 * Turn the network's raw numbers into fee settings, or refuse.
 * Throws FeeError with a code the app shows in the user's language.
 */
export function planFees(inp: FeeInputs): FeePlan {
  const rule = feeRule(inp.network);
  const ceiling = gwei(rule.maxGasPriceGwei);

  // ---- gas limit
  const estimate = inp.gasEstimate && inp.gasEstimate.gt(0)
    ? inp.gasEstimate
    : BigNumber.from(inp.isToken ? FALLBACK_GAS.token : FALLBACK_GAS.native);
  let gasLimit = pct(estimate, GAS_LIMIT_HEADROOM_PCT);
  if (gasLimit.lt(21_000)) gasLimit = BigNumber.from(21_000);
  if (gasLimit.gt(rule.maxGasLimit)) {
    throw new FeeError('GAS_LIMIT_TOO_HIGH', `Gas limit ${gasLimit.toString()} is above ${rule.maxGasLimit}`,
      { gasLimit: gasLimit.toString(), max: String(rule.maxGasLimit) });
  }

  // ---- price per gas
  let plan: Omit<FeePlan, 'likelyFee' | 'maxFee' | 'l1Fee' | 'l1FeeUnknown' | 'gasLimit'>;
  const useLegacy = rule.mode === 'legacy' || !inp.baseFee || inp.baseFee.lte(0);
  if (!useLegacy) {
    const base = inp.baseFee!;
    const tip = rule.noTip
      ? BigNumber.from(0)
      : clamp(inp.rpcTip ?? gwei(rule.defaultTipGwei), gwei(rule.minTipGwei), gwei(rule.maxTipGwei));
    const likely = base.add(tip);
    if (likely.gt(ceiling)) {
      throw new FeeError('GAS_PRICE_TOO_HIGH', `Gas price ${gweiText(likely)} gwei is above ${rule.maxGasPriceGwei}`,
        { gwei: gweiText(likely), max: rule.maxGasPriceGwei });
    }
    // Headroom, but never above the ceiling (less headroom is still a valid payment)
    let maxFeePerGas = base.mul(2).add(tip);
    if (maxFeePerGas.gt(ceiling)) maxFeePerGas = ceiling;
    plan = { mode: 'eip1559', maxFeePerGas, maxPriorityFeePerGas: tip, likelyPricePerGas: likely };
  } else {
    if (!inp.rpcGasPrice || inp.rpcGasPrice.lte(0)) {
      throw new FeeError('NO_FEE_DATA', 'The network gave no fee information');
    }
    // EIP-1559 network with no base fee (unexpected): same 25% headroom as before
    const head = rule.mode === 'legacy' ? (rule.legacyHeadroomPct ?? 10) : 25;
    const gasPrice = pct(inp.rpcGasPrice, head);
    if (gasPrice.gt(ceiling)) {
      throw new FeeError('GAS_PRICE_TOO_HIGH', `Gas price ${gweiText(gasPrice)} gwei is above ${rule.maxGasPriceGwei}`,
        { gwei: gweiText(gasPrice), max: rule.maxGasPriceGwei });
    }
    plan = { mode: 'legacy', gasPrice, likelyPricePerGas: gasPrice };
  }

  // ---- totals
  const l1Fee = rule.l1DataFee && inp.l1Fee && inp.l1Fee.gt(0) ? inp.l1Fee : BigNumber.from(0);
  const l1FeeUnknown = !!rule.l1DataFee && !(inp.l1Fee && inp.l1Fee.gte(0));
  const perGasMax = plan.mode === 'eip1559' ? plan.maxFeePerGas! : plan.gasPrice!;
  const likelyFee = estimate.mul(plan.likelyPricePerGas).add(l1Fee);
  const maxFee = gasLimit.mul(perGasMax).add(pct(l1Fee, L1_FEE_HEADROOM_PCT));
  if (maxFee.gt(utils.parseEther(rule.maxTotalFee))) {
    throw new FeeError('FEE_TOO_HIGH', `Fee up to ${utils.formatEther(maxFee)} is above ${rule.maxTotalFee}`,
      { fee: utils.formatEther(maxFee), max: rule.maxTotalFee });
  }
  return { ...plan, gasLimit, likelyFee, maxFee, l1Fee, l1FeeUnknown };
}

/**
 * Should the confirm screen warn that the fee is high?
 * - the likely fee is 10% or more of what's being paid (compared in coin for coin payments,
 *   in dollars for token payments when both prices are known), or
 * - the price per gas is at half the network's ceiling or more.
 */
export function isHighFee(
  plan: FeePlan,
  network: string,
  payment: { nativeAmountWei?: BigNumber; amountUsd?: number | null; feeUsd?: number | null },
): boolean {
  const rule = feeRule(network);
  if (plan.likelyPricePerGas.mul(2).gte(gwei(rule.maxGasPriceGwei))) return true;
  if (payment.nativeAmountWei && payment.nativeAmountWei.gt(0)) {
    return plan.likelyFee.mul(10).gte(payment.nativeAmountWei);
  }
  if (payment.amountUsd && payment.feeUsd != null && payment.amountUsd > 0) {
    return payment.feeUsd * 10 >= payment.amountUsd;
  }
  return false;
}
