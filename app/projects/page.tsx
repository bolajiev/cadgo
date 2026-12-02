"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { createProject, fetchProjectLibrary, forkProject, removeProject } from "@/lib/projects/client";
import { indexedDbStorage } from "@/lib/studio/document/storage";
import type { ProjectSummary } from "@/lib/projects/types";

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Unknown";
  const now = Date.now();
  const diff = now - date.getTime();
  const minutes = Math.round(diff / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString(undefined, { day: "2-digit", month: "short" });
}

function bytes(value: number): string {
  if (!value) return "—";
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function ProjectCard({
  project,
  index,
  onDelete,
  onFork,
  forking,
}: {
  project: ProjectSummary;
  index: number;
  onDelete: (project: ProjectSummary) => void;
  onFork: (project: ProjectSummary) => void;
  forking: boolean;
}) {
  return (
    <article className="library-card">
      <Link className="library-card-main" href={`/studio?project=${encodeURIComponent(project.id)}`}>
        <div className="library-card-art" aria-hidden="true">
          <span className="library-card-index mono">{String(index + 1).padStart(2, "0")}</span>
          <Icon name="cube" size={42} />
          <span className="library-card-art-line" />
          <span className="library-card-art-line library-card-art-line--short" />
        </div>
        <div className="library-card-body">
          <span className="eyebrow">VPS project</span>
          <h2>{project.name}</h2>
          <p>
            {project.parts} part{project.parts === 1 ? "" : "s"} · {project.instances} instance
            {project.instances === 1 ? "" : "s"} · {bytes(project.bytes)}
          </p>
          <div className="library-card-foot">
            <span className="mono">{when(project.updatedAt)}</span>
            <span className="library-card-open">
              Open <Icon name="arrow" size={11} />
            </span>
          </div>
        </div>
      </Link>
      <button
        className="library-card-fork"
        onClick={() => onFork(project)}
        disabled={forking}
        aria-label={`Fork ${project.name}`}
        title={`Fork ${project.name}`}
      >
        <Icon name={forking ? "refresh" : "copy"} size={12} />
      </button>
      <button
        className="library-card-delete"
        onClick={() => onDelete(project)}
        aria-label={`Delete ${project.name}`}
        title={`Delete ${project.name}`}
      >
        <Icon name="close" size={12} />
      </button>
    </article>
  );
}

export default function ProjectsPage() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [auth, setAuth] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<"recent" | "name" | "parts">("recent");
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("New assembly");
  const [busy, setBusy] = useState(false);
  const [forkingId, setForkingId] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const library = await fetchProjectLibrary();
      setProjects(library.projects);
      setEnabled(library.enabled);
      setAuth(library.auth);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not read the library.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = query
      ? projects.filter((project) => project.name.toLowerCase().includes(query))
      : projects;
    return [...filtered].sort((left, right) => {
      if (sort === "name") return left.name.localeCompare(right.name);
      if (sort === "parts") return right.parts - left.parts;
      return right.updatedAt.localeCompare(left.updatedAt);
    });
  }, [projects, search, sort]);

  const totalParts = projects.reduce((sum, project) => sum + project.parts, 0);
  const totalInstances = projects.reduce((sum, project) => sum + project.instances, 0);

  async function create(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const result = await createProject(trimmed);
      window.location.href = `/studio?project=${encodeURIComponent(result.projectId)}`;
    } catch (createError) {
      setError(createError instanceof Error ? createError.message : "Could not create the project.");
      setBusy(false);
    }
  }

  async function remove(project: ProjectSummary) {
    if (!window.confirm(`Delete "${project.name}" from the VPS? This cannot be undone.`)) return;
    try {
      await removeProject(project.id);
      await indexedDbStorage().remove(project.id).catch(() => undefined);
      if (window.localStorage.getItem("cadgo:v2:last-document") === project.id) {
        window.localStorage.removeItem("cadgo:v2:last-document");
      }
      setProjects((current) => current.filter((item) => item.id !== project.id));
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : "Could not delete the project.");
    }
  }

  async function fork(project: ProjectSummary) {
    if (forkingId) return;
    setForkingId(project.id);
    setError(null);
    try {
      const result = await forkProject(project.id);
      window.location.href = `/studio?project=${encodeURIComponent(result.projectId)}`;
    } catch (forkError) {
      setError(forkError instanceof Error ? forkError.message : "Could not fork the project.");
      setForkingId(null);
    }
  }

  async function lock() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = "/login";
  }

  return (
    <div className="library-shell">
      <header className="library-top">
        <Link className="library-brand" href="/projects" aria-label="Cadgo projects">
          <span className="brand-word">
            cad<span>go</span>
          </span>
          <span className="library-badge mono">CAD workspace</span>
        </Link>
        <div className="library-top-actions">
          <Link className="btn" href="/brep">
            <Icon name="cube" size={12} /> Real CAD
          </Link>
          <Link className="btn library-studio-link" href="/studio">
            <Icon name="cube" size={12} /> Studio
          </Link>
          <button className="btn btn-primary" onClick={() => setCreateOpen(true)} disabled={!enabled}>
            <Icon name="plus" size={12} /> New project
          </button>
          {auth ? (
            <button className="icon-btn tooltip" onClick={() => void lock()} data-tip="Lock studio" aria-label="Lock studio">
              <Icon name="eye-off" size={13} />
            </button>
          ) : null}
        </div>
      </header>

      <main className="library-main">
        <section className="library-hero">
          <div>
            <span className="eyebrow">Private VPS workspace</span>
            <h1>Your projects</h1>
            <p>
              Pick up a model where you left it, or start with a sentence. Every part stays parametric,
              editable and yours.
            </p>
          </div>
          <div className="library-stats">
            <div>
              <strong>{projects.length}</strong>
              <span className="mono">projects</span>
            </div>
            <div>
              <strong>{totalParts}</strong>
              <span className="mono">parts</span>
            </div>
            <div>
              <strong>{totalInstances}</strong>
              <span className="mono">instances</span>
            </div>
          </div>
        </section>

        <div className="library-toolbar">
          <label className="library-search">
            <Icon name="search" size={13} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
            />
          </label>
          <select
            className="library-sort mono"
            value={sort}
            onChange={(event) => setSort(event.target.value as typeof sort)}
            aria-label="Sort projects"
          >
            <option value="recent">Recent</option>
            <option value="name">Name</option>
            <option value="parts">Most parts</option>
          </select>
          <span className="library-count mono">
            {visible.length} of {projects.length}
          </span>
        </div>

        <Link className="library-brep-link" href="/brep">
          <span className="library-brep-link-icon"><Icon name="cube" size={20} /></span>
          <span>
            <span className="eyebrow">Real CAD · OpenCascade</span>
            <strong>STEP/B-Rep workbench</strong>
            <span className="mono">Exact solids, fillets, bores and named parameters — not OpenSCAD.</span>
          </span>
          <span className="library-card-open">Open <Icon name="arrow" size={11} /></span>
        </Link>

        {error ? <div className="library-error">{error}</div> : null}

        {!enabled ? (
          <section className="library-empty">
            <Icon name="warning" size={24} />
            <h2>The VPS library is not enabled on this deployment</h2>
            <p>Open the studio and continue with local browser storage, or start the private VPS server.</p>
            <Link className="btn btn-primary" href="/studio">
              Open studio
            </Link>
          </section>
        ) : loading ? (
          <div className="library-grid" aria-label="Loading projects">
            {[0, 1, 2].map((item) => (
              <div className="library-card library-card--skeleton" key={item}>
                <div className="library-card-art" />
                <div className="library-card-body">
                  <span className="library-skeleton-line" />
                  <span className="library-skeleton-line library-skeleton-line--short" />
                </div>
              </div>
            ))}
          </div>
        ) : visible.length ? (
          <section className="library-grid">
            {visible.map((project, index) => (
              <ProjectCard
                key={project.id}
                project={project}
                index={index}
                onDelete={(item) => void remove(item)}
                onFork={(item) => void fork(item)}
                forking={forkingId === project.id}
              />
            ))}
            <button className="library-card library-card--new" onClick={() => setCreateOpen(true)}>
              <span className="library-new-orb">
                <Icon name="plus" size={20} />
              </span>
              <strong>Start a new project</strong>
              <span>Describe a part, robot or scene in the studio.</span>
            </button>
          </section>
        ) : search ? (
          <section className="library-empty">
            <Icon name="search" size={24} />
            <h2>No project matches “{search}”</h2>
            <button className="btn" onClick={() => setSearch("")}>Clear search</button>
          </section>
        ) : (
          <section className="library-empty">
            <span className="library-empty-orb">
              <Icon name="spark" size={26} />
            </span>
            <h2>Build your first assembly</h2>
            <p>Start with a NEMA 17 mount, a 2-link robot arm, or just describe what you need.</p>
            <button className="btn btn-primary" onClick={() => setCreateOpen(true)}>
              <Icon name="plus" size={12} /> Create a project
            </button>
          </section>
        )}
      </main>

      <footer className="library-foot mono">
        <span>Stored on this VPS · editable source · local OpenSCAD</span>
        <span>{loading ? "Reading library…" : `${projects.length} project${projects.length === 1 ? "" : "s"}`}</span>
      </footer>

      {createOpen ? (
        <Modal
          title="New project"
          eyebrow="CAD workspace"
          onClose={() => setCreateOpen(false)}
          actions={(
            <>
              <button className="btn" onClick={() => setCreateOpen(false)}>Cancel</button>
              <button className="btn btn-primary" type="submit" form="new-project-form" disabled={busy || !name.trim()}>
                {busy ? "Creating…" : "Create project"}
              </button>
            </>
          )}
        >
          <form id="new-project-form" className="library-create" onSubmit={create}>
            <label className="v2-field">
              <span>Project name</span>
              <input
                className="library-name-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoFocus
                maxLength={120}
                placeholder="e.g. Gripper v2"
              />
            </label>
            <p className="v2-muted">You can rename it later from the studio title.</p>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
