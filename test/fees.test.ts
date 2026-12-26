/**
 * Payment fee rules (src/v3/fees.ts).
 * Run: npx tsx --test test/fees.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BigNumber, utils } from 'ethers';
import { planFees, isHighFee, FeeError, FEE_RULES, FeeInputs } from '../src/v3/fees';

const g = (x: string) => utils.parseUnits(x, 'gwei');
const base = (network: string, over: Partial<FeeInputs> = {}): FeeInputs => ({
  network, isToken: false, gasEstimate: BigNumber.from(21_000),
  baseFee: g('1'), rpcTip: null, rpcGasPrice: g('1'), l1Fee: BigNumber.from(0), ...over,
});
const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { assert.ok(e instanceof FeeError, String(e)); return (e as FeeError).code; }
  assert.fail('expected a FeeError');
};

test('every network in the app has fee rules', () => {
  for (const n of ['ethereum', 'polygon', 'arbitrum', 'base', 'optimism', 'bnb']) assert.ok(FEE_RULES[n], n);
});

test('Ethereum: EIP-1559 with headroom, tip from the node within limits', () => {
  const p = planFees(base('ethereum', { baseFee: g('5'), rpcTip: g('0.5') }));
  assert.equal(p.mode, 'eip1559');
  assert.equal(p.maxPriorityFeePerGas!.toString(), g('0.5').toString());
  assert.equal(p.maxFeePerGas!.toString(), g('10.5').toString());   // 2 x 5 + 0.5
  assert.equal(p.likelyPricePerGas.toString(), g('5.5').toString());
  assert.equal(p.gasLimit.toNumber(), 25_200);                         // 21,000 + 20%
  assert.equal(p.likelyFee.toString(), g('5.5').mul(21_000).toString());
  assert.equal(p.maxFee.toString(), g('10.5').mul(25_200).toString());
  assert.equal(p.gasPrice, undefined);
});

test('Ethereum: a silly tip suggestion is capped at 2 gwei; no suggestion uses 0.05; a zero tip is raised to 0.01', () => {
  assert.equal(planFees(base('ethereum', { rpcTip: g('500') })).maxPriorityFeePerGas!.toString(), g('2').toString());
  assert.equal(planFees(base('ethereum', { rpcTip: null })).maxPriorityFeePerGas!.toString(), g('0.05').toString());
  assert.equal(planFees(base('ethereum', { rpcTip: BigNumber.from(0) })).maxPriorityFeePerGas!.toString(), g('0.01').toString());
});

test('Ethereum: the old fixed legacy price is gone (never a gasPrice-only payment while a base fee exists)', () => {
  const p = planFees(base('ethereum', { baseFee: g('3') }));
  assert.equal(p.mode, 'eip1559');
  assert.ok(p.maxFeePerGas!.gt(g('3')), 'max fee stays above the base fee, so the payment cannot get stuck');
});

test('Polygon: tip raised to the 30 gwei floor, abnormal tip spikes capped at 100', () => {
  assert.equal(planFees(base('polygon', { baseFee: g('40'), rpcTip: g('2.5') })).maxPriorityFeePerGas!.toString(), g('30').toString());
  assert.equal(planFees(base('polygon', { baseFee: g('151'), rpcTip: g('1300') })).maxPriorityFeePerGas!.toString(), g('100').toString());
});

test('Arbitrum: never a tip, big gas limits allowed', () => {
  const p = planFees(base('arbitrum', { baseFee: g('0.01'), rpcTip: g('1'), gasEstimate: BigNumber.from(900_000) }));
  assert.equal(p.maxPriorityFeePerGas!.toString(), '0');
  assert.equal(p.maxFeePerGas!.toString(), g('0.02').toString());
});

test('Base/Optimism: Ethereum data fee added to the likely and (with headroom) the worst-case fee', () => {
  const l1 = utils.parseEther('0.00001');
  const p = planFees(base('base', { baseFee: g('0.005'), rpcTip: g('0.001'), l1Fee: l1 }));
  assert.equal(p.l1Fee.toString(), l1.toString());
  assert.equal(p.l1FeeUnknown, false);
  assert.equal(p.likelyFee.toString(), g('0.006').mul(21_000).add(l1).toString());
  assert.equal(p.maxFee.toString(), g('0.011').mul(25_200).add(l1.mul(150).div(100)).toString());
  const unknown = planFees(base('optimism', { l1Fee: null }));
  assert.equal(unknown.l1FeeUnknown, true);
  assert.equal(planFees(base('arbitrum', { l1Fee: null })).l1FeeUnknown, false); // not an OP-stack network
});

test('BNB Chain: legacy price with 10% headroom', () => {
  const p = planFees(base('bnb', { baseFee: null, rpcGasPrice: g('1') }));
  assert.equal(p.mode, 'legacy');
  assert.equal(p.gasPrice!.toString(), g('1.1').toString());
  assert.equal(p.maxFeePerGas, undefined);
});

test('EIP-1559 network with no base fee falls back to the node price + 25%', () => {
  const p = planFees(base('base', { baseFee: null, rpcGasPrice: g('0.004') }));
  assert.equal(p.mode, 'legacy');
  assert.equal(p.gasPrice!.toString(), g('0.005').toString());
});

test('refuses when there is no fee information at all', () => {
  assert.equal(code(() => planFees(base('bnb', { baseFee: null, rpcGasPrice: null }))), 'NO_FEE_DATA');
});

test('refuses gas prices above the ceiling, but trims headroom when only the headroom is above it', () => {
  assert.equal(code(() => planFees(base('ethereum', { baseFee: g('150') }))), 'GAS_PRICE_TOO_HIGH');
  assert.equal(code(() => planFees(base('bnb', { baseFee: null, rpcGasPrice: g('50') }))), 'GAS_PRICE_TOO_HIGH');
  const trimmed = planFees(base('ethereum', { baseFee: g('70'), rpcTip: g('1') }));
  assert.equal(trimmed.maxFeePerGas!.toString(), g('100').toString());   // 2 x 70 + 1 = 141, trimmed to 100
  assert.ok(trimmed.maxFeePerGas!.gt(trimmed.likelyPricePerGas));
});

test('refuses an absurd gas limit from the node', () => {
  assert.equal(code(() => planFees(base('ethereum', { gasEstimate: BigNumber.from(5_000_000) }))), 'GAS_LIMIT_TOO_HIGH');
  assert.doesNotThrow(() => planFees(base('arbitrum', { baseFee: g('0.01'), gasEstimate: BigNumber.from(2_000_000) })));
});

test('refuses when the worst-case total fee is above the network limit', () => {
  // Ethereum: 250,000 gas at up to 100 gwei = 0.03 ETH > 0.01
  assert.equal(code(() => planFees(base('ethereum', { baseFee: g('60'), gasEstimate: BigNumber.from(250_000) }))), 'FEE_TOO_HIGH');
});

test('no gas estimate: a safe fallback for coins and tokens', () => {
  assert.equal(planFees(base('ethereum', { gasEstimate: null })).gasLimit.toNumber(), 25_200);
  assert.equal(planFees(base('ethereum', { gasEstimate: null, isToken: true })).gasLimit.toNumber(), 78_000);
});

test('worst case is never below the likely fee', () => {
  for (const n of Object.keys(FEE_RULES)) {
    const p = planFees(base(n, { baseFee: n === 'bnb' ? null : g('0.01'), rpcGasPrice: g('0.01'), gasEstimate: BigNumber.from(60_000) }));
    assert.ok(p.maxFee.gte(p.likelyFee), n);
  }
});

test('high-fee warning: fee 10%+ of a coin payment, of a token payment in dollars, or a price near the ceiling', () => {
  const p = planFees(base('ethereum', { baseFee: g('5') }));     // likely fee 0.0001155 ETH
  assert.equal(isHighFee(p, 'ethereum', { nativeAmountWei: utils.parseEther('0.0005') }), true);
  assert.equal(isHighFee(p, 'ethereum', { nativeAmountWei: utils.parseEther('0.01') }), false);
  assert.equal(isHighFee(p, 'ethereum', { amountUsd: 5, feeUsd: 0.6 }), true);
  assert.equal(isHighFee(p, 'ethereum', { amountUsd: 5, feeUsd: 0.2 }), false);
  assert.equal(isHighFee(p, 'ethereum', { amountUsd: 5, feeUsd: null }), false);
  const pricey = planFees(base('ethereum', { baseFee: g('60'), gasEstimate: BigNumber.from(21_000) }));
  assert.equal(isHighFee(pricey, 'ethereum', { nativeAmountWei: utils.parseEther('10') }), true);
});

// ---- the rules against real network conditions (December 2026) ----
// Sources: Etherscan (Ethereum base ~0.04-0.06 gwei, 2026 average ~1 gwei, busy blocks above 1),
// Arbitrum (minimum base fee 0.02 gwei; ~2 gwei median at peak demand), Base (minimum base fee
// 0.005 gwei; ~2.5 gwei at peak), Polygon (tip at least 25 gwei; base fee 30-100, spikes 500+),
// BNB Chain (minimum gas price 0.05 gwei).

const ethFee = (n: string, eth: string) => utils.parseEther(eth);
const usd = (wei: BigNumber, price: number) => parseFloat(utils.formatEther(wei)) * price;

test('real conditions, quiet day: every network accepts, fees are fractions of a cent to a cent', () => {
  const quiet: Record<string, Partial<FeeInputs>> = {
    ethereum: { baseFee: g('0.062'), rpcTip: BigNumber.from(0) },
    arbitrum: { baseFee: g('0.02') },
    base: { baseFee: g('0.005'), rpcTip: g('0.001'), l1Fee: ethFee('base', '0.0000002') },
    optimism: { baseFee: g('0.001'), rpcTip: g('0.001'), l1Fee: ethFee('op', '0.0000002') },
    polygon: { baseFee: g('40'), rpcTip: g('30') },
    bnb: { baseFee: null, rpcGasPrice: g('0.05') },
  };
  const coinUsd: Record<string, number> = { ethereum: 1500, arbitrum: 1500, base: 1500, optimism: 1500, polygon: 0.25, bnb: 600 };
  for (const [n, over] of Object.entries(quiet)) {
    for (const isToken of [false, true]) {
      const p = planFees(base(n, { ...over, isToken, gasEstimate: BigNumber.from(isToken ? 60_000 : 21_000) }));
      const likely = usd(p.likelyFee, coinUsd[n]);
      const worst = usd(p.maxFee, coinUsd[n]);
      assert.ok(likely < 0.02, `${n} ${isToken ? 'token' : 'coin'}: likely $${likely.toFixed(5)}`);
      assert.ok(worst < 0.05, `${n} ${isToken ? 'token' : 'coin'}: at most $${worst.toFixed(5)}`);
      assert.ok(p.maxFee.gte(p.likelyFee));
    }
  }
});

test('real conditions, never priced below what the network accepts (payments cannot get stuck)', () => {
  // Base: transactions with maxFeePerGas below the minimum base fee are never included
  assert.ok(planFees(base('base', { baseFee: g('0.005'), rpcTip: BigNumber.from(0) })).maxFeePerGas!.gte(g('0.005')));
  // Arbitrum minimum base fee
  assert.ok(planFees(base('arbitrum', { baseFee: g('0.02') })).maxFeePerGas!.gte(g('0.02')));
  // Polygon minimum tip of 25 gwei
  assert.ok(planFees(base('polygon', { baseFee: g('30'), rpcTip: g('1') })).maxPriorityFeePerGas!.gte(g('25')));
  // BNB Chain minimum gas price
  assert.ok(planFees(base('bnb', { baseFee: null, rpcGasPrice: g('0.05') })).gasPrice!.gte(g('0.05')));
});

test('real conditions, busy day: still accepted, warning shown only where the fee is large for the payment', () => {
  const busy: Record<string, Partial<FeeInputs>> = {
    ethereum: { baseFee: g('27'), rpcTip: g('1') },        // ~27 gwei median at a 2026 peak
    arbitrum: { baseFee: g('2.12') },
    base: { baseFee: g('2.49'), rpcTip: g('0.01'), l1Fee: ethFee('base', '0.000002') },
    polygon: { baseFee: g('500'), rpcTip: g('60') },
  };
  for (const [n, over] of Object.entries(busy)) {
    assert.doesNotThrow(() => planFees(base(n, { ...over, isToken: true, gasEstimate: BigNumber.from(60_000) })), n);
  }
  // A 0.01 ETH coin payment on busy Ethereum: fee ~0.0006 ETH = 6%, no warning; 0.003 ETH: warning
  const p = planFees(base('ethereum', { baseFee: g('27'), rpcTip: g('1') }));
  assert.equal(isHighFee(p, 'ethereum', { nativeAmountWei: utils.parseEther('0.01') }), false);
  assert.equal(isHighFee(p, 'ethereum', { nativeAmountWei: utils.parseEther('0.003') }), true);
});

test('overpaying is bounded: a dishonest node cannot push any network past its total-fee ceiling', () => {
  const evil: Record<string, Partial<FeeInputs>> = {
    ethereum: { baseFee: g('99'), rpcTip: g('10000'), gasEstimate: BigNumber.from(250_000) },
    polygon: { baseFee: g('2900'), rpcTip: g('100000'), gasEstimate: BigNumber.from(250_000) },
    arbitrum: { baseFee: g('9'), gasEstimate: BigNumber.from(3_000_000) },
    base: { baseFee: g('9'), rpcTip: g('100'), gasEstimate: BigNumber.from(250_000), l1Fee: utils.parseEther('1') },
    bnb: { baseFee: null, rpcGasPrice: g('9'), gasEstimate: BigNumber.from(250_000) },
  };
  for (const [n, over] of Object.entries(evil)) {
    try {
      const p = planFees(base(n, over));
      assert.ok(p.maxFee.lte(utils.parseEther(FEE_RULES[n].maxTotalFee)), `${n} accepted a fee above its ceiling`);
    } catch (e) {
      assert.ok(e instanceof FeeError, `${n}: ${e}`);
    }
  }
});
