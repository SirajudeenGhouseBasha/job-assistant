export type MatchFactors = {
  technicalSkills: number;
  experienceRelevance: number;
  roleRelevance: number;
  locationAndWorkMode: number;
  educationAndEligibility: number;
  salaryAndEmployment: number;
};

export type MatchWeights = MatchFactors;

export function calculateMatchScore(factors: MatchFactors, weights: MatchWeights) {
  const entries = Object.entries(weights) as [keyof MatchWeights, number][];
  const totalWeight = entries.reduce((sum, [, weight]) => sum + weight, 0);
  if (totalWeight <= 0 || entries.some(([, weight]) => !Number.isFinite(weight) || weight <= 0)) {
    throw new Error('Matching weights must be positive finite numbers.');
  }
  const weightedScore =
    entries.reduce((sum, [factor, weight]) => {
      const value = factors[factor];
      if (!Number.isFinite(value) || value < 0 || value > 100)
        throw new Error(`Invalid match factor: ${factor}.`);
      return sum + value * weight;
    }, 0) / totalWeight;
  return Math.round(Math.min(100, Math.max(0, weightedScore)));
}

export function categoryForScore(score: number): 'EXCELLENT' | 'GOOD' | 'PARTIAL' | 'POOR' {
  if (score >= 85) return 'EXCELLENT';
  if (score >= 70) return 'GOOD';
  if (score >= 50) return 'PARTIAL';
  return 'POOR';
}
