import { createHash } from 'node:crypto';
import { chromium, type Browser, type Page } from 'playwright';

import { env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import { prisma } from '../../lib/prisma.js';

type Field = { label: string; name: string; type: string; required: boolean; value: string | null };
type FormSnapshot = {
  url: string;
  title: string;
  fields: Field[];
  submitLabel: string | null;
  capturedAt: string;
};
type Session = { browser: Browser; page: Page };
const sessions = new Map<string, Session>();

function snapshotHash(snapshot: FormSnapshot) {
  return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
}
function visibleValue(value: string, type: string) {
  return ['password', 'file'].includes(type) ? null : value.slice(0, 2_000);
}

export class ApplicationAutomationService {
  async start(jobId: string) {
    if (!env.BROWSER_AUTOMATION_ENABLED)
      throw new AppError(
        503,
        'Browser automation is disabled. Set BROWSER_AUTOMATION_ENABLED=true to enable local, approval-first workflows.',
      );
    const candidate = await this.candidate();
    const job = await prisma.job.findUnique({ where: { id: jobId } });
    if (!job) throw new AppError(404, 'Job not found.');
    const targetUrl = this.targetUrl(job.applicationUrl ?? job.originalUrl);
    const targetHost = new URL(targetUrl).hostname.toLowerCase();
    const workflow = await prisma.applicationWorkflow.create({
      data: {
        candidateProfileId: candidate.id,
        jobId,
        companyId: job.companyId,
        targetUrl,
        targetHost,
        status: 'DRAFT',
      },
    });
    try {
      const browser = await chromium.launch({ headless: env.BROWSER_AUTOMATION_HEADLESS });
      const page = await browser.newPage();
      sessions.set(workflow.id, { browser, page });
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      return this.capture(workflow.id);
    } catch (error) {
      await this.fail(workflow.id, error);
      throw new AppError(
        502,
        `Could not open the application site: ${error instanceof Error ? error.message : 'browser error'}`,
      );
    }
  }

  async capture(id: string) {
    const workflow = await this.owned(id);
    const session = sessions.get(id);
    if (!session)
      throw new AppError(
        409,
        'The browser session is no longer available. Start a new application workflow.',
      );
    const snapshot = await this.readSnapshot(session.page);
    const requiresManualLogin = await this.needsManualIntervention(session.page, snapshot);
    return prisma.applicationWorkflow.update({
      where: { id },
      data: {
        formSnapshot: snapshot as any,
        status: requiresManualLogin ? 'LOGIN_REQUIRED' : 'DRAFT',
        failureReason: requiresManualLogin
          ? 'Complete sign-in or any CAPTCHA yourself in the visible browser, then refresh the form snapshot.'
          : null,
      },
      select: this.publicFields,
    });
  }

  async requestApproval(id: string) {
    const workflow = await this.owned(id);
    if (!workflow.formSnapshot)
      throw new AppError(409, 'Capture the current form before requesting approval.');
    const session = sessions.get(id);
    if (!session)
      throw new AppError(
        409,
        'The browser session is no longer available. Start a new application workflow.',
      );
    const snapshot = await this.readSnapshot(session.page);
    if (await this.needsManualIntervention(session.page, snapshot))
      throw new AppError(
        409,
        'Complete the site login or CAPTCHA yourself before requesting approval.',
      );
    return prisma.applicationWorkflow.update({
      where: { id },
      data: {
        formSnapshot: snapshot as any,
        approvalHash: snapshotHash(snapshot),
        status: 'AWAITING_APPROVAL',
        failureReason: null,
      },
      select: this.publicFields,
    });
  }

  async approve(id: string) {
    const workflow = await this.owned(id);
    if (workflow.status !== 'AWAITING_APPROVAL' || !workflow.approvalHash)
      throw new AppError(409, 'Request approval after reviewing the current form first.');
    return prisma.applicationWorkflow.update({
      where: { id },
      data: { status: 'APPROVED' },
      select: this.publicFields,
    });
  }

  async submit(id: string) {
    const workflow = await this.owned(id);
    if (workflow.status !== 'APPROVED' || !workflow.approvalHash)
      throw new AppError(
        409,
        'The exact current form must be explicitly approved before submission.',
      );
    const session = sessions.get(id);
    if (!session)
      throw new AppError(
        409,
        'The browser session is no longer available. Start a new application workflow.',
      );
    const current = await this.readSnapshot(session.page);
    if (snapshotHash(current) !== workflow.approvalHash)
      throw new AppError(
        409,
        'The form changed after approval. Review and approve the current form again.',
      );
    if (await this.needsManualIntervention(session.page, current))
      throw new AppError(
        409,
        'The site needs manual login or CAPTCHA completion; no automatic bypass is available.',
      );
    await prisma.applicationWorkflow.update({ where: { id }, data: { status: 'RUNNING' } });
    try {
      const submit = session.page.locator('button[type="submit"], input[type="submit"]').first();
      if ((await submit.count()) === 0) throw new Error('No submit control was found.');
      await submit.click({ timeout: 10_000 });
      await session.page.waitForTimeout(1_000);
      const after = await this.readSnapshot(session.page);
      const result = await prisma.applicationWorkflow.update({
        where: { id },
        data: {
          status: 'SUBMITTED',
          submittedAt: new Date(),
          formSnapshot: after as any,
          failureReason: null,
        },
        select: this.publicFields,
      });
      await this.closeSession(id);
      return result;
    } catch (error) {
      await this.fail(id, error);
      throw new AppError(
        502,
        `The site did not accept the submission: ${error instanceof Error ? error.message : 'browser error'}`,
      );
    }
  }

  async cancel(id: string) {
    await this.owned(id);
    await this.closeSession(id);
    return prisma.applicationWorkflow.update({
      where: { id },
      data: { status: 'CANCELLED', approvalHash: null },
      select: this.publicFields,
    });
  }

  async get(id: string) {
    return this.owned(id);
  }

  private targetUrl(value: string) {
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw new AppError(400, 'The job does not have a valid application URL.');
    }
    if (!['http:', 'https:'].includes(parsed.protocol))
      throw new AppError(400, 'Application URL must use HTTP or HTTPS.');
    const host = parsed.hostname.toLowerCase();
    const allowed = env.BROWSER_AUTOMATION_ALLOWED_HOSTS.some(
      (entry) => host === entry || host.endsWith(`.${entry}`),
    );
    if (!allowed)
      throw new AppError(403, 'This application host is not in BROWSER_AUTOMATION_ALLOWED_HOSTS.');
    return parsed.toString();
  }
  private async readSnapshot(page: Page): Promise<FormSnapshot> {
    return page.evaluate(() => {
      const labelFor = (input: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement) => {
        const byFor = input.id
          ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`)?.textContent
          : '';
        const parent = input.closest('label')?.textContent;
        return (
          byFor ||
          parent ||
          input.getAttribute('aria-label') ||
          input.getAttribute('name') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200);
      };
      const fields = Array.from(
        document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
          'input, textarea, select',
        ),
      )
        .filter((input) => input.type !== 'hidden')
        .map((input) => ({
          label: labelFor(input),
          name: input.name || input.id || '',
          type:
            input instanceof HTMLTextAreaElement
              ? 'textarea'
              : input instanceof HTMLSelectElement
                ? 'select'
                : input.type || 'text',
          required: input.required,
          value: ['password', 'file'].includes(input.type)
            ? null
            : (input.value || '').slice(0, 2_000),
        }));
      const submit = document.querySelector<HTMLInputElement | HTMLButtonElement>(
        'button[type="submit"], input[type="submit"]',
      );
      return {
        url: location.href,
        title: document.title.slice(0, 300),
        fields,
        submitLabel:
          (submit?.textContent || (submit as HTMLInputElement | null)?.value || '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 200) || null,
        capturedAt: new Date().toISOString(),
      };
    });
  }
  private async needsManualIntervention(page: Page, snapshot: FormSnapshot) {
    const pageText = (
      await page
        .locator('body')
        .innerText({ timeout: 5_000 })
        .catch(() => '')
    ).toLowerCase();
    return (
      snapshot.fields.some((field) => field.type === 'password') ||
      /captcha|recaptcha|hcaptcha|verify you are human|sign in|log in/.test(pageText)
    );
  }
  private async candidate() {
    const candidate = await prisma.candidateProfile.findFirst({ select: { id: true } });
    if (!candidate)
      throw new AppError(
        409,
        'Create a candidate profile before starting an application workflow.',
      );
    return candidate;
  }
  private readonly publicFields = {
    id: true,
    jobId: true,
    targetUrl: true,
    targetHost: true,
    status: true,
    formSnapshot: true,
    submittedAt: true,
    failureReason: true,
    createdAt: true,
    updatedAt: true,
  } as const;
  private async owned(id: string) {
    const candidate = await this.candidate();
    const workflow = await prisma.applicationWorkflow.findUnique({
      where: { id },
      select: { ...this.publicFields, candidateProfileId: true, approvalHash: true },
    });
    if (!workflow || workflow.candidateProfileId !== candidate.id)
      throw new AppError(404, 'Application workflow not found.');
    return workflow;
  }
  private async closeSession(id: string) {
    const session = sessions.get(id);
    sessions.delete(id);
    await session?.browser.close().catch(() => undefined);
  }
  private async fail(id: string, error: unknown) {
    await this.closeSession(id);
    await prisma.applicationWorkflow.updateMany({
      where: { id },
      data: {
        status: 'FAILED',
        failureReason: (error instanceof Error ? error.message : 'Browser workflow failed.').slice(
          0,
          2_000,
        ),
      },
    });
  }
}
