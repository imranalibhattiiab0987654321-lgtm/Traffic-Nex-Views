import { describe, expect, it } from 'vitest';
import { checkRiskReferrer, isBlockedAdNetworkUrl } from '../lib/policy.ts';
import { pickWeightedDestination } from '../modules/campaigns/routes.ts';

describe('Policy & Weighted Rotator', () => {
  it('blocks listed ad-network redirect domains', () => {
    expect(isBlockedAdNetworkUrl('https://sub.adsterra.com/go').blocked).toBe(true);
    expect(isBlockedAdNetworkUrl('https://trafficnex.app/pricing').blocked).toBe(false);
  });

  it('flags high-risk traffic exchange referrers', () => {
    expect(checkRiskReferrer('https://9hits.com/view').isRisk).toBe(true);
    expect(checkRiskReferrer('https://google.com/search').isRisk).toBe(false);
  });

  it('distributes 10,000 deterministic visitor hashes accurately by weight', () => {
    const dests = [
      { label: 'A', url: 'https://example.com/a', weight: 70 },
      { label: 'B', url: 'https://example.com/b', weight: 30 },
    ];
    let countA = 0;
    for (let i = 0; i < 10_000; i++) {
      const chosen = pickWeightedDestination(dests, `visitor-${i}`);
      if (chosen.label === 'A') countA += 1;
    }
    expect(countA).toBeGreaterThan(6800);
    expect(countA).toBeLessThan(7200);
  });
});
