import { useState } from 'react';
import { ArrowLeft, ClipboardList } from 'lucide-react';
import { api } from '../lib/api';
import WorkEntryDetailModal from './WorkEntryDetailModal';
import EditWorkEntryModal from './EditWorkEntryModal';
import DeleteConfirmationModal from './DeleteConfirmationModal';
import ProgressUpdateModal from './ProgressUpdateModal';
import ProblemReportModal from './ProblemReportModal';
import { WorkRowData } from './WorkListPanel';

/**
 * Right-hand details workspace shared by the member and admin Work Overview pages:
 * the inline work-item details plus the edit / delete / progress / problem popups it opens.
 */
export default function WorkDetailPane({
  work,
  onChanged,
  onDeleted,
  onBack,
  headerActions,
  emptyText = 'Select a work item to see its details.',
}: {
  work: WorkRowData | null;
  onChanged: () => void;
  onDeleted: () => void;
  onBack?: () => void;
  headerActions?: React.ReactNode;
  emptyText?: string;
}) {
  const [modal, setModal] = useState<'edit' | 'delete' | 'progress' | 'problem' | null>(null);
  const [deleting, setDeleting] = useState(false);
  // Bumped after any change so the inline details refetch.
  const [version, setVersion] = useState(0);
  const changed = () => {
    setVersion((v) => v + 1);
    onChanged();
  };

  if (!work) {
    return (
      <div className="h-full min-h-[300px] flex flex-col items-center justify-center gap-2 bg-white dark:bg-slate-900 border border-dashed border-gray-300 dark:border-slate-700 rounded-xl text-sm text-gray-500 dark:text-slate-400">
        <ClipboardList className="h-8 w-8 text-gray-300 dark:text-slate-600" />
        {emptyText}
      </div>
    );
  }

  const handleDelete = async () => {
    setDeleting(true);
    const { error } = await api.delete(`/api/work/${work.id}`);
    setDeleting(false);
    if (error) {
      alert('Failed to delete work entry. Please try again.');
      return;
    }
    setModal(null);
    onDeleted();
  };

  return (
    <div className="h-full min-h-0 flex flex-col gap-2">
      {onBack && (
        <button type="button" onClick={onBack} className="lg:hidden self-start inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400">
          <ArrowLeft className="h-4 w-4" /> Back to list
        </button>
      )}
      <div className="flex-1 min-h-0 h-[75vh] lg:h-auto">
        <WorkEntryDetailModal
          key={`${work.id}:${version}`}
          inline
          isOpen
          onClose={() => {}}
          workId={work.id}
          headerActions={headerActions}
          onEdit={() => setModal('edit')}
          onDelete={() => setModal('delete')}
          onUpdateProgress={() => setModal('progress')}
          onReportProblem={() => setModal('problem')}
          onRefresh={onChanged}
        />
      </div>

      <EditWorkEntryModal
        isOpen={modal === 'edit'}
        onClose={() => setModal(null)}
        workId={work.id}
        onSuccess={() => {
          setModal(null);
          changed();
        }}
      />
      <DeleteConfirmationModal
        isOpen={modal === 'delete'}
        onClose={() => setModal(null)}
        onConfirm={handleDelete}
        title="Delete Work Entry"
        message={`Are you sure you want to delete "${work.work_title}"? This will permanently remove the work entry and all associated milestones, progress updates, and problems.`}
        loading={deleting}
      />
      <ProgressUpdateModal
        isOpen={modal === 'progress'}
        onClose={() => setModal(null)}
        workId={work.id}
        workTitle={work.work_title}
        currentProgress={Number(work.completion_percentage) || 0}
        onSuccess={changed}
      />
      <ProblemReportModal
        isOpen={modal === 'problem'}
        onClose={() => setModal(null)}
        workId={work.id}
        workTitle={work.work_title}
        onSuccess={changed}
      />
    </div>
  );
}
