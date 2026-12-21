-- Auditoría: invalidación de tokens de acceso y unicidad de rol sin distinguir mayúsculas.

-- AlterTable
ALTER TABLE "User" ADD COLUMN "tokensValidAfter" TIMESTAMP(3);

-- CreateIndex (funcional; Prisma no puede declararlo en schema.prisma)
CREATE UNIQUE INDEX "Role_name_lower_key" ON "Role" (lower("name"));
