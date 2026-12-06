/* A deliberately conservative display-only risk guardrail. It cannot place a wager. */
(function (root) {
  'use strict';
  function clamp(value, low, high) { return Math.min(high, Math.max(low, value)); }
  function evaluateProtocol(input) {
    const target = Math.max(1.01, Number(input.target) || 2);
    const lowerBound = clamp(Number(input.modelProbability) || 0, 0, 1);
    const baseline = clamp(Number(input.baselineProbability) || 0, 0, 1);
    const reliability = clamp(Number(input.reliability) / 100 || 0, 0, 1);
    const bankroll = Math.max(0, Number(input.bankroll) || 0);
    const cap = clamp((Number(input.maxStake) || .1) / 100, .001, .1);
    const adjustedProbability = baseline + reliability * (lowerBound - baseline);
    const expectedValue = adjustedProbability * target - 1;
    const kelly = expectedValue > 0 ? expectedValue / (target - 1) : 0;
    const fraction = Math.min(cap, Math.max(0, kelly * .25));
    let action = 'NO STAKE', reason = 'The reliability-adjusted lower-bound estimate does not show positive expected value.';
    if (expectedValue > 0 && input.confidence >= 65 && input.backtestImprovement > 0) { action = 'CONTROLLED RESEARCH TEST'; reason = 'The lower bound, evidence score, and forward-only comparison passed conservative display checks.'; }
    else if (expectedValue > 0) { action = 'WATCH ONLY'; reason = 'The lower-bound estimate is positive, but evidence or validation is inadequate.'; }
    return { action, reason, adjustedProbability, expectedValue, kelly, fraction, stake: bankroll * fraction };
  }
  root.AviatorProtocol = { evaluateProtocol };
}(typeof window !== 'undefined' ? window : globalThis));
