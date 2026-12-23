import type { ApplicationFieldSemantic } from '@prisma/client';

import { FormFieldAnalyzer } from '../job-application/field-analyzer.js';
import { CandidateFieldMapper } from '../job-application/field-mapper.js';
import type { CandidateSnapshot, ExtractedFormField } from '../job-application/job-application.types.js';
import type {
  AnalyzedApplicationQuestion,
  ApplicationQuestionCategory,
} from './application-execution.types.js';
import {
  matchQuestionToBank,
  type ScreeningQuestionRecord,
} from './screening-questions-bank.service.js';

const CREDENTIAL_FIELD_PATTERN =
  /\b(password|passcode|otp|one[- ]?time|mfa|2fa|two[- ]?factor|verification\s*code|security\s*code|cvv|cvc|card\s*number|ssn|aadhaar|pan\s*number|bank\s*account)\b/i;

const RELOCATION_PATTERN = /\brelocat(e|ion)\b|willing\s*to\s*move|open\s*to\s*relocat/i;
const AVAILABILITY_PATTERN = /\bavailability\b|\bearliest\s*start\b|\bstart\s*date\b|when\s*can\s*you\s*(join|start)/i;
const PREVIOUS_EMPLOYMENT_PATTERN =
  /previous(ly)?\s*(employed|worked)|former\s*employee|worked\s*(here|for\s*us|at\s*this\s*company)\s*before/i;
const DECLARATION_PATTERN =
  /\b(certif(y|ication)|declare|consent|acknowledge|agree|terms|privacy\s*policy|background\s*check|equal\s*opportunity|demographic|veteran|disability|race|ethnicity|gender|pronouns)\b/i;

function classifyQuestionCategory(
  semantic: ApplicationFieldSemantic,
  label: string,
): ApplicationQuestionCategory {
  const lower = label.toLowerCase();
  if (RELOCATION_PATTERN.test(lower)) return 'RELOCATION';
  if (PREVIOUS_EMPLOYMENT_PATTERN.test(lower)) return 'PREVIOUS_EMPLOYMENT';
  if (DECLARATION_PATTERN.test(lower) || semantic === 'CONSENT_DECLARATION') return 'LEGAL_DECLARATION';
  if (AVAILABILITY_PATTERN.test(lower)) return 'AVAILABILITY';

  switch (semantic) {
    case 'FIRST_NAME':
    case 'LAST_NAME':
    case 'FULL_NAME':
    case 'CURRENT_LOCATION':
      return 'PERSONAL_INFO';
    case 'EMAIL':
    case 'PHONE':
      return 'CONTACT_INFO';
    case 'CURRENT_COMPANY':
    case 'CURRENT_DESIGNATION':
    case 'YEARS_OF_EXPERIENCE':
      return 'WORK_EXPERIENCE';
    case 'EDUCATION':
      return 'EDUCATION';
    case 'SKILLS':
      return 'TECHNICAL_SKILLS';
    case 'SALARY_EXPECTATION':
      return 'SALARY_EXPECTATIONS';
    case 'NOTICE_PERIOD':
      return 'NOTICE_PERIOD';
    case 'WORK_AUTHORIZATION':
    case 'SPONSORSHIP':
      return 'WORK_AUTHORIZATION';
    case 'LINKEDIN_URL':
    case 'GITHUB_URL':
    case 'PORTFOLIO_URL':
      return 'PORTFOLIO_LINKS';
    default:
      return 'CUSTOM_EMPLOYER_QUESTION';
  }
}

export class ApplicationQuestionAssistant {
  constructor(
    private readonly analyzer: FormFieldAnalyzer = new FormFieldAnalyzer(),
    private readonly mapper: CandidateFieldMapper = new CandidateFieldMapper(),
  ) {}

  async analyzeAndAnswer(params: {
    fields: ExtractedFormField[];
    candidate: CandidateSnapshot;
    selectedResumeFilename?: string | null;
    approvedCoverLetterText?: string | null;
    questionBank?: ScreeningQuestionRecord[];
  }): Promise<{
    questions: AnalyzedApplicationQuestion[];
    summary: {
      total: number;
      autoFillReady: number;
      missingInfoCount: number;
      declarationCount: number;
      unsupportedCount: number;
      sensitiveSkippedCount: number;
      requiresExplicitApprovalCount: number;
    };
  }> {
    // Filter out any credential/OTP/MFA inputs immediately so they are never processed or answered.
    const safeInputs: ExtractedFormField[] = [];
    const blockedFields: AnalyzedApplicationQuestion[] = [];

    for (const field of params.fields) {
      const text = `${field.label} ${field.htmlName ?? ''} ${field.htmlId ?? ''} ${field.autocomplete ?? ''}`;
      if (
        ['password', 'hidden', 'submit', 'button', 'reset'].includes(field.inputType.toLowerCase()) ||
        CREDENTIAL_FIELD_PATTERN.test(text)
      ) {
        blockedFields.push({
          fieldKey: field.fieldKey,
          selector: field.selector,
          label: field.label || field.fieldKey,
          inputType: field.inputType,
          required: field.required,
          semanticType: 'UNKNOWN',
          category: 'CUSTOM_EMPLOYER_QUESTION',
          isSensitive: true,
          isUnsupported: true,
          isDeclaration: false,
          requiresExplicitApproval: true,
          proposedAnswer: null,
          safeAutoFillValue: null,
          answerSource: 'UNANSWERED',
          confidence: 0,
          isMissingInfo: false,
          isUncertain: false,
          reviewReason: 'Credential, OTP, MFA, or protected personal identifier field is strictly skipped.',
          candidatePrompt: null,
        });
        continue;
      }
      safeInputs.push(field);
    }

    const analyzed = await this.analyzer.analyzeFields(safeInputs);
    const mapped = this.mapper.mapFields(analyzed, params.candidate, {
      selectedResumeFilename: params.selectedResumeFilename ?? null,
      approvedCoverLetterText: params.approvedCoverLetterText ?? null,
    });

    const analyzedQuestions: AnalyzedApplicationQuestion[] = analyzed.map((field) => {
      const answer = mapped.find((m) => m.fieldKey === field.fieldKey);
      const category = classifyQuestionCategory(field.semanticType, field.label);
      const isDeclaration =
        category === 'LEGAL_DECLARATION' || field.semanticType === 'CONSENT_DECLARATION';
      const isPersonalJudgment =
        isDeclaration ||
        category === 'WORK_AUTHORIZATION' ||
        category === 'RELOCATION' ||
        category === 'PREVIOUS_EMPLOYMENT' ||
        category === 'SALARY_EXPECTATIONS';
      const isUnsupported =
        field.inputType === 'date' && !answer?.finalValue
          ? true
          : field.semanticType === 'UNKNOWN' && !answer?.finalValue;

      const bankMatch =
        !field.isSensitive && !isDeclaration && params.questionBank?.length
          ? matchQuestionToBank(field.label, params.questionBank)
          : null;

      // Only VERIFIED, non-outdated, high-confidence answers from the bank may auto-fill non-sensitive fields.
      const bankAutoFill =
        bankMatch &&
        bankMatch.canAutoFill &&
        !field.isSensitive &&
        !isDeclaration &&
        !isPersonalJudgment
          ? bankMatch.record.answer
          : null;

      const resolvedProposed =
        field.isSensitive || isDeclaration
          ? null
          : bankMatch
            ? bankMatch.record.answer
            : answer?.proposedValue ?? null;

      const safeAutoFillValue =
        field.isSensitive || isDeclaration || isPersonalJudgment
          ? null
          : bankAutoFill ?? answer?.finalValue ?? null;

      const isMissingInfo = !resolvedProposed && !field.isSensitive;
      const isUncertain =
        !field.isSensitive &&
        ((bankMatch !== null && !bankMatch.canAutoFill) ||
          (bankMatch === null &&
            Boolean(answer?.needsReview) &&
            (Boolean(answer?.proposedValue) || category === 'CUSTOM_EMPLOYER_QUESTION')));
      const requiresExplicitApproval =
        field.isSensitive ||
        isDeclaration ||
        isPersonalJudgment ||
        (bankMatch ? !bankMatch.canAutoFill : Boolean(answer?.needsReview));

      const candidatePrompt =
        !safeAutoFillValue && (field.required || isMissingInfo || isDeclaration || isPersonalJudgment)
          ? isDeclaration
            ? `Review and confirm this declaration yourself: "${field.label}"`
            : `Provide your truthful answer for "${field.label}" (not fabricated automatically).`
          : null;

      return {
        fieldKey: field.fieldKey,
        selector: field.selector,
        label: field.label,
        inputType: field.inputType,
        required: field.required,
        semanticType: field.semanticType,
        category,
        isSensitive: field.isSensitive || isDeclaration,
        isUnsupported,
        isDeclaration,
        requiresExplicitApproval,
        proposedAnswer: resolvedProposed,
        safeAutoFillValue,
        answerSource:
          field.isSensitive || isDeclaration
            ? 'UNANSWERED'
            : bankMatch
              ? bankMatch.effectiveStatus === 'VERIFIED'
                ? 'USER_INPUT'
                : 'UNANSWERED'
              : answer?.source === 'AI_SUGGESTED'
                ? 'UNANSWERED'
                : answer?.source ?? 'UNANSWERED',
        confidence:
          field.isSensitive || isDeclaration
            ? 0
            : bankMatch
              ? bankMatch.confidence
              : answer?.confidence ?? 0,
        isMissingInfo,
        isUncertain,
        reviewReason: bankMatch?.reason ?? answer?.reviewReason ?? null,
        candidatePrompt,
      };
    });

    const questions = [...analyzedQuestions, ...blockedFields];
    return {
      questions,
      summary: {
        total: questions.length,
        autoFillReady: questions.filter((q) => Boolean(q.safeAutoFillValue)).length,
        missingInfoCount: questions.filter((q) => q.isMissingInfo && !q.isSensitive).length,
        declarationCount: questions.filter((q) => q.isDeclaration).length,
        unsupportedCount: questions.filter((q) => q.isUnsupported).length,
        sensitiveSkippedCount: questions.filter((q) => q.isSensitive).length,
        requiresExplicitApprovalCount: questions.filter((q) => q.requiresExplicitApproval).length,
      },
    };
  }
}
