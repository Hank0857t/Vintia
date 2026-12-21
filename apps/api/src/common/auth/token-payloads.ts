/** Payload del JWT de acceso del personal. */
export interface AccessTokenPayload {
  sub: number;
  email: string;
  type: 'staff';
  /** Emisión en milisegundos para comparar contra `User.tokensValidAfter`. */
  issuedAtMs?: number;
  iat?: number;
}

/** Payload del JWT de refresco (su hash se guarda en `RefreshToken`). */
export interface RefreshTokenPayload {
  sub: number;
  jti: string;
  type: 'refresh';
}

/** Payload del JWT temporal de sesión de mesa (clientes por QR). */
export interface GuestTokenPayload {
  sub: number;
  sessionId: number;
  tableId: number;
  branchId: number;
  type: 'guest';
}
