export function setBrandTabIcon(logoUrl: string | null): void {
  let icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!icon) {
    icon = document.createElement('link');
    icon.rel = 'icon';
    document.head.appendChild(icon);
  }
  icon.removeAttribute('type');
  icon.href = logoUrl ?? '/icon.svg';

  let appleIcon = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (!appleIcon) {
    appleIcon = document.createElement('link');
    appleIcon.rel = 'apple-touch-icon';
    document.head.appendChild(appleIcon);
  }
  appleIcon.href = logoUrl ?? '/icon-192.png';
}

export function applyBrandTab(brandName: string, logoUrl: string | null): void {
  document.title = `${brandName} — Panel del personal`;
  setBrandTabIcon(logoUrl);
}
