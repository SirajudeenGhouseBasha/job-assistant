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
  originalUrl: string;
  applicationUrl: string | null;
  sourceLimitations: string[];
}

export interface PortalAdapter {
  readonly portal: PortalId;
  readonly label: string;
  readonly capabilities: {
    discovery: CapabilityState;
    detailExtraction: CapabilityState;
    applicationPrep: CapabilityState;
    submissionAssist: CapabilityState;
  };
  matches(url: string): boolean;
  extractJob(doc: Document, url: string): CapturedJobPayload | null;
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
