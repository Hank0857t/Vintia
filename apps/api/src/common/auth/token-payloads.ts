/** Payload del JWT de acceso del personal. */
export interface AccessTokenPayload {
  sub: number;
  email: string;
  type: 'staff';
}

/** Payload del JWT de refresco (su hash se guarda en `RefreshToken`). */
export interface RefreshTokenPayload {
  sub: number;
  jti: string;
  type: 'refresh';
}
