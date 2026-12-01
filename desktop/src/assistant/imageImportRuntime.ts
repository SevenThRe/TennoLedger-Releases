/**
 * Client-side screenshot compression for multimodal LLM loadout recognition.
 * Scales pasted/uploaded images to <= 1280px max dimension and converts to WebP/JPEG
 * to keep token usage tiny (~600-1200 tokens) while keeping MOD text crisp.
 */

export type CompressedImageAttachment = {
  id: string;
  dataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  byteLength: number;
};

const MAX_EDGE_PX = 1280;
const MAX_INPUT_BYTES = 15 * 1024 * 1024;

export async function compressImageFileForAssistant(
  file: Blob,
): Promise<CompressedImageAttachment> {
  if (file.size > MAX_INPUT_BYTES) {
    throw new Error('图片超过 15MB 上限，请裁切或压缩后再粘贴');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('无法读取该图片格式'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, MAX_EDGE_PX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
    const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('浏览器 Canvas 不可用');
    }
    ctx.drawImage(img, 0, 0, width, height);

    let mimeType = 'image/webp';
    let dataUrl = canvas.toDataURL('image/webp', 0.84);
    if (!dataUrl.startsWith('data:image/webp')) {
      mimeType = 'image/jpeg';
      dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    }

    const base64Part = dataUrl.split(',')[1] ?? '';
    const byteLength = Math.floor((base64Part.length * 3) / 4);
    return {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      dataUrl,
      mimeType,
      width,
      height,
      byteLength,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
