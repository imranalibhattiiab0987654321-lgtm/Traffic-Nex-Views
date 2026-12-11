import { isbot } from 'isbot';
import { checkRiskReferrer, isHostingAsn } from './policy.ts';

export type TrafficQuality = 'valid' | 'suspicious' | 'bot';

export interface ClassifyInput {
  userAgent: string;
  webdriver?: boolean;
  asn?: number;
  referrer?: string;
  burstCount?: number;
  country?: string;
  timezone?: string;
  hasEngagementHeartbeat?: boolean;
}

export interface ClassifyResult {
  quality: TrafficQuality;
  reasons: string[];
}

export function classifyVisit(input: ClassifyInput): ClassifyResult {
  const reasons: string[] = [];

  if (!input.userAgent || isbot(input.userAgent)) {
    reasons.push('bot_user_agent');
  }
  if (input.webdriver) {
    reasons.push('webdriver_automation');
  }
  const asnCheck = isHostingAsn(input.asn);
  if (asnCheck.hosting) {
    reasons.push(`hosting_asn:${asnCheck.org}`);
  }
  const risk = checkRiskReferrer(input.referrer);
  if (risk.isRisk) {
    reasons.push(`risk_referrer:${risk.domain}`);
  }
  if ((input.burstCount ?? 0) > 25) {
    reasons.push('visitor_burst_rate');
  }
  if (input.country === 'US' && input.timezone && !input.timezone.startsWith('America/')) {
    reasons.push('tz_country_soft_mismatch');
  }
  if (input.hasEngagementHeartbeat === false) {
    reasons.push('missing_engagement_heartbeat');
  }

  if (reasons.includes('bot_user_agent') || reasons.includes('webdriver_automation')) {
    return { quality: 'bot', reasons };
  }
  if (reasons.length > 0) {
    return { quality: 'suspicious', reasons };
  }
  return { quality: 'valid', reasons: [] };
}
