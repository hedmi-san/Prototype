export const MAX_IMAGE_LONGEST_SIDE = 600;
export const MAX_IMAGE_UPLOAD_BYTES = 512 * 1024; // 512 KB

export interface CompressedImageResult {
  blob: Blob;
  mimeType: 'image/webp' | 'image/jpeg';
  width: number;
  height: number;
  sizeBytes: number;
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

function loadImageElement(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Impossible de lire ce fichier image.'));
    };
    img.src = url;
  });
}

async function decodeImageSource(file: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement
    }
  }
  const img = await loadImageElement(file);
  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => {},
  };
}

/**
 * Computes scaled dimensions fitting within maxLongestSide while preserving
 * the entire image aspect ratio with zero cropping.
 */
export function computeContainedDimensions(
  naturalWidth: number,
  naturalHeight: number,
  maxLongestSide = MAX_IMAGE_LONGEST_SIDE
): { width: number; height: number } {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: 1, height: 1 };
  }
  const longest = Math.max(naturalWidth, naturalHeight);
  if (longest <= maxLongestSide) {
    return { width: Math.round(naturalWidth), height: Math.round(naturalHeight) };
  }
  const ratio = maxLongestSide / longest;
  return {
    width: Math.max(1, Math.round(naturalWidth * ratio)),
    height: Math.max(1, Math.round(naturalHeight * ratio)),
  };
}

/**
 * Compresses an uploaded/pasted image to fit within 600px on the longest side
 * without cropping. Attempts WebP first and explicitly verifies the actual
 * output MIME type (Safari's canvas may silently emit PNG instead of WebP),
 * falling back to white-background JPEG when WebP is unavailable or oversized.
 */
export async function compressProductImage(file: Blob): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/') && file.type !== '') {
    throw new Error('Veuillez sélectionner un fichier image (JPG, PNG ou WebP).');
  }

  const decoded = await decodeImageSource(file);
  try {
    const { width, height } = computeContainedDimensions(decoded.width, decoded.height, MAX_IMAGE_LONGEST_SIDE);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Impossible d\'initialiser le traitement d\'image.');
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(decoded.source, 0, 0, width, height);

    // 1. Try WebP first and verify browser actually emitted image/webp
    const webpBlob = await canvasToBlob(canvas, 'image/webp', 0.82);
    if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size <= MAX_IMAGE_UPLOAD_BYTES) {
      return {
        blob: webpBlob,
        mimeType: 'image/webp',
        width,
        height,
        sizeBytes: webpBlob.size,
      };
    }

    // 2. Fall back to JPEG on white background (handles Safari PNG fallback & transparent PNGs)
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    for (const quality of [0.84, 0.72, 0.58]) {
      const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', quality);
      if (jpegBlob && jpegBlob.type === 'image/jpeg' && jpegBlob.size <= MAX_IMAGE_UPLOAD_BYTES) {
        return {
          blob: jpegBlob,
          mimeType: 'image/jpeg',
          width,
          height,
          sizeBytes: jpegBlob.size,
        };
      }
    }

    throw new Error('L\'image reste trop volumineuse après compression (max 512 Ko).');
  } finally {
    decoded.cleanup();
  }
}
