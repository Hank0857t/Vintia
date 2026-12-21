import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PERMISSIONS, type PermissionKey, type PreparationArea } from '@vintia/shared';
import { PrismaService } from '../prisma/prisma.service';
import { PermissionsService } from '../roles/permissions.service';

export type DbClient = PrismaService | Prisma.TransactionClient;

interface OnDutyCandidate {
  userId: number;
  name: string;
  roleId: number;
  effectiveArea: PreparationArea | null;
  permissions: readonly PermissionKey[];
}

const RECEIVE_PERMISSION: PermissionKey = PERMISSIONS.notificaciones.pedidos.recibir;
const ACCEPT_PERMISSION: PermissionKey = PERMISSIONS.mesas.pedidos.aceptar;

/**
 * Calcula a quién notificar un pedido según las reglas del negocio:
 * personal con asistencia abierta y sin descanso, permiso
 * `notificaciones.pedidos.recibir`, área efectiva (`shift.area ??
 * user.preparationArea`) igual al área del producto y, si la mesa tiene
 * mesero asignado, también ese mesero. Si nadie coincide, se avisa a un
 * responsable de turno con permiso de aceptación (fallback supervisores).
 */
@Injectable()
export class OrderRecipientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissions: PermissionsService,
  ) {}

  async resolveRecipients(
    branchId: number,
    area: PreparationArea,
    assignedWaiterId: number | null,
    client: DbClient = this.prisma,
  ): Promise<number[]> {
    const candidates = await this.onDutyCandidates(branchId, client);
    const receivers = candidates.filter((candidate) =>
      candidate.permissions.includes(RECEIVE_PERMISSION),
    );

    const byArea = receivers
      .filter((candidate) => candidate.effectiveArea === area)
      .map((candidate) => candidate.userId);
    const assigned =
      assignedWaiterId !== null
        ? receivers
            .filter((candidate) => candidate.userId === assignedWaiterId)
            .map((candidate) => candidate.userId)
        : [];

    const direct = Array.from(new Set([...byArea, ...assigned]));
    if (direct.length > 0) return direct;

    // Fallback: responsables de turno (aunque no tengan área configurada).
    return Array.from(
      new Set(
        candidates
          .filter((candidate) => candidate.permissions.includes(ACCEPT_PERMISSION))
          .map((candidate) => candidate.userId),
      ),
    );
  }

  /** Personal de turno con un permiso concreto (con fallback a responsables). */
  async resolveByPermission(
    branchId: number,
    permission: PermissionKey,
  ): Promise<number[]> {
    const candidates = await this.onDutyCandidates(branchId, this.prisma);
    const direct = candidates
      .filter((candidate) => candidate.permissions.includes(permission))
      .map((candidate) => candidate.userId);
    if (direct.length > 0) return Array.from(new Set(direct));
    return this.resolveSupervisors(branchId);
  }

  /** Responsables de turno para escalar pedidos pendientes o pruebas. */
  async resolveSupervisors(branchId: number): Promise<number[]> {
    const candidates = await this.onDutyCandidates(branchId, this.prisma);
    const supervisors = candidates.filter(
      (candidate) =>
        candidate.permissions.includes(ACCEPT_PERMISSION) ||
        candidate.permissions.includes(RECEIVE_PERMISSION),
    );
    return Array.from(new Set(supervisors.map((candidate) => candidate.userId)));
  }

  /** ¿Hay personal de turno que pueda recibir pedidos del área indicada? */
  async hasEligibleStaff(
    branchId: number,
    area: PreparationArea,
    assignedWaiterId: number | null,
    client: DbClient = this.prisma,
  ): Promise<boolean> {
    const recipients = await this.resolveRecipients(branchId, area, assignedWaiterId, client);
    return recipients.length > 0;
  }

  private async onDutyCandidates(branchId: number, client: DbClient): Promise<OnDutyCandidate[]> {
    const rows = await client.attendance.findMany({
      where: { branchId, status: 'OPEN', user: { isActive: true } },
      select: {
        user: { select: { id: true, name: true, roleId: true, preparationArea: true } },
        shift: { select: { area: true } },
        breaks: { where: { endAt: null }, select: { id: true }, take: 1 },
      },
    });

    const permissionsByRole = new Map<number, readonly PermissionKey[]>();
    const candidates: OnDutyCandidate[] = [];
    for (const row of rows) {
      if (row.breaks.length > 0) continue;
      let permissions = permissionsByRole.get(row.user.roleId);
      if (!permissions) {
        permissions = await this.permissions.getPermissionsForRole(row.user.roleId);
        permissionsByRole.set(row.user.roleId, permissions);
      }
      candidates.push({
        userId: row.user.id,
        name: row.user.name,
        roleId: row.user.roleId,
        effectiveArea: row.shift?.area ?? row.user.preparationArea ?? null,
        permissions,
      });
    }
    return candidates;
  }
}
