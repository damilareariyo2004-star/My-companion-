export interface CompressedImageResult {
  base64: string;
  mimeType: 'image/jpeg';
  dataUrl: string;
  width: number;
  height: number;
  fileName: string;
}

export function isSupportedImageFile(file: { type?: string; name?: string } | null | undefined): boolean {
  if (!file) return false;
  if (file.type && /^image\/(jpeg|jpg|png|webp|heic|heif|gif)$/i.test(file.type)) {
    return true;
  }
  if (file.name && /\.(jpe?g|png|webp|heic|heif|gif)$/i.test(file.name)) {
    return true;
  }
  return false;
}

export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxEdge: number = 1400
): { width: number; height: number } {
  if (srcWidth <= 0 || srcHeight <= 0) {
    return { width: maxEdge, height: maxEdge };
  }
  const largest = Math.max(srcWidth, srcHeight);
  if (largest <= maxEdge) {
    return { width: Math.round(srcWidth), height: Math.round(srcHeight) };
  }
  const scale = maxEdge / largest;
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export async function compressImageFile(
  file: File,
  maxEdge: number = 1400,
  quality: number = 0.82
): Promise<CompressedImageResult> {
  if (!isSupportedImageFile(file)) {
    throw new Error('Please choose a JPG, PNG, or WEBP photo.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read image file.'));
    };
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode image.'));
    el.src = rawDataUrl;
  });

  const { width, height } = computeScaledDimensions(
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
    maxEdge
  );

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas unavailable to prepare image.');
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const jpegDataUrl = canvas.toDataURL('image/jpeg', quality);
  const base64 = jpegDataUrl.replace(/^data:image\/jpeg;base64,/, '');

  return {
    base64,
    mimeType: 'image/jpeg',
    dataUrl: jpegDataUrl,
    width,
    height,
    fileName: file.name || 'notebook.jpg',
  };
}
