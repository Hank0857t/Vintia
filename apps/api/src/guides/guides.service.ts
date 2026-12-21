import { Injectable } from '@nestjs/common';
import type { GuideStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface GuideProgressResponse {
  guideId: string;
  version: number;
  status: GuideStatus;
  updatedAt: string;
}

export interface GuideProgressListResponse {
  items: GuideProgressResponse[];
}

function toResponse(row: {
  guideId: string;
  version: number;
  status: GuideStatus;
  updatedAt: Date;
}): GuideProgressResponse {
  return {
    guideId: row.guideId,
    version: row.version,
    status: row.status,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Progreso de guías del personal (`UserGuideProgress`), aislado por usuario. */
@Injectable()
export class GuidesService {
  constructor(private readonly prisma: PrismaService) {}

  async getProgress(userId: number): Promise<GuideProgressListResponse> {
    const rows = await this.prisma.userGuideProgress.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    });
    return { items: rows.map(toResponse) };
  }

  async saveProgress(
    userId: number,
    input: { guideId: string; version: number; status: GuideStatus },
  ): Promise<GuideProgressResponse> {
    const row = await this.prisma.userGuideProgress.upsert({
      where: { userId_guideId: { userId, guideId: input.guideId } },
      update: { version: input.version, status: input.status },
      create: {
        userId,
        guideId: input.guideId,
        version: input.version,
        status: input.status,
      },
    });
    return toResponse(row);
  }
}
