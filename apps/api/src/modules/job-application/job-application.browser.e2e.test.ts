import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { JobApplicationBrowserEngine } from './browser-engine.js';
import { ApplicationDocumentStorage } from './document-storage.js';
import type { CandidateSnapshot } from './job-application.types.js';

const testCandidate: CandidateSnapshot = {
  id: 'cand-e2e',
  fullName: 'Ada Lovelace',
  email: 'ada@example.com',
  phone: '+919876543210',
  linkedInUrl: 'https://linkedin.com/in/adalovelace',
  githubUrl: 'https://github.com/adalovelace',
  portfolioUrl: 'https://ada.dev',
  currentLocation: 'Bengaluru, India',
  professionalTitle: 'Full Stack Engineer',
  professionalSummary: 'Experienced in TypeScript, React, and distributed backends.',
  totalExperienceYears: 5,
  currentCompany: 'Analytical Engines',
  currentDesignation: 'Senior Software Engineer',
  currentCtcLpa: 28,
  expectedCtcLpa: 38,
  noticePeriodDays: 30,
  educations: [{ degree: 'B.Tech CS', institution: 'IISc', graduationYear: 2020 }],
  workExperiences: [{ company: 'Analytical Engines', designation: 'Senior Software Engineer', isCurrent: true }],
  skills: [{ name: 'TypeScript' }, { name: 'React' }, { name: 'Node.js' }],
};

const fakePdfBuffer = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8');

function createFixtureServer() {
  let receivedSubmissions: Array<string> = [];

  const server = createServer((req, res) => {
    const url = req.url ?? '/';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');

    if (req.method === 'POST' && url === '/submit-confirmed') {
      let body = '';
      req.on('data', (chunk) => (body += chunk.toString()));
      req.on('end', () => {
        receivedSubmissions.push(body);
        res.statusCode = 200;
        res.end(`<!doctype html><html><body>
          <div id="application_confirmation" class="application-confirmation">
            <h1>Thank you for applying!</h1>
            <p>Your application has been received. Confirmation ID: APP-987654</p>
          </div>
        </body></html>`);
      });
      return;
    }

    if (req.method === 'POST' && url === '/submit-uncertain') {
      res.statusCode = 200;
      res.end(`<!doctype html><html><body><div>Processing request...</div></body></html>`);
      return;
    }

    if (url === '/generic-form') {
      res.end(`<!doctype html><html><head><title>Acme Careers - Apply</title></head><body>
        <h1>Software Engineer</h1>
        <form method="POST" action="/submit-confirmed">
          <label for="first_name">First Name *</label>
          <input id="first_name" name="first_name" type="text" required />
          <label for="last_name">Last Name *</label>
          <input id="last_name" name="last_name" type="text" required />
          <label for="email">Email *</label>
          <input id="email" name="email" type="email" required />
          <label for="phone">Phone</label>
          <input id="phone" name="phone" type="tel" />
          <label for="linkedin">LinkedIn Profile</label>
          <input id="linkedin" name="linkedin" type="url" />
          <label for="country">Work Mode</label>
          <select id="country" name="work_mode">
            <option value="">Select</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
          </select>
          <fieldset>
            <legend>Are you authorized to work here? *</legend>
            <label><input type="radio" name="work_auth" value="yes" required /> Yes</label>
            <label><input type="radio" name="work_auth" value="no" required /> No</label>
          </fieldset>
          <label for="resume">Resume / CV *</label>
          <input id="resume" name="resume" type="file" accept=".pdf,.docx" required />
          <label for="cover_letter_file">Cover Letter File</label>
          <input id="cover_letter_file" name="cover_letter" type="file" accept=".txt,.pdf" />
          <button type="submit">Submit Application</button>
        </form>
      </body></html>`);
      return;
    }

    if (url === '/greenhouse-form') {
      res.end(`<!doctype html><html><head><title>Greenhouse Fixture</title></head><body>
        <form id="application_form" method="POST" action="/submit-confirmed">
          <div class="field">
            <label for="first_name">First Name *</label>
            <input id="first_name" name="job_application[first_name]" required />
          </div>
          <div class="field">
            <label for="last_name">Last Name *</label>
            <input id="last_name" name="job_application[last_name]" required />
          </div>
          <div class="field">
            <label for="email">Email *</label>
            <input id="email" name="job_application[email]" type="email" required />
          </div>
          <div class="field">
            <label for="resume">Resume</label>
            <input id="resume" name="job_application[resume]" type="file" />
          </div>
          <button type="submit">Submit Application</button>
        </form>
      </body></html>`);
      return;
    }

    if (url === '/lever-form') {
      res.end(`<!doctype html><html><head><title>Lever Fixture</title></head><body>
        <form class="application-form" method="POST" action="/submit-confirmed">
          <label>Full name * <input name="name" required /></label>
          <label>Email * <input name="email" type="email" required /></label>
          <label>Current company <input name="org" /></label>
          <label>LinkedIn URL <input name="urls[LinkedIn]" type="url" /></label>
          <label>Resume/CV <input id="resume-upload-input" name="resume" type="file" /></label>
          <button type="submit">Submit application</button>
        </form>
      </body></html>`);
      return;
    }

    if (url === '/ashby-form') {
      res.end(`<!doctype html><html><head><title>Ashby Fixture</title></head><body>
        <div class="ashby-application-form-container">
          <form method="POST" action="/submit-confirmed">
            <label for="n">Name *</label>
            <input id="n" name="_systemfield_name" required />
            <label for="e">Email *</label>
            <input id="e" name="_systemfield_email" type="email" required />
            <label for="r">Resume</label>
            <input id="r" name="_systemfield_resume" type="file" />
            <button type="submit">Submit Application</button>
          </form>
        </div>
      </body></html>`);
      return;
    }

    if (url === '/multistep-form') {
      res.end(`<!doctype html><html><head><title>Multi-step Fixture</title></head><body>
        <p id="indicator">Step 1 of 2</p>
        <form id="ms" method="POST" action="/submit-confirmed">
          <div id="step1">
            <label for="full_name">Full Name *</label>
            <input id="full_name" name="full_name" required />
            <label for="email">Email *</label>
            <input id="email" name="email" type="email" required />
            <button type="button" id="nextBtn">Next</button>
          </div>
          <div id="step2" style="display:none">
            <label for="company">Current Company</label>
            <input id="company" name="company" />
            <label for="resume">Resume *</label>
            <input id="resume" name="resume" type="file" required />
            <button type="submit">Submit Application</button>
          </div>
        </form>
        <script>
          document.getElementById('nextBtn').addEventListener('click', () => {
            document.getElementById('step1').style.display = 'none';
            document.getElementById('step2').style.display = 'block';
            document.getElementById('indicator').textContent = 'Step 2 of 2';
          });
        </script>
      </body></html>`);
      return;
    }

    if (url === '/validation-form') {
      res.end(`<!doctype html><html><body>
        <form id="vf" novalidate>
          <label for="email">Email *</label>
          <input id="email" name="email" type="email" required aria-invalid="true" />
          <div role="alert" class="error-message">Please enter a valid phone number.</div>
          <button type="submit">Submit Application</button>
        </form>
      </body></html>`);
      return;
    }

    if (url === '/captcha-page') {
      res.end(`<!doctype html><html><body>
        <h1>Security Check</h1>
        <p>Please verify you are human before continuing.</p>
        <div class="g-recaptcha" data-sitekey="test-key"></div>
      </body></html>`);
      return;
    }

    if (url === '/otp-page') {
      res.end(`<!doctype html><html><body>
        <h1>Verify your email</h1>
        <p>Enter the 6-digit verification code we sent you.</p>
        <input name="otp_code" autocomplete="one-time-code" />
      </body></html>`);
      return;
    }

    if (url === '/login-page') {
      res.end(`<!doctype html><html><body>
        <h1>Sign in to apply</h1>
        <form>
          <input type="email" name="email" />
          <input type="password" name="password" />
          <button type="submit">Sign In</button>
        </form>
      </body></html>`);
      return;
    }

    if (url === '/uncertain-form') {
      res.end(`<!doctype html><html><body>
        <form method="POST" action="/submit-uncertain">
          <label for="email">Email *</label>
          <input id="email" name="email" type="email" required />
          <button type="submit">Submit Application</button>
        </form>
      </body></html>`);
      return;
    }

    res.statusCode = 404;
    res.end('Not found');
  });

  return { server, getSubmissions: () => receivedSubmissions };
}

describe('JobApplicationBrowserEngine (real Chromium against controlled local fixtures)', () => {
  let server: Server;
  let baseUrl: string;
  let storageDir: string;
  let engine: JobApplicationBrowserEngine;

  beforeAll(async () => {
    storageDir = await mkdtemp(join(tmpdir(), 'job-app-e2e-'));
    const fixture = createFixtureServer();
    server = fixture.server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Unexpected server address');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const fallbackShell = process.env.LOCALAPPDATA
      ? join(
          process.env.LOCALAPPDATA,
          'ms-playwright',
          'chromium_headless_shell-1248',
          'chrome-headless-shell-win64',
          'chrome-headless-shell.exe',
        )
      : undefined;

    engine = new JobApplicationBrowserEngine({
      headless: true,
      allowedHosts: ['127.0.0.1'],
      navigationTimeoutMs: 15_000,
      documentStorage: new ApplicationDocumentStorage(storageDir),
      ...(fallbackShell && existsSync(fallbackShell) ? { executablePath: fallbackShell } : {}),
    });
  }, 30_000);

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(storageDir, { recursive: true, force: true });
  });

  it('prepares a generic form, uploads resume and cover letter once, leaves sensitive radio unanswered, and captures screenshots', async () => {
    const res = await engine.prepareApplication({
      applicationId: 'e2e-generic',
      applicationUrl: `${baseUrl}/generic-form`,
      candidate: testCandidate,
      resume: { filename: 'ada-resume.pdf', content: fakePdfBuffer, extension: 'pdf' },
      coverLetter: {
        text: 'Dear Hiring Team, I am excited to apply.',
        asset: {
          filename: 'cover-letter.txt',
          content: Buffer.from('Dear Hiring Team, I am excited to apply.', 'utf8'),
          extension: 'txt',
        },
      },
    });

    expect(res.challenge.detected).toBe(false);
    expect(res.platform).toBe('GENERIC');
    expect(res.steps.length).toBe(1);
    const step = res.steps[0];
    expect(step.resumeUploadConfirmed).toBe(true);
    expect(step.coverLetterUploaded).toBe(true);
    expect(step.filledFieldKeys).toEqual(expect.arrayContaining(['first_name', 'last_name', 'email', 'phone', 'linkedin']));

    const authAnswer = step.mappedAnswers.find((a) => a.fieldKey === 'work_auth');
    expect(authAnswer?.finalValue).toBeNull();
    expect(authAnswer?.needsReview).toBe(true);
    expect(res.screenshots.length).toBeGreaterThanOrEqual(2);
  }, 30_000);

  it('detects Greenhouse, Lever, and Ashby structured forms via DOM inspection', async () => {
    const gh = await engine.prepareApplication({
      applicationId: 'e2e-gh',
      applicationUrl: `${baseUrl}/greenhouse-form`,
      candidate: testCandidate,
      resume: { filename: 'ada-resume.pdf', content: fakePdfBuffer, extension: 'pdf' },
    });
    expect(gh.platform).toBe('GREENHOUSE');
    expect(gh.steps[0].resumeUploadConfirmed).toBe(true);

    const lever = await engine.prepareApplication({
      applicationId: 'e2e-lever',
      applicationUrl: `${baseUrl}/lever-form`,
      candidate: testCandidate,
      resume: { filename: 'ada-resume.pdf', content: fakePdfBuffer, extension: 'pdf' },
    });
    expect(lever.platform).toBe('LEVER');
    expect(lever.steps[0].resumeUploadConfirmed).toBe(true);

    const ashby = await engine.prepareApplication({
      applicationId: 'e2e-ashby',
      applicationUrl: `${baseUrl}/ashby-form`,
      candidate: testCandidate,
      resume: { filename: 'ada-resume.pdf', content: fakePdfBuffer, extension: 'pdf' },
    });
    expect(ashby.platform).toBe('ASHBY');
    expect(ashby.steps[0].resumeUploadConfirmed).toBe(true);
  }, 45_000);

  it('advances across a multi-step form and fills fields on step 2', async () => {
    const res = await engine.prepareApplication({
      applicationId: 'e2e-multistep',
      applicationUrl: `${baseUrl}/multistep-form`,
      candidate: testCandidate,
      resume: { filename: 'ada-resume.pdf', content: fakePdfBuffer, extension: 'pdf' },
    });
    expect(res.steps.length).toBe(2);
    expect(res.steps[0].filledFieldKeys).toEqual(expect.arrayContaining(['full_name', 'email']));
    expect(res.steps[1].filledFieldKeys).toEqual(expect.arrayContaining(['company', 'resume']));
    expect(res.steps[1].resumeUploadConfirmed).toBe(true);
  }, 30_000);

  it('detects form validation errors', async () => {
    const res = await engine.prepareApplication({
      applicationId: 'e2e-validation',
      applicationUrl: `${baseUrl}/validation-form`,
      candidate: testCandidate,
    });
    expect(res.steps[0].validationErrors.join(' ')).toMatch(/valid phone number/i);
  }, 30_000);

  it('pauses on CAPTCHA, OTP, and Login challenges without attempting bypass', async () => {
    const captcha = await engine.prepareApplication({
      applicationId: 'e2e-captcha',
      applicationUrl: `${baseUrl}/captcha-page`,
      candidate: testCandidate,
    });
    expect(captcha.challenge.detected).toBe(true);
    expect(captcha.challenge.challengeType).toBe('CAPTCHA');

    const otp = await engine.prepareApplication({
      applicationId: 'e2e-otp',
      applicationUrl: `${baseUrl}/otp-page`,
      candidate: testCandidate,
    });
    expect(otp.challenge.detected).toBe(true);
    expect(otp.challenge.challengeType).toBe('OTP');

    const login = await engine.prepareApplication({
      applicationId: 'e2e-login',
      applicationUrl: `${baseUrl}/login-page`,
      candidate: testCandidate,
    });
    expect(login.challenge.detected).toBe(true);
    expect(login.challenge.challengeType).toBe('LOGIN');
  }, 30_000);

  it('confirms submission only with reliable confirmation evidence and flags uncertain submissions', async () => {
    const answers = new Map<string, string | null>([
      ['first_name', 'Ada'],
      ['last_name', 'Lovelace'],
      ['email', 'ada@example.com'],
      ['phone', '+919876543210'],
      ['linkedin', 'https://linkedin.com/in/adalovelace'],
      ['work_mode', 'remote'],
      ['work_auth', 'yes'],
    ]);

    const confirmed = await engine.submitApprovedApplication({
      applicationId: 'e2e-submit-ok',
      applicationUrl: `${baseUrl}/generic-form`,
      answersByFieldKey: answers,
      resume: { filename: 'ada-resume.pdf', content: fakePdfBuffer, extension: 'pdf' },
    });
    expect(confirmed.confirmation.confirmed).toBe(true);
    expect(confirmed.confirmation.confirmationId).toBe('APP-987654');

    const uncertain = await engine.submitApprovedApplication({
      applicationId: 'e2e-submit-uncertain',
      applicationUrl: `${baseUrl}/uncertain-form`,
      answersByFieldKey: new Map([['email', 'ada@example.com']]),
    });
    expect(uncertain.confirmation.confirmed).toBe(false);
    expect(uncertain.confirmation.uncertain).toBe(true);
  }, 30_000);
});
