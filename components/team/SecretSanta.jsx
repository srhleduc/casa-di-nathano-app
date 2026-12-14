"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  SECRET_SANTA_BUDGET,
  fetchSecretSantaStatus,
  drawSecretSanta,
  addSecretSantaParticipant,
  removeSecretSantaParticipant,
  resetSecretSanta,
  wheelTargetRotation,
} from "@/lib/secretSanta";

const RED = "#C0392B";
const inputStyle = { background: "#140d08", border: "1px solid #3a2b1f", color: "#f5ebdd" };
const SPIN_MS = 5200;
const SLICE_COLORS = ["#C0392B", "#2f7d4f", "#d4a24c", "#8e2a20", "#1f5c3a", "#b8862f"];

// Part de roue (secteur) en SVG. Angles en degrés, 0° = en haut, sens horaire.
function polar(cx, cy, r, deg) {
  const rad = ((deg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function Wheel({ names, rotation, spinning }) {
  const size = 320;
  const c = size / 2;
  const r = c - 6;
  const n = names.length;
  const slice = 360 / n;
  return (
    <div className="relative mx-auto" style={{ width: "min(320px, 82vw)", aspectRatio: "1 / 1" }}>
      {/* repère fixe en haut */}
      <div
        className="absolute left-1/2 z-10"
        style={{ top: -6, transform: "translateX(-50%)", width: 0, height: 0, borderLeft: "14px solid transparent", borderRight: "14px solid transparent", borderTop: "28px solid #f5ebdd", filter: "drop-shadow(0 2px 2px rgba(0,0,0,.6))" }}
      />
      <svg
        viewBox={`0 0 ${size} ${size}`}
        className="w-full h-full"
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.7, 0.1, 1)` : "none",
        }}
      >
        <circle cx={c} cy={c} r={r + 4} fill="#3a2b1f" />
        {names.map((name, i) => {
          const a0 = i * slice;
          const a1 = (i + 1) * slice;
          const [x0, y0] = polar(c, c, r, a0);
          const [x1, y1] = polar(c, c, r, a1);
          const mid = a0 + slice / 2;
          const [tx, ty] = polar(c, c, r * 0.62, mid);
          const fill = SLICE_COLORS[i % SLICE_COLORS.length];
          return (
            <g key={name + i}>
              <path d={`M ${c} ${c} L ${x0} ${y0} A ${r} ${r} 0 ${slice > 180 ? 1 : 0} 1 ${x1} ${y1} Z`} fill={fill} stroke="#1a120b" strokeWidth="2" />
              <text
                x={tx}
                y={ty}
                fill="#fff5ea"
                fontSize={n > 8 ? 15 : 17}
                fontWeight="700"
                textAnchor="middle"
                dominantBaseline="middle"
                transform={`rotate(${mid - 90} ${tx} ${ty})`}
              >
                {name.length > 11 ? name.slice(0, 10) + "…" : name}
              </text>
            </g>
          );
        })}
        <circle cx={c} cy={c} r="22" fill="#1a120b" stroke="#f5ebdd" strokeWidth="3" />
        <text x={c} y={c} textAnchor="middle" dominantBaseline="central" fontSize="20">🎁</text>
      </svg>
    </div>
  );
}

export default function SecretSanta({ canEdit }) {
  const [participants, setParticipants] = useState(null); // null = chargement
  const [loadError, setLoadError] = useState(null);
  const [giver, setGiver] = useState(null); // participant qui joue
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [slot, setSlot] = useState(1); // n° du tirage en cours (1, ou 2 pour qui en a deux)
  const [results, setResults] = useState({}); // { 1: {id,name}, 2: ... } une fois la roue arrêtée
  const result = results[slot] || null;
  const [error, setError] = useState(null);
  const [newName, setNewName] = useState("");
  const [adminBusy, setAdminBusy] = useState(false);
  const rotationRef = useRef(0);
  const timerRef = useRef(null);

  const load = useCallback(async () => {
    try {
      setParticipants(await fetchSecretSantaStatus());
      setLoadError(null);
    } catch (e) {
      console.error(e);
      setLoadError("Impossible de charger le Secret Santa. Réessaie dans un instant.");
    }
  }, []);

  useEffect(() => {
    load();
    return () => clearTimeout(timerRef.current);
  }, [load]);

  // Parts de la roue : tous les autres participants (on ne peut pas se tirer
  // soi-même). Ordre stable → la part visée est toujours la bonne.
  const wheelNames = useMemo(() => (giver && participants ? participants.filter((p) => p.id !== giver.id) : []), [giver, participants]);

  function pickGiver(p) {
    clearTimeout(timerRef.current);
    setGiver(p);
    setSlot(1);
    setResults({});
    setError(null);
    setSpinning(false);
  }

  function backToList() {
    clearTimeout(timerRef.current);
    setGiver(null);
    setSlot(1);
    setResults({});
    setError(null);
    setSpinning(false);
    load();
  }

  async function spin() {
    if (!giver || spinning) return;
    setError(null);
    setResults((r) => {
      const next = { ...r };
      delete next[slot];
      return next;
    });
    setSpinning(true);
    const thisSlot = slot;
    try {
      // Le résultat est décidé côté serveur ; la roue ne fait que l'afficher.
      const drawn = await drawSecretSanta(giver.id, thisSlot);
      const index = wheelNames.findIndex((p) => p.id === drawn.id);
      if (index < 0) throw new Error("Résultat absent de la roue");
      const target = wheelTargetRotation(index, wheelNames.length, rotationRef.current);
      rotationRef.current = target;
      setRotation(target);
      timerRef.current = setTimeout(() => {
        setSpinning(false);
        setResults((r) => ({ ...r, [thisSlot]: drawn }));
      }, SPIN_MS + 150);
    } catch (e) {
      console.error(e);
      setSpinning(false);
      setError("Le tirage n'a pas pu se faire. Réessaie, ou préviens la Direction.");
    }
  }

  async function runAdmin(fn, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setAdminBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      console.error(e);
      window.alert(e?.message || "Action impossible");
    } finally {
      setAdminBusy(false);
    }
  }

  if (loadError) return <div className="px-8 py-10 text-center" style={{ color: "#e88a8a" }}>{loadError}</div>;
  if (!participants) return <div className="px-8 py-10 text-center text-[#a88f78]">Chargement…</div>;

  // ------------------------------------------------------------ la roue --
  if (giver) {
    return (
      <div className="flex-1 flex flex-col items-center gap-6 px-6 py-8">
        <div className="text-center">
          <div className="display-font text-3xl font-bold">Salut {giver.name} ! 👋</div>
          <div className="text-[#a88f78] mt-1">
            {giver.drawsAllowed > 1
              ? `Tu as droit à ${giver.drawsAllowed} tirages : tu offres un cadeau à ${giver.drawsAllowed} personnes. Tirage ${slot} sur ${giver.drawsAllowed}.`
              : "Fais tourner la roue pour découvrir à qui tu offres un cadeau."}
          </div>
        </div>

        <Wheel names={wheelNames.map((p) => p.name)} rotation={rotation} spinning={spinning} />

        {!result && (
          <button
            onClick={spin}
            disabled={spinning}
            className="tap-scale rounded-full px-10 py-4 text-xl font-bold disabled:opacity-50"
            style={{ background: RED, color: "#fff5ea" }}
          >
            {spinning ? "La roue tourne…" : "🎡 Tourner la roue"}
          </button>
        )}

        {error && <div className="text-center font-semibold" style={{ color: "#e88a8a" }}>{error}</div>}

        {result && (
          <div className="w-full max-w-md rounded-3xl border-2 px-6 py-6 text-center" style={{ borderColor: RED, background: "#2c1c14" }}>
            <div className="text-[#a88f78]">{giver.drawsAllowed > 1 ? `Tirage ${slot} : tu offres un cadeau à` : "Tu offres un cadeau à"}</div>
            <div className="display-font text-4xl font-bold my-2">🎁 {result.name}</div>
            <div className="text-[#c9b8a4]">Budget : {SECRET_SANTA_BUDGET}</div>
            <div className="text-sm text-[#a88f78] mt-3">🤫 Chut, c'est un secret ! Si tu retournes la roue, tu retomberas sur la même personne.</div>
            {giver.drawsAllowed > 1 && Object.keys(results).length > 1 && (
              <div className="text-sm text-[#c9b8a4] mt-3">
                Tes cadeaux : {Object.keys(results).sort().map((k) => results[k].name).join(" et ")}
              </div>
            )}
          </div>
        )}

        <div className="flex gap-3">
          {result && slot < giver.drawsAllowed && (
            <button
              onClick={() => setSlot(slot + 1)}
              disabled={spinning}
              className="tap-scale rounded-full px-6 py-3 font-bold"
              style={{ background: RED, color: "#fff5ea" }}
            >
              🎡 Tirage {slot + 1}
            </button>
          )}
          {slot > 1 && (
            <button onClick={() => setSlot(slot - 1)} disabled={spinning} className="tap-scale rounded-full px-6 py-3 font-semibold border-2 border-[#4a3826] text-[#c9b8a4]">
              Tirage {slot - 1}
            </button>
          )}
          {result && (
            <button onClick={spin} disabled={spinning} className="tap-scale rounded-full px-6 py-3 font-semibold border-2 border-[#4a3826] text-[#c9b8a4]">
              Revoir mon tirage
            </button>
          )}
          <button onClick={backToList} disabled={spinning} className="tap-scale rounded-full px-6 py-3 font-semibold border-2 border-[#4a3826] text-[#c9b8a4] disabled:opacity-40">
            ← Retour
          </button>
        </div>
      </div>
    );
  }

  // ------------------------------------------------- annonce + prénoms --
  const anyDrawn = participants.some((p) => p.hasDrawn);
  const doneCount = participants.filter((p) => p.hasDrawn).length;
  const multiNames = participants.filter((p) => p.drawsAllowed > 1).map((p) => p.name);

  return (
    <div className="flex-1 flex flex-col items-center gap-6 px-6 py-8">
      <div className="w-full max-w-md rounded-3xl border-2 border-[#3a2b1f] bg-[#211712] px-6 py-7 text-center">
        <div className="text-5xl mb-2">🎅</div>
        <div className="display-font text-3xl font-bold">Secret Santa</div>
        <p className="mt-3 text-[#c9b8a4] leading-relaxed">
          Cette année, on fait un Secret Santa à la pizzeria ! Chacun offre un cadeau à une personne tirée au sort{multiNames.length > 0 ? ` (${multiNames.join(", ")} en offre${multiNames.length > 1 ? "nt" : ""} plusieurs)` : ""}.
        </p>
        <p className="mt-3 font-bold" style={{ color: "#f0c860" }}>Budget : {SECRET_SANTA_BUDGET}</p>
        <p className="mt-1 text-sm text-[#a88f78]">Garde ton tirage secret 🤫</p>
      </div>

      <div className="w-full max-w-md">
        <div className="display-font text-xl font-semibold mb-3 text-center">Je suis…</div>
        <div className="grid grid-cols-2 gap-3">
          {participants.map((p) => (
            <button
              key={p.id}
              onClick={() => pickGiver(p)}
              className="tap-scale rounded-2xl px-4 py-4 text-lg font-bold border-2 flex items-center justify-center gap-2"
              style={{ borderColor: p.hasDrawn ? "#2f7d4f" : "#3a2b1f", background: p.hasDrawn ? "#16241b" : "#211712" }}
            >
              {p.name}
              {p.hasDrawn && <span aria-label="a déjà tiré" style={{ color: "#6fcf97" }}>✓</span>}
              {!p.hasDrawn && p.drawnCount > 0 && <span className="text-sm" style={{ color: "#f0c860" }}>{p.drawnCount}/{p.drawsAllowed}</span>}
            </button>
          ))}
        </div>
        <div className="text-center text-sm text-[#a88f78] mt-3">
          {doneCount} / {participants.length} ont tiré au sort
        </div>
      </div>

      {canEdit && (
        <div className="w-full max-w-md rounded-2xl border border-[#3a2b1f] px-5 py-4" style={{ background: "#1a120b" }}>
          <div className="font-semibold mb-2">⚙️ Direction</div>
          {!anyDrawn && (
            <>
              <div className="flex gap-2 mb-3">
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ajouter un participant"
                  maxLength={40}
                  className="flex-1 min-w-0 rounded-lg px-3 py-2 outline-none"
                  style={inputStyle}
                />
                <button
                  disabled={adminBusy || !newName.trim()}
                  onClick={() => runAdmin(async () => { await addSecretSantaParticipant(newName); setNewName(""); })}
                  className="tap-scale rounded-lg px-4 py-2 font-bold disabled:opacity-40"
                  style={{ background: RED, color: "#fff5ea" }}
                >
                  Ajouter
                </button>
              </div>
              <div className="flex flex-wrap gap-2 mb-1">
                {participants.map((p) => (
                  <button
                    key={p.id}
                    disabled={adminBusy}
                    onClick={() => runAdmin(() => removeSecretSantaParticipant(p.id), `Retirer ${p.name} du Secret Santa ?`)}
                    className="tap-scale text-sm rounded-full px-3 py-1 border border-[#4a3826] text-[#c9b8a4]"
                  >
                    {p.name} ✕
                  </button>
                ))}
              </div>
            </>
          )}
          {anyDrawn && (
            <div className="text-sm text-[#a88f78] mb-3">Le tirage a commencé : la liste ne peut plus être modifiée sans tout réinitialiser.</div>
          )}
          <button
            disabled={adminBusy || !anyDrawn}
            onClick={() => runAdmin(resetSecretSanta, "Effacer TOUS les tirages ? Tout le monde pourra retirer au sort.")}
            className="tap-scale text-sm underline disabled:opacity-40"
            style={{ color: "#e88a8a" }}
          >
            Réinitialiser tous les tirages
          </button>
        </div>
      )}
    </div>
  );
}
