import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/app-error.js';
import type { z } from 'zod';

import { educationSchema, preferenceSchema, profileSchema, skillSchema, workExperienceSchema } from './candidate.schemas.js';

const profileInclude = { educations: true, workExperiences: true, skills: true, jobPreference: true, resumes: true } as const;

export class CandidateService {
  async getProfile(candidateProfileId?: string) {
    return candidateProfileId
      ? prisma.candidateProfile.findUnique({ where: { id: candidateProfileId }, include: profileInclude })
      : prisma.candidateProfile.findFirst({ include: profileInclude });
  }

  async saveProfile(input: z.infer<typeof profileSchema>, candidateProfileId?: string) {
    const existing = candidateProfileId
      ? await prisma.candidateProfile.findUnique({ where: { id: candidateProfileId } })
      : await prisma.candidateProfile.findFirst();
    return existing
      ? prisma.candidateProfile.update({ where: { id: existing.id }, data: input, include: profileInclude })
      : prisma.candidateProfile.create({ data: input, include: profileInclude });
  }

  async addEducation(input: z.infer<typeof educationSchema>, candidateProfileId?: string) {
    return prisma.education.create({ data: { ...input, candidateProfileId: await this.profileId(candidateProfileId) } });
  }
  async updateEducation(id: string, input: z.infer<typeof educationSchema>, candidateProfileId?: string) {
    await this.ensureOwned('education', id, candidateProfileId);
    return prisma.education.update({ where: { id }, data: input });
  }
  async deleteEducation(id: string, candidateProfileId?: string) {
    await this.ensureOwned('education', id, candidateProfileId);
    await prisma.education.delete({ where: { id } });
  }

  async addExperience(input: z.infer<typeof workExperienceSchema>, candidateProfileId?: string) {
    return prisma.workExperience.create({ data: { ...input, candidateProfileId: await this.profileId(candidateProfileId) } });
  }
  async updateExperience(id: string, input: z.infer<typeof workExperienceSchema>, candidateProfileId?: string) {
    await this.ensureOwned('workExperience', id, candidateProfileId);
    return prisma.workExperience.update({ where: { id }, data: input });
  }
  async deleteExperience(id: string, candidateProfileId?: string) {
    await this.ensureOwned('workExperience', id, candidateProfileId);
    await prisma.workExperience.delete({ where: { id } });
  }

  async addSkill(input: z.infer<typeof skillSchema>, candidateProfileId?: string) {
    return prisma.skill.create({ data: { ...input, candidateProfileId: await this.profileId(candidateProfileId) } });
  }
  async updateSkill(id: string, input: z.infer<typeof skillSchema>, candidateProfileId?: string) {
    await this.ensureOwned('skill', id, candidateProfileId);
    return prisma.skill.update({ where: { id }, data: input });
  }
  async deleteSkill(id: string, candidateProfileId?: string) {
    await this.ensureOwned('skill', id, candidateProfileId);
    await prisma.skill.delete({ where: { id } });
  }

  async getPreferences(candidateProfileId?: string) {
    const profileId = await this.profileId(candidateProfileId);
    return prisma.jobPreference.findUnique({ where: { candidateProfileId: profileId } });
  }
  async savePreferences(input: z.infer<typeof preferenceSchema>, candidateProfileId?: string) {
    const resolvedId = await this.profileId(candidateProfileId);
    return prisma.jobPreference.upsert({ where: { candidateProfileId: resolvedId }, create: { ...input, candidateProfileId: resolvedId }, update: input });
  }

  private async profileId(scopedId?: string) {
    if (scopedId) return scopedId;
    const profile = await prisma.candidateProfile.findFirst({ select: { id: true } });
    if (!profile) throw new AppError(409, 'Create the candidate profile before adding related information.');
    return profile.id;
  }
  private async ensureOwned(kind: 'education' | 'workExperience' | 'skill', id: string, scopedId?: string) {
    const profileId = await this.profileId(scopedId);
    const record = kind === 'education'
      ? await prisma.education.findUnique({ where: { id }, select: { candidateProfileId: true } })
      : kind === 'workExperience'
        ? await prisma.workExperience.findUnique({ where: { id }, select: { candidateProfileId: true } })
        : await prisma.skill.findUnique({ where: { id }, select: { candidateProfileId: true } });
    if (!record || record.candidateProfileId !== profileId) throw new AppError(404, 'Record not found.');
  }
}
