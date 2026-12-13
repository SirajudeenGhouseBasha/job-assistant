export type SkillGap = {
  matchingSkills: string[];
  missingRequiredSkills: string[];
  missingPreferredSkills: string[];
};

function normalizeSkill(value: string) {
  return value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9+#.]+/g, '')
    .trim();
}

export function analyzeSkillGaps(
  candidateSkills: string[],
  resumeText: string[],
  requiredSkills: string[],
  preferredSkills: string[],
  resumeSkills: string[] = [],
): SkillGap {
  const knownSkills = new Set(candidateSkills.map(normalizeSkill).filter(Boolean));
  const resumeEvidence = resumeText.join('\n').toLocaleLowerCase();
  const resumeSkillEvidence = resumeSkills.join('\n').toLocaleLowerCase();
  const containsPhrase = (text: string, value: string) => {
    const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^a-z0-9+#.])${escaped}($|[^a-z0-9+#.])`, 'i').test(text);
  };
  const isKnown = (skill: string) => {
    const normalized = normalizeSkill(skill);
    return (
      knownSkills.has(normalized) ||
      containsPhrase(resumeSkillEvidence, skill) ||
      (normalized.length > 2 && containsPhrase(resumeEvidence, skill))
    );
  };
  const unique = (skills: string[]) => [
    ...new Map(skills.map((skill) => [normalizeSkill(skill), skill])).values(),
  ];
  const required = unique(requiredSkills);
  const preferred = unique(preferredSkills).filter(
    (skill) =>
      !required.some((requiredSkill) => normalizeSkill(requiredSkill) === normalizeSkill(skill)),
  );
  const matchingSkills = unique([...required, ...preferred].filter(isKnown));
  return {
    matchingSkills,
    missingRequiredSkills: required.filter((skill) => !isKnown(skill)),
    missingPreferredSkills: preferred.filter((skill) => !isKnown(skill)),
  };
}
