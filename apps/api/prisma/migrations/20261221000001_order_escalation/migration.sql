-- Escalamiento de pedidos pendientes (Fase 6): evita notificar dos veces el mismo pedido.
ALTER TABLE "OrderItem" ADD COLUMN "escalatedAt" TIMESTAMP(3);
