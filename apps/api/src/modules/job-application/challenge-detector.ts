import type { Page } from 'playwright';

import type { ChallengeDetectionResult, ExtractedFormField } from './job-application.types.js';

export interface ChallengeSignalsInput {
  url: string;
  pageTitle: string;
  bodyText: string;
  iframeSrcs: string[];
  hasCaptchaElement: boolean;
  hasPasswordInput: boolean;
  hasOtpInput: boolean;
  hasLoginFormText: boolean;
  httpStatus?: number | null;
}

export function evaluateChallengeSignals(input: ChallengeSignalsInput): ChallengeDetectionResult {
  const text = `${input.pageTitle}\n${input.bodyText}`.toLowerCase();
  const iframes = input.iframeSrcs.map((src) => src.toLowerCase());
  const indicators: string[] = [];

  const captchaIframe = iframes.some((src) =>
    /recaptcha|hcaptcha|challenges\.cloudflare\.com|turnstile|arkoselabs|funcaptcha|geetest/.test(
      src,
    ),
  );
  const captchaText =
    /verify you are human|i am not a robot|complete the captcha|security check.*captcha|prove you are human|cloudflare ray id|attention required/.test(
      text,
    );
  if (input.hasCaptchaElement || captchaIframe || captchaText) {
    if (input.hasCaptchaElement) indicators.push('captcha-element');
    if (captchaIframe) indicators.push('captcha-iframe');
    if (captchaText) indicators.push('captcha-text');
    return {
      detected: true,
      challengeType: 'CAPTCHA',
      details:
        'A CAPTCHA or human-verification challenge was detected. Automation is paused; complete it manually in the browser before resuming.',
      indicators,
    };
  }

  const antiBotText =
    /checking your browser before accessing|just a moment\.\.\.|ddos protection by|access to this page has been denied|bot detection|unusual traffic from your computer|blocked by security/.test(
      text,
    );
  if (antiBotText) {
    indicators.push('anti-bot-text');
    return {
      detected: true,
      challengeType: 'ANTI_BOT',
      details:
        'An anti-bot protection page was detected. Automation is paused and will not attempt to evade it.',
      indicators,
    };
  }

  const otpText =
    /enter (the )?(6[- ]digit|one[- ]time|verification|security|otp) code|one[- ]time passcode|sent a verification code|verify your (email|phone) with the code|enter otp/.test(
      text,
    );
  if (input.hasOtpInput || otpText) {
    if (input.hasOtpInput) indicators.push('otp-input');
    if (otpText) indicators.push('otp-text');
    return {
      detected: true,
      challengeType: 'OTP',
      details:
        'An OTP or verification code prompt was detected. Complete verification manually before resuming.',
      indicators,
    };
  }

  const mfaText =
    /two[- ]factor authentication|multi[- ]factor authentication|2fa code|authenticator app|approve this sign[- ]in/.test(
      text,
    );
  if (mfaText) {
    indicators.push('mfa-text');
    return {
      detected: true,
      challengeType: 'MFA',
      details:
        'A multi-factor authentication challenge was detected. Complete MFA manually before resuming.',
      indicators,
    };
  }

  if (input.hasPasswordInput || (input.hasLoginFormText && /sign in|log in|login to apply/.test(text))) {
    if (input.hasPasswordInput) indicators.push('password-input');
    if (input.hasLoginFormText) indicators.push('login-text');
    return {
      detected: true,
      challengeType: 'LOGIN',
      details:
        'A login wall was detected. Sign in manually in the browser; credentials are never collected or stored.',
      indicators,
    };
  }

  const paywallText =
    /subscribe to continue|upgrade your plan to apply|premium membership required|paywall|purchase access/.test(
      text,
    );
  if (paywallText) {
    indicators.push('paywall-text');
    return {
      detected: true,
      challengeType: 'PAYWALL',
      details: 'A paywall or subscription requirement was detected. Automation is paused.',
      indicators,
    };
  }

  if (
    input.httpStatus === 401 ||
    input.httpStatus === 403 ||
    /access denied|you do not have permission|forbidden|unauthorized access|403 forbidden/.test(
      text,
    )
  ) {
    if (input.httpStatus === 401 || input.httpStatus === 403) {
      indicators.push(`http-${input.httpStatus}`);
    } else {
      indicators.push('access-restricted-text');
    }
    return {
      detected: true,
      challengeType: 'ACCESS_RESTRICTED',
      details: 'Access to this application page is restricted. Automation is paused.',
      indicators,
    };
  }

  return { detected: false, challengeType: 'NONE', details: null, indicators: [] };
}

export async function detectChallengeOnPage(
  page: Page,
  fields: ExtractedFormField[] = [],
  httpStatus?: number | null,
): Promise<ChallengeDetectionResult> {
  const signals = await page
    .evaluate(() => {
      const iframeSrcs = Array.from(document.querySelectorAll('iframe'))
        .map((frame) => frame.getAttribute('src') || frame.getAttribute('title') || '')
        .filter(Boolean);
      const hasCaptchaElement = Boolean(
        document.querySelector(
          '.g-recaptcha, .h-captcha, .cf-turnstile, [data-sitekey], [id*="captcha" i], [class*="captcha" i], [data-testid*="captcha" i]',
        ),
      );
      const hasPasswordInput = Boolean(
        document.querySelector('input[type="password"]:not([hidden])'),
      );
      const hasOtpInput = Boolean(
        document.querySelector(
          'input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i], input[name*="verification_code" i], input[id*="verification_code" i], input[name*="2fa" i], input[name*="mfa" i]',
        ),
      );
      const formTexts = Array.from(document.querySelectorAll('form, h1, h2, [role="dialog"]'))
        .map((el) => (el.textContent || '').trim())
        .join(' ')
        .slice(0, 3_000)
        .toLowerCase();
      const hasLoginFormText = /sign in|log in|login to continue|login to apply|create an account to apply/.test(
        formTexts,
      );
      return {
        url: location.href,
        pageTitle: document.title.slice(0, 300),
        bodyText: (document.body?.innerText || '').slice(0, 8_000),
        iframeSrcs,
        hasCaptchaElement,
        hasPasswordInput,
        hasOtpInput,
        hasLoginFormText,
      };
    })
    .catch(() => ({
      url: page.url(),
      pageTitle: '',
      bodyText: '',
      iframeSrcs: [] as string[],
      hasCaptchaElement: false,
      hasPasswordInput: false,
      hasOtpInput: false,
      hasLoginFormText: false,
    }));

  const fieldHasPassword = fields.some((field) => field.inputType === 'password');
  const fieldHasOtp = fields.some((field) =>
    /otp|one[- ]time|verification code|2fa|mfa/i.test(
      `${field.label} ${field.htmlName ?? ''} ${field.htmlId ?? ''} ${field.autocomplete ?? ''}`,
    ),
  );

  return evaluateChallengeSignals({
    ...signals,
    hasPasswordInput: signals.hasPasswordInput || fieldHasPassword,
    hasOtpInput: signals.hasOtpInput || fieldHasOtp,
    httpStatus,
  });
}
