"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { useStudioV2 } from "@/lib/studio/v2/store";
import {
  fetchProjectSnapshots,
  restoreProjectSnapshot,
  syncLabel,
} from "@/lib/projects/client";
import type { ProjectSnapshotSummary, ProjectSummary } from "@/lib/projects/types";

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "unknown";
  return date.toLocaleString(undefined, {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function size(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function ProjectRow({
  project,
  current,
  onOpen,
  onHistory,
  onRemove,
}: {
  project: ProjectSummary;
  current: boolean;
  onOpen: () => void;
  onHistory: () => void;
  onRemove: () => void;
}) {
  return (
    <div className={`v2-project-row ${current ? "is-current" : ""}`}>
      <button className="v2-project-open" onClick={onOpen} title={current ? `Reload ${project.name} from the VPS` : `Open ${project.name}`}>
        <span className="v2-project-name">
          {project.name}
          {current ? <span className="v2-project-current mono">reload</span> : null}
        </span>
        <span className="v2-project-meta mono">
          {project.parts} part{project.parts === 1 ? "" : "s"} · {project.instances} instance
          {project.instances === 1 ? "" : "s"} · {when(project.updatedAt)} · {size(project.bytes)}
        </span>
      </button>
      <div className="v2-project-actions">
        <button
          className="icon-btn v2-project-history"
          onClick={onHistory}
          aria-label={`Snapshots for ${project.name}`}
          title={`Snapshots for ${project.name}`}
        >
          <Icon name="layers" size={11} />
        </button>
        {current ? null : (
          <button
            className="icon-btn v2-project-delete"
            onClick={onRemove}
            aria-label={`Delete ${project.name}`}
            title={`Delete ${project.name}`}
          >
            <Icon name="close" size={11} />
          </button>
        )}
      </div>
    </div>
  );
}

export function ProjectsDialog() {
  const open = useStudioV2((state) => state.projectListOpen);
  const projects = useStudioV2((state) => state.projects);
  const currentId = useStudioV2((state) => state.document.id);
  const loading = useStudioV2((state) => state.projectsLoading);
  const error = useStudioV2((state) => state.projectsError);
  const auth = useStudioV2((state) => state.projectsAuth);
  const sync = useStudioV2((state) => state.syncState);
  const setOpen = useStudioV2((state) => state.setProjectListOpen);
  const openProject = useStudioV2((state) => state.openProject);
  const newProject = useStudioV2((state) => state.newProject);
  const removeProject = useStudioV2((state) => state.removeProject);
  const refresh = useStudioV2((state) => state.refreshProjects);
  const [historyProject, setHistoryProject] = useState<ProjectSummary | null>(null);
  const [snapshots, setSnapshots] = useState<ProjectSnapshotSummary[]>([]);
  const [snapshotLoading, setSnapshotLoading] = useState(false);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  if (!open) return null;

  async function showHistory(project: ProjectSummary) {
    setHistoryProject(project);
    setSnapshotLoading(true);
    setSnapshotError(null);
    try {
      setSnapshots(await fetchProjectSnapshots(project.id));
    } catch (historyError) {
      setSnapshotError(historyError instanceof Error ? historyError.message : "Could not read snapshots.");
    } finally {
      setSnapshotLoading(false);
    }
  }

  async function restore(snapshot: ProjectSnapshotSummary) {
    if (!historyProject || restoringId) return;
    if (!window.confirm(`Restore revision ${snapshot.revision} from ${when(snapshot.at)}? The current state is saved as a snapshot first.`)) return;
    setRestoringId(snapshot.id);
    setSnapshotError(null);
    try {
      const result = await restoreProjectSnapshot(historyProject.id, snapshot.id);
      setSnapshots(result.snapshots);
      if (historyProject.id === currentId) {
        await openProject(currentId);
        useStudioV2.getState().setNotice(`Restored revision ${result.restoredFrom.revision}.`);
      } else {
        await refresh();
        useStudioV2.getState().setNotice(`Restored revision ${result.restoredFrom.revision} in ${historyProject.name}.`);
      }
    } catch (restoreError) {
      setSnapshotError(restoreError instanceof Error ? restoreError.message : "Could not restore that snapshot.");
    } finally {
      setRestoringId(null);
    }
  }

  async function lock() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = "/login";
  }

  function confirmRemove(project: ProjectSummary) {
    if (!window.confirm(`Delete "${project.name}" from the VPS? This cannot be undone.`)) return;
    void removeProject(project.id);
  }

  return (
    <Modal
      title="Projects"
      eyebrow="VPS library"
      className="modal-wide"
      onClose={() => setOpen(false)}
      actions={(
        <>
          {auth ? (
            <button className="btn v2-projects-lock" onClick={() => void lock()}>
              <Icon name="eye-off" size={11} /> Lock
            </button>
          ) : null}
          <button className="btn" onClick={() => void refresh()} disabled={loading}>
            <Icon name="refresh" size={11} /> Refresh
          </button>
          <button className="btn btn-primary" onClick={() => void newProject()}>
            <Icon name="plus" size={11} /> New project
          </button>
        </>
      )}
    >
      <div className="v2-projects">
        <div className="v2-projects-status">
          <span className={`status-dot ${sync.status === "saving" ? "busy" : ""}`} />
          <span>{syncLabel(sync)}</span>
          <span className="mono">{projects.length} saved on this VPS</span>
        </div>
        {error ? <p className="v2-audit-warn">{error}</p> : null}
        {loading && !projects.length ? (
          <p className="v2-muted">Reading the VPS project library…</p>
        ) : null}
        {!loading && !projects.length ? (
          <div className="v2-projects-empty">
            <Icon name="folder" size={18} />
            <p>No projects yet. Start a part and it saves to this VPS automatically.</p>
          </div>
        ) : null}
        <div className="v2-project-list">
          {projects.map((project) => (
            <ProjectRow
              key={project.id}
              project={project}
              current={project.id === currentId}
              onOpen={() => void openProject(project.id)}
              onHistory={() => void showHistory(project)}
              onRemove={() => confirmRemove(project)}
            />
          ))}
        </div>
        {historyProject ? (
          <section className="v2-snapshots">
            <div className="v2-snapshots-head">
              <span className="mono">Snapshots · {historyProject.name}</span>
              <button className="icon-btn" onClick={() => setHistoryProject(null)} aria-label="Close snapshots">
                <Icon name="close" size={10} />
              </button>
            </div>
            {snapshotError ? <p className="v2-audit-warn">{snapshotError}</p> : null}
            {snapshotLoading ? <p className="v2-muted">Reading saved revisions…</p> : null}
            {!snapshotLoading && !snapshots.length ? (
              <p className="v2-muted">No full snapshots yet. Save a revision, then edit again.</p>
            ) : null}
            <div className="v2-snapshot-list">
              {snapshots.map((snapshot) => (
                <div className="v2-snapshot-row" key={snapshot.id}>
                  <span className="v2-snapshot-rev mono">r{snapshot.revision}</span>
                  <span className="v2-snapshot-name">{snapshot.name}</span>
                  <span className="v2-snapshot-meta mono">
                    {snapshot.parts} parts · {snapshot.instances} instances · {when(snapshot.at)}
                  </span>
                  <button
                    className="btn v2-small"
                    onClick={() => void restore(snapshot)}
                    disabled={Boolean(restoringId)}
                  >
                    {restoringId === snapshot.id ? "Restoring…" : "Restore"}
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}
        <p className="v2-projects-note">
          Documents live in <code>.data/projects</code> on this server. Full snapshots keep the last
          20 revisions; the browser keeps a local cache so a dropped connection does not lose the
          current edit.
        </p>
      </div>
    </Modal>
  );
}
