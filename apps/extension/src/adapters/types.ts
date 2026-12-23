export type PortalId = 'LINKEDIN' | 'NAUKRI' | 'INDEED' | 'HIRIST' | 'SHINE' | 'COMPANY_CAREERS';
export type CapabilityState = 'SUPPORTED' | 'USER_ASSISTED' | 'UNSUPPORTED';

export interface CapturedJobPayload {
  sourceProvider: PortalId;
  externalJobId: string | null;
  title: string;
  companyName: string;
  location: string | null;
  description: string;
  workArrangement: 'REMOTE' | 'HYBRID' | 'ONSITE' | null;
  employmentType: 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERNSHIP' | null;
  minimumExperience?: number | null;
  maximumExperience?: number | null;
  minimumSalary?: number | null;
  maximumSalary?: number | null;
  salaryCurrency?: string | null;
  salaryPeriod?: string | null;
  originalUrl: string;
  applicationUrl: string | null;
  sourceLimitations: string[];
}

export interface PortalAdapter {
  readonly portal: PortalId;
  readonly label: string;
  readonly capabilities: {
    discovery: CapabilityState;
    multiJobCapture: CapabilityState;
    detailExtraction: CapabilityState;
    applicationPrep: CapabilityState;
    submissionAssist: CapabilityState;
  };
  matches(url: string): boolean;
  extractJob(doc: Document, url: string): CapturedJobPayload | null;
  /**
   * Strictly user-initiated extraction of already-visible job cards on a search results page.
   * Never scrolls, paginates, fetches background endpoints, or bypasses anti-bot protections.
   */
  extractSearchResults?(doc: Document, url: string): CapturedJobPayload[];
}

export const MAX_VISIBLE_SEARCH_RESULTS = 25;

export function parseExperienceRange(
  text: string,
): { minimumExperience: number | null; maximumExperience: number | null } {
  const clean = text.replace(/\u2013|\u2014/g, '-');
  const range = clean.match(/(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(?:\+?\s*)?(?:yrs?|years?)\b/i);
  if (range) {
    const min = Number(range[1]);
    const max = Number(range[2]);
    if (Number.isFinite(min) && Number.isFinite(max) && min >= 0 && max >= min && max <= 50) {
      return { minimumExperience: min, maximumExperience: max };
    }
  }
  const single = clean.match(/(?:min(?:imum)?\s*)?(\d+(?:\.\d+)?)\s*\+\s*(?:yrs?|years?)\b/i);
  if (single) {
    const min = Number(single[1]);
    if (Number.isFinite(min) && min >= 0 && min <= 50) {
      return { minimumExperience: min, maximumExperience: null };
    }
  }
  return { minimumExperience: null, maximumExperience: null };
}

export function parseSalaryRange(text: string): {
  minimumSalary: number | null;
  maximumSalary: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
} {
  const clean = text.replace(/,/g, '').replace(/\u2013|\u2014/g, '-');
  // India LPA format: "₹12-18 LPA", "12 - 18 Lacs PA"
  const lpa = clean.match(/(?:₹|INR|Rs\.?\s*)?(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(?:LPA|Lacs?\s*P\.?A\.?)/i);
  if (lpa) {
    const min = Math.round(Number(lpa[1]) * 100_000);
    const max = Math.round(Number(lpa[2]) * 100_000);
    if (Number.isFinite(min) && Number.isFinite(max) && max >= min) {
      return { minimumSalary: min, maximumSalary: max, salaryCurrency: 'INR', salaryPeriod: 'YEAR' };
    }
  }
  // USD / EUR / GBP annual format: "$120000 - $150000 a year" or "$120k-$150k"
  const currencyMatch = clean.match(/([$€£]|USD|EUR|GBP|INR)\s*(\d+(?:\.\d+)?)(k)?\s*(?:-|to)\s*[$€£]?\s*(\d+(?:\.\d+)?)(k)?(?:\s*(?:per|a|\/)\s*(year|yr|month|mo|hour|hr|annum))?/i);
  if (currencyMatch) {
    const sym = currencyMatch[1].toUpperCase();
    const mult1 = currencyMatch[3] ? 1000 : 1;
    const mult2 = currencyMatch[5] ? 1000 : 1;
    const min = Math.round(Number(currencyMatch[2]) * mult1);
    const max = Math.round(Number(currencyMatch[4]) * mult2);
    const currency = sym === '$' ? 'USD' : sym === '€' ? 'EUR' : sym === '£' ? 'GBP' : sym;
    const rawPeriod = (currencyMatch[6] ?? 'year').toLowerCase();
    const period = rawPeriod.startsWith('h') ? 'HOUR' : rawPeriod.startsWith('m') ? 'MONTH' : 'YEAR';
    if (Number.isFinite(min) && Number.isFinite(max) && max >= min && min > 0) {
      return { minimumSalary: min, maximumSalary: max, salaryCurrency: currency, salaryPeriod: period };
    }
  }
  return { minimumSalary: null, maximumSalary: null, salaryCurrency: null, salaryPeriod: null };
}

export function resolveHref(rawHref: string | null | undefined, baseUrl: string): string | null {
  if (!rawHref) return null;
  try {
    const resolved = new URL(rawHref, baseUrl);
    if (resolved.protocol !== 'https:' && resolved.protocol !== 'http:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function cleanText(value: string | null | undefined, max = 500): string {
  return (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function firstText(doc: Document, selectors: string[], max = 300): string {
  for (const selector of selectors) {
    const text = cleanText(doc.querySelector(selector)?.textContent, max);
    if (text) return text;
  }
  return '';
}

export function detectWorkMode(text: string): 'REMOTE' | 'HYBRID' | 'ONSITE' | null {
  const lower = text.toLowerCase();
  if (/\bremote\b|\bwork from home\b|\bwfh\b/.test(lower)) return 'REMOTE';
  if (/\bhybrid\b/.test(lower)) return 'HYBRID';
  if (/\bon-?site\b|\bin[- ]office\b|\bwork from office\b/.test(lower)) return 'ONSITE';
  return null;
}

export function detectEmploymentType(
  text: string,
): 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERNSHIP' | null {
  const lower = text.toLowerCase();
  if (/\bintern(ship)?\b/.test(lower)) return 'INTERNSHIP';
  if (/\bcontract|freelance|temporary\b/.test(lower)) return 'CONTRACT';
  if (/\bpart[- ]time\b/.test(lower)) return 'PART_TIME';
  if (/\bfull[- ]time|permanent\b/.test(lower)) return 'FULL_TIME';
  return null;
}

export function extractJsonLdJob(doc: Document): Partial<CapturedJobPayload> | null {
  const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
  for (const script of scripts) {
    try {
      const parsed = JSON.parse(script.textContent || '');
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const posting = items.find(
        (item) =>
          item &&
          typeof item === 'object' &&
          (item['@type'] === 'JobPosting' ||
            (Array.isArray(item['@graph']) &&
              item['@graph'].some((g: any) => g?.['@type'] === 'JobPosting'))),
      );
      const target =
        posting?.['@type'] === 'JobPosting'
          ? posting
          : posting?.['@graph']?.find((g: any) => g?.['@type'] === 'JobPosting');
      if (!target) continue;
      const org = target.hiringOrganization;
      const loc = Array.isArray(target.jobLocation) ? target.jobLocation[0] : target.jobLocation;
      const address = loc?.address;
      const locationStr =
        typeof address === 'string'
          ? address
          : [address?.addressLocality, address?.addressRegion, address?.addressCountry]
              .filter(Boolean)
              .join(', ');
      return {
        title: cleanText(target.title, 240) || undefined,
        companyName: cleanText(typeof org === 'string' ? org : org?.name, 200) || undefined,
        location: cleanText(locationStr, 200) || null,
        description: cleanText(String(target.description ?? '').replace(/<[^>]+>/g, ' '), 15_000),
        employmentType: detectEmploymentType(String(target.employmentType ?? '')),
        workArrangement: detectWorkMode(String(target.jobLocationType ?? locationStr)),
      };
    } catch {
      // ignore invalid JSON-LD blocks
    }
  }
  return null;
}
