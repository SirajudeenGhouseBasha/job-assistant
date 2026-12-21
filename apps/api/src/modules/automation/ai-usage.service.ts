import { prisma } from '../../lib/prisma.js';
import { dateKeyUtc } from './automation.types.js';

const DEFAULT_COST_PER_1K_TOKENS_USD: Record<string, { prompt: number; completion: number }> = {
  default: { prompt: 0.0005, completion: 0.0015 },
  'gpt-4o-mini': { prompt: 0.00015, completion: 0.0006 },
  'gpt-4o': { prompt: 0.0025, completion: 0.01 },
};

export function estimateAiCostUsd(
  model: string,
  promptTokens: number,
  completionTokens: number,
): number {
  const rates = DEFAULT_COST_PER_1K_TOKENS_USD[model] ?? DEFAULT_COST_PER_1K_TOKENS_USD.default;
  const cost = (promptTokens / 1_000) * rates.prompt + (completionTokens / 1_000) * rates.completion;
  return Number(cost.toFixed(6));
}

export class AiUsageService {
  async recordUsage(input: {
    candidateProfileId: string;
    module: string;
    model: string;
    promptTokens: number;
    completionTokens: number;
    date?: Date;
  }) {
    const estimatedCostUsd = estimateAiCostUsd(
      input.model,
      input.promptTokens,
      input.completionTokens,
    );
    return prisma.aiUsageLog.create({
      data: {
        candidateProfileId: input.candidateProfileId,
        dateKey: dateKeyUtc(input.date),
        module: input.module,
        model: input.model,
        promptTokens: input.promptTokens,
        completionTokens: input.completionTokens,
        estimatedCostUsd,
      },
    });
  }

  async getDailyUsage(candidateProfileId: string, date: Date = new Date()) {
    const dateKey = dateKeyUtc(date);
    const logs = await prisma.aiUsageLog.findMany({
      where: { candidateProfileId, dateKey },
    });
    const requests = logs.length;
    const promptTokens = logs.reduce((sum, l) => sum + l.promptTokens, 0);
    const completionTokens = logs.reduce((sum, l) => sum + l.completionTokens, 0);
    const estimatedCostUsd = Number(
      logs.reduce((sum, l) => sum + Number(l.estimatedCostUsd), 0).toFixed(6),
    );
    const byModule = logs.reduce<Record<string, number>>((acc, l) => {
      acc[l.module] = (acc[l.module] ?? 0) + 1;
      return acc;
    }, {});

    return { dateKey, requests, promptTokens, completionTokens, estimatedCostUsd, byModule };
  }

  async canMakeRequest(candidateProfileId: string, dailyLimit: number): Promise<boolean> {
    if (dailyLimit <= 0) return false;
    const usage = await this.getDailyUsage(candidateProfileId);
    return usage.requests < dailyLimit;
  }
}
