// Cache partagé d'une table : UNE lecture, UN abonnement temps réel et UN sondage
// pour tous les écrans qui lisent la même table (voir useRealtimeTable.js).
//
// Avant, chaque composant qui appelait par exemple useOrders() ouvrait son propre
// canal et rechargeait toute la table à chaque événement, toutes les 30 s et à
// chaque retour sur l'onglet : ~20 lectures identiques en parallèle. Et chaque
// rechargement remplaçait les données par un nouveau tableau même sans aucun
// changement, ce qui faisait redessiner tous les écrans.
//
// Ici : les lectures sont partagées, et rien n'est republié si le contenu est
// identique. Logique pure (la base et le temps réel sont injectés), testée dans
// lib/realtimeStore.test.mjs.

const EMPTY = Object.freeze({ rows: Object.freeze([]), loading: true });

export function createTableStore({ fetchRows, openChannel, pollMs = 30000, debounceMs = 400 }) {
  let snapshot = EMPTY;
  let lastJson = null;
  let requestId = 0;
  const listeners = new Set();
  let stopFn = null;

  function emit() {
    for (const l of [...listeners]) l();
  }

  // fetchRows() renvoie le tableau de lignes, ou null en cas d'erreur (on garde
  // alors ce qu'on avait). Seule la réponse de la requête LANCÉE en dernier
  // compte : une réponse plus ancienne qui traîne ne peut pas écraser un état
  // plus récent (même garde que l'ancien hook).
  async function reload() {
    const id = ++requestId;
    let data;
    try {
      data = await fetchRows();
    } catch (err) {
      console.error(err);
      data = null;
    }
    if (id !== requestId) return;
    if (!data) {
      if (snapshot.loading) {
        snapshot = { rows: snapshot.rows, loading: false };
        emit();
      }
      return;
    }
    const json = JSON.stringify(data);
    if (json === lastJson && !snapshot.loading) return; // rien n'a changé : on ne redessine rien
    lastJson = json;
    snapshot = { rows: data, loading: false };
    emit();
  }

  function start() {
    reload();

    // Premier signal : relecture IMMÉDIATE, pour que l'écran réagisse tout de
    // suite après un appui (avant, on attendait 0,4 s de calme avant de relire,
    // d'où ~1 s entre l'appui et le résultat). Les signaux qui suivent pendant
    // la fenêtre de regroupement (`debounceMs`) donnent UNE relecture à la fin :
    // un upsert en masse (un signal par ligne, étalés sur plusieurs secondes)
    // n'entraîne donc pas une relecture par ligne.
    let timer = null;
    let cooling = false;
    let pending = false;
    function onEvent() {
      if (cooling) {
        pending = true;
        return;
      }
      reload();
      cooling = true;
      timer = setTimeout(() => {
        cooling = false;
        if (pending) {
          pending = false;
          onEvent();
        }
      }, debounceMs);
    }
    const closeChannel = openChannel(onEvent);

    // Filet de sécurité : le temps réel peut se couper en silence (tablette en
    // veille, wifi) — on complète par un sondage et par un rafraîchissement au
    // retour sur l'onglet, pour qu'un écran ne reste jamais figé.
    const poll = setInterval(reload, pollMs);
    const onVisible = () => {
      if (typeof document === "undefined" || document.visibilityState === "visible") reload();
    };
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
    if (typeof window !== "undefined") window.addEventListener("focus", onVisible);

    stopFn = () => {
      clearTimeout(timer);
      clearInterval(poll);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
      if (typeof window !== "undefined") window.removeEventListener("focus", onVisible);
      closeChannel?.();
    };
  }

  return {
    // Stables : passés tels quels à useSyncExternalStore.
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && stopFn) {
          stopFn();
          stopFn = null;
          requestId++; // une réponse encore en vol ne doit rien publier
        }
      };
    },
    getSnapshot: () => snapshot,
    reload,
    // Compte connecté différent : on oublie tout (les données d'un autre compte
    // ne doivent jamais s'afficher) et on relit si des écrans sont ouverts.
    reset() {
      snapshot = EMPTY;
      lastJson = null;
      requestId++;
      if (listeners.size > 0) {
        emit();
        reload();
      }
    },
  };
}

export const EMPTY_SNAPSHOT = EMPTY;
