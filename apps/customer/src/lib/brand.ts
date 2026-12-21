import type { CSSProperties } from 'react';

export const DEFAULT_BRAND_COLOR = '#f59e0b';

export function normalizeHex(value: string | null | undefined): string {
  if (value && /^#[0-9a-fA-F]{6}$/.test(value)) return value.toLowerCase();
  return DEFAULT_BRAND_COLOR;
}

/** Texto oscuro o claro según la luminancia del color de marca. */
export function brandInk(hex: string): '#0c0a09' | '#ffffff' {
  const color = normalizeHex(hex);
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(color.slice(index, index + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * (channels[0] ?? 0) + 0.7152 * (channels[1] ?? 0) + 0.0722 * (channels[2] ?? 0);
  return luminance > 0.32 ? '#0c0a09' : '#ffffff';
}

export function brandStyle(hex: string | null | undefined): CSSProperties {
  const color = normalizeHex(hex);
  return {
    ['--brand' as string]: color,
    ['--brand-ink' as string]: brandInk(color),
  };
}
