"use client";

// Board réservation (cahier des charges §14-§15) : plan visuel avec statuts,
// synthèse de service, et mode manuel (forcer une affectation, avec
// avertissement si la config est inhabituelle). Le moteur d'optimisation
// (/api/reservations/solve) propose l'affectation ; l'équipe peut la forcer.

import { useEffect, useMemo, useRef, useState } from "react";
import { useRestaurant } from "@/lib/restaurant";
import {
  useReservationSettings,
  useServiceTemplates,
  useServiceOverrides,
  useServiceExceptions,
  useOnlineBookingClosures,
  setOnlineBookingClosed,
  useTables,
  useTableCombinations,
  useReservations,
  useOrders,
  useMenu,
  useRuptures,
  useDessertStock,
  usePizzaStock,
  useSlots,
  useRoomLayouts,
  useReservationTableAssignments,
  useLoyaltyByPhones,
  searchLoyaltyCustomers,
  syncAutoReservationTables,
  setReservationTables,
  clearReservationTables,
  updateReservation,
  deleteReservation,
  createReservation,
  createWalkInReservationForTables,
  setRoomLayoutActive,
  updateOrder,
} from "@/lib/data";
import { servicesForDate, applyAutoZoneCovers, isOnlineClosed, onlineCoversCap } from "@/lib/reservation/services";
import { reservationsForSolver, estimateDurationMin, buildCandidateSlots, buildRequestedAtISO } from "@/lib/reservation/slots";
import { computeTableStatuses, serviceSynthesis, reservationsToAutoLock } from "@/lib/reservation/board";
import { solveReservations } from "@/lib/reservation/api";
import {
  tableDisplayName,
  sortByFillPriority,
  sortByComboPriority,
  canonicalLoyaltyPhone,
  isOrderPaid,
  isOrderActiveToday,
  isTakeawayLike,
  hasUnseenSatAddition,
} from "@/lib/business";
import { eur } from "@/lib/menu";
import ResaNote from "@/components/ResaNote";
import EntryInfoButton, { reservationEnteredBy } from "@/components/EntryInfoButton";
import GroupedItemList from "@/components/GroupedItemList";
import OrderNote from "@/components/OrderNote";
import EditOrderModal from "./EditOrderModal";

const todayISO = () => new Date().toISOString().slice(0, 10);
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}h${String(m % 60).padStart(2, "0")}`;
const startMinOf = (r) => {
  const m = /T(\d\d):(\d\d)/.exec(r.requestedAt || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

const STATUS_STYLE = {
  libre: { bg: "#16281c", border: "#2f9e5e", label: "Disponible" },
  reservee: { bg: "#33300f", border: "#c9a83a", label: "À venir" },
  occupee: { bg: "#2c1c14", border: "#c0503a", label: "Occupée" },
  bientot: { bg: "#3a2a12", border: "#d98a2b", label: "Bientôt dispo" },
  groupee: { bg: "#1a2740", border: "#3f6ab5", label: "Groupée" },
  a_renouveler: { bg: "#2b1a3a", border: "#9a5ad9", label: "À renouveler" },
  terminee: { bg: "#4a4a47", border: "#f0ede6", label: "Terminée" },
  bloquee: { bg: "#1a120b", border: "#3a2b1f", label: "Bloquée" },
};
const CELL = 46; // une case = une table (70 cm)

// Statuts d'une réservation dans la liste du bas — tous affichés en pastilles
// cliquables (celle du statut actuel en évidence) pour pouvoir revenir en
// arrière en un clic après un clic involontaire, sans passer par un menu.
const RESA_STATUS_OPTIONS = [
  { key: "confirmed", label: "Confirmée", color: "#e8b23d", bg: "#332a12" },
  { key: "seated", label: "À table", color: "#a8e8c8", bg: "#204a3a" },
  { key: "completed", label: "Terminée", color: "#c9b8a4", bg: "#2c1c14" },
  { key: "cancelled", label: "Annulée", color: "#e88a8a", bg: "#3a1414" },
];
// Tri de la liste : celles pas encore arrivées tout en haut, puis à table,
// puis terminées — chronologique à l'intérieur de chaque groupe.
const RESA_STATUS_RANK = { confirmed: 0, seated: 1, completed: 2 };

// PINK = rose « service » : contour du service en cours + tables réservées
// pour un service qu'on inspecte.
const PINK = "#D9689F";

const COMBO_LINK = "#3f6ab5"; // trait de liaison entre tables combinées (= « groupée »)

function PlanView({
  layout,
  placedTables,
  statuses,
  labelById,
  resById,
  highlightIds = null,
  noteByTable = null,
  comboGroups = null,
  onSelectTable = null,
  selectedTableId = null,
  flaggedTableIds = null,
  pickIds = null,
}) {
  if (!layout) return null;
  const cols = layout.gridCols || 12;
  const rows = layout.gridRows || 12;
  const posById = Object.fromEntries(
    placedTables.map((t) => [t.id, { cx: t.gridCol * CELL + CELL / 2, cy: t.gridRow * CELL + CELL / 2 }])
  );
  return (
    <div className="overflow-auto rounded-xl border border-[#3a2b1f] bg-[#1a120b] p-3">
      <div
        className="relative mx-auto"
        style={{
          width: cols * CELL,
          height: rows * CELL,
          backgroundImage:
            "repeating-linear-gradient(0deg,#211712,#211712 1px,transparent 1px,transparent " +
            CELL +
            "px),repeating-linear-gradient(90deg,#211712,#211712 1px,transparent 1px,transparent " +
            CELL +
            "px)",
        }}
      >
        {comboGroups && comboGroups.length > 0 && (
          <svg className="absolute inset-0 pointer-events-none" width={cols * CELL} height={rows * CELL}>
            {comboGroups.map((g) => {
              const pts = g.tableIds
                .map((id) => posById[id])
                .filter(Boolean)
                .sort((a, b) => a.cy - b.cy || a.cx - b.cx);
              if (pts.length < 2) return null;
              return (
                <g key={g.reservationId}>
                  <polyline
                    points={pts.map((p) => `${p.cx},${p.cy}`).join(" ")}
                    fill="none"
                    stroke={COMBO_LINK}
                    strokeWidth={3}
                    strokeDasharray="5 3"
                    strokeLinecap="round"
                  />
                  {pts.map((p, i) => (
                    <circle key={i} cx={p.cx} cy={p.cy} r={4} fill={COMBO_LINK} />
                  ))}
                </g>
              );
            })}
          </svg>
        )}
        {placedTables.map((t) => {
          // Mode « plan d'un service » : les tables réservées pour ce service
          // sont entourées en rose, les autres estompées. Une table estompée
          // n'est pas réservée POUR CE SERVICE : on ne montre ni son état
          // « à venir »/« occupée » ni l'horaire d'une réservation d'un autre
          // service — elle apparaît simplement libre (estompée).
          const highlighted = highlightIds ? highlightIds.has(t.id) : false;
          const dim = highlightIds && !highlighted;
          const st = dim ? "libre" : statuses[t.id]?.status || "libre";
          const s = STATUS_STYLE[st];
          const cur = dim ? null : statuses[t.id]?.current;
          const nxt = dim ? null : statuses[t.id]?.next;
          const sub = cur ? resById[cur] : nxt ? resById[nxt] : null;
          const note = noteByTable?.[t.id] || null;
          const flagged = flaggedTableIds ? flaggedTableIds.has(t.id) : false;
          const selected = selectedTableId === t.id;
          // Mode « combiner » : tables choisies pour rejoindre la table sélectionnée.
          const picked = pickIds ? pickIds.has(t.id) : false;
          return (
            <div
              key={t.id}
              title={`${labelById[t.id]} — ${s.label}`}
              onClick={onSelectTable ? () => onSelectTable(t.id) : undefined}
              className="absolute flex flex-col items-center justify-center rounded-md text-center overflow-hidden"
              style={{
                left: t.gridCol * CELL + 2,
                top: t.gridRow * CELL + 2,
                width: CELL - 4,
                height: CELL - 4,
                background: picked ? "#1a2740" : highlighted ? "#2c1a24" : s.bg,
                border: picked ? `2px solid ${COMBO_LINK}` : highlighted ? `2px solid ${PINK}` : `2px solid ${s.border}`,
                boxShadow: selected
                  ? "0 0 0 3px #e8622c"
                  : picked
                  ? `0 0 0 3px ${COMBO_LINK}`
                  : highlighted
                  ? `0 0 0 2px ${PINK}55`
                  : "none",
                opacity: dim ? 0.3 : 1,
                fontSize: 10,
                color: "#f5ebdd",
                fontWeight: 700,
                cursor: onSelectTable ? "pointer" : "default",
              }}
            >
              {flagged && (
                <span
                  className="absolute rounded-full"
                  style={{ top: 2, right: 2, width: 8, height: 8, background: "#ff2d95", boxShadow: "0 0 6px #ff2d95" }}
                  aria-label="Ajout client /sat non pointé"
                />
              )}
              {picked && (
                <span
                  className="absolute rounded-full flex items-center justify-center"
                  style={{ top: 2, right: 2, width: 14, height: 14, background: COMBO_LINK, color: "#fff", fontSize: 10 }}
                  aria-label="Table choisie pour la combinaison"
                >
                  ✓
                </span>
              )}
              <span>{labelById[t.id]}</span>
              {note ? (
                <span className="text-[8px] font-normal opacity-90">{note}</span>
              ) : (
                sub && <span className="text-[8px] font-normal opacity-80">{hhmm(startMinOf(sub))}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function ReservationsBoard({ onTakeOrder = null } = {}) {
  const restaurant = useRestaurant();
  const { settings } = useReservationSettings();
  const { serviceTemplates } = useServiceTemplates();
  const { serviceOverrides } = useServiceOverrides();
  const { serviceExceptions } = useServiceExceptions();
  const { onlineBookingClosures } = useOnlineBookingClosures();
  const { tables } = useTables();
  const { combinations } = useTableCombinations();
  const { reservations } = useReservations();
  const { orders } = useOrders();
  const { menuItems } = useMenu();
  const { ruptures } = useRuptures();
  const { dessertStock } = useDessertStock();
  const { pizzaStock } = usePizzaStock();
  const { slots } = useSlots();
  const { layouts } = useRoomLayouts();
  const { assignments: manualRows } = useReservationTableAssignments();

  const [date, setDate] = useState(todayISO());
  const [layoutId, setLayoutId] = useState(null);
  const [selectedServiceNum, setSelectedServiceNum] = useState(null);
  // Saisie du plafond « encore X couverts en ligne » d'un service : { serviceNumber, value } | null.
  const [limitForm, setLimitForm] = useState(null);
  // « Tout afficher » : la liste du bas montre toute la journée au lieu du seul service.
  const [showAllDay, setShowAllDay] = useState(false);
  const [nowMin, setNowMin] = useState(() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  });
  const [solveResult, setSolveResult] = useState({ assignments: [], unassigned: [] });
  // Vrai dès qu'un calcul du moteur a réellement abouti : tant que ce n'est pas
  // le cas, `solveResult` n'est que la valeur vide initiale et ne doit JAMAIS
  // être persistée (sinon toutes les affectations auto du jour sont effacées).
  const [solveReady, setSolveReady] = useState(false);
  const lastSig = useRef("");

  // Ajout rapide d'une réservation depuis une carte de service (bouton « + »).
  const [addForm, setAddForm] = useState(null); // { service } | null
  const [af, setAf] = useState({ editId: null, name: "", phone: "", party: 2, slotMin: null, tableIds: [], note: "" });
  const [addBusy, setAddBusy] = useState(false);
  const [addErr, setAddErr] = useState(null);
  const [noteEditId, setNoteEditId] = useState(null); // réservation dont on édite la note

  // Bouton « ⭐ Fidélité » du formulaire : recherche d'un client fidélité pour
  // pré-remplir nom + téléphone (côté équipe uniquement).
  const [loyOpen, setLoyOpen] = useState(false);
  const [loyQuery, setLoyQuery] = useState("");
  const [loySugs, setLoySugs] = useState([]);
  const loyReq = useRef(0);
  useEffect(() => {
    const id = ++loyReq.current;
    const term = loyQuery.trim();
    if (!loyOpen || term.length < 3) {
      setLoySugs([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const list = await searchLoyaltyCustomers(term);
        if (id === loyReq.current) setLoySugs(list.slice(0, 8));
      } catch (err) {
        console.error(err);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [loyQuery, loyOpen]);
  function pickLoyaltyCustomer(c) {
    setAf((x) => ({ ...x, name: c.nom || x.name, phone: c.phone || x.phone }));
    setLoyOpen(false);
    setLoyQuery("");
    setLoySugs([]);
  }

  useEffect(() => {
    const id = setInterval(() => {
      const d = new Date();
      setNowMin(d.getHours() * 60 + d.getMinutes());
    }, 60000);
    return () => clearInterval(id);
  }, []);

  const isToday = date === todayISO();
  // Couverts max non saisis (par service, par zone) = capacité physique
  // réelle des tables actives placées dans la zone, recalculée à chaque
  // ajout/retrait de table ou changement de capacité — l'équipe garde la
  // main pour un service précis en saisissant un nombre (écran Services).
  const services = useMemo(
    () => applyAutoZoneCovers(servicesForDate(date, serviceTemplates, serviceOverrides, serviceExceptions), tables, layouts),
    [date, serviceTemplates, serviceOverrides, serviceExceptions, tables, layouts]
  );

  const dayReservations = useMemo(
    () =>
      reservations
        .filter((r) => String(r.requestedAt || "").slice(0, 10) === date)
        .filter((r) => r.status !== "cancelled")
        .slice()
        .sort((a, b) => startMinOf(a) - startMinOf(b)),
    [reservations, date]
  );

  // Liste du bas uniquement : pas encore arrivées d'abord (RESA_STATUS_RANK),
  // chronologique dans chaque groupe. `dayReservations` reste chronologique
  // pur pour tout le reste (plan, synthèses, affectations…).
  const reservationListRows = useMemo(
    () =>
      dayReservations
        .slice()
        .sort(
          (a, b) => (RESA_STATUS_RANK[a.status] ?? 3) - (RESA_STATUS_RANK[b.status] ?? 3) || startMinOf(a) - startMinOf(b)
        ),
    [dayReservations]
  );

  const labelById = useMemo(() => Object.fromEntries(tables.map((t) => [t.id, tableDisplayName(t)])), [tables]);
  const layoutById = useMemo(() => Object.fromEntries(tables.map((t) => [t.id, t.layoutId || null])), [tables]);
  const layoutNameById = useMemo(() => Object.fromEntries(layouts.map((l) => [l.id, l.name])), [layouts]);
  const activeTables = useMemo(() => tables.filter((t) => t.active), [tables]);
  // Zones fermées (interrupteur rapide) → leurs tables sont retirées du moteur
  // d'affectation automatique (mais restent forçables à la main par l'équipe).
  const closedLayoutIds = useMemo(() => new Set(layouts.filter((l) => l.active === false).map((l) => l.id)), [layouts]);
  const solverTables = useMemo(() => activeTables.filter((t) => !closedLayoutIds.has(t.layoutId)), [activeTables, closedLayoutIds]);
  const comboById = useMemo(() => Object.fromEntries(combinations.map((c) => [c.id, c])), [combinations]);

  // Comptes fidélité rapprochés du téléphone des réservations du jour.
  const resaPhones = useMemo(
    () => [...new Set(dayReservations.map((r) => canonicalLoyaltyPhone(r.customerPhone)).filter(Boolean))],
    [dayReservations]
  );
  const loyaltyByPhone = useLoyaltyByPhones(resaPhones);
  const loyaltyFor = (r) => loyaltyByPhone[canonicalLoyaltyPhone(r.customerPhone) || ""] || null;

  // Forçages manuels de l'équipe uniquement (les lignes auto persistées
  // — assigned_manually = false — ne doivent pas figer le solveur).
  const manualByRes = useMemo(() => {
    const m = {};
    for (const a of manualRows) if (a.manual) (m[a.reservationId] = m[a.reservationId] || []).push(a.tableId);
    return m;
  }, [manualRows]);

  // Choix du plan : premier avec des tables placées, sinon le premier.
  useEffect(() => {
    if (layoutId && layouts.some((l) => l.id === layoutId)) return;
    const withTables = layouts.find((l) => tables.some((t) => t.layoutId === l.id && t.gridRow != null));
    setLayoutId((withTables || layouts[0])?.id || null);
  }, [layouts, tables, layoutId]);

  const layout = layouts.find((l) => l.id === layoutId) || null;
  const placedTables = useMemo(
    () => tables.filter((t) => t.layoutId === layoutId && t.gridRow != null && t.gridCol != null),
    [tables, layoutId]
  );
  // Tables placées de TOUTES les zones (pas seulement celle affichée) — sert
  // au calcul des couverts occupés par zone (synthèse de service), qui doit
  // rester correct même quand on regarde le plan d'une autre zone.
  const allPlacedTables = useMemo(
    () => tables.filter((t) => t.layoutId && t.gridRow != null && t.gridCol != null),
    [tables]
  );

  // Changement de jour : le résultat en mémoire est celui de l'AUTRE jour, il ne
  // doit pas être persisté tant que le calcul du nouveau jour n'a pas abouti.
  // (Déclaré avant l'effet de calcul : ils s'exécutent dans cet ordre.)
  useEffect(() => {
    setSolveReady(false);
    lastSig.current = "";
  }, [date]);

  // --- appel du moteur (débouncé par signature) ---
  useEffect(() => {
    const existing = reservationsForSolver(reservations, date);
    const pinned = {};
    for (const [rid, tids] of Object.entries(manualByRes)) {
      const cap = tids.reduce((s, tid) => s + (tables.find((t) => t.id === tid)?.capacityBase || 2), 0);
      pinned[rid] = { tableIds: tids, capacity: cap };
    }
    const input = {
      // Tables triées dans l'ordre de remplissage voulu (priority_order puis
      // nom) → le moteur suit cet ordre à choix équivalent, même si aucun
      // priority_order n'est encore enregistré.
      tables: sortByFillPriority(solverTables).map((t) => ({
        id: t.id,
        layoutId: t.layoutId,
        capacityMin: t.capacityMin,
        capacityPreferred: t.capacityPreferred,
        capacityMax: t.capacityMax,
        capacityBase: t.capacityBase,
        blocked: t.blocked,
        priorityOrder: t.priorityOrder,
        active: true,
      })),
      combinations: sortByComboPriority(combinations).map((c) => ({ id: c.id, tableIds: c.tableIds, capacity: c.capacity, isUsual: c.isUsual, penaltyScore: c.penaltyScore })),
      reservations: existing,
      safetyMarginMinutes: settings.safetyMarginMinutes || 0,
      pinned,
    };
    const sig = JSON.stringify(input);
    if (sig === lastSig.current) return;
    lastSig.current = sig;
    if (!existing.length) {
      setSolveResult({ assignments: [], unassigned: [] });
      setSolveReady(true);
      return;
    }
    let cancelled = false;
    let done = false;
    solveReservations(input)
      .then((res) => {
        done = true;
        if (cancelled) return;
        setSolveResult(res);
        setSolveReady(true);
      })
      .catch((e) => {
        done = true;
        console.error(e);
        // Échec : on oublie la signature pour pouvoir réessayer au prochain changement.
        if (lastSig.current === sig) lastSig.current = "";
      });
    return () => {
      cancelled = true;
      // Le calcul est abandonné (les dépendances ont changé) AVANT d'avoir répondu :
      // sans ça, la relance qui suit retrouve la même signature, sort aussitôt, et
      // le résultat n'est jamais appliqué (plan vide, affectations auto effacées).
      if (!done && lastSig.current === sig) lastSig.current = "";
    };
  }, [reservations, date, manualByRes, solverTables, combinations, settings.safetyMarginMinutes, tables]);

  const asgByRes = useMemo(() => {
    const m = {};
    for (const a of solveResult.assignments || []) m[a.reservationId] = a;
    return m;
  }, [solveResult]);

  const boardReservations = useMemo(
    () => dayReservations.map((r) => ({ id: r.id, startMin: startMinOf(r), durationMin: r.estimatedDurationMinutes || estimateDurationMin(r.partySize, settings), status: r.status, partySize: r.partySize })),
    [dayReservations, settings]
  );

  // Persiste le plan du solveur du JOUR (assigned_manually = false), après
  // stabilisation, pour que la prise de commande puisse rapprocher une table
  // d'une réservation même board fermé.
  //
  // Avant le début de son service, l'affectation d'une réservation reste
  // libre — réoptimisée par le moteur à chaque changement (nouvelle résa,
  // annulation…), et échangeable à la main par l'équipe. Dès que le service
  // commence, sa place doit être définie jusqu'à l'arrivée des clients : on
  // la verrouille (comme un forçage manuel) telle qu'elle est à cet instant,
  // AVANT de persister le plan auto — pour que la table verrouillée ne soit
  // pas réécrite en auto par la même passe (reservationsToAutoLock exclut
  // déjà les réservations en manualByRes ; on ajoute ici celles qu'on vient
  // de verrouiller, avant que le realtime ne les fasse apparaître).
  const syncTimer = useRef(null);
  useEffect(() => {
    if (!isToday || !solveReady) return undefined;
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(async () => {
      try {
        const toLock = reservationsToAutoLock(boardReservations, services, asgByRes, manualByRes, nowMin);
        for (const { reservationId, tableIds } of toLock) {
          await setReservationTables(reservationId, tableIds, { manual: true });
        }
        const pairs = (solveResult.assignments || []).map((a) => ({ reservationId: a.reservationId, tableIds: a.tableIds }));
        const manualIds = [...Object.keys(manualByRes), ...toLock.map((x) => x.reservationId)];
        await syncAutoReservationTables(pairs, { manualReservationIds: manualIds });
      } catch (e) {
        console.error(e);
      }
    }, 3000);
    return () => clearTimeout(syncTimer.current);
  }, [solveResult, solveReady, isToday, manualByRes, boardReservations, services, asgByRes, nowMin]);

  // Commande sur place liée à chaque réservation (orders.reservation_id).
  const linkedOrderByRes = useMemo(() => {
    const m = {};
    for (const o of orders) if (o.reservationId) m[o.reservationId] = o;
    return m;
  }, [orders]);

  // Boucle fermée : une réservation « à table » dont la commande liée est
  // servie (status "servie" — pas seulement payée d'avance : la table reste
  // occupée tant que le repas n'est pas fini) passe « terminée », départ
  // horodaté. L'arrivée, elle, est déclenchée côté prise de commande donc
  // fiable même board fermé.
  const closingRef = useRef(new Set());
  useEffect(() => {
    for (const r of dayReservations) {
      if (r.status !== "seated") continue;
      const o = linkedOrderByRes[r.id];
      if (!o || o.status !== "servie") continue;
      if (closingRef.current.has(r.id)) continue;
      closingRef.current.add(r.id);
      updateReservation(r.id, { status: "completed", departedAt: new Date().toISOString() })
        .catch((e) => console.error(e))
        .finally(() => closingRef.current.delete(r.id));
    }
  }, [dayReservations, linkedOrderByRes]);

  const effectiveTables = (rid) => manualByRes[rid] || asgByRes[rid]?.tableIds || [];
  // Zone (plan de salle) d'une réservation = layout de sa 1re table affectée,
  // sinon la zone souhaitée par le client (préf. /reserver) si elle existe.
  const zoneOf = (r) => {
    for (const tid of effectiveTables(r.id)) {
      if (layoutById[tid]) return layoutById[tid];
    }
    return r.preferredLayoutId || null;
  };

  // Commandes sur place ouvertes (non encaissées) du jour, par table — sert au
  // plan (couleur), aux points roses /sat et au résumé du panneau.
  const activeDineInOrders = useMemo(
    () =>
      orders.filter(
        (o) => !isTakeawayLike(o.serviceType) && o.status !== "servie" && !isOrderPaid(o) && isOrderActiveToday(o)
      ),
    [orders]
  );
  // table.id -> commande sur place ouverte (une table = une commande active).
  const orderByTableId = useMemo(() => {
    const m = {};
    for (const o of activeDineInOrders) {
      for (const tid of o.tableIds || []) if (!m[tid]) m[tid] = o;
      const lbl = (o.tableLabel || "").trim().toLowerCase();
      if (lbl) {
        const t = tables.find((x) => tableDisplayName(x).trim().toLowerCase() === lbl);
        if (t && !m[t.id]) m[t.id] = o;
      }
    }
    return m;
  }, [activeDineInOrders, tables]);

  // Calculé sur TOUTES les zones (allPlacedTables), pas seulement celle
  // affichée — PlanView ne regarde que les entrées de ses propres tables,
  // et la synthèse de service (par zone) a besoin des autres.
  const statuses = useMemo(
    () =>
      computeTableStatuses(
        allPlacedTables,
        dayReservations.map((r) => ({ reservationId: r.id, tableIds: effectiveTables(r.id) })),
        boardReservations,
        nowMin,
        // Les états « à renouveler » / « terminée » ne valent que pour la
        // journée en cours (« ce jour uniquement »).
        {
          marginMin: settings.safetyMarginMinutes || 15,
          services: isToday ? services : [],
          occupiedTableIds: isToday ? new Set(Object.keys(orderByTableId)) : null,
        }
      ),
    [allPlacedTables, dayReservations, boardReservations, nowMin, manualByRes, asgByRes, settings.safetyMarginMinutes, isToday, services, orderByTableId]
  );
  // Couverts occupés en ce moment sans qu'aucune réservation ne les tienne
  // (clients de passage — /sat, ou avant qu'une « Passage » ne soit posée) :
  // ne comptent dans aucune réservation (statuses[].current reste null dans
  // ce cas — cf. computeTableStatuses) mais consomment bien de la capacité
  // du service en cours. Estimé sur les places de la table (comme pour une
  // réservation « Passage »). Regroupé par zone pour la synthèse filtrée.
  const occupiedWithoutReservationByLayout = useMemo(() => {
    const m = {};
    if (!isToday) return m;
    for (const t of allPlacedTables) {
      const st = statuses[t.id];
      if (!st || st.current != null) continue;
      if (!["occupee", "bientot", "groupee"].includes(st.status)) continue;
      m[t.layoutId] = (m[t.layoutId] || 0) + (t.capacityPreferred || t.capacityBase || 2);
    }
    return m;
  }, [allPlacedTables, statuses, isToday]);
  const occupiedWithoutReservationTotal = useMemo(
    () => Object.values(occupiedWithoutReservationByLayout).reduce((a, b) => a + b, 0),
    [occupiedWithoutReservationByLayout]
  );

  const nonPlacedActive = activeTables.filter((t) => !(t.layoutId === layoutId && t.gridRow != null));

  // Service en cours (uniquement si on regarde aujourd'hui) + service inspecté
  // en cliquant sur une carte de synthèse.
  const currentService = isToday ? services.find((s) => nowMin >= s.startMin && nowMin < s.endMin) || null : null;
  const selectedService = services.find((s) => s.serviceNumber === selectedServiceNum) || null;
  useEffect(() => {
    setSelectedServiceNum(null);
    setShowAllDay(false);
  }, [date]);

  // Liste du bas : par défaut, uniquement le service EN COURS (aujourd'hui) — ou,
  // entre deux services, le prochain (à défaut le dernier) ; un autre jour : le
  // premier service. Cliquer sur une carte de service affiche celui-là à la
  // place. Le plan, lui, garde son mode « état en direct » tant qu'on n'a rien
  // cliqué (cette sélection par défaut ne concerne que la liste).
  const defaultListService = useMemo(() => {
    const sorted = [...services].sort((a, b) => a.startMin - b.startMin);
    if (!sorted.length) return null;
    if (!isToday) return sorted[0];
    return (
      sorted.find((s) => nowMin >= s.startMin && nowMin < s.endMin) ||
      sorted.find((s) => s.startMin > nowMin) ||
      sorted[sorted.length - 1]
    );
  }, [services, isToday, nowMin]);
  const listService = selectedService || defaultListService;
  const inListService = (r) => {
    if (!listService) return true;
    const st = startMinOf(r);
    return st >= listService.startMin && st < listService.endMin;
  };
  // Sans clic explicite, les tables encore « à table » d'un autre service (ex.
  // le midi qui finit de manger quand le soir commence) restent visibles :
  // il faut pouvoir leur ajouter une commande ou les encaisser.
  const visibleReservationRows = showAllDay
    ? reservationListRows
    : reservationListRows.filter((r) => inListService(r) || (!selectedService && r.status === "seated"));
  const hiddenReservationCount = reservationListRows.length - visibleReservationRows.length;

  // Tables réservées à l'avance pour le service inspecté (affectation auto ou forcée).
  const selectedServiceInfo = useMemo(() => {
    if (!selectedService) return null;
    // Les réservations terminées (encaissées, clients partis) ne tiennent plus
    // leur table : elles ne la colorent plus en rose, la table repasse en vert.
    const rs = dayReservations.filter((r) => {
      if (r.status === "completed" || r.status === "no_show") return false;
      const st = startMinOf(r);
      return st >= selectedService.startMin && st < selectedService.endMin;
    });
    const highlightIds = new Set();
    const noteByTable = {};
    for (const r of rs) {
      for (const tid of effectiveTables(r.id)) {
        highlightIds.add(tid);
        const tag = `${hhmm(startMinOf(r))} ${(r.customerName || "").split(" ")[0].slice(0, 7)}`.trim();
        noteByTable[tid] = noteByTable[tid] ? `${noteByTable[tid]} / ${tag}` : tag;
      }
    }
    return { reservations: rs, highlightIds, noteByTable, count: highlightIds.size };
  }, [selectedService, dayReservations, manualByRes, asgByRes]);

  // Groupes de tables combinées (une réservation répartie sur ≥ 2 tables du
  // plan) → trait de liaison sur le plan. Service inspecté : ses réservations ;
  // sinon les réservations actives du jour (hors parties).
  const comboGroups = useMemo(() => {
    const placedIds = new Set(placedTables.map((t) => t.id));
    const rs = selectedService
      ? selectedServiceInfo?.reservations || []
      : dayReservations.filter((r) => r.status !== "completed");
    const out = [];
    for (const r of rs) {
      const tids = effectiveTables(r.id).filter((id) => placedIds.has(id));
      if (tids.length >= 2) out.push({ reservationId: r.id, tableIds: tids });
    }
    return out;
  }, [placedTables, selectedService, selectedServiceInfo, dayReservations, manualByRes, asgByRes]);

  // --- Commandes sur place par table : plan cliquable + point rose /sat ---
  // Même mécanique que l'écran Service. L'état (satAdditionAt / it.satNew) vit
  // sur la commande → pointer ici l'efface sur l'écran Service en temps réel,
  // et inversement. (activeDineInOrders / orderByTableId sont calculés plus
  // haut, avant `statuses`.)
  const [selectedTableId, setSelectedTableId] = useState(null);
  const [editingOrder, setEditingOrder] = useState(null);

  // Tables dont la commande porte un ajout /sat pas encore pointé — sur
  // TOUTES les zones (orderByTableId n'est pas filtré par plan). PlanView ne
  // dessine le point rose que pour ses propres tables (celles de la zone
  // affichée) : une table signalée dans une AUTRE zone n'y serait pas vue,
  // d'où flaggedZoneIds ci-dessous — pour que le point apparaisse aussi sur
  // le bouton de zone correspondant, en permanence, quelle que soit la zone
  // affichée.
  const flaggedTableIds = useMemo(() => {
    const s = new Set();
    for (const [tid, o] of Object.entries(orderByTableId)) if (hasUnseenSatAddition(o)) s.add(tid);
    return s;
  }, [orderByTableId]);
  const flaggedZoneIds = useMemo(() => {
    const s = new Set();
    for (const tid of flaggedTableIds) {
      const t = tables.find((x) => x.id === tid);
      if (t?.layoutId) s.add(t.layoutId);
    }
    return s;
  }, [flaggedTableIds, tables]);

  // Clic sur un carré : ouvre / referme le résumé et éteint la pastille
  // commande (comme la pastille de l'écran Service). Les points roses par
  // article restent à pointer un par un.
  function toggleTablePanel(tid) {
    setSelectedTableId((cur) => (cur === tid ? null : tid));
    const o = orderByTableId[tid];
    if (o && o.satAdditionAt) updateOrder(o.id, { satAdditionAt: null }).catch((e) => console.error(e));
  }
  // Point rose d'une ligne pointée par la serveuse (clic sur le point ou la
  // ligne). Quand plus aucune ligne n'attend, on efface aussi la pastille.
  function ackSatItem(order, targetItem) {
    const updatedItems = order.items.map((it) => (it === targetItem ? { ...it, satNew: false } : it));
    const patch = { items: updatedItems };
    if (order.satAdditionAt && !updatedItems.some((it) => it.satNew)) patch.satAdditionAt = null;
    updateOrder(order.id, patch).catch((e) => console.error(e));
  }

  // Le résumé se referme quand on change de jour ou de zone (le carré
  // sélectionné n'est plus à l'écran).
  useEffect(() => setSelectedTableId(null), [layoutId, date, selectedServiceNum]);

  const selectedOrder = selectedTableId ? orderByTableId[selectedTableId] || null : null;
  const selectedTable = selectedTableId ? tables.find((t) => t.id === selectedTableId) || null : null;
  const selectedTableResa = selectedTableId
    ? dayReservations.find((r) => r.status !== "completed" && effectiveTables(r.id).includes(selectedTableId)) || null
    : null;
  // Réservations (toutes, y c. terminées) effectivement posées sur la table
  // sélectionnée — sert au bouton « Libérer ».
  const resasOnSelectedTable = selectedTableId
    ? dayReservations.filter((r) => effectiveTables(r.id).includes(selectedTableId))
    : [];
  // « Passage » installé sur trop peu de tables : le nombre de couverts d'un
  // passage n'est qu'une estimation (places des tables cochées). Si la commande
  // contient plus de plats principaux que de places, des clients occupent sans
  // doute aussi une table voisine non déclarée — qui resterait réservable.
  const selectedOrderMains = selectedOrder
    ? (selectedOrder.items || [])
        .filter((it) => ["pizza", "panuzzo", "salade"].includes(it.cat))
        .reduce((sum, it) => sum + (Number(it.qty) || 1), 0)
    : 0;
  const selectedResaSeats = selectedTableResa
    ? effectiveTables(selectedTableResa.id).reduce(
        (sum, tid) => sum + (tables.find((t) => t.id === tid)?.capacityMax || tables.find((t) => t.id === tid)?.capacityBase || 2),
        0
      )
    : 0;
  // Question déjà posée (« Non ») pour ces clients : on ne la repose pas.
  const [dismissedTableQuestion, setDismissedTableQuestion] = useState(() => new Set());
  // Pas de question une fois la table déjà combinée (l'équipe a tranché).
  const walkInTooSmall =
    selectedTableResa?.source === "walk_in" &&
    effectiveTables(selectedTableResa.id).length < 2 &&
    selectedOrderMains > selectedResaSeats &&
    selectedResaSeats > 0 &&
    !dismissedTableQuestion.has(selectedTableResa.id);

  // --- Actions rapides sur une table du plan (statut + combinaison) ---
  const [combineOpen, setCombineOpen] = useState(false);
  const [combinePick, setCombinePick] = useState([]);
  const [tableActionBusy, setTableActionBusy] = useState(false);

  useEffect(() => {
    setCombineOpen(false);
    setCombinePick([]);
  }, [selectedTableId]);

  // Tables qu'on ne peut pas rejoindre à une combinaison (déjà occupées).
  const isCombinable = (tid) => !["occupee", "groupee", "bientot"].includes(statuses[tid]?.status);
  // Clic sur un carré du plan : en mode « combiner », il (dé)coche la table ;
  // sinon il ouvre / ferme le résumé de la table.
  function handlePlanTableClick(tid) {
    if (combineOpen && selectedTableId && tid !== selectedTableId) {
      if (!isCombinable(tid)) return;
      setCombinePick((p) => (p.includes(tid) ? p.filter((x) => x !== tid) : [...p, tid]));
      return;
    }
    toggleTablePanel(tid);
  }

  // « Marquer occupée » : réservation « Passage » installée, sans commande.
  function markSelectedTableOccupied() {
    if (!selectedTableId || tableActionBusy) return;
    setTableActionBusy(true);
    createWalkInReservationForTables([selectedTableId], { tables, durationSettings: settings })
      .catch((e) => console.error(e))
      .finally(() => setTableActionBusy(false));
  }

  // « Libérer » : clôt toute réservation encore en cours sur la table (départ
  // horodaté) et retire les assignations des « Passage » déjà terminées → la
  // table repasse au vert.
  function freeSelectedTable() {
    if (!selectedTableId || tableActionBusy) return;
    setTableActionBusy(true);
    const now = new Date().toISOString();
    Promise.all(
      resasOnSelectedTable.map((r) => {
        if (r.status !== "completed") return updateReservation(r.id, { status: "completed", departedAt: now });
        if (r.source === "walk_in") return clearReservationTables(r.id);
        return null;
      })
    )
      .catch((e) => console.error(e))
      .finally(() => setTableActionBusy(false));
  }

  // « Combiner » : regroupe la table sélectionnée avec celles cochées. On
  // étend la réservation en cours si elle existe, sinon on crée une « Passage »
  // commune (combinaison éphémère : « groupée » + trait, se défait à
  // l'encaissement).
  function combineSelectedTableWith(pickIds) {
    if (!selectedTableId || !pickIds.length || tableActionBusy) return;
    setTableActionBusy(true);
    const all = [...new Set([selectedTableId, ...pickIds])];
    const done = () => {
      setTableActionBusy(false);
      setCombineOpen(false);
      setCombinePick([]);
    };
    if (selectedTableResa) {
      const merged = [...new Set([...effectiveTables(selectedTableResa.id), ...all])];
      const jobs = [setReservationTables(selectedTableResa.id, merged, { manual: true })];
      // « Passage » : le nb de couverts est une estimation → on le recale sur
      // les places des tables. Vraie réservation client : on n'y touche pas.
      if (selectedTableResa.source === "walk_in") {
        const party = merged.reduce((s, tid) => {
          const t = tables.find((x) => x.id === tid);
          return s + (t?.capacityPreferred || t?.capacityBase || 2);
        }, 0);
        jobs.push(updateReservation(selectedTableResa.id, { partySize: party }));
      }
      Promise.all(jobs)
        .catch((e) => console.error(e))
        .finally(done);
    } else {
      createWalkInReservationForTables(all, { tables, durationSettings: settings })
        .catch((e) => console.error(e))
        .finally(done);
    }
  }

  const inputStyle = { background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" };

  function forceTables(rid, value) {
    if (value === "auto") {
      clearReservationTables(rid).catch((e) => console.error(e));
      return;
    }
    if (value.startsWith("combo:")) {
      const c = comboById[value.slice(6)];
      if (c) setReservationTables(rid, c.tableIds).catch((e) => console.error(e));
    } else {
      setReservationTables(rid, [value]).catch((e) => console.error(e));
    }
  }
  function warnFor(r, tids) {
    if (!tids.length) return null;
    const cap = tids.reduce((s, tid) => s + (tables.find((t) => t.id === tid)?.capacityBase || 2), 0);
    if (cap < r.partySize) return `${cap} couverts pour ${r.partySize} personnes`;
    if (tids.length > 1) {
      const combo = combinations.find((c) => c.tableIds.length === tids.length && c.tableIds.every((x) => tids.includes(x)));
      if (!combo) return "combinaison non répertoriée";
      if (!combo.isUsual) return "combinaison exceptionnelle (hors config habituelle)";
    }
    if (cap - r.partySize >= 4) return `table nettement surdimensionnée (${cap} pour ${r.partySize})`;
    return null;
  }

  // --- ajout rapide d'une réservation depuis une carte de service ---
  const addSlots = useMemo(() => {
    if (!addForm) return [];
    const base = buildCandidateSlots([addForm.service], settings, af.party || 2, { nowMin: null });
    // En modification, l'heure actuelle de la réservation doit toujours rester
    // sélectionnable, même si elle ne tombe pas sur la grille de créneaux.
    if (af.editId && af.slotMin != null && !base.some((sl) => sl.startMin === af.slotMin)) {
      return [{ startMin: af.slotMin }, ...base].sort((a, b) => a.startMin - b.startMin);
    }
    return base;
  }, [addForm, settings, af.party, af.editId, af.slotMin]);
  const tablesForPick = useMemo(
    () => [...solverTables].sort((a, b) => tableDisplayName(a).localeCompare(tableDisplayName(b), "fr", { numeric: true })),
    [solverTables]
  );
  // Tables réellement libres sur la fenêtre d'occupation de la réservation en
  // cours de saisie (créneau + durée estimée + marge). Une table déjà prise
  // (affectation manuelle ou plan du moteur) qui chevauche n'est pas proposée.
  const availableForAdd = useMemo(() => {
    if (!addForm || af.slotMin == null) return tablesForPick;
    const margin = settings.safetyMarginMinutes || 15;
    const newStart = af.slotMin;
    const newEnd = newStart + estimateDurationMin(af.party || 2, settings) + margin;
    const taken = new Set();
    for (const r of dayReservations) {
      if (r.id === af.editId) continue; // en modification, ses propres tables restent libres
      if (r.status === "cancelled" || r.status === "completed") continue;
      const rs = startMinOf(r);
      const re = rs + (r.estimatedDurationMinutes || estimateDurationMin(r.partySize, settings)) + margin;
      if (!(newStart < re && rs < newEnd)) continue;
      for (const tid of effectiveTables(r.id)) taken.add(tid);
    }
    return tablesForPick.filter((t) => !taken.has(t.id));
  }, [addForm, af.slotMin, af.party, af.editId, dayReservations, tablesForPick, settings, manualByRes, asgByRes]);

  // Retire de la sélection une table devenue indisponible (créneau changé).
  useEffect(() => {
    if (!addForm) return;
    const okIds = new Set(availableForAdd.map((t) => t.id));
    setAf((x) => {
      const next = x.tableIds.filter((id) => okIds.has(id));
      return next.length === x.tableIds.length ? x : { ...x, tableIds: next };
    });
  }, [availableForAdd, addForm]);

  function openAddForm(s) {
    const first = buildCandidateSlots([s], settings, 2, { nowMin: null })[0];
    setAf({ editId: null, name: "", phone: "", party: 2, slotMin: first ? first.startMin : s.startMin, tableIds: [], note: "" });
    setLoyOpen(false);
    setLoyQuery("");
    setAddErr(null);
    setAddForm({ service: s });
  }
  // Bouton « Modifier » d'une réservation : rouvre le même formulaire, pré-rempli.
  function openEditForm(r) {
    const start = startMinOf(r);
    const s =
      services.find((x) => start >= x.startMin && start < x.endMin) ||
      listService ||
      services[0] ||
      { label: "Service", startTime: "", endTime: "", startMin: start, endMin: start };
    setAf({
      editId: r.id,
      name: r.customerName && r.customerName !== "Passage" ? r.customerName : "",
      phone: r.customerPhone || "",
      party: r.partySize,
      slotMin: start,
      tableIds: manualByRes[r.id] ? [...manualByRes[r.id]] : [],
      note: r.note || "",
    });
    setLoyOpen(false);
    setLoyQuery("");
    setAddErr(null);
    setAddForm({ service: s });
  }
  function toggleAfTable(id) {
    setAf((x) => ({
      ...x,
      tableIds: x.tableIds.includes(id) ? x.tableIds.filter((y) => y !== id) : [...x.tableIds, id],
    }));
  }
  function saveNote(id, value) {
    const v = value.trim();
    setNoteEditId(null);
    if (v === (dayReservations.find((x) => x.id === id)?.note || "")) return;
    updateReservation(id, { note: v || null }).catch((e) => console.error(e));
  }
  // Pastille de statut cliquée dans la liste : bascule directement sur ce
  // statut (permet de revenir en arrière après un clic involontaire, sans
  // repasser par les boutons « Arrivé »/« Parti » un par un).
  function changeResaStatus(r, newStatus) {
    if (newStatus === r.status) return;
    const patch = { status: newStatus };
    if (newStatus === "seated") patch.arrivedAt = new Date().toISOString();
    if (newStatus === "completed") patch.departedAt = new Date().toISOString();
    updateReservation(r.id, patch).catch((e) => console.error(e));
  }
  // Croix rapide : suppression définitive (pas « Annuler », qui garde la
  // ligne en base) — client qui décommande par téléphone en plein service.
  function removeReservation(r) {
    if (
      !window.confirm(
        `Supprimer définitivement la réservation de ${r.customerName || "ce client"} (${r.partySize} pers., ${hhmm(
          startMinOf(r)
        )}) ? Cette action est irréversible.`
      )
    )
      return;
    deleteReservation(r.id).catch((e) => console.error(e));
  }
  async function submitAdd() {
    if (addBusy) return;
    if (!af.party || af.party < 1) return setAddErr("Indiquez le nombre de personnes.");
    if (af.slotMin == null) return setAddErr("Choisissez un créneau.");
    setAddBusy(true);
    setAddErr(null);
    try {
      if (af.editId) {
        const orig = dayReservations.find((x) => x.id === af.editId);
        const partyChanged = !orig || orig.partySize !== af.party;
        await updateReservation(af.editId, {
          customerName: af.name.trim() || "Passage",
          customerPhone: af.phone.trim() || null,
          partySize: af.party,
          requestedAt: buildRequestedAtISO(date, af.slotMin),
          // Durée recalculée seulement si le nombre de personnes change.
          ...(partyChanged ? { estimatedDurationMinutes: estimateDurationMin(af.party, settings) } : {}),
          note: af.note.trim() || null,
        });
        const before = manualByRes[af.editId] || [];
        const same = before.length === af.tableIds.length && before.every((id) => af.tableIds.includes(id));
        if (!same) {
          if (af.tableIds.length) await setReservationTables(af.editId, af.tableIds, { manual: true });
          else await clearReservationTables(af.editId);
        }
        setAddForm(null);
        return;
      }
      const rid = await createReservation({
        customerName: af.name.trim() || "Passage",
        customerPhone: af.phone.trim() || null,
        partySize: af.party,
        requestedAt: buildRequestedAtISO(date, af.slotMin),
        estimatedDurationMinutes: estimateDurationMin(af.party, settings),
        source: "walk_in",
        note: af.note.trim() || null,
      });
      if (af.tableIds.length) await setReservationTables(rid, af.tableIds, { manual: true });
      setAddForm(null);
    } catch (e) {
      console.error(e);
      setAddErr("La réservation n'a pas pu être enregistrée. Réessayez.");
    } finally {
      setAddBusy(false);
    }
  }

  return (
    <div className="flex-1 overflow-y-auto px-6 py-4">
      <div className="flex items-center gap-3 mb-4">
        <span className="text-xs text-[#a88f78] uppercase font-bold">Réservations du</span>
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="rounded-lg px-2 py-1 text-sm" style={inputStyle} />
        {layouts.length > 1 && (
          // Barre de zones permanente (pas un sélecteur qui repli tout) —
          // point rose sur le bouton d'une zone qui a un ajout /sat non
          // pointé, même quand on regarde une autre zone (PlanView ne
          // dessine le point que pour ses propres tables).
          <div className="flex flex-wrap gap-1.5">
            {layouts.map((l) => {
              const active = l.id === layoutId;
              const flagged = flaggedZoneIds.has(l.id);
              return (
                <button
                  key={l.id}
                  onClick={() => setLayoutId(l.id)}
                  className="tap-scale relative rounded-full px-3 py-1.5 text-sm font-bold border-2"
                  style={
                    active
                      ? { borderColor: "#e8622c", background: "#2c1c14", color: "#f5ebdd" }
                      : { borderColor: "#3a2b1f", color: "#a88f78" }
                  }
                >
                  {l.name}
                  {l.active === false ? " (fermée)" : ""}
                  {flagged && (
                    <span
                      className="absolute rounded-full"
                      style={{ top: -3, right: -3, width: 10, height: 10, background: "#ff2d95", boxShadow: "0 0 6px #ff2d95" }}
                      aria-label="Ajout client /sat non pointé dans cette zone"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
        {layouts.length > 1 && layout && (
          <button
            onClick={() => setRoomLayoutActive(layout.id, layout.active === false).catch((e) => console.error(e))}
            className="tap-scale rounded-full px-3 py-1 text-xs font-bold border-2"
            style={
              layout.active === false
                ? { borderColor: "#204a3a", color: "#a8e8c8" }
                : { borderColor: "#4a2020", color: "#e8a8a8" }
            }
          >
            {layout.active === false ? `☀️ Rouvrir ${layout.name}` : `🌧️ Fermer ${layout.name}`}
          </button>
        )}
        <span className="text-xs text-[#8a7561]">{restaurant.name}</span>
      </div>

      {layout && layout.active === false && (
        <div className="rounded-lg px-3 py-2 mb-3 text-sm font-bold" style={{ background: "#2c1c14", border: "1px solid #4a2020", color: "#e8a8a8" }}>
          Zone « {layout.name} » fermée — ses tables ne sont plus proposées ({" "}
          {dayReservations.filter((r) => r.status !== "cancelled" && r.status !== "completed" && r.preferredLayoutId === layout.id && effectiveTables(r.id).length === 0).length}{" "}
          réservation(s) souhaitant cette zone à replacer).
        </div>
      )}

      {/* --- Synthèse de service --- */}
      <div className="flex flex-wrap gap-3 mb-4">
        {services.length === 0 && <span className="text-sm text-[#8a7561]">Aucun service actif ce jour-là.</span>}
        {services.map((s) => {
          const inService = dayReservations.filter((r) => {
            const st = startMinOf(r);
            return st >= s.startMin && st < s.endMin;
          });
          const unassignedInService = (solveResult.unassigned || []).filter((id) => inService.some((r) => r.id === id)).length;
          const isCurrent = currentService?.serviceNumber === s.serviceNumber;
          // Les couverts occupés sans réservation ne comptent que sur le
          // service en cours (le seul où « maintenant » a un sens).
          const syn = serviceSynthesis(
            inService.map((r) => ({ partySize: r.partySize, status: r.status, layoutId: zoneOf(r) })),
            s,
            unassignedInService,
            isCurrent ? occupiedWithoutReservationTotal : 0,
            isCurrent ? occupiedWithoutReservationByLayout : {}
          );
          const isSelected = selectedServiceNum === s.serviceNumber;
          // Zone actuellement affichée sur le plan (sélecteur en haut) : à
          // plusieurs zones, la case bascule sur SES couverts
          // réservés/occupés/encore possibles plutôt que le total.
          const zoneStat = layouts.length > 1 && layoutId ? syn.zones?.find((z) => z.layoutId === layoutId) : null;
          const shown = zoneStat || syn;
          return (
            <div
              key={s.serviceNumber}
              role="button"
              tabIndex={0}
              onClick={() => setSelectedServiceNum((n) => (n === s.serviceNumber ? null : s.serviceNumber))}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setSelectedServiceNum((n) => (n === s.serviceNumber ? null : s.serviceNumber));
                }
              }}
              className="tap-scale cursor-pointer rounded-xl p-3 pr-9 min-w-[180px] relative"
              style={{
                background: isSelected ? "#2a1a22" : "#211712",
                border: isCurrent ? `2px solid ${PINK}` : "1px solid #3a2b1f",
                boxShadow: isSelected ? `0 0 0 2px ${PINK}` : "none",
              }}
            >
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  openAddForm(s);
                }}
                title="Ajouter une réservation dans ce service"
                className="tap-scale absolute top-1.5 right-1.5 w-6 h-6 rounded-full text-sm font-bold flex items-center justify-center"
                style={{ background: "#e8622c", color: "#150e0a" }}
              >
                +
              </button>
              <div className="font-bold text-sm flex items-center gap-2">
                {s.label} {s.autoGenerated && <span className="text-xs" style={{ color: "#e8b23d" }}>· auto</span>}
                {isCurrent && (
                  <span className="text-[10px] font-bold rounded-full px-2 py-0.5" style={{ background: "#3a1e2e", color: PINK }}>
                    ● en cours
                  </span>
                )}
              </div>
              <div className="text-xs text-[#8a7561]">
                {s.startTime}–{s.endTime}
              </div>
              <div className="text-sm mt-1">
                <b>{shown.reserved}</b> couverts réservés{shown.capacity != null ? ` / ${shown.capacity}` : ""}
                {zoneStat && <span className="text-[#8a7561]"> · {layoutNameById[layoutId] || "zone"}</span>}
              </div>
              {shown.occupied > 0 && (
                <div className="text-sm" style={{ color: "#e8b23d" }}>
                  <b>{shown.occupied}</b> couverts occupés sans réservation (clients de passage)
                </div>
              )}
              <div className="text-xs" style={{ color: shown.full ? "#e88a8a" : "#a8e8c8" }}>
                {shown.capacity != null
                  ? shown.full
                    ? "service complet"
                    : `${shown.remaining} couverts encore possibles`
                  : `${syn.count} réservation${syn.count > 1 ? "s" : ""}`}
              </div>
              {syn.zones && syn.zones.length > 1 && (
                <div className="text-[11px] text-[#8a7561] mt-1 flex flex-wrap gap-x-2">
                  {syn.zones.map((z) => (
                    <span
                      key={z.layoutId}
                      style={
                        z.layoutId === layoutId
                          ? { color: PINK, fontWeight: 700 }
                          : z.full || closedLayoutIds.has(z.layoutId)
                          ? { color: "#e88a8a" }
                          : undefined
                      }
                    >
                      {layoutNameById[z.layoutId] || "Zone"} {z.reserved}/{z.capacity}
                      {closedLayoutIds.has(z.layoutId) ? " (fermée)" : ""}
                    </span>
                  ))}
                </div>
              )}
              {syn.unassignedCount > 0 && (
                <div className="text-xs mt-1" style={{ color: "#e88a8a" }}>
                  ⚠️ {syn.unassignedCount} non placée{syn.unassignedCount > 1 ? "s" : ""}
                </div>
              )}
              {settings.onlineBookingEnabled && (() => {
                const closedOnline = isOnlineClosed(s, date, onlineBookingClosures);
                const cap = onlineCoversCap(s, date, onlineBookingClosures);
                const remainingOnline = cap != null ? Math.max(0, cap - syn.reserved) : null;
                const pill = "tap-scale rounded-full px-3 py-1 text-xs font-bold border-2";
                const neutral = { borderColor: "#3a2b1f", color: "#c9b8a4" };
                const red = { borderColor: "#C0392B", background: "#3a1414", color: "#e8a8a8" };
                const stop = (fn) => (e) => {
                  e.stopPropagation();
                  fn();
                };
                const reopen = () => setOnlineBookingClosed({ date, service: s, closed: false }).catch((err) => console.error(err));
                if (limitForm?.serviceNumber === s.serviceNumber) {
                  const n = parseInt(limitForm.value, 10);
                  return (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
                      <span className="text-[#a88f78]">Encore</span>
                      <input
                        type="number"
                        min={1}
                        autoFocus
                        value={limitForm.value}
                        onChange={(e) => setLimitForm({ serviceNumber: s.serviceNumber, value: e.target.value })}
                        className="w-16 rounded-lg px-2 py-1 text-sm"
                        style={{ background: "#211712", border: "1px solid #3a2b1f", color: "#f5ebdd" }}
                      />
                      <span className="text-[#a88f78]">couverts en ligne</span>
                      <button
                        disabled={!(n >= 1)}
                        onClick={stop(() => {
                          setOnlineBookingClosed({ date, service: s, closed: true, maxCovers: syn.reserved + n }).catch((err) => console.error(err));
                          setLimitForm(null);
                        })}
                        className={`${pill} disabled:opacity-40`}
                        style={{ borderColor: "#204a3a", background: "#16281c", color: "#a8e8c8" }}
                      >
                        OK
                      </button>
                      <button onClick={stop(() => setLimitForm(null))} className={pill} style={neutral}>
                        Annuler
                      </button>
                    </div>
                  );
                }
                if (closedOnline) {
                  return (
                    <button onClick={stop(reopen)} title="Les clients peuvent de nouveau réserver ce service sur /reserver" className={`${pill} mt-2`} style={red}>
                      🔒 Résa en ligne bloquée · Rouvrir
                    </button>
                  );
                }
                if (cap != null) {
                  return (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-bold" style={{ color: remainingOnline > 0 ? "#e8b23d" : "#e88a8a" }}>
                        En ligne : {remainingOnline > 0 ? `encore ${remainingOnline} couvert${remainingOnline > 1 ? "s" : ""}` : "complet"}
                      </span>
                      <button onClick={stop(() => setLimitForm({ serviceNumber: s.serviceNumber, value: String(Math.max(1, remainingOnline)) }))} className={pill} style={neutral}>
                        Modifier
                      </button>
                      <button onClick={stop(reopen)} className={pill} style={neutral}>
                        Rouvrir
                      </button>
                    </div>
                  );
                }
                return (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      onClick={stop(() => setOnlineBookingClosed({ date, service: s, closed: true }).catch((err) => console.error(err)))}
                      title="Les clients ne pourront plus réserver ce service sur /reserver (l'équipe peut toujours ajouter des réservations)"
                      className={pill}
                      style={neutral}
                    >
                      Bloquer la résa en ligne
                    </button>
                    <button
                      onClick={stop(() => setLimitForm({ serviceNumber: s.serviceNumber, value: "10" }))}
                      title="Limiter les réservations en ligne à un nombre de couverts en plus de ceux déjà réservés"
                      className={pill}
                      style={neutral}
                    >
                      Limiter…
                    </button>
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>

      {services.length > 0 && (
        <div className="text-xs text-[#5a4a3a] mb-3">
          Clique un service pour voir son plan et les tables réservées à l'avance.
        </div>
      )}

      {/* --- Plan visuel --- */}
      {layout && placedTables.length > 0 ? (
        <>
          {selectedService && (
            <div className="flex flex-wrap items-center gap-3 mb-2">
              <span className="text-sm font-bold" style={{ color: PINK }}>
                Plan du {selectedService.label} — {selectedServiceInfo.count} table{selectedServiceInfo.count > 1 ? "s" : ""} réservée
                {selectedServiceInfo.count > 1 ? "s" : ""}
              </span>
              <button
                onClick={() => setSelectedServiceNum(null)}
                className="tap-scale text-xs font-bold border-2 border-[#3a2b1f] rounded-full px-3 py-1"
              >
                ← état en direct
              </button>
            </div>
          )}
          <PlanView
            layout={layout}
            placedTables={placedTables}
            statuses={statuses}
            labelById={labelById}
            resById={Object.fromEntries(dayReservations.map((r) => [r.id, r]))}
            highlightIds={selectedService ? selectedServiceInfo.highlightIds : null}
            noteByTable={selectedService ? selectedServiceInfo.noteByTable : null}
            comboGroups={comboGroups}
            onSelectTable={handlePlanTableClick}
            selectedTableId={selectedTableId}
            flaggedTableIds={flaggedTableIds}
            pickIds={combineOpen ? new Set(combinePick) : null}
          />
          {selectedTableId && (
            <div className="mt-3 rounded-xl border-2 p-4" style={{ borderColor: "#e8622c", background: "#211712" }}>
              <div className="flex items-center justify-between gap-3 mb-2">
                <div className="font-bold">
                  {selectedTable ? tableDisplayName(selectedTable) : "Table"}
                  {selectedTableResa && (
                    <span className="ml-2 text-xs font-normal text-[#a88f78]">
                      résa {selectedTableResa.customerName || "—"} · {selectedTableResa.partySize} pers. ·{" "}
                      {hhmm(startMinOf(selectedTableResa))}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {selectedOrder && (
                    <button
                      onClick={() => setEditingOrder(selectedOrder)}
                      aria-label="Modifier la commande"
                      className="tap-scale text-xs font-bold border-2 border-[#3a2b1f] rounded-full px-3 py-1"
                    >
                      ✏️
                    </button>
                  )}
                  <button
                    onClick={() => setSelectedTableId(null)}
                    className="tap-scale text-xs font-bold border-2 border-[#3a2b1f] rounded-full px-3 py-1"
                  >
                    ✕ Fermer
                  </button>
                </div>
              </div>
              {/* Actions rapides sur la table (statut + combinaison) */}
              <div className="flex flex-wrap items-center gap-2 mb-3">
                {!selectedTableResa && !selectedOrder && (
                  <button
                    onClick={markSelectedTableOccupied}
                    disabled={tableActionBusy}
                    className="tap-scale text-xs font-bold rounded-full px-3 py-1.5 border-2 border-[#c0503a] text-[#e8a894] disabled:opacity-40"
                  >
                    Marquer occupée
                  </button>
                )}
                {resasOnSelectedTable.length > 0 && (
                  <button
                    onClick={freeSelectedTable}
                    disabled={tableActionBusy}
                    className="tap-scale text-xs font-bold rounded-full px-3 py-1.5 border-2 border-[#2f9e5e] text-[#9fe0bd] disabled:opacity-40"
                  >
                    Libérer
                  </button>
                )}
                <button
                  onClick={() => setCombineOpen((v) => !v)}
                  disabled={tableActionBusy}
                  className="tap-scale text-xs font-bold rounded-full px-3 py-1.5 border-2 border-[#3f6ab5] text-[#a8c0e8] disabled:opacity-40"
                >
                  🪑 Combiner
                </button>
              </div>

              {combineOpen && (
                <div className="mb-3 rounded-lg p-3" style={{ background: "#1a2740", border: "2px solid #3f6ab5" }}>
                  <div className="text-sm font-bold mb-1" style={{ color: "#cfe0ff" }}>
                    Quelle(s) table(s) occupent-ils aussi ?
                  </div>
                  <div className="text-xs mb-2.5" style={{ color: "#a8c0e8" }}>
                    Touche la ou les tables sur le plan (ou ci-dessous), puis confirme.
                  </div>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {placedTables
                      .filter((t) => t.id !== selectedTableId && isCombinable(t.id))
                      .map((t) => {
                        const on = combinePick.includes(t.id);
                        return (
                          <button
                            key={t.id}
                            onClick={() => setCombinePick((p) => (on ? p.filter((x) => x !== t.id) : [...p, t.id]))}
                            className="tap-scale text-sm font-bold rounded-full px-4 py-1.5 border-2"
                            style={
                              on
                                ? { borderColor: "#3f6ab5", background: "#3f6ab5", color: "#fff" }
                                : { borderColor: "#3a4f7a", color: "#cfe0ff" }
                            }
                          >
                            {on ? "✓ " : ""}
                            {tableDisplayName(t)}
                          </button>
                        );
                      })}
                  </div>
                  <button
                    onClick={() => combineSelectedTableWith(combinePick)}
                    disabled={tableActionBusy || combinePick.length === 0}
                    className="tap-scale w-full rounded-xl py-3.5 text-base font-bold disabled:opacity-40"
                    style={{ background: "#2f9e5e", color: "#06140c" }}
                  >
                    {combinePick.length === 0
                      ? "Choisis au moins une table"
                      : `✅ Confirmer : ${[selectedTable, ...combinePick.map((id) => tables.find((t) => t.id === id))]
                          .filter(Boolean)
                          .map((t) => tableDisplayName(t))
                          .join(" + ")}`}
                  </button>
                  <button
                    onClick={() => {
                      setCombineOpen(false);
                      setCombinePick([]);
                    }}
                    className="tap-scale w-full mt-2 text-xs font-bold py-1.5"
                    style={{ color: "#a8c0e8" }}
                  >
                    Annuler
                  </button>
                </div>
              )}

              {selectedTableResa?.note && (
                <div className="mb-2">
                  <ResaNote note={selectedTableResa.note} />
                </div>
              )}
              {walkInTooSmall && !combineOpen && (
                <div className="rounded-lg p-3 mb-2" style={{ background: "#332a12", border: "1px solid #6b5416" }}>
                  <div className="text-sm font-bold mb-1" style={{ color: "#f0c860" }}>
                    Ces clients occupent-ils aussi une autre table ?
                  </div>
                  <div className="text-xs mb-2.5" style={{ color: "#e8b23d" }}>
                    {selectedOrderMains} plats commandés pour {selectedResaSeats} places. Une table voisine reste sinon
                    réservable en ligne.
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setCombineOpen(true)}
                      className="tap-scale rounded-full px-5 py-2 text-sm font-bold"
                      style={{ background: "#e8b23d", color: "#150e0a" }}
                    >
                      Oui
                    </button>
                    <button
                      onClick={() => setDismissedTableQuestion((prev) => new Set(prev).add(selectedTableResa.id))}
                      className="tap-scale rounded-full px-5 py-2 text-sm font-bold border-2"
                      style={{ borderColor: "#6b5416", color: "#e8b23d" }}
                    >
                      Non
                    </button>
                  </div>
                </div>
              )}
              {selectedOrder ? (
                <>
                  <div className="display-font text-lg font-bold mb-1 flex items-center gap-2 flex-wrap">
                    {selectedOrder.name}
                    {isOrderPaid(selectedOrder) && selectedOrder.status !== "servie" && (
                      <span
                        className="text-xs font-bold rounded-full px-3 py-1"
                        style={{ background: "#204a3a", color: "#a8e8c8" }}
                        title="Déjà réglée — ne pas encaisser une deuxième fois"
                      >
                        💰 Déjà payée
                      </span>
                    )}
                  </div>
                  <GroupedItemList
                    items={selectedOrder.items}
                    className="mb-2"
                    onAckItem={(it) => ackSatItem(selectedOrder, it)}
                  />
                  <div className="text-sm font-bold" style={{ color: "#E8B23D" }}>
                    {eur(selectedOrder.total)}
                  </div>
                  <OrderNote note={selectedOrder.note} />
                </>
              ) : (
                <>
                  <p className="text-sm text-[#8a7561]">Aucune commande en cours sur cette table.</p>
                  {onTakeOrder && (
                    <button
                      onClick={() => onTakeOrder(selectedTableId)}
                      className="tap-scale mt-2 rounded-full px-4 py-2 text-sm font-bold"
                      style={{ background: "#e8622c", color: "#150e0a" }}
                    >
                      📞 Prise de commande
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <div className="text-xs text-[#5a4a3a] mb-3">
          Aucune table placée sur ce plan — configure la position des tables dans l'onglet « Tables ».
        </div>
      )}

      {/* légende */}
      <div className="flex flex-wrap gap-3 mt-3 mb-4">
        {Object.entries(STATUS_STYLE).map(([k, v]) => (
          <span key={k} className="flex items-center gap-1.5 text-xs text-[#a88f78]">
            <span className="inline-block w-3 h-3 rounded" style={{ background: v.bg, border: `1px solid ${v.border}` }} />
            {v.label}
          </span>
        ))}
        <span className="flex items-center gap-1.5 text-xs text-[#a88f78]">
          <span className="inline-block w-5" style={{ borderTop: `3px dashed ${COMBO_LINK}` }} />
          Tables combinées (1 réservation)
        </span>
      </div>

      {nonPlacedActive.length > 0 && (
        <div className="text-xs text-[#8a7561] mb-4">
          Tables non placées sur le plan :{" "}
          {nonPlacedActive.map((t) => (
            <span key={t.id} className="inline-block rounded-full px-2 py-0.5 mr-1 mb-1" style={{ background: STATUS_STYLE[statuses[t.id]?.status || "libre"]?.bg, border: `1px solid ${STATUS_STYLE[statuses[t.id]?.status || "libre"]?.border}` }}>
              {tableDisplayName(t)}
            </span>
          ))}
        </div>
      )}

      {/* --- Liste des réservations --- */}
      <div className="text-xs text-[#5a4a3a] mb-1 flex items-center gap-2 flex-wrap">
        <span>
          {showAllDay || !listService
            ? "Toute la journée — pas encore arrivées en premier, puis à table, puis terminées."
            : `Réservations du ${listService.label} — pas encore arrivées en premier, puis à table, puis terminées.`}
        </span>
        {!showAllDay && hiddenReservationCount > 0 && (
          <button onClick={() => setShowAllDay(true)} className="tap-scale font-bold text-[#a88f78] underline">
            {hiddenReservationCount} autre{hiddenReservationCount > 1 ? "s" : ""} masquée{hiddenReservationCount > 1 ? "s" : ""} · tout afficher
          </button>
        )}
        {showAllDay && listService && (
          <button onClick={() => setShowAllDay(false)} className="tap-scale font-bold text-[#a88f78] underline">
            n'afficher que le {listService.label}
          </button>
        )}
      </div>
      <div className="flex flex-col gap-2">
        {dayReservations.length === 0 && <p className="text-[#8a7561] text-sm">Aucune réservation ce jour-là.</p>}
        {dayReservations.length > 0 && visibleReservationRows.length === 0 && (
          <p className="text-[#8a7561] text-sm">Aucune réservation dans ce service.</p>
        )}
        {visibleReservationRows.map((r) => {
          const order = linkedOrderByRes[r.id] || null;
          const orderFlagged = hasUnseenSatAddition(order);
          const tids = effectiveTables(r.id);
          const isManual = !!manualByRes[r.id];
          const warn = isManual ? warnFor(r, tids) : null;
          const labels = tids.map((tid) => labelById[tid] || "?").join(" + ");
          return (
            <div
              key={r.id}
              className="relative rounded-xl border bg-[#211712] p-3 pr-9 flex flex-wrap items-center gap-3 text-sm"
              // Contour rose : un client a ajouté quelque chose en /sat, pas encore pointé.
              style={{ borderColor: orderFlagged ? "#ff2d95" : "#3a2b1f" }}
            >
              <button
                onClick={() => removeReservation(r)}
                aria-label="Supprimer la réservation"
                title="Supprimer définitivement"
                className="tap-scale absolute top-2 right-2 w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold shrink-0"
                style={{ background: "#4a2020", color: "#e88a8a" }}
              >
                ✕
              </button>
              <span className="font-bold w-14">{hhmm(startMinOf(r))}</span>
              <span className="font-bold min-w-[120px]">{r.customerName || "—"}</span>
              <span className="text-[#a88f78]">{r.partySize} pers.</span>
              <span className="text-xs text-[#8a7561]">{r.customerPhone || ""}</span>
              <EntryInfoButton createdAt={r.createdAt} enteredBy={reservationEnteredBy(r.source)} kind="réservation" />
              {loyaltyFor(r) && (
                <span
                  className="text-xs font-bold rounded-full px-2 py-0.5"
                  style={{ background: "#3a2f12", color: "#f0c860" }}
                  title="Compte fidélité rattaché à ce numéro"
                >
                  ⭐ {loyaltyFor(r).nom || "fidèle"} · {loyaltyFor(r).soldePoints} pts
                </span>
              )}
              <div className="flex items-center gap-1">
                {RESA_STATUS_OPTIONS.filter((s) => s.key !== "cancelled").map((s) => {
                  const active = r.status === s.key;
                  return (
                    <button
                      key={s.key}
                      onClick={() => changeResaStatus(r, s.key)}
                      disabled={active}
                      title={active ? `Statut actuel : ${s.label}` : `Passer à « ${s.label} »`}
                      className="tap-scale text-xs font-bold rounded-full px-2.5 py-1 border-2"
                      style={
                        active
                          ? { background: s.bg, borderColor: s.color, color: s.color, boxShadow: `0 0 0 2px ${s.color}55` }
                          : { borderColor: "#3a2b1f", color: "#6b5a48" }
                      }
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
              {order && (
                <span
                  className="text-xs rounded-full px-2 py-0.5 inline-flex items-center gap-1.5"
                  style={{ background: "#1c2c3a", color: "#a8c8e8" }}
                  title="Commande sur place liée à cette réservation"
                >
                  {orderFlagged && (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ background: "#ff2d95", boxShadow: "0 0 6px #ff2d95" }}
                      aria-label="Ajout client"
                    />
                  )}
                  🍽️ {Number(order.total || 0).toFixed(2)} € · {order.status === "servie" ? "servie" : isOrderPaid(order) ? "payée" : "en cours"}
                </span>
              )}
              <span className="text-xs">
                {tids.length ? (
                  <>
                    → <b>{labels}</b> {isManual && <span style={{ color: "#e8b23d" }}>(forcé)</span>}
                  </>
                ) : (
                  <span style={{ color: "#e88a8a" }}>⚠ non placée</span>
                )}
              </span>
              {warn && (
                <span className="text-xs" style={{ color: "#e8b23d" }}>
                  ⚠ Config inhabituelle : {warn}
                </span>
              )}
              {r.preferredLayoutId && layoutNameById[r.preferredLayoutId] && (
                <span className="text-xs" style={{ color: "#8a7561" }}>
                  souhait : {layoutNameById[r.preferredLayoutId]}
                </span>
              )}

              <div className="flex items-center gap-2 ml-auto">
                <button
                  onClick={() => openEditForm(r)}
                  className="tap-scale text-xs font-bold rounded-full px-2.5 py-1 border-2"
                  style={{ borderColor: "#e8622c", color: "#e8622c" }}
                >
                  ✎ Modifier la réservation
                </button>
                <select
                  value={isManual ? (tids.length > 1 ? `combo:${combinations.find((c) => c.tableIds.length === tids.length && c.tableIds.every((x) => tids.includes(x)))?.id || ""}` : tids[0]) : "auto"}
                  onChange={(e) => forceTables(r.id, e.target.value)}
                  className="rounded-lg px-2 py-1 text-xs"
                  style={inputStyle}
                >
                  <option value="auto">Affectation auto</option>
                  <optgroup label="Table seule">
                    {activeTables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {tableDisplayName(t)}
                      </option>
                    ))}
                  </optgroup>
                  {combinations.length > 0 && (
                    <optgroup label="Combinaison">
                      {combinations.map((c) => (
                        <option key={c.id} value={`combo:${c.id}`}>
                          {c.tableIds.map((tid) => labelById[tid] || "?").join(" + ")} ({c.capacity})
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                {r.status !== "completed" && (
                  <button onClick={() => changeResaStatus(r, "cancelled")} className="tap-scale text-xs text-red-400 font-bold">
                    Annuler
                  </button>
                )}
              </div>

              {/* Ce que la table a commandé — mêmes actions que l'onglet « Service » :
                  ✏️ pour ajouter des produits / modifier, point rose par article
                  (et pastille) pour un ajout client en /sat à pointer. */}
              {order && (
                <div
                  className="w-full rounded-lg border p-2.5"
                  style={{ borderColor: orderFlagged ? "#ff2d95" : "#3a2b1f", background: "#1a120b" }}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#a88f78]">
                      {order.satAdditionAt && (
                        <button
                          onClick={() => updateOrder(order.id, { satAdditionAt: null }).catch((e) => console.error(e))}
                          aria-label="Ajout client en /sat — marquer comme vu"
                          title="Ajout client en /sat — toucher pour marquer comme vu"
                          className="tap-scale w-3 h-3 rounded-full shrink-0"
                          style={{ background: "#ff2d95", boxShadow: "0 0 6px #ff2d95" }}
                        />
                      )}
                      <span>🍽️ Commande{labels ? ` · ${labels}` : ""}</span>
                      {isOrderPaid(order) && order.status !== "servie" && (
                        <span
                          className="rounded-full px-2 py-0.5"
                          style={{ background: "#204a3a", color: "#a8e8c8" }}
                          title="Déjà réglée — ne pas encaisser une deuxième fois"
                        >
                          💰 Déjà payée
                        </span>
                      )}
                    </div>
                    <button
                      onClick={() => setEditingOrder(order)}
                      aria-label="Ajouter des produits ou modifier la commande"
                      className="tap-scale text-xs font-bold border-2 border-[#3a2b1f] rounded-full px-3 py-1"
                    >
                      ✏️ Ajouter / modifier
                    </button>
                  </div>
                  <GroupedItemList items={order.items || []} onAckItem={(it) => ackSatItem(order, it)} />
                  <div className="text-sm font-bold mt-1.5" style={{ color: "#E8B23D" }}>
                    {eur(order.total)}
                  </div>
                  <OrderNote note={order.note} />
                </div>
              )}

              <div className="w-full flex items-center gap-2 mt-1">
                {noteEditId === r.id ? (
                  <input
                    autoFocus
                    defaultValue={r.note || ""}
                    onBlur={(e) => saveNote(r.id, e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") e.currentTarget.blur();
                      if (e.key === "Escape") setNoteEditId(null);
                    }}
                    placeholder="Note (ex. chaise bébé)"
                    className="flex-1 rounded-lg px-2 py-1 text-xs"
                    style={inputStyle}
                  />
                ) : r.note ? (
                  <button onClick={() => setNoteEditId(r.id)} className="tap-scale text-left" title="Modifier la note">
                    <ResaNote note={r.note} />
                  </button>
                ) : (
                  <button onClick={() => setNoteEditId(r.id)} className="tap-scale text-[11px] text-[#8a7561] font-bold">
                    + note
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* --- Ajout rapide d'une réservation --- */}
      {addForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ background: "rgba(0,0,0,0.6)" }}
          onClick={() => setAddForm(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl p-5 overflow-y-auto"
            style={{ background: "#1a120b", border: "1px solid #3a2b1f", maxHeight: "88vh" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="font-bold text-sm mb-1">{af.editId ? "Modifier la réservation" : "Ajouter une réservation"}</div>
            <div className="text-xs text-[#8a7561] mb-4">
              {addForm.service.label} · {addForm.service.startTime}–{addForm.service.endTime}
            </div>

            <div className="mb-3">
              <div className="flex items-end gap-2">
                <label className="flex-1 block text-xs text-[#a88f78]">
                  Nom <span className="text-[#5a4a3a]">(facultatif — « Passage » si vide)</span>
                  <input
                    value={af.name}
                    onChange={(e) => setAf((x) => ({ ...x, name: e.target.value }))}
                    placeholder="Passage"
                    className="w-full rounded-lg px-3 py-2 mt-1 text-sm"
                    style={inputStyle}
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setLoyOpen((v) => !v)}
                  className="tap-scale shrink-0 rounded-lg px-3 py-2 text-xs font-bold border-2"
                  style={loyOpen ? { borderColor: "#e8b23d", background: "#3a2f12", color: "#f0c860" } : { borderColor: "#3a2b1f", color: "#f0c860" }}
                  title="Chercher un client fidélité pour remplir le nom et le téléphone"
                >
                  ⭐ Fidélité
                </button>
              </div>
              {loyOpen && (
                <div className="mt-2 rounded-lg border border-[#3a2b1f] p-2" style={{ background: "#150e0a" }}>
                  <input
                    autoFocus
                    value={loyQuery}
                    onChange={(e) => setLoyQuery(e.target.value)}
                    autoComplete="off"
                    placeholder="Nom, prénom ou téléphone (3 lettres min.)"
                    className="w-full rounded-lg px-3 py-2 text-sm"
                    style={inputStyle}
                  />
                  {loyQuery.trim().length >= 3 && loySugs.length === 0 && (
                    <div className="text-xs text-[#8a7561] mt-2 px-1">Aucun client fidélité trouvé.</div>
                  )}
                  {loySugs.length > 0 && (
                    <div className="mt-2 max-h-52 overflow-y-auto rounded-lg border border-[#2c1f15]">
                      {loySugs.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => pickLoyaltyCustomer(c)}
                          className="tap-scale w-full text-left px-3 py-2 flex items-center justify-between gap-3 border-b border-[#2c1f15] last:border-b-0"
                          style={{ background: "#211712" }}
                        >
                          <span className="min-w-0">
                            <span className="font-bold text-sm">{c.nom || "Client sans nom"}</span>
                            <span className="text-[#a88f78] text-xs block">{c.phone}</span>
                          </span>
                          <span className="shrink-0 font-bold text-xs text-[#E8B23D]">{c.soldePoints} pts</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <label className="block mb-3 text-xs text-[#a88f78]">
              Téléphone <span className="text-[#5a4a3a]">(facultatif)</span>
              <input
                value={af.phone}
                onChange={(e) => setAf((x) => ({ ...x, phone: e.target.value }))}
                type="tel"
                placeholder="06 12 34 56 78"
                className="w-full rounded-lg px-3 py-2 mt-1 text-sm"
                style={inputStyle}
              />
            </label>

            <label className="block mb-3 text-xs text-[#a88f78]">
              Note <span className="text-[#5a4a3a]">(facultatif — ex. chaise bébé, allergie)</span>
              <textarea
                value={af.note}
                onChange={(e) => setAf((x) => ({ ...x, note: e.target.value }))}
                rows={2}
                placeholder="Ajouter une chaise bébé, allergie…"
                className="w-full rounded-lg px-3 py-2 mt-1 text-sm"
                style={inputStyle}
              />
            </label>

            <div className="flex gap-3 mb-3">
              <label className="flex-1 text-xs text-[#a88f78]">
                Personnes
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  value={af.party}
                  // Le champ doit pouvoir être vide pendant la frappe (sinon
                  // « effacer puis taper 4 » donne 14). La validation du
                  // minimum se fait à l'enregistrement.
                  onChange={(e) => {
                    const raw = e.target.value;
                    const n = parseInt(raw, 10);
                    setAf((x) => ({ ...x, party: raw === "" || Number.isNaN(n) ? "" : Math.max(1, n) }));
                  }}
                  onFocus={(e) => e.target.select()}
                  className="w-full rounded-lg px-3 py-2 mt-1 text-sm"
                  style={inputStyle}
                />
              </label>
              <label className="flex-1 text-xs text-[#a88f78]">
                Créneau
                <select
                  value={af.slotMin ?? ""}
                  onChange={(e) => setAf((x) => ({ ...x, slotMin: Number(e.target.value) }))}
                  className="w-full rounded-lg px-3 py-2 mt-1 text-sm"
                  style={inputStyle}
                >
                  {addSlots.map((sl) => (
                    <option key={sl.startMin} value={sl.startMin}>
                      {hhmm(sl.startMin)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="block mb-3 text-xs text-[#a88f78]">
              Table(s) <span className="text-[#5a4a3a]">(facultatif — automatique si rien de choisi ; plusieurs = combinaison)</span>
              {availableForAdd.length === 0 ? (
                <div className="text-xs text-[#5a4a3a] mt-1">Aucune table libre sur ce créneau — affectation automatique.</div>
              ) : (
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {availableForAdd.map((t) => {
                    const on = af.tableIds.includes(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleAfTable(t.id)}
                        className="tap-scale rounded-full px-2.5 py-1 text-xs font-bold border-2"
                        style={on ? { borderColor: "#e8622c", background: "#2c1c14", color: "#fff5ea" } : { borderColor: "#3a2b1f", color: "#c9b8a4" }}
                      >
                        {on ? "✓ " : ""}
                        {tableDisplayName(t)}
                        {t.blocked ? " 🔒" : ""} · {t.capacityMax ?? t.capacityBase ?? 2}
                      </button>
                    );
                  })}
                </div>
              )}
              {af.tableIds.length > 0 && (
                <div className="text-xs mt-1" style={{ color: "#a8e8c8" }}>
                  {af.tableIds.length} table{af.tableIds.length > 1 ? "s" : ""} ·{" "}
                  {af.tableIds.reduce((s, id) => {
                    const t = tables.find((x) => x.id === id);
                    return s + (t?.capacityMax ?? t?.capacityBase ?? 2);
                  }, 0)}{" "}
                  places
                </div>
              )}
            </div>

            {addErr && <div className="text-xs mb-3" style={{ color: "#e88a8a" }}>{addErr}</div>}

            <div className="flex items-center gap-2">
              <button
                onClick={submitAdd}
                disabled={addBusy}
                className="tap-scale rounded-full px-5 py-2 text-sm font-bold disabled:opacity-40"
                style={{ background: "#e8622c", color: "#150e0a" }}
              >
                {addBusy ? "…" : af.editId ? "Enregistrer" : "Ajouter"}
              </button>
              <button onClick={() => setAddForm(null)} className="tap-scale text-xs text-[#8a7561] font-bold">
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {editingOrder && (
        <EditOrderModal
          order={editingOrder}
          menu={menuItems}
          orders={orders}
          slots={slots}
          ruptures={ruptures}
          dessertStock={dessertStock}
          pizzaStock={pizzaStock}
          onClose={() => setEditingOrder(null)}
        />
      )}
    </div>
  );
}
