import { useEffect, useState } from 'react';
import Cropper, { type Area, type Point } from 'react-easy-crop';
import 'react-easy-crop/react-easy-crop.css';
import { Button, Dialog } from './ui';

export interface ImageCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ImageCropDialogProps {
  open: boolean;
  file: File | null;
  title: string;
  description?: string;
  aspect?: number;
  outputWidth: number;
  outputHeight: number;
  /** Envía el archivo original + recorte en píxeles para que el servidor recorte sin perder calidad. */
  sendOriginal?: boolean;
  onCancel: () => void;
  onConfirm: (dataUrl: string, crop: ImageCropRect | null) => void;
  onError?: (message: string) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('No se pudo cargar la imagen.'));
    image.src = src;
  });
}

async function cropToDataUrl(
  imageUrl: string,
  sourceType: string,
  pixels: Area,
  outputWidth: number,
  outputHeight: number,
): Promise<string> {
  const image = await loadImage(imageUrl);
  const canvas = document.createElement('canvas');
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Tu navegador no permite procesar la imagen.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    pixels.x,
    pixels.y,
    pixels.width,
    pixels.height,
    0,
    0,
    outputWidth,
    outputHeight,
  );
  const mimeType =
    sourceType === 'image/png'
      ? 'image/png'
      : sourceType === 'image/webp'
        ? 'image/webp'
        : sourceType === 'image/gif'
          ? 'image/png'
          : 'image/jpeg';
  return mimeType === 'image/png'
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL(mimeType, 0.9);
}

export function ImageCropDialog({
  open,
  file,
  title,
  description,
  aspect = 1,
  outputWidth,
  outputHeight,
  sendOriginal = false,
  onCancel,
  onConfirm,
  onError,
}: ImageCropDialogProps): React.JSX.Element {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [croppedPixels, setCroppedPixels] = useState<Area | null>(null);
  const [processing, setProcessing] = useState(false);

  useEffect(() => {
    if (!file) {
      setImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setImageUrl(url);
    setCrop({ x: 0, y: 0 });
    setZoom(1);
    setCroppedPixels(null);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const confirm = async (): Promise<void> => {
    if (!file || !imageUrl || !croppedPixels || processing) return;
    setProcessing(true);
    try {
      if (file.type === 'image/gif' || sendOriginal) {
        const image = await loadImage(imageUrl);
        const maxWidth = image.naturalWidth || image.width;
        const maxHeight = image.naturalHeight || image.height;
        const left = Math.max(0, Math.min(maxWidth - 1, Math.round(croppedPixels.x)));
        const top = Math.max(0, Math.min(maxHeight - 1, Math.round(croppedPixels.y)));
        const right = Math.min(
          maxWidth,
          Math.max(left + 1, Math.round(croppedPixels.x + croppedPixels.width)),
        );
        const bottom = Math.min(
          maxHeight,
          Math.max(top + 1, Math.round(croppedPixels.y + croppedPixels.height)),
        );
        const dataUrl = await readFileAsDataUrl(file);
        onConfirm(dataUrl, {
          x: left,
          y: top,
          width: right - left,
          height: bottom - top,
        });
      } else {
        const dataUrl = await cropToDataUrl(
          imageUrl,
          file.type,
          croppedPixels,
          outputWidth,
          outputHeight,
        );
        onConfirm(dataUrl, null);
      }
    } catch (error: unknown) {
      onError?.(error instanceof Error ? error.message : 'No se pudo ajustar la imagen.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <Dialog
      open={open && file !== null}
      onOpenChange={(next) => {
        if (!next && !processing) onCancel();
      }}
      title={title}
      description={description}
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={processing}
            onClick={onCancel}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            loading={processing}
            disabled={!croppedPixels}
            onClick={() => void confirm()}
          >
            Usar imagen
          </Button>
        </>
      }
    >
      {imageUrl ? (
        <div className="space-y-3">
          <div className="relative h-72 w-full overflow-hidden rounded-xl bg-black">
            <Cropper
              image={imageUrl}
              crop={crop}
              zoom={zoom}
              aspect={aspect}
              cropShape="rect"
              showGrid
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={(_area, areaPixels) => setCroppedPixels(areaPixels)}
            />
          </div>
          <label className="flex items-center gap-3 text-xs text-muted">
            <span className="w-10 shrink-0">Zoom</span>
            <input
              type="range"
              min={1}
              max={4}
              step={0.01}
              value={zoom}
              aria-label="Zoom de la imagen"
              className="h-1 flex-1 accent-[var(--color-accent)]"
              onChange={(event) => setZoom(Number(event.target.value))}
            />
          </label>
          <p className="text-[11px] leading-relaxed text-muted">
            Arrastra la imagen para encuadrar y ajusta el zoom.{' '}
            {sendOriginal
              ? `Se conserva la máxima calidad original (hasta ${outputWidth} × ${outputHeight} px).`
              : `Se guardara en ${outputWidth} × ${outputHeight} px.`}
          </p>
        </div>
      ) : (
        <p className="py-8 text-center text-sm text-muted">Cargando imagen…</p>
      )}
    </Dialog>
  );
}
