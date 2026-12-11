import fs from 'node:fs';
import path from 'node:path';

interface AdNetworkPolicyFile {
  blockedAdNetworkDomains: string[];
}

interface HostingAsnFile {
  hostingAsns: Array<{ asn: number; org: string; category: string }>;
}

interface RiskSourcesFile {
  riskSources: Array<{ domain: string; severity: 'high' | 'medium' | 'low'; reason: string }>;
}

const dataDir = path.resolve(process.cwd(), 'server', 'data');

const adNetworkData = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'ad-network-domains.json'), 'utf8'),
) as AdNetworkPolicyFile;

const hostingAsnData = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'hosting-asns.json'), 'utf8'),
) as HostingAsnFile;

const riskSourceData = JSON.parse(
  fs.readFileSync(path.join(dataDir, 'risk-sources.json'), 'utf8'),
) as RiskSourcesFile;

export const BLOCKED_AD_NETWORK_DOMAINS = adNetworkData.blockedAdNetworkDomains;
export const HOSTING_ASN_MAP = new Map(hostingAsnData.hostingAsns.map((a) => [a.asn, a]));
export const DEFAULT_RISK_SOURCES = riskSourceData.riskSources;

export function isBlockedAdNetworkUrl(rawUrl: string): { blocked: boolean; matchedDomain?: string } {
  let hostname = '';
  try {
    hostname = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return { blocked: true, matchedDomain: 'invalid-url' };
  }
  for (const domain of BLOCKED_AD_NETWORK_DOMAINS) {
    if (hostname === domain || hostname.endsWith(`.${domain}`)) {
      return { blocked: true, matchedDomain: domain };
    }
  }
  return { blocked: false };
}

export function checkRiskReferrer(referrer: string | undefined): {
  isRisk: boolean;
  severity?: 'high' | 'medium' | 'low';
  domain?: string;
  reason?: string;
} {
  if (!referrer) return { isRisk: false };
  try {
    const host = new URL(referrer).hostname.toLowerCase();
    for (const item of DEFAULT_RISK_SOURCES) {
      if (host === item.domain || host.endsWith(`.${item.domain}`)) {
        return { isRisk: true, severity: item.severity, domain: item.domain, reason: item.reason };
      }
    }
  } catch {
    return { isRisk: false };
  }
  return { isRisk: false };
}

export function isHostingAsn(asn?: number): { hosting: boolean; org?: string; category?: string } {
  if (!asn) return { hosting: false };
  const match = HOSTING_ASN_MAP.get(asn);
  if (!match) return { hosting: false };
  return { hosting: true, org: match.org, category: match.category };
}

const RESTRICTED_SAFETY_TERMS = [
  'csam',
  'childporn',
  'loli',
  'underage',
  'minor-sex',
  'preteen',
];

const ADULT_DOMAINS = [
  'pornhub.com',
  'xvideos.com',
  'xnxx.com',
  'xhamster.com',
  'redtube.com',
  'youporn.com',
  'onlyfans.com',
  'fansly.com',
  'chaturbate.com',
  'stripchat.com',
  'bongacams.com',
  'cam4.com',
  'myfreecams.com',
  'manyvids.com',
  'spankbang.com',
  'eporner.com',
  'tube8.com',
  'brazzers.com',
];

const ADULT_URL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'tld:.xxx/.adult/.porn/.sex', regex: /\.(xxx|adult|porn|sex|cam|sexy)$/i },
  { label: 'keyword:18+', regex: /(?:^|[\/._\-?=&])(18\+|18plus|over18|over-18|adult|nsfw|xxx|porn|erotic|hentai|camgirl|webcam|escort|milf|nude|nudes|fetish|bdsm)(?:$|[\/._\-?=&])/i },
  { label: 'meta:RTA-18+', regex: /(rta-5042-1996-1400-1577-rta|rating=["']?(?:adult|mature|18\+)|verify you are 18|are you 18|over 18 only)/i },
];

export function detectAdultContentUrl(
  rawUrl: string,
  extraText = '',
): { isAdult: boolean; isRestrictedIllegal: boolean; signals: string[] } {
  const combined = `${rawUrl} ${extraText}`.toLowerCase();
  for (const term of RESTRICTED_SAFETY_TERMS) {
    if (combined.includes(term)) {
      return { isAdult: false, isRestrictedIllegal: true, signals: [term] };
    }
  }

  const signals: string[] = [];
  let hostname = '';
  let pathAndQuery = '';
  try {
    const parsed = new URL(rawUrl);
    hostname = parsed.hostname.toLowerCase();
    pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    hostname = rawUrl.toLowerCase();
  }

  for (const dom of ADULT_DOMAINS) {
    if (hostname === dom || hostname.endsWith(`.${dom}`)) {
      signals.push(`domain:${dom}`);
    }
  }

  for (const pat of ADULT_URL_PATTERNS) {
    if (pat.regex.test(hostname) || pat.regex.test(pathAndQuery) || (extraText && pat.regex.test(extraText))) {
      if (!signals.includes(pat.label)) {
        signals.push(pat.label);
      }
    }
  }

  return {
    isAdult: signals.length > 0,
    isRestrictedIllegal: false,
    signals,
  };
}
