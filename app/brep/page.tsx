"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import {
  createBrepProject,
  deleteBrepProject,
  fetchBrepLibrary,
  forkBrepProject,
  importBrepFile,
} from "@/lib/brep/client";
import type { BrepSummary } from "@/lib/brep/types";

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return date.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}

function size(value: number | undefined): string {
  if (!value) return "—";
  return `${(value / 1000).toFixed(1)} cm³`;
}

function BrepCard({
  project,
  index,
  onDelete,
  onFork,
  forking,
}: {
  project: BrepSummary;
  index: number;
  onDelete: () => void;
  onFork: () => void;
  forking: boolean;
}) {
  const dimensions = project.dimensions;
  return (
    <article className="brep-card">
      <Link className="brep-card-main" href={`/brep/${project.id}`}>
        <div className={`brep-card-art ${project.valid ? "is-valid" : ""}`}>
          <span className="brep-card-index mono">{String(index + 1).padStart(2, "0")}</span>
          <span className="brep-card-chip mono">STEP · BREP</span>
          <svg viewBox="0 0 120 90" aria-hidden="true" className="brep-card-geometry">
            <path d="M18 62 52 44 92 58 58 78Z" />
            <path d="M18 62V35L52 18 92 33v25L58 78 18 62Z" />
            <path d="m52 44 40 14M52 44V18M58 78V54" />
          </svg>
        </div>
        <div className="brep-card-body">
          <div className="brep-card-title">
            <h2>{project.name}</h2>
            <span className={`brep-badge ${project.valid ? "is-valid" : "is-error"}`}>
              {project.valid ? "valid" : "needs build"}
            </span>
          </div>
          <p className="mono">
            {dimensions ? `${dimensions.x.toFixed(1)} × ${dimensions.y.toFixed(1)} × ${dimensions.z.toFixed(1)} mm` : "No geometry yet"}
          </p>
          <div className="brep-card-stats">
            <span>{size(project.volume)}</span>
            <span>{project.faces ?? "—"} faces</span>
            <span>{project.version ? `v${project.version}` : "—"}</span>
          </div>
          <div className="brep-card-foot">
            <span className="mono">{when(project.updatedAt)}</span>
            <span className="library-card-open">
              Open <Icon name="arrow" size={11} />
            </span>
          </div>
        </div>
      </Link>
      <button
        className="library-card-fork"
        onClick={onFork}
        disabled={forking}
        aria-label={`Fork ${project.name}`}
        title="Fork project"
      >
        <Icon name={forking ? "refresh" : "copy"} size={12} />
      </button>
      <button className="library-card-delete brep-card-delete" onClick={onDelete} aria-label={`Delete ${project.name}`}>
        <Icon name="close" size={12} />
      </button>
    </article>
  );
}

export default function BrepLibraryPage() {
  const [projects, setProjects] = useState<BrepSummary[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("Mounting bracket");
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [forkingId, setForkingId] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  async function load() {
    setLoading(true);
    try {
      const data = await fetchBrepLibrary();
      setProjects(data.projects);
      setEnabled(data.enabled);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not read B-Rep projects.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const totals = useMemo(
    () => ({
      parts: projects.length,
      valid: projects.filter((project) => project.valid).length,
    }),
    [projects],
  );

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const project = await createBrepProject(name.trim());
      window.location.href = `/brep/${project.id}`;
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create the B-Rep project.");
      setBusy(false);
    }
  }

  async function importStep(file: File | undefined) {
    if (!file || importing) return;
    setImporting(true);
    setError(null);
    try {
      const project = await importBrepFile(file);
      window.location.href = `/brep/${project.id}`;
    } catch (importError) {
      setError(importError instanceof Error ? importError.message : "Could not import the STEP file.");
      setImporting(false);
    }
  }

  async function remove(project: BrepSummary) {
    if (!window.confirm(`Delete "${project.name}" and its STEP history?`)) return;
    try {
      await deleteBrepProject(project.id);
      setProjects((current) => current.filter((item) => item.id !== project.id));
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not delete the project.");
    }
  }

  async function fork(project: BrepSummary) {
    if (forkingId) return;
    setForkingId(project.id);
    setError(null);
    try {
      const result = await forkBrepProject(project.id);
      window.location.href = `/brep/${result.project.id}`;
    } catch (forkError) {
      setError(forkError instanceof Error ? forkError.message : "Could not fork the project.");
      setForkingId(null);
    }
  }

  return (
    <div className="library-shell brep-shell">
      <header className="library-top">
        <Link className="library-brand" href="/projects" aria-label="Cadgo projects">
          <span className="brand-word">cad<span>go</span></span>
          <span className="library-badge mono">Real CAD · B-Rep</span>
        </Link>
        <div className="library-top-actions">
          <Link className="btn brep-projects-link" href="/projects">
            <Icon name="folder" size={12} /> Projects
          </Link>
          <button className="btn brep-import-step" onClick={() => importRef.current?.click()} disabled={!enabled || importing}>
            <Icon name="upload" size={12} /> {importing ? "Importing…" : "Import STEP"}
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".step,.stp,.brep"
            className="studio-file-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void importStep(file);
            }}
          />
          <button className="btn btn-primary brep-new-project" onClick={() => setOpen(true)} disabled={!enabled}>
            <Icon name="plus" size={12} /> New B-Rep project
          </button>
        </div>
      </header>

      <main className="library-main">
        <section className="library-hero brep-hero">
          <div>
            <span className="eyebrow">OpenCascade · build123d · STEP</span>
            <h1>Real CAD.</h1>
            <p>
              Exact B-Rep solids with an editable feature timeline: constrained sketches, holes, fillets,
              chamfers and imported STEP. The AI edits the timeline or build123d; the VPS builds STEP and
              GLB; you inspect, edit and export the real geometry.
            </p>
          </div>
          <div className="brep-stats">
            <div><strong>{totals.parts}</strong><span className="mono">projects</span></div>
            <div><strong>{totals.valid}</strong><span className="mono">valid</span></div>
            <div><strong>STEP</strong><span className="mono">export</span></div>
          </div>
        </section>

        {error ? <div className="library-error">{error}</div> : null}
        {!enabled ? (
          <section className="library-empty">
            <Icon name="warning" size={24} />
            <h2>The B-Rep workbench is not enabled here</h2>
            <p>It needs the private VPS OpenCascade/build123d runtime. The OpenSCAD studio is still available.</p>
            <Link className="btn btn-primary" href="/studio">Open studio</Link>
          </section>
        ) : loading ? (
          <div className="library-grid">
            {[0, 1, 2].map((item) => <div className="brep-card brep-card--skeleton" key={item} />)}
          </div>
        ) : projects.length ? (
          <section className="library-grid">
            {projects.map((project, index) => (
              <BrepCard
                key={project.id}
                project={project}
                index={index}
                onDelete={() => void remove(project)}
                onFork={() => void fork(project)}
                forking={forkingId === project.id}
              />
            ))}
            <button className="brep-card brep-card--new" onClick={() => setOpen(true)}>
              <span className="library-new-orb"><Icon name="plus" size={20} /></span>
              <strong>Build a real part</strong>
              <span>Start with a bracket, flange, enclosure or robot mount.</span>
            </button>
          </section>
        ) : (
          <section className="library-empty">
            <span className="library-empty-orb"><Icon name="cube" size={26} /></span>
            <h2>Start with a real solid</h2>
            <p>OpenCascade B-Rep, named parameters, STEP export and an AI that edits the script.</p>
            <button className="btn btn-primary" onClick={() => setOpen(true)}>
              <Icon name="plus" size={12} /> Create B-Rep project
            </button>
          </section>
        )}
      </main>

      <footer className="library-foot mono">
        <span>OpenCascade via build123d · private VPS geometry service · STEP/STL/GLB</span>
        <span>{projects.length} B-Rep project{projects.length === 1 ? "" : "s"}</span>
      </footer>

      {open ? (
        <Modal
          title="New B-Rep project"
          eyebrow="Real CAD"
          onClose={() => (busy ? undefined : setOpen(false))}
          actions={(
            <>
              <button className="btn" type="button" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
              <button className="btn btn-primary" type="submit" form="new-brep-form" disabled={busy || !name.trim()}>
                {busy ? "Building first solid…" : "Create & build"}
              </button>
            </>
          )}
        >
          <form id="new-brep-form" className="library-create" onSubmit={create}>
            <label className="v2-field">
              <span>Project name</span>
              <input className="library-name-input" value={name} onChange={(event) => setName(event.target.value)} autoFocus maxLength={120} />
            </label>
            <p className="v2-muted">
              Starts with a constrained 80 × 50 mm sketch, a 2 mm chamfer and four holes, then runs the first OpenCascade build. This can take a few seconds.
            </p>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
