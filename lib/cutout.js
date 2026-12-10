// Détourage « fond uni » — traitement d'image classique, sans IA.
//
// Principe : on repère la couleur du fond (bords de la photo), puis on part des
// bords et on rend transparent tout ce qui s'en rapproche, de proche en proche
// (remplissage par diffusion). Ce qui est fermé par le produit n'est jamais
// touché. Ça marche bien sur un fond uni et clair ; sur un fond chargé, le
// résultat sera approximatif — l'outil ne « comprend » pas l'image, il ne voit
// que des couleurs.

export const MAX_SIDE = 1200;

// Charge une image (fichier ou adresse) et la réduit à MAX_SIDE au plus.
export async function loadImageData(source) {
  let blob = source;
  if (typeof source === "string") {
    const res = await fetch(source, { mode: "cors" });
    if (!res.ok) throw new Error("fetch");
    blob = await res.blob();
  }
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

// Couleur de fond estimée (médiane des pixels du pourtour) + à quel point le
// pourtour est uniforme (écart moyen à cette couleur).
export function estimateBackground(img) {
  const { width: w, height: h, data } = img;
  const step = Math.max(1, Math.floor(Math.max(w, h) / 200));
  const rs = [], gs = [], bs = [];
  const take = (x, y) => {
    const i = (y * w + x) * 4;
    rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
  };
  for (let x = 0; x < w; x += step) { take(x, 0); take(x, h - 1); }
  for (let y = 0; y < h; y += step) { take(0, y); take(w - 1, y); }
  const med = (a) => a.slice().sort((p, q) => p - q)[a.length >> 1];
  const color = [med(rs), med(gs), med(bs)];
  let dev = 0;
  for (let i = 0; i < rs.length; i++) dev += dist(rs[i], gs[i], bs[i], color);
  return { color, unevenness: dev / rs.length };
}

function dist(r, g, b, c) {
  const dr = r - c[0], dg = g - c[1], db = b - c[2];
  // pondération proche de la perception (le vert compte plus que le bleu)
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
}

// options : color [r,g,b], tolerance 0–100, trim (rognage des bords, px), smooth (adoucissement, px), crop (bool)
// Renvoie { imageData (RGBA avec transparence), removedRatio }.
export function cutout(img, { color, tolerance = 28, trim = 1, smooth = 1, crop = true }) {
  const { width: w, height: h, data } = img;
  const max = (tolerance / 100) * 90; // distance maximale au fond
  const n = w * h;
  const bg = new Uint8Array(n); // 1 = fond
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;

  const similar = (p) => {
    const i = p * 4;
    return dist(data[i], data[i + 1], data[i + 2], color) <= max;
  };
  const push = (p) => {
    if (!bg[p] && similar(p)) {
      bg[p] = 1;
      queue[qt++] = p;
    }
  };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (qh < qt) {
    const p = queue[qh++];
    const x = p % w;
    if (x > 0) push(p - 1);
    if (x < w - 1) push(p + 1);
    if (p >= w) push(p - w);
    if (p < n - w) push(p + w);
  }

  // produit = 1, fond = 0
  let fg = new Uint8Array(n);
  for (let p = 0; p < n; p++) fg[p] = bg[p] ? 0 : 1;

  // 1) on ne garde que la plus grande zone de produit (retire poussières et miettes isolées)
  fg = keepLargestBlob(fg, w, h);

  // 2) rognage des bords (enlève le liseré de couleur du fond)
  for (let k = 0; k < trim; k++) fg = erode(fg, w, h);

  // 3) adoucissement des contours : flou de la zone produit → transparence progressive
  const alpha = smooth > 0 ? boxBlur(fg, w, h, smooth) : fg;

  const out = new ImageData(w, h);
  let removed = 0;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let p = 0; p < n; p++) {
    const a = smooth > 0 ? alpha[p] : alpha[p] * 255;
    const i = p * 4;
    out.data[i] = data[i];
    out.data[i + 1] = data[i + 1];
    out.data[i + 2] = data[i + 2];
    out.data[i + 3] = a;
    if (a < 8) removed++;
    if (a > 16) {
      const x = p % w, y = (p / w) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  const removedRatio = removed / n;
  if (!crop) return { imageData: out, removedRatio, empty: maxX < 0 };
  return { imageData: cropToContent(out) || out, removedRatio, empty: maxX < 0 };
}

// Recadre autour de la partie visible (alpha > 16) avec une petite marge. Renvoie null si tout est transparent.
export function cropToContent(img) {
  const { width: w, height: h, data } = img;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return null;
  const margin = Math.round(Math.max(w, h) * 0.02);
  const x0 = Math.max(0, minX - margin), y0 = Math.max(0, minY - margin);
  const x1 = Math.min(w - 1, maxX + margin), y1 = Math.min(h - 1, maxY + margin);
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
  const cropped = new ImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    const src = ((y + y0) * w + x0) * 4;
    cropped.data.set(data.subarray(src, src + cw * 4), y * cw * 4);
  }
  return cropped;
}

function keepLargestBlob(fg, w, h) {
  const n = w * h;
  const label = new Int32Array(n);
  const queue = new Int32Array(n);
  let best = 0, bestSize = 0, current = 0;
  for (let s = 0; s < n; s++) {
    if (!fg[s] || label[s]) continue;
    current++;
    let qh = 0, qt = 0;
    queue[qt++] = s;
    label[s] = current;
    while (qh < qt) {
      const p = queue[qh++];
      const x = p % w;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p >= w ? p - w : -1, p < n - w ? p + w : -1];
      for (const q of nb) {
        if (q >= 0 && fg[q] && !label[q]) {
          label[q] = current;
          queue[qt++] = q;
        }
      }
    }
    if (qt > bestSize) {
      bestSize = qt;
      best = current;
    }
  }
  const out = new Uint8Array(n);
  for (let p = 0; p < n; p++) out[p] = label[p] === best && best !== 0 ? 1 : 0;
  return out;
}

function erode(fg, w, h) {
  const out = new Uint8Array(fg.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!fg[p]) continue;
      if (x > 0 && !fg[p - 1]) continue;
      if (x < w - 1 && !fg[p + 1]) continue;
      if (y > 0 && !fg[p - w]) continue;
      if (y < h - 1 && !fg[p + w]) continue;
      out[p] = 1;
    }
  }
  return out;
}

// Flou de boîte (deux passes séparées) d'un masque 0/1 → valeurs 0–255.
function boxBlur(mask, w, h, r) {
  const tmp = new Float32Array(mask.length);
  const out = new Uint8ClampedArray(mask.length);
  const size = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let sum = 0;
    for (let x = -r; x <= r; x++) sum += mask[y * w + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / size;
      sum += mask[y * w + Math.min(w - 1, x + r + 1)] - mask[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = Math.round((sum / size) * 255);
      sum += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

export function imageDataToPngBlob(imageData) {
  const c = document.createElement("canvas");
  c.width = imageData.width;
  c.height = imageData.height;
  c.getContext("2d").putImageData(imageData, 0, 0);
  return new Promise((resolve) => c.toBlob(resolve, "image/png"));
}
