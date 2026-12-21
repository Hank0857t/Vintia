import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request } from 'express';
import { extractRequestMeta } from '../src/common/decorators/request-meta.decorator';
import { parseTrustProxy } from '../src/common/trust-proxy';

function fakeRequest(values: {
  ip?: string;
  headers?: Record<string, string>;
  remoteAddress?: string;
}): Request {
  return {
    ip: values.ip,
    headers: values.headers ?? {},
    socket: { remoteAddress: values.remoteAddress },
  } as unknown as Request;
}

test('auditoría: usa la IP resuelta por Express (request.ip) e ignora X-Forwarded-For', () => {
  const meta = extractRequestMeta(
    fakeRequest({
      ip: '10.0.0.5',
      headers: { 'x-forwarded-for': '203.0.113.9' },
      remoteAddress: '::1',
    }),
  );
  assert.equal(meta.ip, '10.0.0.5');
});

test('auditoría: sin request.ip usa socket.remoteAddress y no confía en X-Forwarded-For', () => {
  const meta = extractRequestMeta(
    fakeRequest({
      headers: { 'x-forwarded-for': '203.0.113.9' },
      remoteAddress: '::1',
    }),
  );
  assert.equal(meta.ip, '::1');
});

test('auditoría: guarda el user-agent como deviceInfo truncado a 255 caracteres', () => {
  const longAgent = 'x'.repeat(300);
  const meta = extractRequestMeta(
    fakeRequest({
      ip: '10.0.0.5',
      headers: { 'user-agent': longAgent },
    }),
  );
  assert.equal(meta.deviceInfo?.length, 255);
});

test('TRUST_PROXY: vacío, false o 0 lo desactivan; un entero positivo indica los saltos de confianza', () => {
  assert.equal(parseTrustProxy(undefined), null);
  assert.equal(parseTrustProxy(''), null);
  assert.equal(parseTrustProxy('  FALSE  '), null);
  assert.equal(parseTrustProxy('0'), null);
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy(' 2 '), 2);
});

test('TRUST_PROXY: rechaza true y valores arbitrarios para no confiar en saltos no verificados', () => {
  for (const invalid of ['true', 'TRUE', 'yes', 'localhost', '10.0.0.0/8', '-1']) {
    assert.throws(() => parseTrustProxy(invalid), /TRUST_PROXY inválido/, invalid);
  }
});
