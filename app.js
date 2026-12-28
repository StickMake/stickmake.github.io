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

let files = [];
const objectUrls = new Map();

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
  const valid = incomingList.filter(file => file.type.startsWith('image/'));
  if (valid.length !== incomingList.length) {
    setFeedback('Yalnızca görsel dosyaları ekleyebilirsin.');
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
    dropzoneTitle.textContent = 'Daha fazla görsel ekle';
    dropzoneHint.textContent = `${30 - total} görsel daha ekleyebilirsin`;
  } else {
    dropzoneTitle.textContent = 'Görsel seç';
    dropzoneHint.textContent = 'Galeriden seç veya sürükle • En fazla 30 görsel';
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

    tile.append(image, remove);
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

async function makeSticker(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 512, 512);
  const scale = Math.min(512 / bitmap.width, 512 / bitmap.height);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  ctx.drawImage(bitmap, (512 - w) / 2, (512 - h) / 2, w, h);
  bitmap.close();
  for (const quality of [0.9, 0.78, 0.65, 0.5]) {
    const blob = await canvasBlob(canvas, 'image/webp', quality);
    if (blob.size <= 100000) return new Uint8Array(await blob.arrayBuffer());
  }
  throw new Error('Bir görsel 100 KB sınırına küçültülemedi.');
}

function trayIcon() {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#25D366';
  ctx.beginPath();
  ctx.roundRect(0, 0, 96, 96, 20);
  ctx.fill();
  ctx.fillStyle = '#111B21';
  ctx.font = '54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('✳', 48, 51);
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
  try {
    const entries = [];
    for (let i = 0; i < files.length; i++) {
      setFeedback(`Paket hazırlanıyor… (${i + 1}/${files.length})`, 'status');
      entries.push({ name: `${String(i + 1).padStart(2, '0')}_${i + 1}.webp`, data: await makeSticker(files[i]) });
    }
    const tray = await trayIcon();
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
