// Photos are resized in the browser before upload. Re-encoding through a
// canvas also strips EXIF metadata such as GPS location, so a phone photo
// never leaks where it was taken.

const FULL_MAX = 2048;
const THUMB = 480;

async function decode(file) {
  if ('createImageBitmap' in window) {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch {
      /* fall through to <img> */
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function toDataUrl(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) return reject(new Error('Could not process that image.'));
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }, 'image/jpeg', quality);
  });
}

export async function prepareImage(file) {
  if (!file.type.startsWith('image/')) throw new Error(`${file.name} is not an image.`);
  let source;
  try {
    source = await decode(file);
  } catch {
    throw new Error(`Your browser can't read ${file.name}. Try a JPEG or PNG.`);
  }
  const w = source.width;
  const h = source.height;
  const scale = Math.min(1, FULL_MAX / Math.max(w, h));
  const full = document.createElement('canvas');
  full.width = Math.round(w * scale);
  full.height = Math.round(h * scale);
  const fctx = full.getContext('2d');
  fctx.fillStyle = '#fff';
  fctx.fillRect(0, 0, full.width, full.height);
  fctx.imageSmoothingQuality = 'high';
  fctx.drawImage(source, 0, 0, full.width, full.height);

  // Square thumbnail. For portrait shots bias the crop upwards, where faces usually are.
  const side = Math.min(w, h);
  const sx = (w - side) / 2;
  const sy = h > w ? (h - side) * 0.2 : (h - side) / 2;
  const thumb = document.createElement('canvas');
  thumb.width = THUMB;
  thumb.height = THUMB;
  const tctx = thumb.getContext('2d');
  tctx.fillStyle = '#fff';
  tctx.fillRect(0, 0, THUMB, THUMB);
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(source, sx, sy, side, side, 0, 0, THUMB, THUMB);
  source.close?.();

  return {
    full: await toDataUrl(full, 0.86),
    thumb: await toDataUrl(thumb, 0.84),
    width: full.width,
    height: full.height,
  };
}
