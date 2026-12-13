"use client";

// Éléments communs aux écrans Ménage (tâches) et Températures : compression
// de la photo, barre d'édition Direction, formulaire d'ajout.

import { useState } from "react";

const MAX_SIDE = 1600;

// Réduit la photo avant envoi (un téléphone sort facilement 4-8 Mo) : on garde
// assez de détail pour juger la propreté, sans saturer le stockage ni la 4G.
// En cas d'échec, on envoie l'originale plutôt que de bloquer la validation.
export async function compressImage(file) {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.8));
    return blob || file;
  } catch (err) {
    console.error("Compression impossible, envoi de la photo d'origine", err);
    return file;
  }
}

export function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
}

export const inputStyle = { background: "#140d08", border: "1px solid #3a2b1f", color: "#f5ebdd" };

// Barre d'édition Direction, commune aux groupes et aux tâches : déplacer,
// renommer, masquer. `extra` permet d'y ajouter un contrôle (ex. changer de groupe).
export function ItemEditor({ label, active, isFirst, isLast, onMove, onRename, onToggle, onDelete, deleteConfirm, extra }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(label);

  function commit() {
    const v = value.trim();
    setEditing(false);
    if (!v || v === label) {
      setValue(label);
      return;
    }
    onRename(v);
  }

  return (
    <div className="flex items-center gap-2 flex-wrap mt-3 pt-3 border-t border-[#3a2b1f]">
      <button onClick={() => onMove(-1)} disabled={isFirst} className="tap-scale text-sm px-3 py-1 rounded-full border border-[#3a2b1f] disabled:opacity-30" aria-label="Monter">
        ↑
      </button>
      <button onClick={() => onMove(1)} disabled={isLast} className="tap-scale text-sm px-3 py-1 rounded-full border border-[#3a2b1f] disabled:opacity-30" aria-label="Descendre">
        ↓
      </button>
      {editing ? (
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") {
              setValue(label);
              setEditing(false);
            }
          }}
          className="rounded-lg px-3 py-1 text-sm outline-none flex-1 min-w-[10rem]"
          style={inputStyle}
        />
      ) : (
        <button onClick={() => setEditing(true)} className="tap-scale text-sm text-[#c9b8a4] underline">
          ✏️ Renommer
        </button>
      )}
      {extra}
      <button onClick={onToggle} className="tap-scale text-sm text-[#c9b8a4] underline ml-auto">
        {active ? "Masquer" : "Réafficher"}
      </button>
      {onDelete && (
        <button
          onClick={() => {
            if (window.confirm(deleteConfirm)) onDelete();
          }}
          className="tap-scale text-sm underline"
          style={{ color: "#e88a8a" }}
        >
          🗑️ Supprimer
        </button>
      )}
    </div>
  );
}

export function AddForm({ placeholder, value, onChange, onSubmit, buttonLabel = "+ Ajouter" }) {
  return (
    <form onSubmit={onSubmit} className="flex gap-2 mt-5">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="flex-1 rounded-xl px-4 py-3 outline-none" style={inputStyle} />
      <button type="submit" disabled={!value.trim()} className="tap-scale rounded-full px-5 py-3 font-bold disabled:opacity-40" style={{ background: "#C0392B", color: "#fff5ea" }}>
        {buttonLabel}
      </button>
    </form>
  );
}
