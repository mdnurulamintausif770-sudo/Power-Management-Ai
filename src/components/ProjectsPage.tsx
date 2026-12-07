import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Building2,
  Database,
  Edit3,
  FlaskConical,
  FolderKanban,
  FolderOpen,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { apiDelete, apiPatch, apiPost } from '../lib/api';
import type { BuildingType, NavSection, Project } from '../types';
import { ConfirmDialog } from './FeedbackUI';

interface ProjectsPageProps {
  projects: Project[];
  activeProjectId: number | null;
  onSelectProject: (projectId: number) => void;
  onProjectsChanged: (selectProjectId?: number, selectBuildingId?: number) => Promise<void>;
  onNavigate: (nav: NavSection) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, message?: string) => void;
}

const BUILDING_TYPES: { id: BuildingType; label: string }[] = [
  { id: 'office', label: 'Office' },
  { id: 'school', label: 'School' },
  { id: 'university', label: 'University' },
  { id: 'home', label: 'Home' },
  { id: 'library', label: 'Library' },
  { id: 'other', label: 'Other Building' },
];

export const ProjectsPage: React.FC<ProjectsPageProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onProjectsChanged,
  onNavigate,
  onNotify,
}) => {
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'archived'>('all');
  const [query, setQuery] = useState('');

  // Create project modal
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<BuildingType>('office');
  const [newDesc, setNewDesc] = useState('');
  const [createStarter, setCreateStarter] = useState(true);
  const [creating, setCreating] = useState(false);

  // Rename/Edit modal
  const [editingProject, setEditingProject] = useState<Project | null>(null);
  const [editName, setEditName] = useState('');
  const [editType, setEditType] = useState<BuildingType>('office');
  const [editDesc, setEditDesc] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects.filter((p) => {
      if (filterStatus !== 'all' && p.status !== filterStatus) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.description.toLowerCase().includes(q) && !p.building_type.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [projects, filterStatus, query]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) return;
    setCreating(true);
    try {
      const res = await apiPost<{ project: Project; building: { id: number } | null }>('/api/projects', {
        name: newName.trim(),
        building_type: newType,
        description: newDesc.trim(),
        createStarterBuilding: createStarter,
      });
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      await onProjectsChanged(res.project.id, res.building?.id);
      onNotify('success', 'Project Created', `"${res.project.name}" is ready in your workspace.`);
    } catch (err) {
      onNotify('error', 'Failed to Create Project', err instanceof Error ? err.message : undefined);
    } finally {
      setCreating(false);
    }
  };

  const openEditModal = (project: Project) => {
    setEditingProject(project);
    setEditName(project.name);
    setEditType(project.building_type);
    setEditDesc(project.description);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProject || editName.trim().length < 2) return;
    setSavingEdit(true);
    try {
      const res = await apiPatch<{ project: Project }>(`/api/projects/${editingProject.id}`, {
        name: editName.trim(),
        building_type: editType,
        description: editDesc.trim(),
      });
      setEditingProject(null);
      await onProjectsChanged(res.project.id);
      onNotify('success', 'Project Updated', `Saved changes to "${res.project.name}".`);
    } catch (err) {
      onNotify('error', 'Update Failed', err instanceof Error ? err.message : undefined);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleArchive = async (project: Project) => {
    const nextStatus = project.status === 'active' ? 'archived' : 'active';
    try {
      await apiPatch<{ project: Project }>(`/api/projects/${project.id}`, { status: nextStatus });
      await onProjectsChanged();
      onNotify(
        'info',
        nextStatus === 'archived' ? 'Project Archived' : 'Project Restored',
        `"${project.name}" moved to ${nextStatus} list.`
      );
    } catch (err) {
      onNotify('error', 'Action Failed', err instanceof Error ? err.message : undefined);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingProject) return;
    setDeletingBusy(true);
    try {
      const name = deletingProject.name;
      await apiDelete(`/api/projects/${deletingProject.id}`);
      setDeletingProject(null);
      await onProjectsChanged();
      onNotify('info', 'Project Deleted', `Removed "${name}" and its scoped telemetry.`);
    } catch (err) {
      onNotify('error', 'Delete Failed', err instanceof Error ? err.message : undefined);
    } finally {
      setDeletingBusy(false);
    }
  };

  const activeCount = projects.filter((p) => p.status === 'active').length;
  const archivedCount = projects.filter((p) => p.status === 'archived').length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#1C3049]">
        <div>
          <h1 className="text-xl font-semibold text-[#F2F6FF] inline-flex items-center gap-2">
            <FolderKanban className="w-5 h-5 text-[#35D8FF]" />
            Research Workspaces & Projects
          </h1>
          <p className="text-xs text-[#9BB0CE] mt-1">
            Organize multi-building energy studies, isolate telemetry datasets, and switch active AERO digital twin workspaces.
          </p>
        </div>

        <button
          onClick={() => setShowCreate(true)}
          className="px-4 py-2 rounded-lg bg-[#35D8FF] hover:bg-[#5ce0ff] text-[#07111F] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          New Project
        </button>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#101C2E] border border-[#1C3049] text-xs">
          {(
            [
              { id: 'all', label: `All (${projects.length})` },
              { id: 'active', label: `Active (${activeCount})` },
              { id: 'archived', label: `Archived (${archivedCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterStatus(tab.id)}
              className={`px-3 py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
                filterStatus === tab.id
                  ? 'bg-[#35D8FF]/18 text-[#35D8FF] border border-[#35D8FF]/40'
                  : 'text-[#9BB0CE] hover:text-[#F2F6FF] border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-[#647A9B] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter projects by name or type..."
            className="w-full pl-9 pr-3 py-2 bg-[#101C2E] border border-[#1C3049] rounded-lg text-xs text-[#F2F6FF] placeholder:text-[#647A9B] focus:outline-none focus:border-[#35D8FF]"
          />
        </div>
      </div>

      {/* Project Cards Grid */}
      {filteredProjects.length === 0 ? (
        <div className="p-10 rounded-xl bg-[#101C2E] border border-[#1C3049] text-center space-y-3">
          <FolderOpen className="w-8 h-8 text-[#35D8FF] mx-auto" />
          <div className="text-sm font-semibold text-[#F2F6FF]">No matching projects found</div>
          <p className="text-xs text-[#9BB0CE] max-w-md mx-auto">
            Create a new EnergyMind AI project to initialize a building profile, simulated baseline, and multi-agent analytics workspace.
          </p>
          <button
            onClick={() => setShowCreate(true)}
            className="px-4 py-2 rounded-lg bg-[#35D8FF] text-[#07111F] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Create First Project
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredProjects.map((project) => {
            const isActive = project.id === activeProjectId;
            return (
              <div
                key={project.id}
                className={`p-5 rounded-xl bg-[#101C2E] border flex flex-col justify-between gap-4 transition-colors ${
                  isActive
                    ? 'border-[#35D8FF]/60 shadow-[0_0_24px_rgba(53,216,255,0.08)]'
                    : 'border-[#1C3049] hover:border-[#2a4569]'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h2 className="text-base font-semibold text-[#F2F6FF] truncate">{project.name}</h2>
                        {isActive && (
                          <span className="px-2 py-0.5 rounded bg-[#35D8FF]/15 border border-[#35D8FF]/40 text-[10px] font-mono text-[#35D8FF] shrink-0">
                            Active
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-[#9BB0CE]">
                        <span className="capitalize text-[#438CFF]">{project.building_type}</span>
                        <span aria-hidden="true">·</span>
                        <span className={project.status === 'archived' ? 'text-[#F6BE57]' : 'text-[#35D6A0]'}>
                          {project.status}
                        </span>
                      </div>
                    </div>
                  </div>

                  <p className="text-xs text-[#9BB0CE] leading-relaxed line-clamp-2 min-h-[2.25rem]">
                    {project.description || 'Adaptive energy monitoring, digital twin visualization, and AERO optimization workspace.'}
                  </p>

                  <div className="grid grid-cols-3 gap-2 pt-1 text-[11px] font-mono">
                    <div className="p-2 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                      <div className="text-[#647A9B] flex items-center gap-1">
                        <Building2 className="w-3 h-3 text-[#35D8FF]" />
                        Bldgs
                      </div>
                      <div className="text-sm font-semibold text-[#F2F6FF] mt-0.5 tabular-nums">
                        {project.building_count ?? 0}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                      <div className="text-[#647A9B] flex items-center gap-1">
                        <Database className="w-3 h-3 text-[#438CFF]" />
                        Datasets
                      </div>
                      <div className="text-sm font-semibold text-[#F2F6FF] mt-0.5 tabular-nums">
                        {project.dataset_count ?? 0}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#0B1628] border border-[#1C3049]">
                      <div className="text-[#647A9B] flex items-center gap-1">
                        <FlaskConical className="w-3 h-3 text-[#A56CFF]" />
                        Exps
                      </div>
                      <div className="text-sm font-semibold text-[#F2F6FF] mt-0.5 tabular-nums">
                        {project.experiment_count ?? 0}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#1C3049] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => {
                        onSelectProject(project.id);
                        onNavigate('dashboard');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#35D8FF] hover:bg-[#5ce0ff] text-[#07111F] font-semibold cursor-pointer"
                    >
                      Open Workspace
                    </button>
                    <button
                      onClick={() => {
                        onSelectProject(project.id);
                        onNavigate('twin');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-[#132238] border border-[#1C3049] hover:border-[#35D8FF]/50 text-[#F2F6FF] cursor-pointer"
                    >
                      3D Twin
                    </button>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => openEditModal(project)}
                      title="Rename & edit project"
                      aria-label={`Edit ${project.name}`}
                      className="p-1.5 rounded-lg bg-[#0B1628] border border-[#1C3049] text-[#9BB0CE] hover:text-[#35D8FF] hover:border-[#35D8FF]/40 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => void handleToggleArchive(project)}
                      title={project.status === 'active' ? 'Archive project' : 'Restore project'}
                      aria-label={project.status === 'active' ? `Archive ${project.name}` : `Restore ${project.name}`}
                      className="p-1.5 rounded-lg bg-[#0B1628] border border-[#1C3049] text-[#9BB0CE] hover:text-[#F6BE57] hover:border-[#F6BE57]/40 cursor-pointer"
                    >
                      {project.status === 'active' ? (
                        <Archive className="w-3.5 h-3.5" />
                      ) : (
                        <ArchiveRestore className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => setDeletingProject(project)}
                      title="Delete project"
                      aria-label={`Delete ${project.name}`}
                      className="p-1.5 rounded-lg bg-[#0B1628] border border-[#1C3049] text-[#9BB0CE] hover:text-[#FF6A75] hover:border-[#FF6A75]/40 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create Project Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-md rounded-xl bg-[#101C2E] border border-[#1C3049] p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F2F6FF]">Create Research Project</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Project Name *</label>
              <input
                type="text"
                required
                minLength={2}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g., North Campus Microgrid Study"
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF] focus:outline-none focus:border-[#35D8FF]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Primary Building Archetype</label>
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as BuildingType)}
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF] focus:outline-none focus:border-[#35D8FF]"
              >
                {BUILDING_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Research Objective / Notes</label>
              <textarea
                rows={3}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Describe optimization goals, baseline hypotheses, or tariff constraints..."
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF] focus:outline-none focus:border-[#35D8FF]"
              />
            </div>

            <label className="flex items-center gap-2 text-[#9BB0CE] cursor-pointer">
              <input
                type="checkbox"
                checked={createStarter}
                onChange={(e) => setCreateStarter(e.target.checked)}
                className="accent-[#35D8FF]"
              />
              Initialize starter building profile with simulated 10-day baseline telemetry
            </label>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-3.5 py-2 rounded-lg bg-[#132238] border border-[#1C3049] text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 rounded-lg bg-[#35D8FF] text-[#07111F] font-semibold hover:bg-[#5ce0ff] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {creating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {creating ? 'Provisioning...' : 'Create Project'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Project Modal */}
      {editingProject && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-md rounded-xl bg-[#101C2E] border border-[#1C3049] p-5 space-y-4 text-xs shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#F2F6FF]">Rename & Edit Project</h2>
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Project Name *</label>
              <input
                type="text"
                required
                minLength={2}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF] focus:outline-none focus:border-[#35D8FF]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Building Archetype</label>
              <select
                value={editType}
                onChange={(e) => setEditType(e.target.value as BuildingType)}
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF] focus:outline-none focus:border-[#35D8FF]"
              >
                {BUILDING_TYPES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[#9BB0CE]">Description</label>
              <textarea
                rows={3}
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2 bg-[#07111F] border border-[#1C3049] rounded-lg text-[#F2F6FF] focus:outline-none focus:border-[#35D8FF]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingProject(null)}
                className="px-3.5 py-2 rounded-lg bg-[#132238] border border-[#1C3049] text-[#9BB0CE] hover:text-[#F2F6FF] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 rounded-lg bg-[#35D8FF] text-[#07111F] font-semibold hover:bg-[#5ce0ff] disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {savingEdit && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Project Confirmation */}
      <ConfirmDialog
        open={Boolean(deletingProject)}
        title="Delete Project Permanently?"
        description={
          deletingProject
            ? `Deleting "${deletingProject.name}" will permanently remove all buildings, datasets, AERO model versions, and experiments inside it. This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete Project"
        destructive
        busy={deletingBusy}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeletingProject(null)}
      />
    </div>
  );
};
