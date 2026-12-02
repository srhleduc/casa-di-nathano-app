// Tests du cache partagé des tables. Lancer : node lib/realtimeStore.test.mjs
import { createTableStore } from "./realtimeStore.js";

let passed = 0;
let failed = 0;
function ok(cond, name) {
  if (cond) passed++;
  else {
    failed++;
    console.error("  ✗ " + name);
  }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function harness(rowsRef, opts = {}) {
  const h = { fetches: 0, channelsOpen: 0, channelsClosed: 0, fire: null, fail: false, delayMs: 0 };
  h.store = createTableStore({
    fetchRows: async () => {
      h.fetches++;
      if (h.delayMs) await wait(h.delayMs);
      return h.fail ? null : JSON.parse(JSON.stringify(rowsRef.rows));
    },
    openChannel: (onChange) => {
      h.channelsOpen++;
      h.fire = onChange;
      return () => h.channelsClosed++;
    },
    pollMs: opts.pollMs ?? 1000000,
    debounceMs: opts.debounceMs ?? 20,
  });
  return h;
}

// --- Partage : 20 abonnés = 1 lecture, 1 canal ---
{
  const data = { rows: [{ id: 1 }] };
  const h = harness(data);
  const unsubs = Array.from({ length: 20 }, () => h.store.subscribe(() => {}));
  await wait(20);
  ok(h.fetches === 1, "20 écrans abonnés → une seule lecture");
  ok(h.channelsOpen === 1, "20 écrans abonnés → un seul canal temps réel");
  ok(h.store.getSnapshot().rows.length === 1 && h.store.getSnapshot().loading === false, "données chargées");
  unsubs.slice(0, 19).forEach((u) => u());
  ok(h.channelsClosed === 0, "le canal reste ouvert tant qu'un écran lit la table");
  unsubs[19]();
  ok(h.channelsClosed === 1, "dernier écran parti → canal fermé");
}

// --- Rien n'a changé : pas de nouvelle publication ---
{
  const data = { rows: [{ id: 1 }, { id: 2 }] };
  const h = harness(data);
  let notified = 0;
  const unsub = h.store.subscribe(() => notified++);
  await wait(20);
  const first = h.store.getSnapshot();
  const notifiedAfterLoad = notified;
  await h.store.reload();
  await h.store.reload();
  ok(h.store.getSnapshot() === first, "contenu identique → même instantané (aucun redessin)");
  ok(notified === notifiedAfterLoad, "contenu identique → aucun écran notifié");
  data.rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  await h.store.reload();
  ok(h.store.getSnapshot() !== first && h.store.getSnapshot().rows.length === 3, "contenu modifié → nouvel instantané");
  ok(notified === notifiedAfterLoad + 1, "contenu modifié → écrans notifiés une fois");
  unsub();
}

// --- Événements temps réel : réaction immédiate, rafale regroupée ---
{
  const data = { rows: [{ id: 1 }] };
  const h = harness(data, { debounceMs: 60 });
  const unsub = h.store.subscribe(() => {});
  await wait(20);
  let before = h.fetches;
  h.fire();
  await wait(5);
  ok(h.fetches === before + 1, "premier signal → relecture immédiate (pas d'attente)");
  await wait(120);
  ok(h.fetches === before + 1, "signal isolé → une seule relecture");

  before = h.fetches;
  for (let i = 0; i < 30; i++) h.fire();
  await wait(5);
  ok(h.fetches === before + 1, "rafale : une relecture tout de suite");
  await wait(150);
  ok(h.fetches === before + 2, "rafale de 30 signaux → 2 relectures au total (immédiate + une de rattrapage)");

  // Rafale étalée : bornée par la fenêtre, pas une relecture par signal.
  before = h.fetches;
  for (let i = 0; i < 20; i++) {
    h.fire();
    await wait(10);
  }
  await wait(150);
  ok(h.fetches - before <= 5, "rafale étalée sur 200 ms → au plus 5 relectures (pas 20)");
  unsub();
}

// --- Sondage de secours ---
{
  const data = { rows: [{ id: 1 }] };
  const h = harness(data, { pollMs: 30 });
  const unsub = h.store.subscribe(() => {});
  await wait(110);
  ok(h.fetches >= 3, "le sondage recharge périodiquement");
  unsub();
  const after = h.fetches;
  await wait(80);
  ok(h.fetches === after, "plus de sondage une fois tous les écrans partis");
}

// --- Erreur de lecture : on garde les données ---
{
  const data = { rows: [{ id: 1 }] };
  const h = harness(data);
  const unsub = h.store.subscribe(() => {});
  await wait(20);
  h.fail = true;
  await h.store.reload();
  ok(h.store.getSnapshot().rows.length === 1, "lecture en échec → données précédentes conservées");
  unsub();
  const h2 = harness({ rows: [] });
  h2.fail = true;
  const unsub2 = h2.store.subscribe(() => {});
  await wait(20);
  ok(h2.store.getSnapshot().loading === false, "première lecture en échec → fin du chargement (pas de blocage)");
  unsub2();
}

// --- Réponse ancienne qui traîne ---
{
  const data = { rows: [{ v: "ancien" }] };
  const h = harness(data);
  h.delayMs = 60;
  const unsub = h.store.subscribe(() => {});
  await wait(5); // première lecture en vol (lit « ancien »)
  data.rows = [{ v: "nouveau" }];
  h.delayMs = 5;
  await h.store.reload(); // lecture plus récente, plus rapide
  await wait(100); // la première répond enfin
  ok(h.store.getSnapshot().rows[0].v === "nouveau", "une réponse plus ancienne n'écrase pas la plus récente");
  unsub();
}

// --- Retour sur un écran : cache immédiat ---
{
  const data = { rows: [{ id: 1 }] };
  const h = harness(data);
  const u1 = h.store.subscribe(() => {});
  await wait(20);
  u1();
  ok(h.store.getSnapshot().loading === false && h.store.getSnapshot().rows.length === 1, "données gardées en cache après le départ du dernier écran");
  const u2 = h.store.subscribe(() => {});
  ok(h.store.getSnapshot().rows.length === 1, "retour sur l'écran : données affichées tout de suite");
  await wait(20);
  ok(h.fetches === 2, "retour sur l'écran : relecture en arrière-plan");
  u2();
}

// --- Changement de compte : cache oublié ---
{
  const data = { rows: [{ id: "compte-A" }] };
  const h = harness(data);
  const unsub = h.store.subscribe(() => {});
  await wait(20);
  data.rows = [{ id: "compte-B" }];
  h.store.reset();
  ok(h.store.getSnapshot().loading === true && h.store.getSnapshot().rows.length === 0, "reset : les données de l'ancien compte disparaissent aussitôt");
  await wait(20);
  ok(h.store.getSnapshot().rows[0].id === "compte-B", "reset : relecture pour le nouveau compte");
  unsub();
}

console.log(`realtimeStore: ${passed} OK, ${failed} échec(s)`);
if (failed) process.exit(1);
