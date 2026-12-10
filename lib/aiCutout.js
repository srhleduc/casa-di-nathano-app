// Détourage par réseau de neurones (Silueta, dérivé de U²-Net, licence Apache 2.0),
// exécuté DANS le navigateur avec onnxruntime-web : les photos ne quittent pas
// l'appareil. Le modèle (≈ 44 Mo) est servi par l'app elle-même puis gardé en
// cache sur l'appareil : le téléchargement n'a lieu qu'une fois.

const ORT_VERSION = "1.19.2";
const ORT_BASE = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`;
const MODEL_URL = "/models/silueta.onnx";
const CACHE_NAME = "casa-models-v1";
const SIZE = 320;

let ortPromise = null;
let sessionPromise = null;

function loadOrt() {
  if (typeof window === "undefined") return Promise.reject(new Error("navigateur requis"));
  if (window.ort) return Promise.resolve(window.ort);
  if (!ortPromise) {
    ortPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = `${ORT_BASE}ort.min.js`;
      s.onload = () => (window.ort ? resolve(window.ort) : reject(new Error("onnxruntime introuvable")));
      s.onerror = () => { ortPromise = null; reject(new Error("Chargement du moteur impossible")); };
      document.head.appendChild(s);
    });
  }
  return ortPromise;
}

async function fetchModel(onProgress) {
  let cache = null;
  try { cache = await caches.open(CACHE_NAME); } catch { /* cache indisponible */ }
  if (cache) {
    const hit = await cache.match(MODEL_URL);
    if (hit) { onProgress?.(1); return hit.arrayBuffer(); }
  }
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error("Modèle introuvable");
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.clone().body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    if (total) onProgress?.(Math.min(0.99, got / total));
  }
  const buf = new Uint8Array(got);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  if (cache) { try { await cache.put(MODEL_URL, new Response(buf.buffer)); } catch { /* sans cache */ } }
  onProgress?.(1);
  return buf.buffer;
}

function getSession(onProgress) {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      const ort = await loadOrt();
      ort.env.wasm.wasmPaths = ORT_BASE;
      ort.env.wasm.numThreads = 1; // évite d'exiger l'isolation cross-origin
      const buf = await fetchModel(onProgress);
      return ort.InferenceSession.create(buf, { executionProviders: ["wasm"] });
    })().catch((e) => { sessionPromise = null; throw e; });
  }
  return sessionPromise;
}

// Renvoie un Uint8ClampedArray (largeur × hauteur) : 255 = produit, 0 = fond.
export async function aiAlphaMask(imageData, onProgress) {
  const ort = await loadOrt();
  const session = await getSession(onProgress);
  const { width: w, height: h } = imageData;

  // image d'origine → 320×320
  const src = document.createElement("canvas");
  src.width = w; src.height = h;
  src.getContext("2d").putImageData(imageData, 0, 0);
  const small = document.createElement("canvas");
  small.width = SIZE; small.height = SIZE;
  const sctx = small.getContext("2d");
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(src, 0, 0, SIZE, SIZE);
  const px = sctx.getImageData(0, 0, SIZE, SIZE).data;

  let max = 1;
  for (let i = 0; i < px.length; i += 4) max = Math.max(max, px[i], px[i + 1], px[i + 2]);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const plane = SIZE * SIZE;
  const input = new Float32Array(3 * plane);
  for (let p = 0; p < plane; p++) {
    for (let c = 0; c < 3; c++) input[c * plane + p] = (px[p * 4 + c] / max - mean[c]) / std[c];
  }

  const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, SIZE, SIZE]) });
  const pred = out[session.outputNames[0]].data;
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < pred.length; i++) { if (pred[i] < mn) mn = pred[i]; if (pred[i] > mx) mx = pred[i]; }
  const range = mx - mn || 1;

  // masque 320×320 → taille d'origine (interpolation douce du canvas)
  const mc = document.createElement("canvas");
  mc.width = SIZE; mc.height = SIZE;
  const mctx = mc.getContext("2d");
  const mimg = mctx.createImageData(SIZE, SIZE);
  for (let i = 0; i < plane; i++) {
    const v = Math.round(((pred[i] - mn) / range) * 255);
    mimg.data[i * 4] = v; mimg.data[i * 4 + 1] = v; mimg.data[i * 4 + 2] = v; mimg.data[i * 4 + 3] = 255;
  }
  mctx.putImageData(mimg, 0, 0);
  const big = document.createElement("canvas");
  big.width = w; big.height = h;
  const bctx = big.getContext("2d");
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(mc, 0, 0, w, h);
  const bp = bctx.getImageData(0, 0, w, h).data;
  const alpha = new Uint8ClampedArray(w * h);
  for (let i = 0; i < alpha.length; i++) {
    // petit contraste pour des bords nets sans escalier
    const v = bp[i * 4] / 255;
    alpha[i] = Math.max(0, Math.min(255, (v - 0.5) * 3.2 * 255 + 127.5));
  }
  return alpha;
}
