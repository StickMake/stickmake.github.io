const input = document.querySelector('#fileInput');
const dropzone = document.querySelector('#dropzone');
const dropzoneTitle = document.querySelector('#dropzoneTitle');
const dropzoneHint = document.querySelector('#dropzoneHint');
const preview = document.querySelector('#preview');
const count = document.querySelector('#count');
const clearAll = document.querySelector('#clearAll');
const create = document.querySelector('#create');
const createLabel = document.querySelector('#createLabel');
const errorBox = document.querySelector('#error');
const popup = document.querySelector('#downloadPopup');
const packNameInput = document.querySelector('#packName');
const authorInput = document.querySelector('#author');

const Anim = window.StickMakeAnim;
const MAX_STATIC_BYTES = 100000;
const MAX_ANIMATED_BYTES = 500000;
const ANIM_PRESETS = [
  { maxFrames: 45, quality: 0.78 },
  { maxFrames: 36, quality: 0.58 },
  { maxFrames: 26, quality: 0.44 },
  { maxFrames: 18, quality: 0.34 },
  { maxFrames: 12, quality: 0.24 },
  { maxFrames: 8, quality: 0.16 },
  { maxFrames: 5, quality: 0.12 }
];

let files = [];
const objectUrls = new Map();

function isGifFile(file) {
  return file.type === 'image/gif' || /\.gif$/i.test(file.name);
}

function isSupportedImage(file) {
  return file.type.startsWith('image/') || /\.(gif|png|jpe?g|webp)$/i.test(file.name);
}

function yieldToUi() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function setFeedback(message = '', state = 'error') {
  errorBox.textContent = message;
  if (message) {
    errorBox.dataset.state = state;
  } else {
    delete errorBox.dataset.state;
  }
}

function getPreviewUrl(file) {
  if (!objectUrls.has(file)) {
    objectUrls.set(file, URL.createObjectURL(file));
  }
  return objectUrls.get(file);
}

function revokeUrl(file) {
  const url = objectUrls.get(file);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrls.delete(file);
  }
}

function addFiles(incoming) {
  setFeedback('');
  const incomingList = [...incoming];
  const valid = incomingList.filter(isSupportedImage);
  if (valid.length !== incomingList.length) {
    setFeedback('Yalnızca görsel veya GIF dosyaları ekleyebilirsin.');
  }
  const room = 30 - files.length;
  if (valid.length > room) {
    setFeedback('Bir pakette en fazla 30 görsel olabilir.');
  }
  files = [...files, ...valid.slice(0, room)];
  render();
}

function render() {
  const total = files.length;
  const isFull = total >= 30;

  count.textContent = `${total} / 30`;
  count.classList.toggle('has-files', total > 0);
  clearAll.hidden = total === 0;

  create.disabled = total === 0;
  createLabel.textContent = total > 0 ? `Paketi indir (${total})` : 'Paketi indir';

  dropzone.classList.toggle('compact', total > 0);
  dropzone.disabled = isFull;
  if (isFull) {
    dropzoneTitle.textContent = '30 görsel sınırına ulaşıldı';
    dropzoneHint.textContent = 'Yeni görsel eklemek için mevcutlardan birini kaldır';
  } else if (total > 0) {
    dropzoneTitle.textContent = 'Daha fazla görsel veya GIF ekle';
    dropzoneHint.textContent = `${30 - total} dosya daha ekleyebilirsin`;
  } else {
    dropzoneTitle.textContent = 'Görsel veya GIF seç';
    dropzoneHint.textContent = 'Galeriden seç veya sürükle • Hareketli GIF destekli • En fazla 30';
  }

  preview.replaceChildren();
  files.forEach((file, index) => {
    const tile = document.createElement('div');
    tile.className = 'tile';

    const image = document.createElement('img');
    image.src = getPreviewUrl(file);
    image.alt = file.name;
    image.decoding = 'async';
    image.loading = 'lazy';

    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.type = 'button';
    remove.setAttribute('aria-label', `${file.name} görselini kaldır`);
    remove.textContent = '×';
    remove.onclick = () => {
      const [removed] = files.splice(index, 1);
      if (removed) revokeUrl(removed);
      setFeedback('');
      render();
    };

    tile.append(image);
    if (isGifFile(file)) {
      const badge = document.createElement('span');
      badge.className = 'tile-badge';
      badge.textContent = 'GIF';
      tile.append(badge);
    }
    tile.append(remove);
    preview.append(tile);
  });
}

clearAll.onclick = () => {
  files.forEach(revokeUrl);
  files = [];
  setFeedback('');
  render();
};

packNameInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    authorInput.focus();
  }
});

authorInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    authorInput.blur();
  }
});

dropzone.onclick = () => {
  if (!dropzone.disabled) input.click();
};
input.onchange = () => {
  addFiles(input.files);
  input.value = '';
};

for (const event of ['dragenter', 'dragover']) {
  dropzone.addEventListener(event, e => {
    e.preventDefault();
    if (!dropzone.disabled) dropzone.classList.add('drag');
  });
}
for (const event of ['dragleave', 'drop']) {
  dropzone.addEventListener(event, e => {
    e.preventDefault();
    dropzone.classList.remove('drag');
  });
}
dropzone.addEventListener('drop', e => {
  if (!dropzone.disabled) addFiles(e.dataTransfer.files);
});

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function u16(n) { return [n & 255, (n >>> 8) & 255]; }
function u32(n) { return [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]; }

function zip(entries) {
  const enc = new TextEncoder(), locals = [], central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = enc.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : new Uint8Array(entry.data);
    const crc = crc32(data);
    const local = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0),
      ...name, ...data
    ]);
    locals.push(local);
    central.push(new Uint8Array([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(name.length), ...u16(0),
      ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset), ...name
    ]));
    offset += local.length;
  }
  const centralSize = central.reduce((sum, item) => sum + item.length, 0);
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
    ...u32(centralSize), ...u32(offset), ...u16(0)
  ]);
  return new Blob([...locals, ...central, end], { type: 'application/zip' });
}

function canvasBlob(canvas, type, quality) {
  return new Promise((resolve, reject) =>
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Bu görsel dönüştürülemedi.'))), type, quality)
  );
}

async function encodeCanvasToWebpBytes(canvas, quality) {
  const blob = await canvasBlob(canvas, 'image/webp', quality);
  if (blob.type && blob.type !== 'image/webp') {
    throw new Error('Tarayıcın WebP çıkartma dönüştürmeyi desteklemiyor.');
  }
  return new Uint8Array(await blob.arrayBuffer());
}

function drawFitted(ctx, source, srcWidth, srcHeight, size = 512) {
  ctx.clearRect(0, 0, size, size);
  const scale = Math.min(size / srcWidth, size / srcHeight);
  const w = srcWidth * scale;
  const h = srcHeight * scale;
  ctx.drawImage(source, (size - w) / 2, (size - h) / 2, w, h);
}

async function decodeGifWithImageDecoder(buffer) {
  if (typeof ImageDecoder !== 'function') return null;
  const supported = await ImageDecoder.isTypeSupported('image/gif').catch(() => false);
  if (!supported) return null;

  const decoder = new ImageDecoder({ data: buffer.slice(0), type: 'image/gif' });
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const frameCount = track ? track.frameCount : 0;
    if (frameCount <= 1) return { animated: false, frames: [] };

    const frames = [];
    let totalDuration = 0;
    let sinceLastKept = 0;

    for (let i = 0; i < frameCount; i++) {
      const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
      try {
        const rawMs = image.duration ? Math.round(image.duration / 1000) : 100;
        const delay = Math.max(10, rawMs);

        if (frames.length === 0) {
          const w = image.displayWidth || image.codedWidth;
          const h = image.displayHeight || image.codedHeight;
          const scale = Math.min(1, 512 / Math.max(w, h));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          frames.push({ canvas, duration: delay });
          totalDuration += delay;
          sinceLastKept = 0;
        } else {
          if (totalDuration + delay > Anim.MAX_ANIMATED_DURATION_MS && frames.length >= 2) {
            break;
          }
          sinceLastKept += delay;
          totalDuration += delay;
          if (sinceLastKept >= 45) {
            const w = image.displayWidth || image.codedWidth;
            const h = image.displayHeight || image.codedHeight;
            const scale = Math.min(1, 512 / Math.max(w, h));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(w * scale));
            canvas.height = Math.max(1, Math.round(h * scale));
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
            frames.push({ canvas, duration: delay });
            sinceLastKept = 0;
          } else {
            frames[frames.length - 1].duration += delay;
          }
        }
      } finally {
        image.close();
      }
    }

    return { animated: frames.length >= 2, frames };
  } finally {
    decoder.close();
  }
}

async function decodeAnimatedGif(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  if (!Anim.isAnimatedGif(bytes)) return null;

  try {
    const nativeDecoded = await decodeGifWithImageDecoder(buffer);
    if (nativeDecoded) {
      return nativeDecoded.animated ? nativeDecoded.frames : null;
    }
  } catch {
    // Fall back to pure JS GIF decoder
  }

  const parsed = Anim.parseGif(bytes);
  if (parsed.frames.length < 2) return null;
  return parsed.frames.map(frame => ({
    rgba: frame.rgba,
    width: parsed.width,
    height: parsed.height,
    duration: frame.duration
  }));
}

async function makeAnimatedWebpFromFrames(frames) {
  const outCanvas = document.createElement('canvas');
  outCanvas.width = 512;
  outCanvas.height = 512;
  const outCtx = outCanvas.getContext('2d');

  let srcCanvas = null;
  let srcCtx = null;

  for (let p = 0; p < ANIM_PRESETS.length; p++) {
    const preset = ANIM_PRESETS[p];
    const sampled = Anim.sampleFrames(frames, preset.maxFrames);
    const encodedFrames = [];

    for (const frame of sampled) {
      if (frame.canvas) {
        drawFitted(outCtx, frame.canvas, frame.canvas.width, frame.canvas.height);
      } else {
        if (!srcCanvas || srcCanvas.width !== frame.width || srcCanvas.height !== frame.height) {
          srcCanvas = document.createElement('canvas');
          srcCanvas.width = frame.width;
          srcCanvas.height = frame.height;
          srcCtx = srcCanvas.getContext('2d');
        }
        srcCtx.putImageData(new ImageData(frame.rgba, frame.width, frame.height), 0, 0);
        drawFitted(outCtx, srcCanvas, frame.width, frame.height);
      }

      const webpBytes = await encodeCanvasToWebpBytes(outCanvas, preset.quality);
      const extracted = Anim.extractWebpFramePayload(webpBytes);
      encodedFrames.push({
        payload: extracted.payload,
        hasAlpha: extracted.hasAlpha,
        duration: frame.duration
      });
    }

    const animatedWebp = Anim.muxAnimatedWebp(encodedFrames, 512, 512);
    if (animatedWebp.length <= MAX_ANIMATED_BYTES) {
      return animatedWebp;
    }

    if (animatedWebp.length > MAX_ANIMATED_BYTES * 1.8 && p + 2 < ANIM_PRESETS.length) {
      p++;
    }
  }

  throw new Error('Bir GIF 500 KB sınırına küçültülemedi. Daha kısa bir GIF dene.');
}

async function makeStaticSticker(file, asAnimated) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  drawFitted(ctx, bitmap, bitmap.width, bitmap.height);
  bitmap.close();

  if (asAnimated) {
    for (const quality of [0.85, 0.72, 0.58, 0.45, 0.32]) {
      const webpBytes = await encodeCanvasToWebpBytes(canvas, quality);
      const extracted = Anim.extractWebpFramePayload(webpBytes);
      const animatedWebp = Anim.muxAnimatedWebp(
        [
          { payload: extracted.payload, hasAlpha: extracted.hasAlpha, duration: 500 },
          { payload: extracted.payload, hasAlpha: extracted.hasAlpha, duration: 500 }
        ],
        512,
        512
      );
      if (animatedWebp.length <= MAX_ANIMATED_BYTES) return animatedWebp;
    }
    throw new Error('Bir görsel 500 KB sınırına küçültülemedi.');
  }

  for (const quality of [0.9, 0.78, 0.65, 0.5]) {
    const webpBytes = await encodeCanvasToWebpBytes(canvas, quality);
    if (webpBytes.length <= MAX_STATIC_BYTES) return webpBytes;
  }
  throw new Error('Bir görsel 100 KB sınırına küçültülemedi.');
}

async function detectAnimatedPack(fileList) {
  for (const file of fileList) {
    if (!isGifFile(file)) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (Anim.isAnimatedGif(bytes)) return true;
  }
  return false;
}

async function makeSticker(file, packIsAnimated) {
  if (isGifFile(file)) {
    const frames = await decodeAnimatedGif(file);
    if (frames && frames.length >= 2) {
      return makeAnimatedWebpFromFrames(frames);
    }
  }
  return makeStaticSticker(file, packIsAnimated);
}

async function trayIcon(file) {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const bitmap = await createImageBitmap(file);
  try {
    drawFitted(ctx, bitmap, bitmap.width, bitmap.height, 96);
  } finally {
    bitmap.close();
  }
  return canvasBlob(canvas, 'image/png');
}

function openPopup() {
  popup.hidden = false;
  document.body.classList.add('popup-open');
  document.querySelector('#closePopup').focus();
}

function closePopup() {
  if (popup.hidden) return;
  popup.hidden = true;
  document.body.classList.remove('popup-open');
  create.focus();
}

document.querySelector('#closePopup').onclick = closePopup;
popup.addEventListener('click', event => {
  if (event.target === popup) closePopup();
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') closePopup();
});

create.onclick = async () => {
  create.disabled = true;
  setFeedback(`Paket hazırlanıyor… (0/${files.length})`, 'status');
  await yieldToUi();

  try {
    const packIsAnimated = await detectAnimatedPack(files);
    const entries = [];
    for (let i = 0; i < files.length; i++) {
      const label = isGifFile(files[i]) ? 'GIF dönüştürülüyor' : 'Paket hazırlanıyor';
      setFeedback(`${label}… (${i + 1}/${files.length})`, 'status');
      await yieldToUi();
      entries.push({
        name: `${String(i + 1).padStart(2, '0')}_${i + 1}.webp`,
        data: await makeSticker(files[i], packIsAnimated)
      });
    }
    const randomFile = files[Math.floor(Math.random() * files.length)];
    const tray = await trayIcon(randomFile);
    entries.push({ name: 'tray.png', data: new Uint8Array(await tray.arrayBuffer()) });
    const packName = packNameInput.value.trim() || 'Sticker Paketi';
    const author = authorInput.value.trim() || 'Ben';
    entries.push(
      { name: 'title.txt', data: new TextEncoder().encode(packName) },
      { name: 'author.txt', data: new TextEncoder().encode(author) }
    );
    const blob = zip(entries);
    const link = document.createElement('a');
    const safeName = packName
      .toLocaleLowerCase('tr')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'sticker-paketi';
    link.href = URL.createObjectURL(blob);
    link.download = `${safeName}.wasticker`;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);

    document.querySelector('#downloadedName').textContent = `${safeName}.wasticker`;
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const store = document.querySelector('#storeLink');
    store.href = ios
      ? 'https://apps.apple.com/us/app/sticker-maker-studio/id1443326857'
      : 'https://play.google.com/store/apps/details?id=com.marsvard.stickermakerforwhatsapp';
    document.querySelector('#storeHint').textContent = ios ? 'iPhone için App Store’u aç' : 'Android için Google Play’i aç';
    setFeedback('');
    openPopup();
  } catch (error) {
    setFeedback(error.message || 'Paket oluşturulamadı. Görselleri kontrol edip tekrar dene.', 'error');
  }
  create.disabled = !files.length;
};
