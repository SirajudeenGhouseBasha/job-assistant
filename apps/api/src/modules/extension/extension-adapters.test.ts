import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const contentScriptPath = resolve(here, '../../../../extension/dist/content.js');
const contentScript = readFileSync(contentScriptPath, 'utf8');

async function runContentMessage(
  browser: Browser,
  url: string,
  html: string,
  message: Record<string, unknown>,
) {
  const page = await browser.newPage();
  await page.route('**/*', (route) => {
    if (route.request().url() === url) {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    return route.abort();
  });

  await page.addInitScript(() => {
    const listeners: Array<(msg: any, sender: any, sendResponse: (res: any) => void) => void> = [];
    (window as any).__extListeners = listeners;
    (window as any).chrome = {
      runtime: {
        onMessage: {
          addListener: (fn: (msg: any, sender: any, sendResponse: (res: any) => void) => void) => {
            listeners.push(fn);
          },
        },
      },
    };
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.addScriptTag({ content: contentScript });

  const result = await page.evaluate(
    (msg) =>
      new Promise<any>((resolveMsg) => {
        const listener = (window as any).__extListeners?.[0];
        if (!listener) return resolveMsg({ ok: false, error: 'no listener' });
        listener(msg, {}, resolveMsg);
      }),
    message,
  );

  await page.close();
  return result;
}

describe('Chrome extension compiled content.js portal adapters', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
  });

  it('extracts LinkedIn job details including experience and salary when visible', async () => {
    const res = await runContentMessage(
      browser,
      'https://www.linkedin.com/jobs/view/1234567890/?trk=test',
      `<html><body>
        <div class="job-details-jobs-unified-top-card__job-title"><h1>Full Stack Engineer</h1></div>
        <div class="job-details-jobs-unified-top-card__company-name"><a href="#">Acme Corp</a></div>
        <div class="job-details-jobs-unified-top-card__primary-description-container"><span>Bengaluru, India (Remote)</span></div>
        <div class="job-details-jobs-unified-top-card__job-insight">₹18 - 26 LPA · 3-5 years experience</div>
        <div id="job-details">Build TypeScript, React, and Node.js Full-Time services.</div>
      </body></html>`,
      { type: 'EXTRACT_CURRENT_JOB' },
    );
    expect(res.ok).toBe(true);
    expect(res.portal).toBe('LINKEDIN');
    expect(res.capabilities.submissionAssist).toBe('UNSUPPORTED');
    expect(res.job.externalJobId).toBe('1234567890');
    expect(res.job.title).toBe('Full Stack Engineer');
    expect(res.job.companyName).toBe('Acme Corp');
    expect(res.job.workArrangement).toBe('REMOTE');
    expect(res.job.employmentType).toBe('FULL_TIME');
    expect(res.job.minimumExperience).toBe(3);
    expect(res.job.maximumExperience).toBe(5);
    expect(res.job.minimumSalary).toBe(1_800_000);
    expect(res.job.maximumSalary).toBe(2_600_000);
    expect(res.job.salaryCurrency).toBe('INR');
  }, 20_000);

  it('extracts Naukri, Indeed, Hirist, Shine, and Generic career page fixtures', async () => {
    const cases: Array<[string, string, string, string, string, string | null]> = [
      [
        'NAUKRI',
        'https://www.naukri.com/job-listings-backend-dev-acme-123456789012',
        `<html><body>
          <h1 class="jd-header-title">Backend Developer</h1>
          <div class="jd-header-comp-name"><a href="#">NovaTech</a></div>
          <span class="location">Chennai</span>
          <span class="experience">2-4 yrs</span>
          <span class="salary">10-15 LPA</span>
          <div class="job-desc">Full time Node.js role</div>
        </body></html>`,
        'Backend Developer',
        'NovaTech',
        '123456789012',
      ],
      [
        'INDEED',
        'https://in.indeed.com/viewjob?jk=abc123def',
        `<html><body>
          <h1 data-testid="jobsearch-JobInfoHeader-title">React Engineer</h1>
          <div data-testid="inlineHeader-companyName">Skyline Labs</div>
          <div data-testid="inlineHeader-companyLocation">Hybrid, Hyderabad</div>
          <div id="salaryInfoAndJobType">$120,000 - $150,000 a year</div>
          <div id="jobDescriptionText">Frontend engineering with React and TypeScript. 4+ years experience.</div>
        </body></html>`,
        'React Engineer',
        'Skyline Labs',
        'abc123def',
      ],
      [
        'HIRIST',
        'https://www.hirist.tech/j/software-engineer-999',
        `<html><body>
          <h1 class="job-title">Software Engineer</h1>
          <div class="company-name">FinStack</div>
          <div class="job-location">Bengaluru</div>
          <div class="job-description">PostgreSQL and Express APIs.</div>
        </body></html>`,
        'Software Engineer',
        'FinStack',
        null,
      ],
      [
        'SHINE',
        'https://www.shine.com/jobs/node-developer/cloudworks/888',
        `<html><body>
          <h1 class="jd-title">Node.js Developer</h1>
          <div class="company-name">CloudWorks</div>
          <div class="job-location">Pune</div>
          <div class="job-description">Full time contract backend role.</div>
        </body></html>`,
        'Node.js Developer',
        'CloudWorks',
        null,
      ],
      [
        'COMPANY_CAREERS',
        'https://careers.example.org/jobs/platform-engineer',
        `<html><head>
          <script type="application/ld+json">${JSON.stringify({
            '@type': 'JobPosting',
            title: 'Platform Engineer',
            hiringOrganization: { name: 'ExampleOrg' },
            jobLocation: { address: { addressLocality: 'Remote', addressCountry: 'IN' } },
            description: 'Build cloud infrastructure.',
            employmentType: 'FULL_TIME',
          })}</script>
        </head><body><h1>Platform Engineer</h1></body></html>`,
        'Platform Engineer',
        'ExampleOrg',
        null,
      ],
    ];

    for (const [expectedPortal, url, html, expectedTitle, expectedCompany, expectedId] of cases) {
      const res = await runContentMessage(browser, url, html, { type: 'EXTRACT_CURRENT_JOB' });
      expect(res.ok, `${expectedPortal}`).toBe(true);
      expect(res.portal, `${expectedPortal}`).toBe(expectedPortal);
      expect(res.job.title, `${expectedPortal}`).toBe(expectedTitle);
      expect(res.job.companyName, `${expectedPortal}`).toBe(expectedCompany);
      expect(res.job.externalJobId, `${expectedPortal}`).toBe(expectedId);
    }
  }, 30_000);

  it('extracts multiple visible search-result cards on LinkedIn, Naukri, and Indeed', async () => {
    const li = await runContentMessage(
      browser,
      'https://www.linkedin.com/jobs/search/?keywords=react',
      `<html><body><ul class="jobs-search__results-list">
        <li class="jobs-search-results__list-item">
          <a class="job-card-list__title" href="/jobs/view/111111/">Frontend Dev</a>
          <div class="job-card-container__primary-description">Alpha Co</div>
          <div class="job-card-container__metadata-item">Remote</div>
        </li>
        <li class="jobs-search-results__list-item">
          <a class="job-card-list__title" href="/jobs/view/222222/">Full Stack Dev</a>
          <div class="job-card-container__primary-description">Beta Co</div>
          <div class="job-card-container__metadata-item">Bengaluru</div>
        </li>
      </ul></body></html>`,
      { type: 'EXTRACT_SEARCH_RESULTS' },
    );
    expect(li.ok).toBe(true);
    expect(li.jobs).toHaveLength(2);
    expect(li.jobs[0].externalJobId).toBe('111111');
    expect(li.jobs[1].companyName).toBe('Beta Co');

    const nk = await runContentMessage(
      browser,
      'https://www.naukri.com/react-jobs',
      `<html><body>
        <div class="srp-jobtuple-wrapper" data-job-id="900000000001">
          <a class="title" href="/job-listings-react-a-900000000001">React Engineer</a>
          <a class="comp-name">Gamma Ltd</a>
          <span class="locWdth">Chennai</span>
          <span class="expwdth">2-5 Yrs</span>
        </div>
      </body></html>`,
      { type: 'EXTRACT_SEARCH_RESULTS' },
    );
    expect(nk.ok).toBe(true);
    expect(nk.jobs).toHaveLength(1);
    expect(nk.jobs[0].minimumExperience).toBe(2);

    const ind = await runContentMessage(
      browser,
      'https://in.indeed.com/jobs?q=nodejs',
      `<html><body>
        <div class="job_seen_beacon" data-jk="xyz789">
          <h2 class="jobTitle"><a class="jcs-JobTitle" href="/viewjob?jk=xyz789">Node.js Engineer</a></h2>
          <span data-testid="company-name">Delta Corp</span>
          <div data-testid="text-location">Pune</div>
        </div>
      </body></html>`,
      { type: 'EXTRACT_SEARCH_RESULTS' },
    );
    expect(ind.ok).toBe(true);
    expect(ind.jobs).toHaveLength(1);
    expect(ind.jobs[0].originalUrl).toBe('https://in.indeed.com/viewjob?jk=xyz789');

    const newLinkedIn = await runContentMessage(
      browser,
      'https://in.linkedin.com/jobs/search-results/?keywords=react',
      `<html><body><ul>
        <li class="scaffold-layout__list-item">
          <div data-view-name="job-card" data-entity-urn="urn:li:jobPosting:333333">
            <a class="job-card-list__title--link" href="/jobs/view/frontend-engineer-at-example-333333">Frontend Engineer</a>
            <div class="artdeco-entity-lockup__subtitle">Example Labs</div>
            <div class="job-search-card__location">Bengaluru, Karnataka</div>
          </div>
        </li>
      </ul></body></html>` ,
      { type: 'EXTRACT_SEARCH_RESULTS' },
    );
    expect(newLinkedIn.ok).toBe(true);
    expect(newLinkedIn.jobs).toHaveLength(1);
    expect(newLinkedIn.jobs[0].externalJobId).toBe('333333');
    expect(newLinkedIn.jobs[0].companyName).toBe('Example Labs');
  }, 30_000);

  it('skips password/OTP/disabled fields, skips sensitive declarations, and never overwrites existing answers', async () => {
    const url = 'https://careers.example.org/apply';
    const page = await browser.newPage();
    await page.route('**/*', (route) =>
      route.request().url() === url
        ? route.fulfill({
            status: 200,
            contentType: 'text/html',
            body: `<html><body>
              <form>
                <label for="email">Email</label>
                <input id="email" name="email" type="email" />
                <label for="phone">Phone</label>
                <input id="phone" name="phone" type="tel" value="+911111111111" />
                <label for="pw">Password</label>
                <input id="pw" name="password" type="password" />
                <label for="otp">OTP Code</label>
                <input id="otp" name="otp" type="text" autocomplete="one-time-code" />
                <label for="locked">Locked</label>
                <input id="locked" name="locked" type="text" disabled />
                <label for="visa">Visa sponsorship</label>
                <select id="visa" name="visa"><option value="">--</option><option value="yes">Yes</option></select>
              </form>
            </body></html>`,
          })
        : route.abort(),
    );
    await page.addInitScript(() => {
      const listeners: Array<any> = [];
      (window as any).__extListeners = listeners;
      (window as any).chrome = {
        runtime: { onMessage: { addListener: (fn: any) => listeners.push(fn) } },
      };
    });
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.addScriptTag({ content: contentScript });

    const fieldsRes = await page.evaluate(
      () =>
        new Promise<any>((resolveMsg) => {
          (window as any).__extListeners[0]({ type: 'READ_FORM_FIELDS' }, {}, resolveMsg);
        }),
    );
    const keys = fieldsRes.fields.map((f: any) => f.fieldKey);
    expect(keys).not.toContain('password');
    expect(keys).not.toContain('otp');
    expect(keys).not.toContain('locked');
    expect(keys).toContain('email');

    const fillRes = await page.evaluate(
      () =>
        new Promise<any>((resolveMsg) => {
          (window as any).__extListeners[0](
            {
              type: 'APPLY_SAFE_PREFILL',
              mappings: [
                { selector: '#email', safeAutoFillValue: 'ada@example.com', isSensitive: false, needsReview: false },
                { selector: '#phone', safeAutoFillValue: '+919999999999', isSensitive: false, needsReview: false },
                { selector: '#visa', safeAutoFillValue: 'yes', isSensitive: true, needsReview: true },
                { selector: '#pw', safeAutoFillValue: 'secret', isSensitive: false, needsReview: false },
                { selector: '#otp', safeAutoFillValue: '123456', isSensitive: false, needsReview: false },
              ],
            },
            {},
            resolveMsg,
          );
        }),
    );
    expect(fillRes.filled).toBe(1);
    expect(fillRes.skippedExisting).toBe(1);
    expect(fillRes.skippedSensitive).toBe(3);
    expect(await page.inputValue('#email')).toBe('ada@example.com');
    expect(await page.inputValue('#phone')).toBe('+911111111111'); // preserved!
    expect(await page.inputValue('#visa')).toBe('');
    expect(await page.inputValue('#pw')).toBe('');
    expect(await page.inputValue('#otp')).toBe('');
    await page.close();
  }, 20_000);
});
