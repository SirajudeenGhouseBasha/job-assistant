type ExplanationInput = {
  matchingSkills: string[];
  missingRequiredSkills: string[];
  missingPreferredSkills: string[];
  candidateExperienceYears: number | null;
  preferredMinimumExperience: number | null;
  minimumExperience: number | null;
  maximumExperience: number | null;
  candidateTitles: string[];
  preferredJobTitles: string[];
  location: string | null;
  workArrangement: string | null;
  preferredLocations: string[];
  preferredWorkModes: string[];
  educationRequirement: boolean;
  educationMatched: boolean | null;
  salaryPreferenceAvailable: boolean;
  salaryMatched: boolean | null;
};

export function generateMatchingExplanation(input: ExplanationInput) {
  const matchingReasons: string[] = [];
  const concerns: string[] = [];

  if (input.matchingSkills.length) {
    matchingReasons.push(`Profile or resume evidence confirms ${input.matchingSkills.join(', ')}.`);
  }
  if (input.candidateExperienceYears != null && input.minimumExperience != null) {
    if (input.candidateExperienceYears >= input.minimumExperience) {
      matchingReasons.push(
        `The profile indicates ${input.candidateExperienceYears} years of experience against a ${input.minimumExperience}-year minimum.`,
      );
    }
  } else if (
    input.candidateExperienceYears != null &&
    input.maximumExperience != null &&
    input.candidateExperienceYears <= input.maximumExperience
  ) {
    matchingReasons.push(
      `The profile indicates ${input.candidateExperienceYears} years, within the posted experience range.`,
    );
  }
  if (
    input.preferredMinimumExperience != null &&
    input.maximumExperience != null &&
    input.maximumExperience >= input.preferredMinimumExperience
  ) {
    matchingReasons.push(
      `The posted experience range includes the saved ${input.preferredMinimumExperience}-year preference.`,
    );
  }
  if (input.candidateTitles.length && input.preferredJobTitles.length) {
    matchingReasons.push(
      `Role relevance was compared with saved titles and profile roles (${input.preferredJobTitles.join(', ')}).`,
    );
  }
  const locationMatches =
    input.location &&
    input.preferredLocations.some(
      (location) =>
        input.location!.toLocaleLowerCase().includes(location.toLocaleLowerCase()) ||
        location.toLocaleLowerCase().includes(input.location!.toLocaleLowerCase()),
    );
  if (locationMatches)
    matchingReasons.push(
      `The posted location (${input.location}) matches a saved location preference.`,
    );
  if (input.workArrangement && input.preferredWorkModes.includes(input.workArrangement)) {
    matchingReasons.push(
      `The ${input.workArrangement.toLocaleLowerCase()} work arrangement matches a saved preference.`,
    );
  }
  if (input.educationRequirement && input.educationMatched === true) {
    matchingReasons.push('Recorded education matches the stated degree requirement.');
  }
  if (input.salaryPreferenceAvailable && input.salaryMatched === true) {
    matchingReasons.push('The posted salary range aligns with the saved salary preference.');
  }

  if (input.missingRequiredSkills.length) {
    concerns.push(
      `Required skills not confirmed in the profile or extracted resume: ${input.missingRequiredSkills.join(', ')}.`,
    );
  }
  if (input.missingPreferredSkills.length) {
    concerns.push(
      `Preferred skills not confirmed in the profile or extracted resume: ${input.missingPreferredSkills.join(', ')}.`,
    );
  }
  if (
    input.candidateExperienceYears != null &&
    input.minimumExperience != null &&
    input.candidateExperienceYears < input.minimumExperience
  ) {
    concerns.push(
      `The role requests ${input.minimumExperience}+ years; the profile indicates ${input.candidateExperienceYears} years.`,
    );
  }
  if (
    input.preferredMinimumExperience != null &&
    input.maximumExperience != null &&
    input.maximumExperience < input.preferredMinimumExperience
  ) {
    concerns.push(
      `The posted experience range ends below the saved ${input.preferredMinimumExperience}-year preference.`,
    );
  }
  if (input.salaryPreferenceAvailable && input.salaryMatched === false) {
    concerns.push(
      'The posted salary range does not overlap the saved salary preference or expectation.',
    );
  }

  if (!matchingReasons.length)
    matchingReasons.push(
      'The score uses the available profile and posting details; no specific matching evidence was confirmed.',
    );
  return { matchingReasons, concerns };
}
