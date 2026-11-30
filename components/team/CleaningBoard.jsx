"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useCleaningTasks,
  useCleaningGroups,
  useCleaningPhotos,
  useStaff,
  addCleaningTask,
  renameCleaningTask,
  setCleaningTaskActive,
  setCleaningTaskPositions,
  setCleaningTaskGroup,
  addCleaningGroup,
  renameCleaningGroup,
  setCleaningGroupActive,
  setCleaningGroupPositions,
  deleteCleaningTask,
  deleteCleaningGroup,
  addCleaningPhoto,
  deleteCleaningPhoto,
  purgeOldCleaningPhotos,
} from "@/lib/data";
import { photosForTaskToday, moveTask, canDeleteCleaningPhoto, CLEANING_PHOTO_RETENTION_DAYS } from "@/lib/cleaning";

const NO_GROUP = "__none__";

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

// Barre d'édition Direction, commune aux groupes et aux tâches : déplacer,
// renommer, masquer. `extra` permet d'y ajouter un contrôle (ex. changer de groupe).
function ItemEditor({ label, active, isFirst, isLast, onMove, onRename, onToggle, onDelete, deleteConfirm, extra }) {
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

function AddForm({ placeholder, value, onChange, onSubmit, buttonLabel = "+ Ajouter" }) {
  return (
    <form onSubmit={onSubmit} className="flex gap-2 mt-5">
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="flex-1 rounded-xl px-4 py-3 outline-none" style={inputStyle} />
      <button type="submit" disabled={!value.trim()} className="tap-scale rounded-full px-5 py-3 font-bold disabled:opacity-40" style={{ background: "#C0392B", color: "#fff5ea" }}>
        {buttonLabel}
      </button>
    </form>
  );
}

export default function CleaningBoard({ canEdit = false }) {
  const { tasks, loading } = useCleaningTasks();
  const { groups } = useCleaningGroups();
  const { photos } = useCleaningPhotos();
  const { staff } = useStaff();
  const [now, setNow] = useState(() => new Date());
  const [selected, setSelected] = useState(null); // null = liste des groupes | id de groupe | NO_GROUP
  const [pending, setPending] = useState(null); // { task, blob, previewUrl }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(null);
  const [deleting, setDeleting] = useState(false); // l'écran « Qui es-tu ? » de la suppression est ouvert
  const [deleteError, setDeleteError] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [newGroupLabel, setNewGroupLabel] = useState("");
  const fileInputRef = useRef(null);
  const taskForInputRef = useRef(null);

  // Remet la checklist à zéro à 4h du matin (heure de Paris) même si l'écran reste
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
  const groupById = useMemo(() => new Map(groups.map((g) => [g.id, g])), [groups]);

  // Tâches « comptées » : actives, et dans un groupe actif (ou sans groupe).
  const countedTasks = useMemo(
    () => tasks.filter((t) => t.active && (!t.groupId || groupById.get(t.groupId)?.active !== false)),
    [tasks, groupById]
  );
  const isDone = (task) => photosForTaskToday(photos, task.id, now).length > 0;
  const doneTotal = countedTasks.filter(isDone).length;

  // Tuiles de groupes : les groupes (masqués inclus pour la Direction) puis,
  // s'il en reste, « Autres » pour les tâches sans groupe.
  const visibleGroups = canEdit ? groups : groups.filter((g) => g.active);
  const ungroupedTasks = tasks.filter((t) => !t.groupId && (canEdit || t.active));
  const showOthersTile = ungroupedTasks.length > 0;

  function tasksOf(key) {
    return tasks.filter((t) => (key === NO_GROUP ? !t.groupId : t.groupId === key)).sort((a, b) => a.position - b.position);
  }
  function progressOf(key) {
    const list = tasksOf(key).filter((t) => t.active);
    return { done: list.filter(isDone).length, total: list.length };
  }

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

  function closeZoom() {
    setZoom(null);
    setDeleting(false);
    setDeleteError("");
  }

  // Le salarié se désigne en touchant son nom (comme pour valider une tâche) ;
  // on n'autorise que SA photo, et seulement pendant la journée en cours.
  async function deleteZoomedPhoto(member) {
    if (!zoom || busy) return;
    if (!canDeleteCleaningPhoto(zoom, member.id, new Date())) {
      setDeleteError(zoom.staffId === member.id ? "Cette photo n'est plus de la journée en cours." : `Cette photo a été prise par ${zoom.staffName} : seul(e) ${zoom.staffName} peut la supprimer.`);
      return;
    }
    setBusy(true);
    setDeleteError("");
    try {
      await deleteCleaningPhoto(zoom);
      closeZoom();
    } catch (err) {
      console.error(err);
      setDeleteError("Suppression impossible. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function submitNewGroup(e) {
    e.preventDefault();
    const label = newGroupLabel.trim();
    if (!label) return;
    const nextPosition = groups.reduce((max, g) => Math.max(max, g.position), -1) + 1;
    try {
      await addCleaningGroup(label, nextPosition);
      setNewGroupLabel("");
    } catch (err) {
      console.error(err);
      setError("Ajout impossible");
    }
  }

  async function submitNewTask(e) {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    const nextPosition = tasks.reduce((max, t) => Math.max(max, t.position), -1) + 1;
    try {
      await addCleaningTask(label, nextPosition, selected === NO_GROUP ? null : selected);
      setNewLabel("");
    } catch (err) {
      console.error(err);
      setError("Ajout impossible");
    }
  }

  function onMoveTask(taskId, direction) {
    const changes = moveTask(tasksOf(selected), taskId, direction);
    if (changes.length > 0) setCleaningTaskPositions(changes).catch((err) => console.error(err));
  }

  function onMoveGroup(groupId, direction) {
    const changes = moveTask(groups, groupId, direction);
    if (changes.length > 0) setCleaningGroupPositions(changes).catch((err) => console.error(err));
  }

  const selectedGroup = selected && selected !== NO_GROUP ? groupById.get(selected) : null;
  const selectedTasks = selected ? tasksOf(selected).filter((t) => canEdit || t.active) : [];

  return (
    <div className="flex-1 overflow-y-auto px-6 pb-10">
      <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={onFileChosen} className="hidden" />

      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div className="flex items-center gap-3 min-w-0">
          {selected && (
            <button onClick={() => setSelected(null)} className="tap-scale text-[#c9b8a4] text-sm font-semibold shrink-0">
              ← Ménage
            </button>
          )}
          <div className="display-font text-2xl font-bold truncate">
            🧹 {selected ? (selectedGroup ? selectedGroup.label : "Autres") : "Ménage du jour"} · {selected ? `${progressOf(selected).done}/${progressOf(selected).total}` : `${doneTotal}/${countedTasks.length}`}
          </div>
        </div>
        <div className="text-xs text-[#8a7561]">Photos conservées {CLEANING_PHOTO_RETENTION_DAYS} jours</div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: "#4a2020", color: "#e8a8a8" }}>
          {error}
        </div>
      )}

      {/* Niveau 1 : tuiles de groupes */}
      {!selected && (
        <>
          {!loading && visibleGroups.length === 0 && !showOthersTile && (
            <div className="rounded-2xl border-2 border-[#3a2b1f] p-6 text-center text-[#a88f78]">
              {canEdit ? "Aucun groupe pour l'instant — ajoutez le premier ci-dessous (ex. Frigo, Sol, Plan de travail)." : "Aucune tâche de ménage n'a encore été définie par la Direction."}
            </div>
          )}
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(15rem, 1fr))" }}>
            {visibleGroups.map((g, index) => {
              const { done, total } = progressOf(g.id);
              const complete = total > 0 && done === total;
              return (
                <div
                  key={g.id}
                  className="rounded-3xl border-2 p-4 flex flex-col"
                  style={{
                    borderColor: !g.active ? "#4a2020" : complete ? "#2f6a50" : "#3a2b1f",
                    background: !g.active ? "#2c1c14" : complete ? "#16261f" : "#211712",
                    opacity: g.active ? 1 : 0.7,
                  }}
                >
                  <button onClick={() => setSelected(g.id)} className="tap-scale flex flex-col items-center gap-1 py-4">
                    <span className="display-font text-2xl font-bold text-center">
                      {complete ? "✅ " : ""}
                      {g.label}
                    </span>
                    <span className="text-sm text-[#a88f78]">
                      {done}/{total} tâche{total > 1 ? "s" : ""}
                      {!g.active && " · masqué"}
                    </span>
                  </button>
                  {canEdit && (
                    <ItemEditor
                      label={g.label}
                      active={g.active}
                      isFirst={index === 0}
                      isLast={index === visibleGroups.length - 1}
                      onMove={(d) => onMoveGroup(g.id, d)}
                      onRename={(v) => renameCleaningGroup(g.id, v).catch((err) => console.error(err))}
                      onToggle={() => setCleaningGroupActive(g.id, !g.active).catch((err) => console.error(err))}
                      onDelete={() => deleteCleaningGroup(g.id).catch((err) => console.error(err))}
                      deleteConfirm={`Supprimer le groupe « ${g.label} » ? Ses tâches ne seront pas supprimées : elles passeront dans « Autres ».`}
                    />
                  )}
                </div>
              );
            })}
            {showOthersTile && (
              <button
                onClick={() => setSelected(NO_GROUP)}
                className="tap-scale rounded-3xl border-2 border-[#3a2b1f] p-4 py-8 flex flex-col items-center gap-1"
                style={{ background: "#211712" }}
              >
                <span className="display-font text-2xl font-bold">Autres</span>
                <span className="text-sm text-[#a88f78]">
                  {progressOf(NO_GROUP).done}/{progressOf(NO_GROUP).total} tâches
                </span>
              </button>
            )}
          </div>
          {canEdit && <AddForm placeholder="Nouveau groupe (ex. Frigo)" value={newGroupLabel} onChange={setNewGroupLabel} onSubmit={submitNewGroup} />}
        </>
      )}

      {/* Niveau 2 : tâches du groupe */}
      {selected && (
        <>
          {!loading && selectedTasks.length === 0 && (
            <div className="rounded-2xl border-2 border-[#3a2b1f] p-6 text-center text-[#a88f78]">
              {canEdit ? "Aucune tâche dans ce groupe — ajoutez la première ci-dessous (ex. Porte, Intérieur)." : "Aucune tâche dans ce groupe."}
            </div>
          )}

          <div className="flex flex-col gap-3">
            {selectedTasks.map((task, index) => {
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

                  {canEdit && (
                    <ItemEditor
                      label={task.label}
                      active={task.active}
                      isFirst={index === 0}
                      isLast={index === selectedTasks.length - 1}
                      onMove={(d) => onMoveTask(task.id, d)}
                      onRename={(v) => renameCleaningTask(task.id, v).catch((err) => console.error(err))}
                      onToggle={() => setCleaningTaskActive(task.id, !task.active).catch((err) => console.error(err))}
                      onDelete={() => deleteCleaningTask(task.id).catch((err) => { console.error(err); setError("Suppression impossible"); })}
                      deleteConfirm={`Supprimer la tâche « ${task.label} » et toutes ses photos ? Cette action est définitive.`}
                      extra={
                        <select
                          value={task.groupId || ""}
                          onChange={(e) => setCleaningTaskGroup(task.id, e.target.value || null).catch((err) => console.error(err))}
                          className="rounded-lg px-2 py-1 text-sm"
                          style={inputStyle}
                          aria-label="Groupe"
                        >
                          <option value="">Autres</option>
                          {groups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.label}
                            </option>
                          ))}
                        </select>
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>

          {canEdit && <AddForm placeholder="Nouvelle tâche (ex. Porte)" value={newLabel} onChange={setNewLabel} onSubmit={submitNewTask} />}
        </>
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
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-4 overflow-y-auto" style={{ background: "rgba(10,6,3,0.92)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom.url} alt="" className="max-w-full max-h-[60vh] object-contain rounded-2xl" />
          <div className="text-sm text-[#c9b8a4]">
            {zoom.staffName} · {timeLabel(zoom.takenAt)}
          </div>

          {!deleting ? (
            <div className="flex gap-3">
              <button onClick={closeZoom} className="tap-scale rounded-full px-5 py-3 font-bold border-2 border-[#4a3826]">
                Fermer
              </button>
              <button onClick={() => setDeleting(true)} className="tap-scale rounded-full px-5 py-3 font-bold border-2" style={{ borderColor: "#6a2f2f", color: "#e88a8a" }}>
                🗑️ Supprimer ma photo
              </button>
            </div>
          ) : (
            <div className="w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] p-4 flex flex-col gap-3" style={{ background: "#211712" }}>
              <div className="text-center font-semibold text-[#c9b8a4]">Qui es-tu ? (seul l'auteur peut supprimer sa photo)</div>
              <div className="flex flex-wrap gap-2 justify-center">
                {activeStaff.map((m) => (
                  <button key={m.id} onClick={() => deleteZoomedPhoto(m)} disabled={busy} className="tap-scale rounded-full px-5 py-3 font-bold border-2 border-[#4a3826] disabled:opacity-50" style={{ background: "#2c1c14" }}>
                    {m.fullName}
                  </button>
                ))}
              </div>
              {deleteError && <div className="text-center text-sm" style={{ color: "#e88a8a" }}>{deleteError}</div>}
              <button onClick={closeZoom} disabled={busy} className="tap-scale text-sm text-[#8a7561] underline self-center">
                Annuler
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
