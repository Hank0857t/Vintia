import { BadRequestException } from '@nestjs/common';

export type ImageFormat = 'png' | 'jpeg' | 'webp' | 'gif';

export interface ParsedImageDataUrl {
  bytes: Buffer;
  format: ImageFormat;
  extension: 'png' | 'jpg' | 'webp' | 'gif';
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function detectImageFormat(bytes: Buffer): ImageFormat | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  if (
    bytes.length >= 6 &&
    (bytes.subarray(0, 6).toString('ascii') === 'GIF87a' ||
      bytes.subarray(0, 6).toString('ascii') === 'GIF89a')
  ) {
    return 'gif';
  }
  return null;
}

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export function imageContentTypeForFilename(filename: string): string | null {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_CONTENT_TYPES[ext] ?? null;
}

export function parseImageDataUrl(
  dataUrl: string,
  subject: 'logo' | 'imagen' | 'foto' | 'portada',
): ParsedImageDataUrl {
  const feminine = subject !== 'logo';
  const article = feminine ? 'La' : 'El';
  const possessive = feminine ? 'de la' : 'del';
  const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/.exec(
    dataUrl.trim(),
  );
  if (!match?.[2]) {
    throw new BadRequestException(
      `${article} ${subject} debe ser una imagen PNG, JPG, WebP o GIF válida.`,
    );
  }
  const declared = match[1] as ImageFormat;
  const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (bytes.length === 0) {
    throw new BadRequestException(`El archivo ${possessive} ${subject} está vacío.`);
  }
  if (bytes.length > MAX_IMAGE_BYTES) {
    throw new BadRequestException(
      `${article} ${subject} supera el tamaño máximo permitido (5 MB).`,
    );
  }
  const actual = detectImageFormat(bytes);
  if (actual !== declared) {
    throw new BadRequestException(
      `El contenido ${possessive} ${subject} no coincide con una imagen PNG, JPG, WebP o GIF.`,
    );
  }
  return {
    bytes,
    format: actual,
    extension: actual === 'jpeg' ? 'jpg' : actual,
  };
}
