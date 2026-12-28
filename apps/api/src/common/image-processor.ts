import { BadRequestException } from '@nestjs/common';
import type { ImageCropInput } from '@vintia/shared';
import sharp from 'sharp';
import type { ImageFormat } from './image-data-url';

export type ImagePreset = 'product' | 'logo' | 'avatar' | 'login';

interface PresetConfig {
  width: number;
  height: number;
  fit: 'cover' | 'inside';
  quality?: number;
}

/**
 * Medidas finales de cada tipo de imagen:
 * - producto: cuadrado 800x800 (recorte centrado si la fuente no es cuadrada).
 * - logo: contiene dentro de 512x512 sin deformar ni ampliar.
 * - avatar: cuadrado 512x512 (recorte centrado).
 * - login: contiene dentro de 1600x1600 sin deformar ni ampliar.
 * Las imagenes mas pequenas que el objetivo no se amplian.
 */
const PRESETS: Record<ImagePreset, PresetConfig> = {
  product: { width: 800, height: 800, fit: 'cover' },
  logo: { width: 512, height: 512, fit: 'inside' },
  avatar: { width: 512, height: 512, fit: 'cover' },
  login: { width: 1600, height: 1600, fit: 'inside', quality: 90 },
};

const MAX_INPUT_PIXELS = 40_000_000;

export async function normalizeImage(
  bytes: Buffer,
  format: ImageFormat,
  preset: ImagePreset,
  crop?: ImageCropInput | null,
): Promise<Buffer> {
  const target = PRESETS[preset];
  try {
    const options = {
      animated: format === 'gif',
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: 'error' as const,
    };
    const source = sharp(bytes, options);
    const metadata = await source.metadata();
    const rawWidth = metadata.width ?? target.width;
    const rawHeight = metadata.pageHeight ?? metadata.height ?? target.height;
    // El recorte llega en píxeles ya orientados por el navegador; sharp auto-orienta antes de extraer.
    const swapsAxes = (metadata.orientation ?? 1) >= 5;
    const sourceWidth = swapsAxes ? rawHeight : rawWidth;
    const sourceHeight = swapsAxes ? rawWidth : rawHeight;

    let cropRegion: { left: number; top: number; width: number; height: number } | null = null;
    if (crop) {
      const left = Math.round(crop.x);
      const top = Math.round(crop.y);
      const width = Math.round(crop.width);
      const height = Math.round(crop.height);
      if (
        left < 0 ||
        top < 0 ||
        width < 1 ||
        height < 1 ||
        left + width > sourceWidth ||
        top + height > sourceHeight
      ) {
        throw new BadRequestException(
          'El area de recorte de la imagen esta fuera de sus dimensiones.',
        );
      }
      cropRegion = { left, top, width, height };
    }

    const effectiveWidth = cropRegion?.width ?? sourceWidth;
    const effectiveHeight = cropRegion?.height ?? sourceHeight;

    let resize;
    if (target.fit === 'inside') {
      resize = {
        width: target.width,
        height: target.height,
        fit: 'inside' as const,
        withoutEnlargement: true,
      };
    } else {
      const largestSide = Math.max(effectiveWidth, effectiveHeight);
      const side = Math.max(1, Math.min(target.width, largestSide));
      resize = {
        width: side,
        height: side,
        fit: 'cover' as const,
        position: 'centre' as const,
      };
    }

    let pipeline = source.rotate();
    if (cropRegion) pipeline = pipeline.extract(cropRegion);
    pipeline = pipeline.resize(resize);
    switch (format) {
      case 'png':
        pipeline = pipeline.png({ compressionLevel: 9 });
        break;
      case 'jpeg':
        pipeline = pipeline.jpeg({ quality: target.quality ?? 84, mozjpeg: true });
        break;
      case 'webp':
        pipeline = pipeline.webp({ quality: target.quality ?? 84 });
        break;
      case 'gif':
        pipeline = pipeline.gif();
        break;
    }
    return await pipeline.toBuffer();
  } catch (error: unknown) {
    if (error instanceof BadRequestException) throw error;
    throw new BadRequestException(
      'No se pudo procesar la imagen. Verifica que el archivo sea valido e intentalo de nuevo.',
    );
  }
}
