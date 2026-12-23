import type { Prisma } from '@prisma/client';

import { prisma } from '../../lib/prisma.js';
import { redactForLog } from '../job-application/security.js';
import { EXTENSION_PORTAL_CAPABILITIES } from './extension.portals.js';

export const CURRENT_EXTENSION_VERSION = '0.2.0';
export const MIN_SUPPORTED_EXTENSION_VERSION = '0.1.0';

export type AdapterHealthStatus = 'HEALTHY' | 'DEGRADED' | 'UNVERIFIED' | 'UNSUPPORTED';

export interface AdapterHealthReportInput {
  portal: string;
  adapterVersion: string;
  extensionVersion?: string;
  eventKind: 'EXTRACTION_OK' | 'EXTRACTION_FAILED' | 'FORM_DETECTED' | 'FIELD_MAPPING_OK' | 'FIELD_MAPPING_FAILED';
  missingFields?: string[];
  errorCategory?: string | null;
  pageStructureSummary?: string | null;
}

export interface PortalHealthSummary {
  portal: string;
  label: string;
  adapterVersion: string;
  healthStatus: AdapterHealthStatus;
  capabilityStatus: string;
  lastSuccessfulExtraction: string | null;
  lastSuccessfulFormDetection: string | null;
  lastSuccessfulFieldMapping: string | null;
  failureCount: number;
  lastErrorCategory: string | null;
  missingFields: string[];
  extensionVersion: string | null;
  versionCompatible: boolean;
  testedBasis: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => Number(n) || 0);
  const pb = b.split('.').map((n) => Number(n) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

export function isExtensionVersionCompatible(version?: string | null): boolean {
  if (!version) return true;
  return compareSemver(version, MIN_SUPPORTED_EXTENSION_VERSION) >= 0;
}

export function classifyAdapterHealth(stats: {
  supported: boolean;
  successCount: number;
  failureCount: number;
  missingFieldsCount: number;
}): AdapterHealthStatus {
  if (!stats.supported) return 'UNSUPPORTED';
  if (stats.successCount === 0 && stats.failureCount === 0) return 'UNVERIFIED';
  if (stats.failureCount > 0 || stats.missingFieldsCount >= 2) return 'DEGRADED';
  return 'HEALTHY';
}

export class AdapterHealthService {
  async recordReport(candidateProfileId: string, input: AdapterHealthReportInput) {
    const sanitizedMissing = (input.missingFields ?? [])
      .map((f) => String(f).replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 40))
      .filter(Boolean)
      .slice(0, 10);

    const metadata = redactForLog({
      adapterVersion: input.adapterVersion.slice(0, 40),
      extensionVersion: input.extensionVersion?.slice(0, 20) ?? null,
      eventKind: input.eventKind,
      missingFields: sanitizedMissing,
      errorCategory: input.errorCategory ? input.errorCategory.slice(0, 60) : null,
      pageStructureSummary: input.pageStructureSummary
        ? input.pageStructureSummary.slice(0, 200)
        : null,
      recordedAt: new Date().toISOString(),
    });

    const isSuccess =
      input.eventKind === 'EXTRACTION_OK' ||
      input.eventKind === 'FORM_DETECTED' ||
      input.eventKind === 'FIELD_MAPPING_OK';

    await prisma.extensionSyncEvent.create({
      data: {
        candidateProfileId,
        portal: input.portal.toUpperCase().slice(0, 40),
        eventType: 'ADAPTER_HEALTH',
        status: isSuccess ? 'COMPLETED' : 'FAILED',
        message: `${input.eventKind} (${input.adapterVersion})${sanitizedMissing.length ? ` missing: ${sanitizedMissing.join(', ')}` : ''}`,
        metadata: metadata as Prisma.InputJsonValue,
      },
    });

    return {
      recorded: true,
      versionCompatible: isExtensionVersionCompatible(input.extensionVersion),
      minSupportedVersion: MIN_SUPPORTED_EXTENSION_VERSION,
      currentVersion: CURRENT_EXTENSION_VERSION,
    };
  }

  async getHealthSummary(candidateProfileId: string): Promise<{
    currentExtensionVersion: string;
    minSupportedExtensionVersion: string;
    portals: PortalHealthSummary[];
  }> {
    const events = await prisma.extensionSyncEvent.findMany({
      where: { candidateProfileId, eventType: 'ADAPTER_HEALTH' },
      orderBy: { createdAt: 'desc' },
      take: 300,
    });

    const portals: PortalHealthSummary[] = EXTENSION_PORTAL_CAPABILITIES.map((cap) => {
      const portalEvents = events.filter((e) => e.portal === cap.portal);
      let lastSuccessfulExtraction: string | null = null;
      let lastSuccessfulFormDetection: string | null = null;
      let lastSuccessfulFieldMapping: string | null = null;
      let lastErrorCategory: string | null = null;
      let adapterVersion = '1.2.0';
      let extensionVersion: string | null = null;
      let successCount = 0;
      let failureCount = 0;
      const missingSet = new Set<string>();

      for (const ev of portalEvents) {
        const m =
          ev.metadata && typeof ev.metadata === 'object' && !Array.isArray(ev.metadata)
            ? (ev.metadata as Record<string, unknown>)
            : {};
        if (typeof m.adapterVersion === 'string') adapterVersion = m.adapterVersion;
        if (!extensionVersion && typeof m.extensionVersion === 'string') {
          extensionVersion = m.extensionVersion;
        }
        const ts = ev.createdAt.toISOString();
        switch (m.eventKind) {
          case 'EXTRACTION_OK':
            successCount += 1;
            if (!lastSuccessfulExtraction) lastSuccessfulExtraction = ts;
            break;
          case 'FORM_DETECTED':
            successCount += 1;
            if (!lastSuccessfulFormDetection) lastSuccessfulFormDetection = ts;
            break;
          case 'FIELD_MAPPING_OK':
            successCount += 1;
            if (!lastSuccessfulFieldMapping) lastSuccessfulFieldMapping = ts;
            break;
          case 'EXTRACTION_FAILED':
          case 'FIELD_MAPPING_FAILED':
            failureCount += 1;
            if (!lastErrorCategory && typeof m.errorCategory === 'string') {
              lastErrorCategory = m.errorCategory;
            }
            break;
        }
        if (Array.isArray(m.missingFields)) {
          for (const f of m.missingFields) missingSet.add(String(f));
        }
      }

      const healthStatus = classifyAdapterHealth({
        supported: cap.discovery !== 'UNSUPPORTED',
        successCount,
        failureCount,
        missingFieldsCount: missingSet.size,
      });

      return {
        portal: cap.portal,
        label: cap.label,
        adapterVersion,
        healthStatus,
        capabilityStatus: cap.discovery,
        lastSuccessfulExtraction,
        lastSuccessfulFormDetection,
        lastSuccessfulFieldMapping,
        failureCount,
        lastErrorCategory,
        missingFields: [...missingSet].slice(0, 10),
        extensionVersion,
        versionCompatible: isExtensionVersionCompatible(extensionVersion),
        testedBasis:
          successCount > 0 || failureCount > 0
            ? 'LIVE_TELEMETRY'
            : 'FIXTURE_ONLY_NOT_LIVE_VERIFIED',
      };
    });

    return {
      currentExtensionVersion: CURRENT_EXTENSION_VERSION,
      minSupportedExtensionVersion: MIN_SUPPORTED_EXTENSION_VERSION,
      portals,
    };
  }
}
