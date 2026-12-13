import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/app-error.js';
import type { z } from 'zod';

import { educationSchema, preferenceSchema, profileSchema, skillSchema, workExperienceSchema } from './candidate.schemas.js';

const profileInclude = { educations: true, workExperiences: true, skills: true, jobPreference: true, resumes: true } as const;

export class CandidateService {
  async getProfile() {
    return prisma.candidateProfile.findFirst({ include: profileInclude });
  }

  async saveProfile(input: z.infer<typeof profileSchema>) {
    const existing = await prisma.candidateProfile.findFirst();
    return existing
      ? prisma.candidateProfile.update({ where: { id: existing.id }, data: input, include: profileInclude })
      : prisma.candidateProfile.create({ data: input, include: profileInclude });
  }

  async addEducation(input: z.infer<typeof educationSchema>) {
    return prisma.education.create({ data: { ...input, candidateProfileId: await this.profileId() } });
  }
  async updateEducation(id: string, input: z.infer<typeof educationSchema>) {
    await this.ensureOwned('education', id);
    return prisma.education.update({ where: { id }, data: input });
  }
  async deleteEducation(id: string) { await this.ensureOwned('education', id); await prisma.education.delete({ where: { id } }); }

  async addExperience(input: z.infer<typeof workExperienceSchema>) {
    return prisma.workExperience.create({ data: { ...input, candidateProfileId: await this.profileId() } });
  }
  async updateExperience(id: string, input: z.infer<typeof workExperienceSchema>) {
    await this.ensureOwned('workExperience', id);
    return prisma.workExperience.update({ where: { id }, data: input });
  }
  async deleteExperience(id: string) { await this.ensureOwned('workExperience', id); await prisma.workExperience.delete({ where: { id } }); }

  async addSkill(input: z.infer<typeof skillSchema>) {
    return prisma.skill.create({ data: { ...input, candidateProfileId: await this.profileId() } });
  }
  async updateSkill(id: string, input: z.infer<typeof skillSchema>) {
    await this.ensureOwned('skill', id);
    return prisma.skill.update({ where: { id }, data: input });
  }
  async deleteSkill(id: string) { await this.ensureOwned('skill', id); await prisma.skill.delete({ where: { id } }); }

  async getPreferences() {
    const profileId = await this.profileId();
    return prisma.jobPreference.findUnique({ where: { candidateProfileId: profileId } });
  }
  async savePreferences(input: z.infer<typeof preferenceSchema>) {
    const candidateProfileId = await this.profileId();
    return prisma.jobPreference.upsert({ where: { candidateProfileId }, create: { ...input, candidateProfileId }, update: input });
  }

  private async profileId() {
    const profile = await prisma.candidateProfile.findFirst({ select: { id: true } });
    if (!profile) throw new AppError(409, 'Create the candidate profile before adding related information.');
    return profile.id;
  }
  private async ensureOwned(kind: 'education' | 'workExperience' | 'skill', id: string) {
    const profileId = await this.profileId();
    const record = kind === 'education'
      ? await prisma.education.findUnique({ where: { id }, select: { candidateProfileId: true } })
      : kind === 'workExperience'
        ? await prisma.workExperience.findUnique({ where: { id }, select: { candidateProfileId: true } })
        : await prisma.skill.findUnique({ where: { id }, select: { candidateProfileId: true } });
    if (!record || record.candidateProfileId !== profileId) throw new AppError(404, 'Record not found.');
  }
}
