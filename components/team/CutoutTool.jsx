"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { aiAlphaMask } from "@/lib/aiCutout";
import { loadImageData, estimateBackground, cutout, cropToContent, imageDataToPngBlob } from "@/lib/cutout";

const CASA_THEME = { "--t-bg": "#1a120b", "--t-card": "#211712", "--t-raised": "#2c1c14", "--t-border": "#3a2b1f", "--t-border-2": "#5a4a3a", "--t-text": "#f5ebdd", "--t-muted": "#a88f78", "--t-faint": "#8a7561", "--t-gold": "#e0a84a", "--t-accent": "#C0392B", "--t-bad": "#e8622c" };

const CHECKER = {
  backgroundColor: "#d9d9d9",
  backgroundImage:
    "linear-gradient(45deg,#bdbdbd 25%,transparent 25%,transparent 75%,#bdbdbd 75%),linear-gradient(45deg,#bdbdbd 25%,transparent 25%,transparent 75%,#bdbdbd 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 8px 8px",
};

function Slider({ label, hint, value, min, max, onChange }) {
  return (
    <label className="block mb-3">
      <div className="flex justify-between text-xs text-[color:var(--t-muted)] mb-1">
        <span className="font-bold">{label}</span>
        <span>{value}</span>
      </div>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full" />
      <div className="text-[11px] text-[color:var(--t-faint)]">{hint}</div>
    </label>
  );
}

// Détourage d'une photo de produit : intelligent (Silueta, sur l'appareil) avec repli sur le détourage simple.
// initialUrl : photo déjà en place (optionnelle). onDone(file) : PNG transparent prêt à envoyer.
export default function CutoutTool({ initialUrl, onDone, onClose }) {
  const [img, setImg] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [bg, setBg] = useState(null); // { color, unevenness }
  const [color, setColor] = useState(null);
  const [tolerance, setTolerance] = useState(28);
  const [trim, setTrim] = useState(1);
  const [smooth, setSmooth] = useState(1);
  const [crop, setCrop] = useState(true);
  const [help, setHelp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [debounced, setDebounced] = useState({ tolerance: 28, trim: 1, smooth: 1, crop: true, color: null });
  const canvasRef = useRef(null);
  const boxRef = useRef(null);
  const wrapRef = useRef(null);
  const ringRef = useRef(null);
  const dispRef = useRef(null); // image affichée (auto + retouches)
  const manualRef = useRef(null); // 0 = auto, 1 = effacé à la main, 2 = restauré à la main
  const undoRef = useRef([]);
  const drawing = useRef(null);
  const [tool, setTool] = useState("move"); // move | pick | erase | restore
  const [zoom, setZoom] = useState(1);
  const [brush, setBrush] = useState(24); // taille en pixels d'écran
  const [box, setBox] = useState({ w: 320, h: 340 });
  const [edits, setEdits] = useState(0);
  // Détourage intelligent (réseau de neurones local) : prioritaire sur le détourage simple.
  const [aiAlpha, setAiAlpha] = useState(null);
  const [ai, setAi] = useState({ state: "idle", progress: 0, error: "" }); // idle | loading | running | done | error

  async function load(source) {
    setLoading(true);
    setError("");
    try {
      const data = await loadImageData(source);
      manualRef.current = null;
      undoRef.current = [];
      setEdits(0);
      setZoom(1);
      const est = estimateBackground(data);
      setAiAlpha(null);
      setImg(data);
      setBg(est);
      setColor(est.color);
      runAi(data);
    } catch (e) {
      console.error(e);
      setImg(null);
      setError("Impossible de lire cette photo. Choisis-en une depuis ton appareil avec le bouton ci-dessous.");
    } finally {
      setLoading(false);
    }
  }

  async function runAi(data) {
    setAi({ state: "loading", progress: 0, error: "" });
    try {
      const alpha = await aiAlphaMask(data, (p) => setAi((a) => (a.state === "loading" ? { ...a, progress: p } : a)));
      setAi({ state: "running", progress: 1, error: "" });
      await new Promise((r) => setTimeout(r, 0));
      setAiAlpha(alpha);
      setAi({ state: "done", progress: 1, error: "" });
    } catch (e) {
      console.error(e);
      setAi({ state: "error", progress: 0, error: "Le détourage intelligent n'est pas disponible (réseau ou appareil). Le détourage simple reste utilisable." });
    }
  }

  useEffect(() => {
    if (initialUrl) load(initialUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebounced({ tolerance, trim, smooth, crop, color }), 120);
    return () => clearTimeout(t);
  }, [tolerance, trim, smooth, crop, color]);

  const result = useMemo(() => {
    if (img && aiAlpha && aiAlpha.length === img.width * img.height) {
      const out = new ImageData(new Uint8ClampedArray(img.data), img.width, img.height);
      let removed = 0;
      for (let p = 0; p < aiAlpha.length; p++) {
        out.data[p * 4 + 3] = aiAlpha[p];
        if (aiAlpha[p] < 8) removed++;
      }
      return { imageData: out, removedRatio: removed / aiAlpha.length, empty: removed === aiAlpha.length };
    }
    if (!img || !debounced.color) return null;
    return cutout(img, { ...debounced, crop: false });
  }, [img, debounced, aiAlpha]);

  function applyManual(disp, orig, manual, rect) {
    const w = disp.width;
    const [x0, y0, x1, y1] = rect || [0, 0, w - 1, disp.height - 1];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const p = y * w + x;
        const m = manual[p];
        if (!m) continue;
        const i = p * 4;
        if (m === 1) disp.data[i + 3] = 0;
        else {
          disp.data[i] = orig.data[i];
          disp.data[i + 1] = orig.data[i + 1];
          disp.data[i + 2] = orig.data[i + 2];
          disp.data[i + 3] = 255;
        }
      }
    }
  }

  // Nouveau résultat automatique : on le refait, puis on remet les retouches par-dessus.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !result || !img) return;
    if (!manualRef.current || manualRef.current.length !== img.width * img.height) {
      manualRef.current = new Uint8Array(img.width * img.height);
    }
    const disp = new ImageData(new Uint8ClampedArray(result.imageData.data), result.imageData.width, result.imageData.height);
    applyManual(disp, img, manualRef.current);
    dispRef.current = disp;
    c.width = disp.width;
    c.height = disp.height;
    c.getContext("2d").putImageData(disp, 0, 0);
  }, [result, img]);

  // Taille de la zone d'édition (pour que le zoom 1× montre toute la photo)
  useEffect(() => {
    const el = boxRef.current;
    if (!el || !img) return;
    const measure = () => setBox({ w: el.clientWidth, h: 340 });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [img]);

  const aspect = img ? img.width / img.height : 1;
  const fitW = Math.max(50, Math.min(box.w, box.h * aspect));
  const shownW = fitW * zoom;

  function changeZoom(z) {
    z = Math.min(8, Math.max(1, Math.round(z * 10) / 10));
    const el = boxRef.current;
    if (!el) return setZoom(z);
    const cx = (el.scrollLeft + el.clientWidth / 2) / Math.max(1, el.scrollWidth);
    const cy = (el.scrollTop + el.clientHeight / 2) / Math.max(1, el.scrollHeight);
    setZoom(z);
    requestAnimationFrame(() => {
      el.scrollLeft = cx * el.scrollWidth - el.clientWidth / 2;
      el.scrollTop = cy * el.scrollHeight - el.clientHeight / 2;
    });
  }

  function toImage(e) {
    const rect = canvasRef.current.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * img.width,
      y: ((e.clientY - rect.top) / rect.height) * img.height,
      k: img.width / rect.width, // pixels d'image par pixel d'écran
    };
  }

  function stamp(cx, cy, r, value) {
    const disp = dispRef.current, manual = manualRef.current;
    const w = disp.width, h = disp.height;
    const x0 = Math.max(0, Math.floor(cx - r)), x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r)), y1 = Math.min(h - 1, Math.ceil(cy + r));
    const r2 = r * r;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx, dy = y - cy;
        if (dx * dx + dy * dy <= r2) manual[y * w + x] = value;
      }
    }
    if (x1 < x0 || y1 < y0) return;
    const rect = [x0, y0, x1, y1];
    // on remet à l'état automatique la zone touchée avant de ré-appliquer les retouches
    const auto = result.imageData;
    for (let y = y0; y <= y1; y++) {
      const i0 = (y * w + x0) * 4, i1 = (y * w + x1 + 1) * 4;
      disp.data.set(auto.data.subarray(i0, i1), i0);
    }
    applyManual(disp, img, manual, rect);
    canvasRef.current.getContext("2d").putImageData(disp, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
  }

  function moveRing(e) {
    const ring = ringRef.current, wrap = wrapRef.current;
    if (!ring || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    ring.style.display = tool === "erase" || tool === "restore" ? "block" : "none";
    ring.style.left = e.clientX - rect.left + "px";
    ring.style.top = e.clientY - rect.top + "px";
  }

  function onDown(e) {
    if (!img) return;
    if (tool === "pick") {
      const { x, y } = toImage(e);
      const i = (Math.min(img.height - 1, Math.max(0, Math.floor(y))) * img.width + Math.min(img.width - 1, Math.max(0, Math.floor(x)))) * 4;
      setColor([img.data[i], img.data[i + 1], img.data[i + 2]]);
      setTool("move");
      return;
    }
    if (tool !== "erase" && tool !== "restore") return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    undoRef.current.push(manualRef.current.slice());
    if (undoRef.current.length > 25) undoRef.current.shift();
    setEdits((n) => n + 1);
    const pt = toImage(e);
    const value = tool === "erase" ? 1 : 2;
    drawing.current = { last: pt, value };
    stamp(pt.x, pt.y, (brush / 2) * pt.k, value);
    moveRing(e);
  }

  function onMove(e) {
    moveRing(e);
    const d = drawing.current;
    if (!d) return;
    const pt = toImage(e);
    const r = (brush / 2) * pt.k;
    const dx = pt.x - d.last.x, dy = pt.y - d.last.y;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / Math.max(1, r / 2)));
    for (let k = 1; k <= steps; k++) stamp(d.last.x + (dx * k) / steps, d.last.y + (dy * k) / steps, r, d.value);
    d.last = pt;
  }

  function onUp() {
    drawing.current = null;
  }

  function undo() {
    const prev = undoRef.current.pop();
    if (!prev) return;
    manualRef.current = prev;
    setEdits((n) => n + 1);
    // reconstruit l'affichage
    const disp = new ImageData(new Uint8ClampedArray(result.imageData.data), result.imageData.width, result.imageData.height);
    applyManual(disp, img, prev);
    dispRef.current = disp;
    canvasRef.current.getContext("2d").putImageData(disp, 0, 0);
  }

  function clearEdits() {
    if (!manualRef.current) return;
    undoRef.current.push(manualRef.current.slice());
    manualRef.current = new Uint8Array(manualRef.current.length);
    setEdits((n) => n + 1);
    const disp = new ImageData(new Uint8ClampedArray(result.imageData.data), result.imageData.width, result.imageData.height);
    dispRef.current = disp;
    canvasRef.current.getContext("2d").putImageData(disp, 0, 0);
  }

  async function validate() {
    if (!dispRef.current) return;
    setBusy(true);
    try {
      const out = crop ? cropToContent(dispRef.current) : dispRef.current;
      if (!out) {
        setError("Tout est effacé : restaure une partie du produit.");
        setBusy(false);
        return;
      }
      const blob = await imageDataToPngBlob(out);
      onDone(new File([blob], "produit.png", { type: "image/png" }));
    } catch (e) {
      console.error(e);
      setError("Échec de la création de l'image.");
      setBusy(false);
    }
  }

  const uneven = bg && bg.unevenness > 12;
  const tooMuch = result && !result.empty && result.removedRatio > 0.92;
  const tooLittle = result && result.removedRatio < 0.03;

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center" style={{ background: "rgba(0,0,0,.7)" }}>
      <div className="w-full max-w-lg max-h-[94vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5" style={{ ...CASA_THEME, background: "var(--t-card)", border: "1px solid var(--t-border)", color: "var(--t-text)" }}>
        <div className="flex items-start justify-between mb-3">
          <div>
            <div className="text-lg font-bold">Détourer le fond</div>
            <div className="text-xs text-[color:var(--t-muted)]">Retire le fond de la photo avec un détourage intelligent, directement sur ton appareil.</div>
          </div>
          <button onClick={onClose} className="tap-scale text-sm text-[color:var(--t-muted)] px-2 py-1">Fermer</button>
        </div>

        <button onClick={() => setHelp((v) => !v)} className="tap-scale text-xs underline text-[color:var(--t-bad)] mb-3">
          {help ? "Masquer les explications" : "Comment ça marche ? Conseils de photo"}
        </button>
        {help && (
          <div className="text-xs text-[color:var(--t-muted)] rounded-lg p-3 mb-3 leading-relaxed" style={{ background: "var(--t-raised)" }}>
            <p className="mb-2">
              <b>Détourage intelligent :</b> un réseau de neurones (Silueta) repère le produit et efface le reste, même sur un fond non uni. Il tourne sur ton appareil : ta photo n'est envoyée nulle part avant que tu valides. Si l'intelligent n'est pas disponible, l'outil bascule sur le détourage simple décrit ci-dessous.
            </p>
            <p className="mb-2">
              <b>Détourage simple :</b> l'outil regarde la couleur du fond sur le pourtour de la photo, puis efface tout ce qui a cette couleur en partant des bords. Il ne « reconnaît » pas le produit : il ne voit que des couleurs. Tout se passe sur ton appareil, rien n'est envoyé avant que tu valides.
            </p>
            <p className="mb-1"><b>Pour un bon résultat :</b></p>
            <ul className="list-disc pl-5 mb-2">
              <li>Pose le produit sur un fond uni et clair (feuille blanche, nappe unie).</li>
              <li>Lumière douce et homogène, sans ombre portée marquée ni reflet.</li>
              <li>Le produit ne doit pas avoir la même couleur que le fond (un plat blanc sur fond blanc ne marchera pas).</li>
              <li>Cadre large : le fond doit bien toucher les quatre bords de la photo.</li>
            </ul>
            <p className="mb-1"><b>Les réglages :</b></p>
            <ul className="list-disc pl-5">
              <li><b>Sensibilité</b> : plus haut = plus de fond effacé (attention à ne pas manger le produit).</li>
              <li><b>Rognage</b> : grignote le liseré clair resté autour du produit.</li>
              <li><b>Adoucissement</b> : rend les contours moins durs.</li>
              <li><b>Pipette</b> : touche le fond pour choisir la couleur à effacer à la main.</li>
              <li><b>Effacer / Restaurer</b> : retouche au pinceau ce que l'automatique a raté. Zoome pour être précis, et utilise « Déplacer » pour te promener dans la photo zoomée.</li>
            </ul>
          </div>
        )}

        {!img && !loading && (
          <div className="mb-3">
            {error && <p className="text-sm mb-2" style={{ color: "var(--t-bad)" }}>{error}</p>}
            <input
              type="file"
              accept="image/*"
              onChange={(e) => e.target.files[0] && load(e.target.files[0])}
              className="w-full rounded-lg px-3 py-3 text-sm"
              style={{ background: "var(--t-raised)", border: "1px solid var(--t-border-2)" }}
            />
          </div>
        )}
        {loading && <p className="text-sm text-[color:var(--t-muted)] mb-3">Chargement de la photo…</p>}

        {img && (
          <>
            <div className="flex flex-wrap gap-2 mb-2">
              {[
                ["move", "Déplacer"],
                ["erase", "Effacer"],
                ["restore", "Restaurer"],
                ["pick", "Pipette"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  onClick={() => setTool(id)}
                  className="tap-scale rounded-lg px-3 py-2 text-sm font-bold"
                  style={{
                    background: tool === id ? "var(--t-accent)" : "var(--t-raised)",
                    color: tool === id ? "#fff5ea" : "var(--t-text)",
                    border: "1px solid var(--t-border-2)",
                  }}
                >
                  {label}
                </button>
              ))}
              <button
                onClick={undo}
                disabled={!undoRef.current.length}
                className="tap-scale rounded-lg px-3 py-2 text-sm font-bold disabled:opacity-40"
                style={{ background: "var(--t-raised)", border: "1px solid var(--t-border-2)" }}
              >
                Annuler le geste
              </button>
            </div>
            <div className="text-[11px] text-[color:var(--t-faint)] mb-2">
              {tool === "move" && "Fais glisser pour te déplacer dans la photo quand tu as zoomé."}
              {tool === "erase" && "Passe le doigt sur ce qu'il reste à effacer (fond, ombre, miettes)."}
              {tool === "restore" && "Passe le doigt sur ce qui a été effacé à tort pour le récupérer."}
              {tool === "pick" && "Touche le fond de la photo pour choisir sa couleur."}
            </div>

            <div
              ref={boxRef}
              className="rounded-xl overflow-auto mb-2"
              style={{ ...CHECKER, height: 340 }}
            >
              <div ref={wrapRef} className="relative" style={{ width: shownW, minWidth: shownW, marginLeft: Math.max(0, (box.w - shownW) / 2) }}>
                <canvas
                  ref={canvasRef}
                  onPointerDown={onDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  onPointerLeave={(e) => {
                    onUp();
                    if (ringRef.current) ringRef.current.style.display = "none";
                  }}
                  style={{
                    display: "block",
                    width: "100%",
                    height: "auto",
                    touchAction: tool === "move" ? "auto" : "none",
                    cursor: tool === "move" ? "grab" : "crosshair",
                  }}
                />
                <div
                  ref={ringRef}
                  style={{
                    display: "none",
                    position: "absolute",
                    width: brush,
                    height: brush,
                    marginLeft: -brush / 2,
                    marginTop: -brush / 2,
                    borderRadius: "50%",
                    border: `2px solid ${tool === "restore" ? "#3fae5a" : "#e0483a"}`,
                    boxShadow: "0 0 0 1px #fff",
                    pointerEvents: "none",
                  }}
                />
              </div>
            </div>
            {!aiAlpha && result && result.empty && <p className="text-xs mb-2" style={{ color: "var(--t-bad)" }}>Tout a été effacé automatiquement. Baisse la sensibilité.</p>}

            <div className="flex items-center gap-2 mb-3">
              <button onClick={() => changeZoom(zoom - 0.5)} className="tap-scale rounded-lg px-3 py-1 text-lg font-bold" style={{ background: "var(--t-raised)", border: "1px solid var(--t-border-2)" }} aria-label="Dézoomer">−</button>
              <input type="range" min={1} max={8} step={0.1} value={zoom} onChange={(e) => changeZoom(Number(e.target.value))} className="flex-1" aria-label="Zoom" />
              <button onClick={() => changeZoom(zoom + 0.5)} className="tap-scale rounded-lg px-3 py-1 text-lg font-bold" style={{ background: "var(--t-raised)", border: "1px solid var(--t-border-2)" }} aria-label="Zoomer">+</button>
              <span className="text-xs text-[color:var(--t-muted)] w-10 text-right">{zoom.toFixed(1)}×</span>
            </div>
            <Slider label="Taille du pinceau" hint="Zoome pour retoucher plus finement : le pinceau reste de la même taille à l'écran" value={brush} min={6} max={80} onChange={setBrush} />
            {edits > 0 && (
              <button onClick={clearEdits} className="tap-scale text-xs underline text-[color:var(--t-muted)] mb-3">Annuler toutes mes retouches au pinceau</button>
            )}

            {ai.state === "loading" && (
              <p className="text-xs rounded-lg p-2 mb-3" style={{ background: "var(--t-raised)" }}>
                Détourage intelligent : préparation… {Math.round(ai.progress * 100)} %
                <span className="block text-[color:var(--t-faint)]">Le premier usage télécharge le modèle (≈ 44 Mo), une seule fois.</span>
              </p>
            )}
            {ai.state === "running" && <p className="text-xs rounded-lg p-2 mb-3" style={{ background: "var(--t-raised)" }}>Détourage en cours…</p>}
            {ai.state === "error" && <p className="text-xs mb-3" style={{ color: "var(--t-gold)" }}>{ai.error}</p>}
            {aiAlpha && (
              <p className="text-xs mb-3 text-[color:var(--t-muted)]">
                ✨ Détourage intelligent appliqué. Retouche avec « Effacer » / « Restaurer » si besoin.{" "}
                <button onClick={() => { setAiAlpha(null); setAi({ state: "idle", progress: 0, error: "" }); }} className="underline">
                  Utiliser le détourage simple
                </button>
              </p>
            )}
            {!aiAlpha && ai.state !== "loading" && ai.state !== "running" && (
              <button onClick={() => runAi(img)} className="tap-scale text-xs underline text-[color:var(--t-muted)] mb-3">
                ✨ Essayer le détourage intelligent
              </button>
            )}
            {!aiAlpha && uneven && (
              <p className="text-xs rounded-lg p-2 mb-3" style={{ background: "var(--t-raised)", color: "var(--t-gold)" }}>
                Le fond de cette photo n'est pas uni : le résultat sera approximatif. Une photo sur fond blanc uni donnera un bien meilleur rendu.
              </p>
            )}
            {!aiAlpha && tooMuch && <p className="text-xs mb-3" style={{ color: "var(--t-bad)" }}>Presque tout est effacé : baisse la sensibilité.</p>}
            {!aiAlpha && tooLittle && <p className="text-xs mb-3 text-[color:var(--t-gold)]">Très peu de fond retiré : augmente la sensibilité ou vérifie que le fond touche les bords.</p>}

            {!aiAlpha && (
              <>
                <Slider label="Sensibilité" hint="Plus haut = plus de fond effacé" value={tolerance} min={5} max={70} onChange={setTolerance} />
                <Slider label="Rognage" hint="Retire le liseré resté autour du produit" value={trim} min={0} max={3} onChange={setTrim} />
                <Slider label="Adoucissement" hint="Contours moins durs" value={smooth} min={0} max={3} onChange={setSmooth} />
              </>
            )}
            <label className="flex items-center gap-2 text-sm mb-3">
              <input type="checkbox" checked={crop} onChange={(e) => setCrop(e.target.checked)} />
              Recadrer autour du produit
            </label>

            <div className="flex gap-2 mt-4">
              <button
                onClick={() => {
                  setTolerance(28); setTrim(1); setSmooth(1); setCrop(true); setColor(bg.color); clearEdits();
                }}
                className="tap-scale rounded-xl py-3 px-3 text-sm font-bold"
                style={{ background: "var(--t-raised)", border: "1px solid var(--t-border-2)" }}
              >
                Réinitialiser
              </button>
              <button
                onClick={validate}
                disabled={busy || !result}
                className="tap-scale flex-1 rounded-xl py-3 font-bold disabled:opacity-50"
                style={{ background: "var(--t-accent)", color: "#fff5ea" }}
              >
                {busy ? "Création…" : "Utiliser cette photo"}
              </button>
            </div>
            <div className="text-[11px] text-[color:var(--t-faint)] mt-2">Ta photo d'origine reste inchangée tant que tu n'as pas enregistré le produit.</div>
          </>
        )}
      </div>
    </div>
  );
}
