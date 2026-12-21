import { describe, expect, it } from 'vitest';

import { RecruiterMessageClassifier } from './message-classifier.js';
import { extractDomain, extractEmailAddress, reconcileStatusFromClassification } from './tracker.types.js';

describe('RecruiterMessageClassifier & status reconciliation', () => {
  const classifier = new RecruiterMessageClassifier();

  it('classifies interview invitations, assessments, rejections, OOO, requests, and unrelated emails', () => {
    expect(
      classifier.classifyDeterministic('Interview Invitation', 'We would love to schedule a call for your technical interview.').classification,
    ).toBe('INTERVIEW_INVITATION');

    expect(
      classifier.classifyDeterministic('Next Steps', 'Please complete the coding assessment on HackerRank within 48 hours.').classification,
    ).toBe('ASSESSMENT_INVITATION');

    expect(
      classifier.classifyDeterministic('Application Update', 'Unfortunately, we will not be moving forward with your candidacy.').classification,
    ).toBe('REJECTION');

    expect(
      classifier.classifyDeterministic('Out of Office', 'Automatic reply: I am currently away on vacation.').classification,
    ).toBe('OUT_OF_OFFICE');

    expect(
      classifier.classifyDeterministic('Quick question', 'Could you please share your expected CTC and notice period?').classification,
    ).toBe('REQUEST_FOR_INFO');

    expect(
      classifier.classifyDeterministic('Order confirmation', 'Your receipt and shipping invoice are attached. Unsubscribe anytime.').classification,
    ).toBe('UNRELATED');
  });

  it('reconciles pipeline statuses conservatively and never invents confirmed interview schedules', () => {
    expect(reconcileStatusFromClassification('SUBMITTED', 'INTERVIEW_INVITATION')).toBe('RECRUITER_REPLIED');
    expect(reconcileStatusFromClassification('SUBMITTED', 'ASSESSMENT_INVITATION')).toBe('ASSESSMENT');
    expect(reconcileStatusFromClassification('SUBMITTED', 'REJECTION')).toBe('REJECTED');
    expect(reconcileStatusFromClassification('OFFER_RECEIVED', 'REJECTION')).toBeNull();
    expect(reconcileStatusFromClassification('SUBMITTED', 'OUT_OF_OFFICE')).toBeNull();
    expect(reconcileStatusFromClassification('INTERVIEW_SCHEDULED', 'POSITIVE_RESPONSE')).toBeNull();
  });

  it('extracts email addresses and filters generic domains', () => {
    expect(extractEmailAddress('Jane Recruiter <Jane.Doe@Acme.IO>')).toBe('jane.doe@acme.io');
    expect(extractDomain('jane.doe@acme.io')).toBe('acme.io');
    expect(extractDomain('person@gmail.com')).toBeNull();
  });
});
