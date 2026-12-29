"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  useTemperaturePoints,
  useTemperatureReadings,
  useStaff,
  addTemperaturePoint,
  renameTemperaturePoint,
  setTemperaturePointMax,
  setTemperaturePointActive,
  setTemperaturePointPositions,
  deleteTemperaturePoint,
  addTemperatureReading,
  deleteTemperatureReading,
  purgeOldTemperatureReadings,
} from "@/lib/data";
import { moveTask, canDeleteCleaningPhoto, serviceDayKey } from "@/lib/cleaning";
import {
  parseTemperature,
  formatTemperature,
  isOverLimit,
  readingsForPointToday,
  readingsByDay,
  DEFAULT_MAX_TEMP,
  TEMPERATURE_RETENTION_DAYS,
} from "@/lib/temperatures";
import { compressImage, timeLabel, inputStyle, ItemEditor, AddForm } from "./cleaningShared";

function dayLabel(dayKey) {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

// Pastille « 3,5 °C » : rouge au-dessus du seuil, verte sinon.
function TempBadge({ value, maxTemp, big = false }) {
  const over = isOverLimit(value, maxTemp);
  return (
    <span
      className={`inline-block rounded-full font-bold ${big ? "px-4 py-1 text-lg" : "px-3 py-0.5 text-sm"}`}
      style={{ background: over ? "#4a2020" : "#16261f", color: over ? "#f0a8a8" : "#a8e8c8", border: `1px solid ${over ? "#a03030" : "#2f6a50"}` }}
    >
      {formatTemperature(value)}
    </span>
  );
}

export default function TemperatureLog({ canEdit = false }) {
  const { points, loading } = useTemperaturePoints();
  const { readings } = useTemperatureReadings();
  const { staff } = useStaff();
  const [now, setNow] = useState(() => new Date());
  const [pending, setPending] = useState(null); // { point, blob, previewUrl }
  const [valueText, setValueText] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [historyOf, setHistoryOf] = useState(null); // id du point dont l'historique est déplié
  const [newLabel, setNewLabel] = useState("");
  const fileInputRef = useRef(null);
  const pointForInputRef = useRef(null);

  // Remet « aujourd'hui » à zéro à 4h du matin même si l'écran reste ouvert.
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(id);
  }, []);

  // Purge des relevés de plus de 90 jours à l'ouverture.
  useEffect(() => {
    purgeOldTemperatureReadings().catch((err) => console.error("Purge des relevés de température impossible", err));
  }, []);

  useEffect(() => {
    return () => {
      if (pending?.previewUrl) URL.revokeObjectURL(pending.previewUrl);
    };
  }, [pending]);

  const activeStaff = useMemo(() => staff.filter((s) => s.active), [staff]);
  const visiblePoints = useMemo(() => [...points].filter((p) => canEdit || p.active).sort((a, b) => a.position - b.position), [points, canEdit]);

  const parsedValue = parseTemperature(valueText);
  const pendingOver = pending && parsedValue !== null && isOverLimit(parsedValue, pending.point.maxTemp);

  function startReading(point) {
    pointForInputRef.current = point;
    setError("");
    fileInputRef.current?.click();
  }

  async function onFileChosen(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    const point = pointForInputRef.current;
    if (!file || !point) return;
    setBusy(true);
    const blob = await compressImage(file);
    setBusy(false);
    setValueText("");
    setNote("");
    setPending({ point, blob, previewUrl: URL.createObjectURL(blob) });
  }

  function cancelPending() {
    setPending(null);
    setError("");
  }

  async function confirmWith(member) {
    if (!pending || busy || parsedValue === null) return;
    setBusy(true);
    setError("");
    try {
      await addTemperatureReading({
        pointId: pending.point.id,
        maxTemp: pending.point.maxTemp,
        value: parsedValue,
        note,
        staffId: member.id,
        staffName: member.fullName,
        file: pending.blob,
      });
      setPending(null);
    } catch (err) {
      console.error(err);
      setError("Le relevé n'a pas pu être enregistré. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  function closeZoom() {
    setZoom(null);
    setDeleting(false);
    setDeleteError("");
  }

  // Le salarié se désigne en touchant son nom ; on n'autorise que SON relevé,
  // et seulement pendant la journée en cours (comme les photos de ménage).
  async function deleteZoomedReading(member) {
    if (!zoom || busy) return;
    if (!canDeleteCleaningPhoto(zoom, member.id, new Date())) {
      setDeleteError(zoom.staffId === member.id ? "Ce relevé n'est plus de la journée en cours." : `Ce relevé a été fait par ${zoom.staffName} : seul(e) ${zoom.staffName} peut le supprimer.`);
      return;
    }
    setBusy(true);
    setDeleteError("");
    try {
      await deleteTemperatureReading(zoom);
      closeZoom();
    } catch (err) {
      console.error(err);
      setDeleteError("Suppression impossible. Réessayez.");
    } finally {
      setBusy(false);
    }
  }

  async function submitNewPoint(e) {
    e.preventDefault();
    const label = newLabel.trim();
    if (!label) return;
    const nextPosition = points.reduce((max, p) => Math.max(max, p.position), -1) + 1;
    try {
      await addTemperaturePoint(label, nextPosition, DEFAULT_MAX_TEMP);
      setNewLabel("");
    } catch (err) {
      console.error(err);
      setError("Ajout impossible");
    }
  }

  function onMovePoint(pointId, direction) {
    const changes = moveTask(points, pointId, direction);
    if (changes.length > 0) setTemperaturePointPositions(changes).catch((err) => console.error(err));
  }

  const doneCount = visiblePoints.filter((p) => p.active && readingsForPointToday(readings, p.id, now).length > 0).length;
  const activeCount = visiblePoints.filter((p) => p.active).length;

  return (
    <div className="flex-1 overflow-y-auto px-6 pb-10">
      <input ref={fileInputRef} type="file" accept="image/*" capture="environment" onChange={onFileChosen} className="hidden" />

      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="display-font text-2xl font-bold truncate">
            🌡️ Température transport · {doneCount}/{activeCount}
          </div>
        </div>
        <div className="text-xs text-[#8a7561]">Relevés conservés {TEMPERATURE_RETENTION_DAYS} jours</div>
      </div>

      {error && !pending && (
        <div className="mb-4 rounded-xl px-4 py-2 text-sm font-semibold" style={{ background: "#4a2020", color: "#e8a8a8" }}>
          {error}
        </div>
      )}

      {!loading && visiblePoints.length === 0 && (
        <div className="rounded-2xl border-2 border-[#3a2b1f] p-6 text-center text-[#a88f78]">
          {canEdit ? "Aucun point de relevé — ajoutez le premier ci-dessous (ex. Frigo pizzas, Boîtes de transport)." : "Aucun point de relevé n'a encore été défini par la Direction."}
        </div>
      )}

      <div className="flex flex-col gap-3">
        {visiblePoints.map((point, index) => {
          const todays = readingsForPointToday(readings, point.id, now);
          const done = todays.length > 0;
          const anyOver = todays.some((r) => isOverLimit(r.value, r.maxTemp));
          const history = historyOf === point.id ? readingsByDay(readings, point.id) : [];
          return (
            <div
              key={point.id}
              className="rounded-2xl border-2 p-4"
              style={{
                borderColor: !point.active ? "#4a2020" : anyOver ? "#a03030" : done ? "#2f6a50" : "#3a2b1f",
                background: !point.active ? "#2c1c14" : anyOver ? "#2c1616" : done ? "#16261f" : "transparent",
                opacity: point.active ? 1 : 0.7,
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="display-font text-xl font-bold">
                    {done && !anyOver ? "✅ " : ""}
                    {anyOver ? "⚠️ " : ""}
                    {point.label}
                    {!point.active && <span className="ml-2 text-xs font-bold text-[#e8a8a8]">(masqué)</span>}
                  </div>
                  <div className="text-xs text-[#8a7561] mt-1">Maximum accepté : {formatTemperature(point.maxTemp)}</div>
                </div>
                {point.active && (
                  <button
                    onClick={() => startReading(point)}
                    disabled={busy}
                    className="tap-scale shrink-0 rounded-full px-5 py-3 font-bold disabled:opacity-50"
                    style={{ background: "#C0392B", color: "#fff5ea" }}
                  >
                    📷 {done ? "Nouveau relevé" : "Relever"}
                  </button>
                )}
              </div>

              {todays.length > 0 && (
                <div className="flex gap-3 mt-3 overflow-x-auto">
                  {todays.map((r) => (
                    <button key={r.id} onClick={() => setZoom(r)} className="tap-scale shrink-0 text-left" aria-label={`Relevé de ${r.staffName}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.url} alt="" className="h-20 w-20 object-cover rounded-xl border border-[#3a2b1f]" />
                      <div className="mt-1">
                        <TempBadge value={r.value} maxTemp={r.maxTemp} />
                      </div>
                      <div className="text-[10px] text-[#8a7561] mt-1 w-24 truncate">
                        {r.staffName} · {timeLabel(r.takenAt)}
                      </div>
                      {r.note && <div className="text-[10px] text-[#a88f78] w-24 truncate">{r.note}</div>}
                    </button>
                  ))}
                </div>
              )}

              {anyOver && (
                <div className="mt-3 rounded-xl px-3 py-2 text-sm font-semibold" style={{ background: "#4a2020", color: "#f0a8a8" }}>
                  Température au-dessus de {formatTemperature(point.maxTemp)} : prévenir la Direction.
                </div>
              )}

              <button onClick={() => setHistoryOf(historyOf === point.id ? null : point.id)} className="tap-scale text-sm text-[#c9b8a4] underline mt-3">
                {historyOf === point.id ? "Masquer l'historique" : "Voir l'historique"}
              </button>

              {historyOf === point.id && (
                <div className="mt-3 flex flex-col gap-3">
                  {history.length === 0 && <div className="text-sm text-[#a88f78]">Aucun relevé enregistré.</div>}
                  {history.map(({ day, readings: list }) => (
                    <div key={day}>
                      <div className="text-xs font-bold uppercase tracking-wide text-[#8a7561] mb-1">{day === serviceDayKey(now) ? "Aujourd'hui" : dayLabel(day)}</div>
                      <div className="flex flex-wrap gap-2">
                        {list.map((r) => (
                          <button
                            key={r.id}
                            onClick={() => setZoom(r)}
                            className="tap-scale flex items-center gap-2 rounded-xl border border-[#3a2b1f] px-2 py-1"
                            aria-label={`Relevé de ${r.staffName}`}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={r.url} alt="" className="h-10 w-10 object-cover rounded-lg" />
                            <TempBadge value={r.value} maxTemp={r.maxTemp} />
                            <span className="text-xs text-[#8a7561]">
                              {timeLabel(r.takenAt)} · {r.staffName}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {canEdit && (
                <ItemEditor
                  label={point.label}
                  active={point.active}
                  isFirst={index === 0}
                  isLast={index === visiblePoints.length - 1}
                  onMove={(d) => onMovePoint(point.id, d)}
                  onRename={(v) => renameTemperaturePoint(point.id, v).catch((err) => console.error(err))}
                  onToggle={() => setTemperaturePointActive(point.id, !point.active).catch((err) => console.error(err))}
                  onDelete={() => deleteTemperaturePoint(point.id).catch((err) => { console.error(err); setError("Suppression impossible"); })}
                  deleteConfirm={`Supprimer le point « ${point.label} » et tous ses relevés et photos ? Cette action est définitive.`}
                  extra={
                    <label className="flex items-center gap-1 text-sm text-[#c9b8a4]">
                      Max
                      <input
                        key={`${point.id}-${point.maxTemp}`}
                        defaultValue={String(point.maxTemp).replace(".", ",")}
                        inputMode="decimal"
                        onBlur={(e) => {
                          const v = parseTemperature(e.target.value);
                          if (v === null) {
                            e.target.value = String(point.maxTemp).replace(".", ",");
                            return;
                          }
                          if (v !== point.maxTemp) setTemperaturePointMax(point.id, v).catch((err) => console.error(err));
                        }}
                        className="rounded-lg px-2 py-1 text-sm w-16 text-center"
                        style={inputStyle}
                        aria-label="Température maximale en °C"
                      />
                      °C
                    </label>
                  }
                />
              )}
            </div>
          );
        })}
      </div>

      {canEdit && <AddForm placeholder="Nouveau point (ex. Frigo pizzas)" value={newLabel} onChange={setNewLabel} onSubmit={submitNewPoint} />}

      <div className="mt-6 max-w-2xl mx-auto">
        <div className="flex items-center justify-between gap-3 mb-2">
          <div className="display-font text-xl font-bold">📋 Procédure de transport</div>
          <a href="/procedures/transport-riec-quimperle.pdf" target="_blank" rel="noopener noreferrer" className="tap-scale text-sm font-semibold text-[#c9b8a4] underline">
            Ouvrir le PDF
          </a>
        </div>
        <img src="/procedures/transport-riec-quimperle.png" alt="Affiche : procédure d’hygiène pour le transport entre Riec et Quimperlé" className="w-full rounded-2xl bg-white" />
      </div>

      {busy && !pending && <div className="fixed inset-x-0 bottom-6 text-center text-sm text-[#c9b8a4]">Préparation de la photo…</div>}

      {pending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: "rgba(10,6,3,0.85)" }}>
          <div className="w-full max-w-md max-h-full overflow-y-auto rounded-3xl border-2 border-[#3a2b1f] p-5 flex flex-col gap-4" style={{ background: "#211712" }}>
            <div className="display-font text-xl font-bold text-center">{pending.point.label}</div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={pending.previewUrl} alt="Aperçu du thermomètre" className="w-full max-h-56 object-contain rounded-2xl" />

            <div className="flex flex-col gap-2">
              <label className="text-center font-semibold text-[#c9b8a4]" htmlFor="temp-value">
                Température lue sur le thermomètre
              </label>
              <div className="flex items-center justify-center gap-2">
                <input
                  id="temp-value"
                  autoFocus
                  value={valueText}
                  onChange={(e) => setValueText(e.target.value)}
                  inputMode="decimal"
                  placeholder="ex. 3,5"
                  className="rounded-xl px-4 py-3 text-2xl font-bold text-center outline-none w-40"
                  style={{ ...inputStyle, borderColor: pendingOver ? "#a03030" : "#3a2b1f" }}
                />
                <span className="text-2xl font-bold text-[#c9b8a4]">°C</span>
              </div>
              {valueText.trim() !== "" && parsedValue === null && (
                <div className="text-center text-sm" style={{ color: "#e88a8a" }}>
                  Température non valide (ex. 3,5 ou -18).
                </div>
              )}
              {pendingOver && (
                <div className="rounded-xl px-3 py-2 text-sm font-semibold text-center" style={{ background: "#4a2020", color: "#f0a8a8" }}>
                  Au-dessus du maximum ({formatTemperature(pending.point.maxTemp)}) : le relevé sera signalé. Prévenez la Direction.
                </div>
              )}
            </div>

            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Remarque (facultatif, ex. boîte n°2)"
              className="rounded-xl px-4 py-2 text-sm outline-none"
              style={inputStyle}
            />

            <div className="text-center font-semibold text-[#c9b8a4]">Qui fait le relevé ?</div>
            {activeStaff.length === 0 ? (
              <div className="text-center text-sm text-[#a88f78]">Aucun salarié actif. Ajoutez-les dans Personnel → Personnel.</div>
            ) : (
              <div className="flex flex-wrap gap-2 justify-center">
                {activeStaff.map((m) => (
                  <button
                    key={m.id}
                    onClick={() => confirmWith(m)}
                    disabled={busy || parsedValue === null}
                    className="tap-scale rounded-full px-5 py-3 font-bold border-2 border-[#4a3826] disabled:opacity-40"
                    style={{ background: "#2c1c14" }}
                  >
                    {m.fullName}
                  </button>
                ))}
              </div>
            )}
            {parsedValue === null && <div className="text-center text-xs text-[#8a7561]">Saisissez d'abord la température pour choisir votre prénom.</div>}
            {busy && <div className="text-center text-sm text-[#a88f78]">Enregistrement…</div>}
            {error && <div className="text-center text-sm" style={{ color: "#e88a8a" }}>{error}</div>}
            <button onClick={cancelPending} disabled={busy} className="tap-scale text-sm text-[#8a7561] underline self-center">
              Annuler
            </button>
          </div>
        </div>
      )}

      {zoom && (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 p-4 overflow-y-auto" style={{ background: "rgba(10,6,3,0.92)" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={zoom.url} alt="Photo du thermomètre" className="max-w-full max-h-[55vh] object-contain rounded-2xl" />
          <TempBadge value={zoom.value} maxTemp={zoom.maxTemp} big />
          <div className="text-sm text-[#c9b8a4]">
            {zoom.staffName} · {new Date(zoom.takenAt).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" })}
            {zoom.note ? ` · ${zoom.note}` : ""}
          </div>

          {!deleting ? (
            <div className="flex gap-3">
              <button onClick={closeZoom} className="tap-scale rounded-full px-5 py-3 font-bold border-2 border-[#4a3826]">
                Fermer
              </button>
              <button onClick={() => setDeleting(true)} className="tap-scale rounded-full px-5 py-3 font-bold border-2" style={{ borderColor: "#6a2f2f", color: "#e88a8a" }}>
                🗑️ Supprimer mon relevé
              </button>
            </div>
          ) : (
            <div className="w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] p-4 flex flex-col gap-3" style={{ background: "#211712" }}>
              <div className="text-center font-semibold text-[#c9b8a4]">Qui es-tu ? (seul l'auteur peut supprimer son relevé)</div>
              <div className="flex flex-wrap gap-2 justify-center">
                {activeStaff.map((m) => (
                  <button key={m.id} onClick={() => deleteZoomedReading(m)} disabled={busy} className="tap-scale rounded-full px-5 py-3 font-bold border-2 border-[#4a3826] disabled:opacity-50" style={{ background: "#2c1c14" }}>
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
