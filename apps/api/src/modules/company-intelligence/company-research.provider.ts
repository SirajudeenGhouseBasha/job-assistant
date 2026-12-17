import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export type CompanyResearchInput = {
  name: string;
  website: string | null;
  careersUrl: string | null;
  candidateCareersUrl?: string | null;
};

export type DiscoveredContact = {
  fullName: string;
  jobTitle: string;
  profileUrl: string | null;
  workEmail: string | null;
  sourceUrl: string;
  evidence: string;
};

export type CompanyResearchEvidence = {
  website: string | null;
  careersUrl: string | null;
  careersSourceUrl: string | null;
  description: string | null;
  industry: string | null;
  location: string | null;
  linkedInUrl: string | null;
  recruitmentContactUrl: string | null;
  recruitmentEmails: Array<{ email: string; sourceUrl: string; evidence: string }>;
  applicationForms: Array<{ url: string; sourceUrl: string; evidence: string }>;
  contacts: DiscoveredContact[];
  sources: Array<{
    url: string;
    sourceType: 'OFFICIAL_COMPANY' | 'OFFICIAL_CAREERS';
    evidence: string;
  }>;
  limitations: string[];
};

export interface CompanyResearchProvider {
  readonly id: string;
  research(input: CompanyResearchInput): Promise<CompanyResearchEvidence>;
}

type FetchLike = typeof fetch;
type ResolveLike = (
  hostname: string,
  options: { all: true },
) => Promise<Array<{ address: string; family: number }>>;
const hostLastRequest = new Map<string, number>();
const maxPageLength = 1_000_000;

function isPrivateAddress(address: string) {
  if (address.includes(':')) {
    const value = address.toLowerCase();
    return (
      value === '::1' ||
      value === '::' ||
      value.startsWith('fc') ||
      value.startsWith('fd') ||
      value.startsWith('fe8') ||
      value.startsWith('fe9') ||
      value.startsWith('fea') ||
      value.startsWith('feb')
    );
  }
  const octets = address.split('.').map(Number);
  if (
    octets.length !== 4 ||
    octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  )
    return true;
  return (
    octets[0] === 0 ||
    octets[0] === 10 ||
    octets[0] === 127 ||
    octets[0] >= 224 ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && octets[1] === 168)
  );
}

function decodeHtml(value: string) {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)));
}

function cleanText(value: string) {
  return decodeHtml(
    value
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' '),
  ).trim();
}

function metaContent(html: string, key: string) {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    const name = tag.match(/\b(?:name|property)=["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (name !== key.toLowerCase()) continue;
    return tag.match(/\bcontent=["']([^"']+)["']/i)?.[1]?.trim() ?? null;
  }
  return null;
}

function links(html: string, base: URL) {
  const output: Array<{ text: string; url: URL }> = [];
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].match(/\bhref=["']([^"']+)["']/i)?.[1];
    if (!href) continue;
    try {
      const url = new URL(decodeHtml(href), base);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        output.push({ text: cleanText(match[2]), url });
      }
    } catch {
      continue;
    }
  }
  return output;
}

function allowedByRobots(content: string, path: string) {
  const rules: Array<{ allow: boolean; path: string }> = [];
  let active = false;
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.split('#', 1)[0].trim();
    const separator = line.indexOf(':');
    if (separator < 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key === 'user-agent') {
      active = value === '*' || value.toLowerCase().includes('ai-job-hunter');
    } else if (active && (key === 'allow' || key === 'disallow') && value) {
      rules.push({ allow: key === 'allow', path: value.replace(/\*.*$/, '') });
    }
  }
  const matching = rules
    .filter((rule) => path.startsWith(rule.path))
    .sort((a, b) => b.path.length - a.path.length);
  return matching.length === 0 || matching[0].allow;
}

function emailIsRecruitmentContext(text: string, email: string) {
  const index = text.toLowerCase().indexOf(email.toLowerCase());
  const context = text.slice(
    Math.max(0, index - 140),
    Math.min(text.length, index + email.length + 140),
  );
  const localPart = email.split('@', 1)[0];
  return (
    /\b(recruit(?:ing|ment|er)|talent acquisition|human resources|hr team|job applications?)\b/i.test(
      context,
    ) || /^(?:careers?|jobs?|recruit(?:ing|ment)?|talent|hiring|hr)(?:[._+-]|$)/i.test(localPart)
  );
}

function findRecruiterContacts(
  text: string,
  sourceUrl: string,
  profileLinks: Array<{ text: string; url: URL }>,
): DiscoveredContact[] {
  const contacts: DiscoveredContact[] = [];
  const personProfileLinks = profileLinks.filter(
    ({ url }) =>
      ((url.hostname === 'linkedin.com' || url.hostname.endsWith('.linkedin.com')) &&
        /^\/(?:in|pub)\//i.test(url.pathname)) ||
      /\/(?:people|profile)\//i.test(url.pathname),
  );
  const rolePattern =
    /\b(?:technical recruiter|recruiter|talent acquisition (?:specialist|partner|manager)|recruitment manager|hr manager|engineering hiring manager)\b/gi;
  for (const related of personProfileLinks) {
    const fullName = related.text.trim();
    if (!/^[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){1,2}$/u.test(fullName)) continue;
    const nameIndex = text.indexOf(fullName);
    if (nameIndex < 0) continue;
    const context = text.slice(
      Math.max(0, nameIndex - 140),
      Math.min(text.length, nameIndex + fullName.length + 140),
    );
    const role = context.match(rolePattern);
    if (!role) continue;
    contacts.push({
      fullName,
      jobTitle: role[0],
      profileUrl: related.url.toString(),
      workEmail: null,
      sourceUrl,
      evidence: context,
    });
  }
  return contacts;
}

export class OfficialWebsiteResearchProvider implements CompanyResearchProvider {
  readonly id = 'official-company-website';

  constructor(
    private readonly request: FetchLike = fetch,
    private readonly resolve: ResolveLike = (hostname, options) => lookup(hostname, options),
  ) {}

  async research(input: CompanyResearchInput): Promise<CompanyResearchEvidence> {
    const limitations: string[] = [];
    const sources: CompanyResearchEvidence['sources'] = [];
    const recruitmentEmails: CompanyResearchEvidence['recruitmentEmails'] = [];
    const applicationForms: CompanyResearchEvidence['applicationForms'] = [];
    const contacts: DiscoveredContact[] = [];
    const baseAddress = input.website ?? input.careersUrl ?? input.candidateCareersUrl ?? null;
    if (!baseAddress) {
      return this.emptyEvidence([
        'No official website or careers URL was present on the existing job record.',
      ]);
    }
    limitations.push(
      'Website terms of use could not be automatically assessed; review the company terms before relying on automated research.',
    );

    let base: URL;
    try {
      base = new URL(baseAddress);
      if (base.protocol !== 'https:' && base.protocol !== 'http:')
        throw new Error('Unsupported protocol.');
      await this.assertPublicHost(base.hostname);
    } catch {
      return this.emptyEvidence([
        'The supplied company website is invalid or could not be confirmed as a public host.',
      ]);
    }

    const initialUrl = new URL(
      input.website ?? input.careersUrl ?? input.candidateCareersUrl!,
      base,
    );
    const robotsUrl = new URL('/robots.txt', initialUrl);
    let robots: string | null = null;
    try {
      const response = await this.requestOnce(robotsUrl);
      if (response.status === 401 || response.status === 403 || response.status === 429) {
        return this.emptyEvidence([
          `robots.txt access was restricted (HTTP ${response.status}); the site was not crawled.`,
        ]);
      }
      if (response.ok) robots = await response.text();
      else if (response.status !== 404)
        limitations.push(
          `robots.txt could not be read (HTTP ${response.status}); no page was crawled.`,
        );
    } catch (error) {
      limitations.push(
        `robots.txt could not be checked (${error instanceof Error ? error.message : 'network error'}); no page was crawled.`,
      );
    }
    if (robots === null && limitations.length) return this.emptyEvidence(limitations);

    const pageUrls = new Map<string, URL>();
    pageUrls.set(initialUrl.toString(), initialUrl);
    if (input.website) {
      const home = new URL(input.website);
      pageUrls.set(home.toString(), home);
    }
    const candidateCareersUrl = input.careersUrl ?? input.candidateCareersUrl;
    if (candidateCareersUrl) {
      const careers = new URL(candidateCareersUrl, base);
      if (careers.origin === base.origin) pageUrls.set(careers.toString(), careers);
    }

    const pages: Array<{ url: URL; html: string }> = [];
    for (const url of pageUrls.values()) {
      if (pages.length >= 5) break;
      if (url.origin !== base.origin) continue;
      if (robots !== null && !allowedByRobots(robots, `${url.pathname}${url.search}`)) {
        limitations.push(`robots.txt disallows ${url.pathname}; it was not fetched.`);
        continue;
      }
      try {
        const response = await this.requestOnce(url);
        if ([401, 403, 429].includes(response.status)) {
          limitations.push(
            `Access to ${url.pathname} was restricted (HTTP ${response.status}); no bypass was attempted.`,
          );
          continue;
        }
        if (!response.ok) {
          limitations.push(`${url.pathname} returned HTTP ${response.status}.`);
          continue;
        }
        const type = response.headers.get('content-type') ?? '';
        if (!type.includes('text/html')) {
          limitations.push(`${url.pathname} was not an HTML page and was not parsed.`);
          continue;
        }
        const html = await response.text();
        if (html.length > maxPageLength) {
          limitations.push(`${url.pathname} exceeded the page size limit and was not parsed.`);
          continue;
        }
        if (
          /\b(captcha|verify you are human|checking your browser|access denied|log in to continue)\b/i.test(
            html,
          ) ||
          /<input\b[^>]*type=["']?password/i.test(html)
        ) {
          limitations.push(
            `${url.pathname} presents a login, CAPTCHA, or access-check page; it was not parsed and no restriction was bypassed.`,
          );
          continue;
        }
        pages.push({ url, html });
        const foundLinks = links(html, url);
        for (const link of foundLinks) {
          if (link.url.origin !== base.origin) continue;
          if (
            /\b(careers?|jobs?|recruit(?:ing|ment)?|talent|contact|about)\b/i.test(
              `${link.text} ${link.url.pathname}`,
            )
          ) {
            pageUrls.set(link.url.toString(), link.url);
          }
        }
      } catch (error) {
        limitations.push(
          `Could not access ${url.pathname} (${error instanceof Error ? error.message : 'network error'}).`,
        );
      }
    }

    let careersUrl: string | null = null;
    let careersSourceUrl: string | null = null;
    let description: string | null = null;
    let linkedInUrl: string | null = null;
    let recruitmentContactUrl: string | null = null;
    let industry: string | null = null;
    let location: string | null = null;
    for (const { url, html } of pages) {
      const text = cleanText(html);
      const pageLinks = links(html, url);
      const isCareers = /\b(careers?|jobs?|recruit(?:ing|ment)?|talent acquisition)\b/i.test(
        `${url.pathname} ${metaContent(html, 'description') ?? ''}`,
      );
      sources.push({
        url: url.toString(),
        sourceType: isCareers ? 'OFFICIAL_CAREERS' : 'OFFICIAL_COMPANY',
        evidence: text.slice(0, 1_000),
      });
      if (!description) description = metaContent(html, 'description') ?? null;
      if (isCareers) {
        careersUrl ??= url.toString();
        careersSourceUrl ??= url.toString();
      }
      if (!careersUrl) {
        const careersLink = pageLinks.find(({ text: label, url: link }) =>
          /\b(careers?|job openings|join our team|open positions)\b/i.test(
            `${label} ${link.pathname}`,
          ),
        );
        if (careersLink) {
          careersUrl = careersLink.url.toString();
          careersSourceUrl = url.toString();
        }
      }
      if (careersUrl) recruitmentContactUrl ??= careersUrl;
      linkedInUrl ??=
        pageLinks
          .find(
            ({ url: link }) =>
              (link.hostname === 'linkedin.com' || link.hostname.endsWith('.linkedin.com')) &&
              /^\/company\//i.test(link.pathname),
          )
          ?.url.toString() ?? null;
      if (isCareers) recruitmentContactUrl ??= url.toString();
      const industryMatch = text.match(
        /\b(software|information technology|financial services|healthcare|manufacturing|education|retail|telecommunications|consulting)\b/i,
      );
      industry ??= industryMatch?.[0] ?? null;
      const locationMatch = text.match(
        /\b(?:headquartered|head office|based)\s+(?:in|at)\s+([A-Z][\p{L} .,'-]{2,60})/u,
      );
      location ??= locationMatch?.[1]?.trim() ?? null;

      const emailCandidates = new Set(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) ?? []);
      for (const match of html.matchAll(/mailto:([^"'?\s>]+)/gi))
        emailCandidates.add(decodeHtml(match[1]));
      for (const email of emailCandidates) {
        const plainIndex = text.toLowerCase().indexOf(email.toLowerCase());
        const htmlIndex = html.toLowerCase().indexOf(`mailto:${email.toLowerCase()}`);
        const rawContext =
          htmlIndex < 0
            ? ''
            : cleanText(
                html.slice(
                  Math.max(0, htmlIndex - 180),
                  Math.min(html.length, htmlIndex + email.length + 180),
                ),
              );
        const contextText = plainIndex >= 0 ? text : `${rawContext} ${email}`;
        if (emailIsRecruitmentContext(contextText, email)) {
          const evidenceText =
            plainIndex >= 0
              ? text.slice(Math.max(0, plainIndex - 100), plainIndex + email.length + 100)
              : rawContext;
          recruitmentEmails.push({ email, sourceUrl: url.toString(), evidence: evidenceText });
        }
      }
      for (const link of pageLinks) {
        const label = link.text.slice(0, 240);
        const hasApplicationAction =
          /\b(apply|application form|candidate portal|submit (?:your )?resume)\b/i.test(label);
        const hasJobContext =
          /\b(job|jobs|career|careers|role|roles|position|positions|resume|cv|candidate|recruitment|hiring)\b/i.test(
            `${label} ${link.url.pathname}`,
          );
        const knownHiringPlatform =
          /\b(?:greenhouse|lever|myworkdayjobs|ashbyhq|smartrecruiters|workable|icims)\b/i.test(
            link.url.hostname,
          );
        if (hasApplicationAction && (hasJobContext || knownHiringPlatform)) {
          applicationForms.push({
            url: link.url.toString(),
            sourceUrl: url.toString(),
            evidence: `Official company page links to a hiring channel labelled "${label || link.url.pathname}".`,
          });
        }
      }
      contacts.push(...findRecruiterContacts(text, url.toString(), pageLinks));
    }
    return {
      website: input.website,
      careersUrl,
      careersSourceUrl,
      description,
      industry,
      location,
      linkedInUrl,
      recruitmentContactUrl,
      recruitmentEmails: [
        ...new Map(recruitmentEmails.map((item) => [item.email.toLowerCase(), item])).values(),
      ],
      applicationForms: [...new Map(applicationForms.map((item) => [item.url, item])).values()],
      contacts: [
        ...new Map(
          contacts.map((item) => [
            `${item.fullName.toLowerCase()}|${item.jobTitle.toLowerCase()}`,
            item,
          ]),
        ).values(),
      ],
      sources,
      limitations,
    };
  }

  private emptyEvidence(limitations: string[]): CompanyResearchEvidence {
    return {
      website: null,
      careersUrl: null,
      careersSourceUrl: null,
      description: null,
      industry: null,
      location: null,
      linkedInUrl: null,
      recruitmentContactUrl: null,
      recruitmentEmails: [],
      applicationForms: [],
      contacts: [],
      sources: [],
      limitations,
    };
  }

  private async assertPublicHost(hostname: string) {
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local')
    ) {
      throw new Error('Private host is not permitted.');
    }
    const resolved = isIP(hostname)
      ? [{ address: hostname }]
      : await this.resolve(hostname, { all: true });
    if (!resolved.length || resolved.some(({ address }) => isPrivateAddress(address))) {
      throw new Error('Private or unresolvable host is not permitted.');
    }
  }

  private async requestOnce(url: URL): Promise<Response> {
    await this.assertPublicHost(url.hostname);
    const previous = hostLastRequest.get(url.hostname) ?? 0;
    const delay = 1_000 - (Date.now() - previous);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    hostLastRequest.set(url.hostname, Date.now());
    const response = await this.request(url, {
      headers: {
        'User-Agent': 'AIJobHunterResearch/1.0 (+public company research; respects robots.txt)',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response;
      const target = new URL(location, url);
      if (target.origin !== url.origin) throw new Error('Cross-origin redirect was not followed.');
      return this.requestOnce(target);
    }
    return response;
  }
}
