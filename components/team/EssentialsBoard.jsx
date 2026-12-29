"use client";

import { useRef, useState } from "react";
import { useEssentialDocuments, addEssentialDocument, addEssentialLink, renameEssentialDocument, deleteEssentialDocument } from "@/lib/data";

// Les essentiels obligatoires : affiches et PDF. Consultation par l'équipe ;
// ajout, renommage et suppression réservés à la Direction (canEdit).
export default function EssentialsBoard({ canEdit = false }) {
  const { documents, loading, reload } = useEssentialDocuments();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      console.error(err);
      setError(err.message || "Une erreur est survenue.");
    } finally {
      setBusy(false);
      reload();
    }
  }

  function onFiles(e) {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0) return;
    run(async () => {
      for (const file of files) await addEssentialDocument(file);
    });
  }

  function addLink() {
    const url = window.prompt("Adresse du lien (https://…)");
    if (!url?.trim()) return;
    const title = window.prompt("Nom à afficher");
    if (title === null) return;
    run(() => addEssentialLink(title, url));
  }

  function rename(doc) {
    const title = window.prompt("Nom du document", doc.title);
    if (title?.trim()) run(() => renameEssentialDocument(doc.id, title));
  }

  return (
    <div className="flex-1 overflow-y-auto px-6 py-6">
      <div className="max-w-3xl mx-auto">
        {canEdit && (
          <>
            <input ref={inputRef} type="file" multiple accept="image/jpeg,image/png,image/webp,application/pdf" onChange={onFiles} className="hidden" />
            <button onClick={() => inputRef.current?.click()} disabled={busy} className="tap-scale w-full rounded-full px-5 py-4 font-bold mb-3 disabled:opacity-40" style={{ background: "#C0392B", color: "#fff5ea" }}>
              {busy ? "Envoi en cours…" : "+ Ajouter une affiche ou un PDF"}
            </button>
            <button onClick={addLink} disabled={busy} className="tap-scale w-full rounded-full px-5 py-3 font-bold mb-5 border-2 border-[#3a2b1f] disabled:opacity-40">
              🔗 Ajouter un lien
            </button>
          </>
        )}
        {error && <p className="mb-4 text-sm font-semibold" style={{ color: "#e88a8a" }}>{error}</p>}
        {!loading && documents.length === 0 && <p className="text-center text-[#a88f78] py-10">Aucun document pour le moment.</p>}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {documents.map((doc) => (
            <div key={doc.id} className="rounded-2xl border-2 border-[#3a2b1f] bg-[#211712] p-3 flex flex-col gap-2">
              <a href={doc.url} target="_blank" rel="noopener noreferrer" className="tap-scale flex flex-col gap-2">
                {doc.mimeType === "application/pdf" || doc.mimeType === "link" ? (
                  <span className="aspect-[3/4] rounded-xl bg-[#140d08] flex flex-col items-center justify-center gap-2 text-5xl">
                    {doc.mimeType === "link" ? "🔗" : "📄"}<span className="text-sm font-bold text-[#c9b8a4]">{doc.mimeType === "link" ? "Lien" : "PDF"}</span>
                  </span>
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={doc.url} alt={doc.title} className="aspect-[3/4] w-full rounded-xl object-contain bg-[#140d08]" />
                )}
                <span className="font-semibold text-center break-words">{doc.title}</span>
              </a>
              {canEdit && (
                <div className="flex justify-between gap-2 pt-2 border-t border-[#3a2b1f] text-sm">
                  <button onClick={() => rename(doc)} disabled={busy} className="tap-scale underline text-[#c9b8a4]">✏️ Renommer</button>
                  <button
                    onClick={() => {
                      if (window.confirm(`Supprimer « ${doc.title} » ?`)) run(() => deleteEssentialDocument(doc));
                    }}
                    disabled={busy}
                    className="tap-scale underline"
                    style={{ color: "#e88a8a" }}
                  >
                    🗑️ Supprimer
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
