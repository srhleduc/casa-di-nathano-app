"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useCleaningTasks,
  useCleaningPhotos,
  useStaff,
  addCleaningTask,
  renameCleaningTask,
  setCleaningTaskActive,
  setCleaningTaskPositions,
  addCleaningPhoto,
  purgeOldCleaningPhotos,
} from "@/lib/data";
import { photosForTaskToday, moveTask, CLEANING_PHOTO_RETENTION_DAYS } from "@/lib/cleaning";

const MAX_SIDE = 1600;

// Réduit la photo avant envoi (un téléphone sort facilement 4-8 Mo) : on garde
// assez de détail pour juger la propreté, sans saturer le stockage ni la 4G.
// En cas d'échec, on envoie l'originale plutôt que de bloquer la validation.
async function compressImage(file) {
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

function timeLabel(iso) {
  return new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
}

const inputStyle = { background: "#140d08", border: "1px solid #3a2b1f", color: "#f5ebdd" };

function TaskEditor({ task, isFirst, isLast, onMove }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(task.label);

  function commit() {
    const v = value.trim();
    setEditing(false);
    if (!v || v === task.label) {
      setValue(task.label);
      return;
    }
    renameCleaningTask(task.id, v).catch((err) => console.error(err));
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
              setValue(task.label);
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
      <button
        onClick={() => setCleaningTaskActive(task.id, !task.active).catch((err) => console.error(err))}
        className="tap-scale text-sm text-[#c9b8a4] underline ml-auto"
      >
        {task.active ? "Masquer" : "Réafficher"}
      </button>
    </div>
  );
}

export default function CleaningBoard({ canEdit = false }) {
  const { tasks, loading } = useCleaningTasks();
  const { photos } = useCleaningPhotos();
  const { staff } = useStaff();
  const [now, setNow] = useState(() => new Date());
  const [pending, setPending] = useState(null); // { task, blob, previewUrl }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(null);
  const [newLabel, setNewLabel] = useState("");
  const fileInputRef = useRef(null);
  const taskForInputRef = useRef(null);

  // Remet la checklist à zéro à minuit (heure de Paris) même si l'écran reste
  // ouvert toute la nuit.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(id);
  }, []);

  // Purge des photos de plus de 7 jours à l'ouverture de l'écran.
  useEffect(() => {
    purgeOldCleaningPhotos().catch((err) => console.error("Purge des photos de ménage impossible", err));
  }, []);

  useEffect(() => {
    return () => {
      if (pending?.previewUrl) URL.revokeObjectURL(pending.previewUrl);
    };
  }, [pending]);

  const activeStaff = useMemo(() => staff.filter((s) => s.active), [staff]);
  const visibleTasks = useMemo(() => (canEdit ? tasks : tasks.filter((t) => t.active)), [tasks, canEdit]);
  const activeTasks = useMemo(() => tasks.filter((t) => t.active), [tasks]);
  const doneCount = activeTasks.filter((t) => photosForTaskToday(photos, t.id, now).length > 0).length;

  function startPhoto(task) {
    taskForInputRef.current = task;
    setError("");
    fileInputRef.current?.click();
  }

  async function onFileChosen(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    const task = taskForInputRef.current;
    if (!file || !task) return;
    setBusy(true);
    const blob = await compressImage(file);
    setBusy(false);
    setPending({ task, blob, previewUrl: URL.createObjectURL(blob) });
  }

  async function confirmWith(member) {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    try {
      await addCleaningPhoto({ taskId: pending.task.id, staffId: member.id, staffName: member.fullName, file: pending.blob });
      setPending(null);
    } catch (err) {
      console.error(err);
      setError("La photo n'a pas pu être enregistrée. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function submitNewTask(e) {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    const nextPosition = tasks.reduce((max, t) => Math.max(max, t.position), -1) + 1;
    try {
      await addCleaningTask(label, nextPosition);
      setNewLabel("");
    } catch (err) {
      console.error(err);
      setError("Ajout impossible");
    }
  }

  function onMove(taskId, direction) {
    const changes = moveTask(tasks, taskId, direction);
    if (changes.length > 0) setCleaningTaskPositions(changes).catch((err) => console.error(err));
  }

  return (
    <div className="flex-1 overflow-y-auto px-6 pb-10">
      <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={onFileChosen} className="hidden" />

      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div className="display-font text-2xl font-bold">
          🧹 Ménage du jour · {doneCount}/{activeTasks.length}
        </div>
        <div className="text-xs text-[#8a7561]">Photos conservées {CLEANING_PHOTO_RETENTION_DAYS} jours</div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: "#4a2020", color: "#e8a8a8" }}>
          {error}
        </div>
      )}

      {!loading && visibleTasks.length === 0 && (
        <div className="rounded-2xl border-2 border-[#3a2b1f] p-6 text-center text-[#a88f78]">
          {canEdit ? "Aucune tâche pour l'instant — ajoutez la première ci-dessous." : "Aucune tâche de ménage n'a encore été définie par la Direction."}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {visibleTasks.map((task, index) => {
          const todays = photosForTaskToday(photos, task.id, now);
          const done = todays.length > 0;
          return (
            <div
              key={task.id}
              className="rounded-2xl border-2 p-4"
              style={{
                borderColor: !task.active ? "#4a2020" : done ? "#2f6a50" : "#3a2b1f",
                background: !task.active ? "#2c1c14" : done ? "#16261f" : "transparent",
                opacity: task.active ? 1 : 0.7,
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="display-font text-xl font-bold">
                    {done ? "✅ " : ""}
                    {task.label}
                    {!task.active && <span className="ml-2 text-xs font-bold text-[#e8a8a8]">(masquée)</span>}
                  </div>
                  {done && (
                    <div className="text-xs text-[#a8e8c8] mt-1">
                      {[...new Set(todays.map((p) => p.staffName))].join(", ")} · {todays.length} photo{todays.length > 1 ? "s" : ""}
                    </div>
                  )}
                </div>
                {task.active && (
                  <button
                    onClick={() => startPhoto(task)}
                    disabled={busy}
                    className="tap-scale shrink-0 rounded-full px-5 py-3 font-bold disabled:opacity-50"
                    style={{ background: "#C0392B", color: "#fff5ea" }}
                  >
                    📷 {done ? "Ajouter une photo" : "Photo"}
                  </button>
                )}
              </div>

              {todays.length > 0 && (
                <div className="flex gap-2 mt-3 overflow-x-auto">
                  {todays.map((p) => (
                    <button key={p.id} onClick={() => setZoom(p)} className="tap-scale shrink-0 text-left" aria-label={`Photo de ${p.staffName}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p.url} alt="" className="h-20 w-20 object-cover rounded-xl border border-[#3a2b1f]" />
                      <div className="text-[10px] text-[#8a7561] mt-1 w-20 truncate">
                        {p.staffName} · {timeLabel(p.takenAt)}
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {canEdit && <TaskEditor task={task} isFirst={index === 0} isLast={index === visibleTasks.length - 1} onMove={(d) => onMove(task.id, d)} />}
            </div>
          );
        })}
      </div>

      {canEdit && (
        <form onSubmit={submitNewTask} className="flex gap-2 mt-5">
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Nouvelle tâche (ex. Nettoyer le plan de travail)"
            className="flex-1 rounded-xl px-4 py-3 outline-none"
            style={inputStyle}
          />
          <button type="submit" disabled={!newLabel.trim()} className="tap-scale rounded-full px-5 py-3 font-bold disabled:opacity-40" style={{ background: "#C0392B", color: "#fff5ea" }}>
            + Ajouter
          </button>
        </form>
      )}

      {busy && !pending && <div className="fixed inset-x-0 bottom-6 text-center text-sm text-[#c9b8a4]">Préparation de la photo…</div>}

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(10,6,3,0.85)" }}>
          <div className="w-full max-w-md max-h-full overflow-y-auto rounded-3xl border-2 border-[#3a2b1f] p-5 flex flex-col gap-4" style={{ background: "#211712" }}>
            <div className="display-font text-xl font-bold text-center">{pending.task.label}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pending.previewUrl} alt="Aperçu" className="w-full max-h-64 object-contain rounded-2xl" />
            <div className="text-center font-semibold text-[#c9b8a4]">Qui a fait cette tâche ?</div>
            {activeStaff.length === 0 ? (
              <div className="text-center text-sm text-[#a88f78]">Aucun salarié actif. Ajoutez-les dans Personnel → Personnel.</div>
            ) : (
              <div className="flex flex-wrap gap-2 justify-center">
                {activeStaff.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => confirmWith(m)}
                    disabled={busy}
                    className="tap-scale rounded-full px-5 py-3 font-bold border-2 border-[#4a3826] disabled:opacity-50"
                    style={{ background: "#2c1c14" }}
                  >
                    {m.fullName}
                  </button>
                ))}
              </div>
            )}
            {busy && <div className="text-center text-sm text-[#a88f78]">Enregistrement…</div>}
            {error && <div className="text-center text-sm" style={{ color: "#e88a8a" }}>{error}</div>}
            <button onClick={() => setPending(null)} disabled={busy} className="tap-scale text-sm text-[#8a7561] underline self-center">
              Annuler
            </button>
          </div>
        </div>
      )}

      {zoom && (
        <button onClick={() => setZoom(null)} className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-4" style={{ background: "rgba(10,6,3,0.92)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom.url} alt="" className="max-w-full max-h-[80vh] object-contain rounded-2xl" />
          <div className="text-sm text-[#c9b8a4]">
            {zoom.staffName} · {timeLabel(zoom.takenAt)}
          </div>
        </button>
      )}
    </div>
  );
}
