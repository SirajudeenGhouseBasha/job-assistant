import {
  cleanText,
  detectEmploymentType,
  detectWorkMode,
  extractJsonLdJob,
  firstText,
  type CapturedJobPayload,
  type PortalAdapter,
} from './types';

function naukriJobId(url: string): string | null {
  const match = url.match(/(\d{10,14})(?:\?|$)/);
  return match?.[1] ?? null;
}

export const naukriAdapter: PortalAdapter = {
  portal: 'NAUKRI',
  label: 'Naukri.com',
  capabilities: {
    discovery: 'SUPPORTED',
    detailExtraction: 'SUPPORTED',
    applicationPrep: 'USER_ASSISTED',
    submissionAssist: 'UNSUPPORTED',
  },
  matches(url: string) {
    try {
      return new URL(url).hostname.toLowerCase().endsWith('naukri.com');
    } catch {
      return false;
    }
  },
  extractJob(doc: Document, url: string): CapturedJobPayload | null {
    const ld = extractJsonLdJob(doc);
    const title =
      firstText(doc, [
        'h1.styles_jd-header-title__rZwM1',
        'h1.jd-header-title',
        'h1',
      ]) || ld?.title || '';
    const companyName =
      firstText(doc, [
        '.styles_jd-header-comp-name__MvqAI a',
        '.jd-header-comp-name a',
        '.comp-name',
      ]) || ld?.companyName || '';
    if (!title || !companyName) return null;

    const location =
      firstText(doc, ['.styles_jhc__location__W_pVs', '.locWdth', '.location']) ||
      ld?.location ||
      null;
    const description =
      firstText(doc, ['.styles_JDC__dang-inner-html__h0K4t', '.dang-inner-html', '.job-desc'], 15_000) ||
      ld?.description ||
      '';
    const meta = `${location ?? ''} ${description.slice(0, 500)}`;

    return {
      sourceProvider: 'NAUKRI',
      externalJobId: naukriJobId(url),
      title: cleanText(title, 240),
      companyName: cleanText(companyName, 200),
      location: location ? cleanText(location, 200) : null,
      description,
      workArrangement: ld?.workArrangement ?? detectWorkMode(meta),
      employmentType: ld?.employmentType ?? detectEmploymentType(meta),
      originalUrl: url,
      applicationUrl: url,
      sourceLimitations: [
        'Captured from user-opened Naukri page. Screening chatbots require manual completion.',
      ],
    };
  },
};
