
import { IMAGE_SIDE, IMAGE_MAX, safeImage } from '../lib/svc-about.js';

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('אי אפשר לפתוח את התמונה הזאת. אפשר לנסות תמונה אחרת')); };
    img.src = url;
  });
}

export async function squareJpeg(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('הקובץ שנבחר הוא לא תמונה');
  const img = await loadImage(file);
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (!w || !h) throw new Error('אי אפשר לפתוח את התמונה הזאת. אפשר לנסות תמונה אחרת');
  const side = Math.min(w, h);
  const out = Math.min(IMAGE_SIDE, side);
  const c = document.createElement('canvas');
  c.width = out;
  c.height = out;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#FBF6F0';
  ctx.fillRect(0, 0, out, out);
  ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, out, out);
  for (const q of [0.85, 0.75, 0.6]) {
    const src = safeImage(c.toDataURL('image/jpeg', q));
    if (src && src.length <= IMAGE_MAX) return src;
  }
  throw new Error('התמונה גדולה מדי. אפשר לנסות תמונה אחרת');
}
