import { LIMITS } from '@nearcircle/shared';
import { api } from './api';

/**
 * Re-encode a photo on the device before upload: respects EXIF orientation, scales to at most
 * 1600px and outputs WebP. Re-encoding through a canvas drops all metadata (EXIF/GPS included);
 * the server strips metadata again as a guarantee.
 */
export async function compressImage(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file');
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, LIMITS.imageDimensionMax / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  for (const quality of [0.82, 0.7, 0.55]) {
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', quality));
    if (blob && blob.size <= LIMITS.imageBytesMax) return blob;
  }
  throw new Error('That photo is too large even after compression');
}

export async function uploadImage(file: File, purpose: 'post' | 'avatar') {
  const blob = await compressImage(file);
  return api<{ key: string; url: string }>('POST', `/media/${purpose}`, undefined, { raw: blob });
}
