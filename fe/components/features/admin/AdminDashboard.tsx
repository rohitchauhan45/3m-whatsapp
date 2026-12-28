'use client';

import { useEffect, useRef, useState, Fragment } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  ChevronDown,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  Search,
  Send as SendIcon,
  Users,
  UserCheck,
  UserX,
  CalendarCheck,
  Activity,
  UserPlus,
} from 'lucide-react';
import AddUserTaskModal from '@/components/features/admin/AddUserTaskModal';
import Modal, { ModalDetailGrid, ModalDetailRow } from '@/components/ui/Modal';
import Dropdown from '@/components/ui/Dropdown';
import { AdminTableSkeleton } from '@/components/ui/skeletons';
import {
  createTasksFromPreview,
  enrichPreviewRowsForCreate,
  formatUploadErrorMessage,
  type TaskPreviewRow,
} from '@/lib/services/taskService';
import { validatePreviewRows } from '@/lib/utils/taskImportValidation';
import { invalidateAdminTasks, invalidateDashboardQueries, queryKeys } from '@/lib/query-keys';
import {
  getTimeRangeOptions,
  TIME_RANGE_OPTIONS,
  searchDashboardUsers,
  type DashboardUserOption,
  type TimeRange,
  type TaskStatusFilter,
  type UserStatusFilter,
  type TaskTableUserGroup,
  type TaskTableUserTask,
  type DashboardDailyTask,
  resendFailedAssign,
  fetchTaskCards,
  fetchTaskTable,
  fetchUserCards,
  fetchUserTable,
  downloadTaskReport,
  type ReportFileFormat,
  formatShortDisplayDate,
  showsDateColumn,
  type PaginationMeta,
} from '@/lib/services/dashboardService';
import { formatDayMonthYearFromIso, formatCompletedAtTime } from '@/lib/utils/taskTabDate';
import { inputValueToTaskDate } from '@/lib/utils/taskImportValidation';
import { editTask } from '@/lib/services/taskService';
import { cachedQueryOptions } from '@/lib/query-config';
import { useToast } from '@/lib/providers/toast-provider';
import {
  formatDeliveryStatusLabel,
  getDeliveryStatusClassName,
  getOnTrackStatusClassName,
  getTaskStatusClassName,
  getUserStatusClassName,
} from '@/lib/utils/status-styles';
import { ui } from '@/lib/utils/ui-classes';
import { getApiErrorMessage } from '@/lib/api/client';

const TRUNCATE_LENGTH_DEFAULT = 40;
const TRUNCATE_LENGTH_LARGE = 100;

function useTruncateLength() {
  const [length, setLength] = useState(TRUNCATE_LENGTH_DEFAULT);

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1280px)');
    const update = () => setLength(mq.matches ? TRUNCATE_LENGTH_LARGE : TRUNCATE_LENGTH_DEFAULT);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  return length;
}

type TaskDetailModalData = {
  taskName: string;
  userName: string;
  userNumber: string;
  description?: string | null;
  date?: string;
  rawStartTime?: string;
  rawEndTime?: string;
  startAt?: string;
  endAt?: string;
  status?: string | null;
  deliveryStatus?: string | null;
  sendAt?: string | null;
  howmuchComplete?: string | null;
  extratTme?: number | null;
  actualTime?: string | null;
  totalTime?: string | null;
  remarkReason?: string | null;
  reason: string;
};

function formatTaskStatusLabel(status: string | null | undefined): string {
  if (!status) return '—';
  if (status === 'notSend') return 'not send';
  if (status === 'pending') return 'pending';
  if (status === 'onTrack') return 'in progress';
  if (status === 'inProgress') return 'in progress';
  if (status === 'delayed') return 'delayed';
  return status;
}

function getTaskDisplayStatus(task: {
  status: string;
  finaldecision?: string | null;
}): string {
  return task.finaldecision ?? task.status;
}

function formatModalDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

function buildAllTaskDetailModal(
  group: TaskTableUserGroup,
  task: TaskTableUserTask,
): TaskDetailModalData {
  return {
    taskName: task.name,
    userName: group.name,
    userNumber: group.number,
    description: task.description,
    date: task.date,
    rawStartTime: task.rawStartTime,
    rawEndTime: task.rawEndTime,
    startAt: task.startAt,
    endAt: task.endAt,
    status: getTaskDisplayStatus(task),
    deliveryStatus: task.deliveryStatus,
    sendAt: task.sendAt,
    howmuchComplete: task.howmuchComplete,
    extratTme: task.extratTme,
    actualTime: task.actualTime,
    totalTime: task.totalTime,
    remarkReason: task.remarkReason,
    reason: task.remarkReason || '—',
  };
}

function truncateText(text: string, maxLength: number) {
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength)}....`;
}

function TruncatedText({
  text,
  maxLength,
}: {
  text: string | null | undefined;
  maxLength: number;
}) {
  const value = text?.trim() || '—';
  if (value === '—') return <span className="text-gray-400">—</span>;

  const isLong = value.length > maxLength;
  return <span className="block truncate">{isLong ? truncateText(value, maxLength) : value}</span>;
}

function shouldShowRowEye(data: TaskDetailModalData, maxLength: number) {
  return [data.taskName, data.userName, data.userNumber, data.reason].some(
    (v) => v !== '—' && v.length > maxLength,
  );
}

function isTaskEditable(startAt: string): boolean {
  const start = new Date(startAt);
  return !Number.isNaN(start.getTime()) && start.getTime() > Date.now();
}

type TaskAddForm = {
  userName: string;
  userNumber: string;
  dateLabel: string;
  date: string;
  managerName: string;
  managerMobile: string;
  name: string;
  start: string;
  end: string;
};

type TaskEditForm = {
  taskId: string;
  userName: string;
  dateLabel: string;
  name: string;
  start: string;
  end: string;
};

function buildFilterTaskDetailModal(
  group: TaskTableUserGroup,
  task: TaskTableUserTask,
): TaskDetailModalData {
  return {
    taskName: task.name,
    userName: group.name,
    userNumber: group.number,
    reason: task.remarkReason || '—',
  };
}

function formatUserStatusLabel(status: string | null, deliveryStatus?: string | null): string {
  const displayStatus = status || 'remaining';
  if (displayStatus === 'remaining' && deliveryStatus !== undefined) {
    return 'remaining';
  }
  return displayStatus;
}

function StatCard({
  title,
  value,
  icon: Icon,
  iconColor,
  onClick,
}: {
  title: string;
  value: number;
  icon: React.ElementType;
  iconColor: string;
  onClick?: () => void;
}) {
  const className =
    'bg-white border border-gray-200 rounded-xl p-3 flex items-center gap-3 max-md:gap-2 shadow-sm min-w-0';

  const content = (
    <>
      <Icon size={38} className={`shrink-0 max-md:size-6 ${iconColor}`} strokeWidth={2} />
      <div className="min-w-0">
        <p className="text-[15px] max-md:text-xs text-gray-500 font-medium truncate">{title}</p>
        <p className="text-[26px] max-md:text-xl font-semibold text-gray-700 tabular-nums leading-tight">{value}</p>
      </div>
    </>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`${className} w-full text-left`}>
        {content}
      </button>
    );
  }

  return <div className={className}>{content}</div>;
}

function TableFilters({
  searchValue,
  onSearchChange,
  searchPlaceholder,
  timeRange,
  timeRangeOptions,
  onTimeRangeChange,
  leftSlot,
  rightSlot,
}: {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  timeRange: TimeRange;
  timeRangeOptions: { value: TimeRange; label: string }[];
  onTimeRangeChange: (value: TimeRange) => void;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-4">
      <div className="max-md:w-full max-md:overflow-x-auto touch-scroll">{leftSlot}</div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-end gap-3 max-md:w-full">
        {rightSlot}
        <div className="relative w-full md:w-64">
          <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={searchPlaceholder}
            className="w-full pl-9 pr-3 py-2.5 text-sm border border-gray-200 rounded-full focus:outline-none focus:ring-2 focus:ring-brand-primary/20 bg-white max-md:min-h-11"
          />
        </div>
        <Dropdown
          value={timeRange}
          onChange={(v) => onTimeRangeChange(v as TimeRange)}
          options={timeRangeOptions}
          align="right"
        />
      </div>
    </div>
  );
}

/** Re-send failed assignTask message — only while the user's 24h window is open. */
function ResendAssignButton({
  row,
  sendingId,
  onResend,
}: {
  row: DashboardDailyTask;
  sendingId: string | null;
  onResend: (row: DashboardDailyTask) => void;
}) {
  const retry = row.assignRetry;
  if (!retry) return null;

  if (!retry.windowOpen) {
    return (
      <span
        className={ui.badgeWindowClosed}
        title="User's WhatsApp window is closed — re-send available after the user messages"
      >
        <Clock size={12} />
        Closed
      </span>
    );
  }

  const isSending = sendingId === row.id;
  return (
    <button
      type="button"
      onClick={() => onResend(row)}
      disabled={sendingId !== null}
      title={retry.errorTitle ? `Last error: ${retry.errorTitle}` : 'Re-send assign task message'}
      className={ui.btnResend}
    >
      {isSending ? <Loader2 size={12} className="animate-spin" /> : <SendIcon size={12} />}
      {isSending ? 'Sending' : 'Send'}
    </button>
  );
}

function formatExtraTime(mins: number | null | undefined): string {
  if (mins == null || mins <= 0) return '—';
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

const TASK_STATUS_FILTER_OPTIONS: { value: TaskStatusFilter; label: string }[] = [
  { value: 'remark', label: 'Remark' },
  { value: 'delayed', label: 'Delayed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'pending', label: 'Pending' },
  { value: 'inprogress', label: 'In Progress' },
  { value: 'completed', label: 'Complete' },
  { value: 'all', label: 'All' },
];

const OVERVIEW_TASK_STATUS_FILTER_OPTIONS: { value: TaskStatusFilter; label: string }[] = [
  { value: 'notsend', label: 'No Action' },
  { value: 'remark', label: 'Remark' },
  { value: 'delayed', label: 'Delayed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'pending', label: 'Pending' },
  { value: 'completed', label: 'Complete' },
  { value: 'all', label: 'All' },
];

const USER_STATUS_FILTER_OPTIONS: { value: UserStatusFilter; label: string }[] = [
  { value: 'decline', label: 'Cancelled' },
  { value: 'remaining', label: 'Remaining' },
  { value: 'accept', label: 'Accept' },
  { value: 'all', label: 'All' },
];

function TaskStatusFilterBar({
  value,
  onChange,
}: {
  value: TaskStatusFilter;
  onChange: (value: TaskStatusFilter) => void;
}) {
  return (
    <div className={ui.tabBar}>
      {TASK_STATUS_FILTER_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={active ? ui.tabActive : ui.tabInactive}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function UserStatusFilterBar({
  value,
  onChange,
}: {
  value: UserStatusFilter;
  onChange: (value: UserStatusFilter) => void;
}) {
  return (
    <div className={ui.tabBar}>
      {USER_STATUS_FILTER_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={active ? ui.tabActive : ui.tabInactive}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

const TABLE_MIN_HEIGHT = 'min-h-[420px]';
const EMPTY_ROW_HEIGHT = 'h-[380px] max-md:h-48';

function DataTableShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className={`hidden md:block overflow-x-auto touch-scroll border border-gray-200 rounded-xl bg-white ${TABLE_MIN_HEIGHT}`}
    >
      {children}
    </div>
  );
}

function MobileMetaRow({
  label,
  value,
}: Readonly<{
  label: string;
  value: string;
}>) {
  const display = value.trim();
  if (!display || display === '—') return null;

  return (
    <div className="flex items-start justify-between gap-3 text-sm">
      <span className="shrink-0 text-gray-500">{label}</span>
      <span className="min-w-0 text-right font-medium text-gray-800 break-words">{display}</span>
    </div>
  );
}

function TaskTableMobileList({
  groups,
  isAllFilter,
  isPendingFilter,
  isDelayedFilter,
  isCancelledFilter,
  showTaskStatusCol,
  showTaskDateColInTable,
  showExtraTimeCol,
  showHowMuchCompleteCol,
  showTaskReasonCol,
  showCompletedAtCol,
  truncateLength,
  onAddTask,
  onEditTask,
  onViewTask,
}: Readonly<{
  groups: TaskTableUserGroup[];
  isAllFilter: boolean;
  isPendingFilter: boolean;
  isDelayedFilter: boolean;
  isCancelledFilter: boolean;
  showTaskStatusCol: boolean;
  showTaskDateColInTable: boolean;
  showExtraTimeCol: boolean;
  showHowMuchCompleteCol: boolean;
  showTaskReasonCol: boolean;
  showCompletedAtCol: boolean;
  truncateLength: number;
  onAddTask: (group: TaskTableUserGroup) => void;
  onEditTask: (group: TaskTableUserGroup, task: TaskTableUserTask) => void;
  onViewTask: (data: TaskDetailModalData) => void;
}>) {
  if (groups.length === 0) {
    return (
      <div className="md:hidden rounded-xl border border-gray-200 bg-white py-14 text-center text-sm text-gray-400">
        No tasks for this period
      </div>
    );
  }

  return (
    <div className="md:hidden space-y-3">
      {groups.map((group) => (
        <article
          key={group.userId}
          className="overflow-hidden rounded-xl border border-gray-200 bg-white"
        >
          <header className="flex items-start justify-between gap-3 border-b border-gray-100 bg-gray-50/80 px-3.5 py-3">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 break-words">{group.name}</p>
              <p className="mt-0.5 text-sm text-gray-500 break-all">{group.number}</p>
            </div>
            <button
              type="button"
              onClick={() => onAddTask(group)}
              className={`${ui.btnGhostBlue} shrink-0`}
            >
              <Plus size={14} strokeWidth={2.5} />
              Task
            </button>
          </header>
          <ul className="divide-y divide-gray-100">
            {group.tasks.map((task) => {
              const detailData = isAllFilter
                ? buildAllTaskDetailModal(group, task)
                : buildFilterTaskDetailModal(group, task);
              const showEye = isAllFilter
                ? true
                : !isPendingFilter && shouldShowRowEye(detailData, truncateLength);
              const canEdit = isTaskEditable(task.startAt);
              const reasonText = isCancelledFilter
                ? 'user decline, for more info see in user tab'
                : task.remarkReason?.trim() || '';

              return (
                <li key={task.id} className="px-3.5 py-3 space-y-2">
                  <p className="text-sm font-medium leading-snug text-gray-900 break-words">
                    {task.name}
                  </p>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm tabular-nums text-gray-600">
                      {task.rawStartTime} – {task.rawEndTime}
                    </p>
                    {showTaskStatusCol && (
                      <TaskStatusBadge
                        status={isDelayedFilter ? task.status : getTaskDisplayStatus(task)}
                      />
                    )}
                  </div>
                  {showTaskDateColInTable && (
                    <MobileMetaRow
                      label="Date"
                      value={task.date ? formatShortDisplayDate(task.date) : ''}
                    />
                  )}
                  {showExtraTimeCol && (
                    <MobileMetaRow label="Extra time" value={formatExtraTime(task.extratTme)} />
                  )}
                  {showHowMuchCompleteCol && (
                    <MobileMetaRow label="Complete" value={task.howmuchComplete?.trim() || ''} />
                  )}
                  {showTaskReasonCol && <MobileMetaRow label="Reason" value={reasonText} />}
                  {showCompletedAtCol && (
                    <MobileMetaRow
                      label="Completed"
                      value={formatCompletedAtTime(task.completedAt)}
                    />
                  )}
                  {(canEdit || showEye) && (
                    <div className="flex justify-end gap-1 pt-0.5">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => onEditTask(group, task)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-brand-primary hover:bg-gray-50"
                          aria-label="Edit task"
                        >
                          <Pencil size={18} />
                        </button>
                      )}
                      {showEye && (
                        <button
                          type="button"
                          onClick={() => onViewTask(detailData)}
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-brand-primary hover:bg-gray-50"
                          aria-label={
                            isAllFilter ? 'View full task details' : 'View full details'
                          }
                        >
                          <Eye size={18} />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </article>
      ))}
    </div>
  );
}

function UserTableMobileList({
  rows,
  isUserAllFilter,
  isUserRemainingFilter,
  showUserDateColInTable,
  showUserStatusCol,
  showUserOnTrackCol,
  showUserReasonCol,
  showUserSentCol,
  onViewUser,
  onGoToTasks,
  resendingAssignId,
  onResendAssign,
}: Readonly<{
  rows: DashboardDailyTask[];
  isUserAllFilter: boolean;
  isUserRemainingFilter: boolean;
  showUserDateColInTable: boolean;
  showUserStatusCol: boolean;
  showUserOnTrackCol: boolean;
  showUserReasonCol: boolean;
  showUserSentCol: boolean;
  onViewUser: (row: DashboardDailyTask) => void;
  onGoToTasks: (name: string, number: string) => void;
  resendingAssignId: string | null;
  onResendAssign: (row: DashboardDailyTask) => void;
}>) {
  if (rows.length === 0) {
    return (
      <div className="md:hidden rounded-xl border border-gray-200 bg-white py-14 text-center text-sm text-gray-400">
        No users for this period
      </div>
    );
  }

  return (
    <div className="md:hidden space-y-3">
      {rows.map((dt) => {
        const isRemainingRow = !dt.status || dt.status === 'remaining';
        const useRemainingSentColors =
          isUserRemainingFilter || (isUserAllFilter && isRemainingRow);

        return (
          <article
            key={dt.id}
            className="rounded-xl border border-gray-200 bg-white px-3.5 py-3 space-y-2"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-gray-900 break-words">{dt.user?.name || '—'}</p>
                <p className="mt-0.5 text-sm text-gray-500 break-all">{dt.user?.number || '—'}</p>
              </div>
              {showUserStatusCol && (
                <UserStatusBadge
                  status={dt.status}
                  deliveryStatus={useRemainingSentColors ? dt.deliveryStatus : undefined}
                />
              )}
            </div>
            {showUserDateColInTable && (
              <MobileMetaRow
                label="Date"
                value={dt.date ? formatShortDisplayDate(dt.date) : ''}
              />
            )}
            {showUserOnTrackCol && (
              <MobileMetaRow label="On track" value={dt.finaldecision || ''} />
            )}
            {showUserReasonCol && (
              <MobileMetaRow label="Reason" value={dt.remarkReason?.trim() || ''} />
            )}
            {showUserSentCol && (
              <div className="flex items-start justify-between gap-3 text-sm">
                <span className="shrink-0 text-gray-500">Delivery</span>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <span
                    className={`font-semibold capitalize ${getDeliveryStatusClassName(dt.deliveryStatus)}`}
                  >
                    {formatDeliveryStatusLabel(dt.deliveryStatus)}
                  </span>
                  <ResendAssignButton
                    row={dt}
                    sendingId={resendingAssignId}
                    onResend={onResendAssign}
                  />
                </div>
              </div>
            )}
            {isUserAllFilter && (
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onGoToTasks(dt.user?.name || '', dt.user?.number || '')
                  }
                  className={ui.linkPrimary}
                >
                  Task
                </button>
                <button
                  type="button"
                  onClick={() => onViewUser(dt)}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-brand-primary hover:bg-gray-50"
                  aria-label="View full user details"
                >
                  <Eye size={18} />
                </button>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function TaskStatusBadge({
  status,
  large = false,
}: {
  status: string | null;
  large?: boolean;
}) {
  const s = status || 'pending';
  const textSize = large ? 'text-sm' : 'text-xs';
  const className = getTaskStatusClassName(s);

  const labels: Record<string, string> = {
    completed: 'completed',
    inProgress: 'in progress',
    remark: 'remark',
    cancelled: 'cancelled',
    blocked: 'blocked',
    hold: 'hold',
    delayed: 'delayed',
    notSend: 'not send',
    pending: 'pending',
    onTrack: 'in progress',
    deleted: 'deleted',
  };

  const label = labels[s] ?? s;

  return <span className={`${textSize} font-semibold capitalize ${className}`}>{label}</span>;
}

function UserStatusBadge({
  status,
  deliveryStatus,
  large = false,
}: {
  status: string | null;
  deliveryStatus?: string | null;
  large?: boolean;
}) {
  const displayStatus = status || 'remaining';
  const textSize = large ? 'text-sm' : 'text-xs';

  if (displayStatus === 'remaining' && deliveryStatus !== undefined) {
    return (
      <span
        className={`${textSize} font-semibold capitalize ${getUserStatusClassName(displayStatus, deliveryStatus)}`}
      >
        remaining
      </span>
    );
  }

  const labels: Record<string, string> = {
    accept: 'accept',
    decline: 'decline',
    remaining: 'remaining',
  };

  const label = labels[displayStatus] ?? displayStatus;
  const className = getUserStatusClassName(displayStatus, deliveryStatus);

  return <span className={`${textSize} font-semibold capitalize ${className}`}>{label}</span>;
}

function PaginationBar({
  pagination,
  onPageChange,
  onLimitChange,
}: {
  pagination: PaginationMeta;
  onPageChange: (page: number) => void;
  onLimitChange: (limit: number) => void;
}) {
  const { page, limit, total, totalPages } = pagination;
  return (
    <div className="flex flex-col md:flex-row items-center justify-between gap-3 pt-4 border-t border-gray-100">
      <p className="text-sm text-gray-500 max-md:hidden">
        Page {page} of {totalPages || 1} | {total} results
      </p>
      <div className="flex items-center gap-2 max-md:w-full max-md:justify-between">
        <select
          value={limit}
          onChange={(e) => onLimitChange(Number(e.target.value))}
          aria-label="Rows per page"
          className="text-sm border border-gray-200 rounded-lg px-2 py-1.5 bg-white max-md:min-h-10"
        >
          {[10, 20, 50, 100].map((n) => (
            <option key={n} value={n}>
              {n} rows
            </option>
          ))}
        </select>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg disabled:opacity-40 max-md:min-h-10 max-md:px-4"
          >
            Prev
          </button>
          <span className="md:hidden text-sm font-medium text-gray-600 tabular-nums">
            {page} / {totalPages || 1}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            className="px-3 py-1.5 text-sm border border-gray-200 rounded-lg disabled:opacity-40 max-md:min-h-10 max-md:px-4"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

type AdminDashboardTab = 'user' | 'task';

type AdminDashboardProps = {
  tab: AdminDashboardTab;
  initialSearch?: string;
  initialTimeRange?: TimeRange;
  onAddTask?: () => void;
  /** Dashboard home: all-day default, user picker, calendar, and status together. */
  overview?: boolean;
};

export default function AdminDashboard({
  tab,
  initialSearch = '',
  initialTimeRange = 'today',
  onAddTask,
  overview = false,
}: AdminDashboardProps) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { showToast, showError } = useToast();
  const [taskTimeRange, setTaskTimeRange] = useState<TimeRange>(overview ? 'all' : initialTimeRange);
  const [exactDate, setExactDate] = useState('');
  const [userQuery, setUserQuery] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [selectedUser, setSelectedUser] = useState<DashboardUserOption | null>(null);
  const [userTimeRange, setUserTimeRange] = useState<TimeRange>('today');
  const [search, setSearch] = useState(initialSearch);
  const [searchInput, setSearchInput] = useState(initialSearch);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(overview ? 100 : 10);
  const [taskDetailModal, setTaskDetailModal] = useState<TaskDetailModalData | null>(null);
  const [taskEditForm, setTaskEditForm] = useState<TaskEditForm | null>(null);
  const [addTaskForm, setAddTaskForm] = useState<TaskAddForm | null>(null);
  const [addUserOpen, setAddUserOpen] = useState(false);
  const [userDetailModal, setUserDetailModal] = useState<DashboardDailyTask | null>(null);
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatusFilter>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<UserStatusFilter>('all');
  const [reportDownloading, setReportDownloading] = useState(false);
  const [reportMenuOpen, setReportMenuOpen] = useState(false);
  const reportMenuRef = useRef<HTMLDivElement>(null);
  const truncateLength = useTruncateLength();

  const createTaskMutation = useMutation({
    mutationFn: createTasksFromPreview,
    onSuccess: (res) => {
      if (!res.success) {
        showError(formatUploadErrorMessage(res));
        return;
      }
      invalidateAdminTasks(queryClient);
      invalidateDashboardQueries(queryClient);
      setAddTaskForm(null);
      setAddUserOpen(false);
      showToast(res.message || 'Task created', 'success');
    },
    onError: (err: Error) => showError(err.message),
  });

  const resendAssignMutation = useMutation({
    mutationFn: (row: DashboardDailyTask) => resendFailedAssign(row.id),
    onSuccess: (res) => {
      invalidateDashboardQueries(queryClient);
      if (!res.success) {
        showError(res.message || 'Failed to re-send message');
        return;
      }
      setUserDetailModal(null);
      showToast(res.message || 'Message sent', 'success');
    },
    onError: (err) => {
      invalidateDashboardQueries(queryClient);
      showError(getApiErrorMessage(err, 'Failed to re-send message'));
    },
  });
  const resendingAssignId = resendAssignMutation.isPending
    ? (resendAssignMutation.variables?.id ?? null)
    : null;
  const handleResendAssign = (row: DashboardDailyTask) => {
    if (resendAssignMutation.isPending) return;
    resendAssignMutation.mutate(row);
  };

  const editTaskMutation = useMutation({
    mutationFn: (form: TaskEditForm) =>
      editTask(form.taskId, {
        name: form.name.trim(),
        start: form.start.trim(),
        end: form.end.trim(),
      }),
    onSuccess: (res) => {
      if (!res.success) {
        showError(res.error || res.message || 'Failed to update task');
        return;
      }
      invalidateDashboardQueries(queryClient);
      setTaskEditForm(null);
      showToast(res.message || 'Task updated', 'success');
    },
    onError: () => {
      showError('Failed to update task');
    },
  });

  const openTaskEditModal = (group: TaskTableUserGroup, task: TaskTableUserTask) => {
    setTaskEditForm({
      taskId: task.id,
      userName: group.name,
      dateLabel: formatDayMonthYearFromIso(task.date),
      name: task.name,
      start: task.rawStartTime,
      end: task.rawEndTime,
    });
  };

  const openAddTaskModal = (group: TaskTableUserGroup) => {
    const dateLabel = group.tasks[0]?.date ? formatDayMonthYearFromIso(group.tasks[0].date) : '';
    setAddTaskForm({
      userName: group.name,
      userNumber: group.number,
      dateLabel,
      date: dateLabel,
      managerName: group.managerName,
      managerMobile: group.managerMobile,
      name: '',
      start: '',
      end: '',
    });
  };

  const handleCreateAddTask = () => {
    if (!addTaskForm) return;

    const previewRow = {
      id: 'new-modal',
      name: addTaskForm.userName,
      number: addTaskForm.userNumber,
      taskName: addTaskForm.name.trim(),
      rawStartTime: addTaskForm.start.trim(),
      rawEndTime: addTaskForm.end.trim(),
      date: addTaskForm.date,
      managerName: addTaskForm.managerName,
      managerMobile: addTaskForm.managerMobile,
      startRow: 0,
    };

    const validation = validatePreviewRows([previewRow]);
    if (!validation.valid) {
      showError(validation.errors.join('\n'));
      return;
    }

    createTaskMutation.mutate(enrichPreviewRowsForCreate([previewRow]));
  };

  const handleCreateAddUser = (rows: TaskPreviewRow[]) => {
    createTaskMutation.mutate(enrichPreviewRowsForCreate(rows));
  };

  const goToUserTasks = (userName: string, userNumber: string) => {
    const term = userName.trim() || userNumber.trim();
    router.push(`/tasks?search=${encodeURIComponent(term)}`);
  };

  useEffect(() => {
    if (overview) return;
    setTaskTimeRange(initialTimeRange);
  }, [initialTimeRange, overview]);

  useEffect(() => {
    setSearchInput(initialSearch);
    setSearch(initialSearch);
    if (initialSearch) {
      setTaskStatusFilter('all');
    }
  }, [initialSearch]);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = setTimeout(() => setUserSearch(userQuery.trim()), 300);
    return () => clearTimeout(timer);
  }, [userQuery]);

  const activeTaskTime: TimeRange = exactDate ? inputValueToTaskDate(exactDate) : taskTimeRange;
  const selectedUserId = selectedUser?.id;

  useEffect(() => {
    setPage(1);
  }, [
    taskTimeRange,
    exactDate,
    userTimeRange,
    taskStatusFilter,
    userStatusFilter,
    search,
    selectedUserId,
    tab,
  ]);

  useEffect(() => {
    if (!reportMenuOpen) return;

    const onMouseDown = (event: MouseEvent) => {
      if (reportMenuRef.current && !reportMenuRef.current.contains(event.target as Node)) {
        setReportMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [reportMenuOpen]);

  const handleDownloadReport = async (format: ReportFileFormat) => {
    setReportMenuOpen(false);
    setReportDownloading(true);
    try {
      await downloadTaskReport(taskTimeRange, format);
      showToast('Report downloaded', 'success');
    } catch (err) {
      showError(getApiErrorMessage(err, 'Failed to download report'));
    } finally {
      setReportDownloading(false);
    }
  };

  const taskCardsQuery = useQuery({
    queryKey: queryKeys.dashboard.taskCards({
      time: activeTaskTime,
      status: overview ? taskStatusFilter : undefined,
      userId: overview ? selectedUserId : undefined,
    }),
    queryFn: () =>
      fetchTaskCards(
        activeTaskTime,
        overview ? { status: taskStatusFilter, userId: selectedUserId } : undefined,
      ),
    enabled: tab === 'task',
    ...cachedQueryOptions,
  });

  const taskTableQuery = useQuery({
    queryKey: queryKeys.dashboard.taskTable({
      time: activeTaskTime,
      status: taskStatusFilter,
      page,
      limit,
      search: overview ? undefined : search,
      userId: overview ? selectedUserId : undefined,
    }),
    queryFn: () =>
      fetchTaskTable({
        time: activeTaskTime,
        status: taskStatusFilter,
        page,
        limit,
        search: overview ? undefined : search || undefined,
        userId: overview ? selectedUserId : undefined,
      }),
    enabled: tab === 'task',
    ...cachedQueryOptions,
  });

  const dashboardUsersQuery = useQuery({
    queryKey: queryKeys.dashboard.dashboardUsers(userSearch),
    queryFn: () => searchDashboardUsers(userSearch),
    enabled: overview && tab === 'task' && userSearch.length > 0,
    ...cachedQueryOptions,
  });

  const userCardsQuery = useQuery({
    queryKey: queryKeys.dashboard.userCards(userTimeRange),
    queryFn: () => fetchUserCards(userTimeRange),
    enabled: tab === 'user',
    ...cachedQueryOptions,
  });

  const userTableQuery = useQuery({
    queryKey: queryKeys.dashboard.userTable({
      time: userTimeRange,
      status: userStatusFilter,
      page,
      limit,
      search,
    }),
    queryFn: () =>
      fetchUserTable({
        time: userTimeRange,
        status: userStatusFilter,
        page,
        limit,
        search: search || undefined,
      }),
    enabled: tab === 'user',
    ...cachedQueryOptions,
  });

  const isLoading =
    (tab === 'task' && (taskCardsQuery.isLoading || taskTableQuery.isLoading)) ||
    (tab === 'user' && (userCardsQuery.isLoading || userTableQuery.isLoading));

  const taskTimeRangeOptions = overview
    ? [{ value: 'all', label: 'All' }, ...TIME_RANGE_OPTIONS]
    : getTimeRangeOptions(taskTimeRange);
  const userTimeRangeOptions = getTimeRangeOptions(userTimeRange);
  const reportDateLabel =
    taskTimeRangeOptions.find((option) => option.value === taskTimeRange)?.label ?? 'Today';
  const showTaskDateCol = showsDateColumn(activeTaskTime);
  const showUserDateCol = showsDateColumn(userTimeRange);
  const isAllFilter = taskStatusFilter === 'all';
  const isRemarkFilter = taskStatusFilter === 'remark';
  const isDelayedFilter = taskStatusFilter === 'delayed';
  const isPendingFilter = taskStatusFilter === 'pending';
  const isCompletedFilter = taskStatusFilter === 'completed';
  const isCancelledFilter = taskStatusFilter === 'cancelled';
  const isNotSendFilter = taskStatusFilter === 'notsend';
  const showTaskStatusCol = isAllFilter || isPendingFilter || isDelayedFilter || isNotSendFilter;
  const showTaskReasonCol = !isAllFilter && (isRemarkFilter || isCancelledFilter);
  const showExtraTimeCol = !isAllFilter && isDelayedFilter;
  const showHowMuchCompleteCol = !isAllFilter && isDelayedFilter;
  const showCompletedAtCol = !isAllFilter && isCompletedFilter;
  const showTaskDateColInTable = !isAllFilter && showTaskDateCol;
  const taskReasonWidth = isRemarkFilter ? '34%' : '24%';

  const taskTrailingColCount = 1;

  const taskGroupedColSpan =
    4 +
    taskTrailingColCount +
    (showTaskDateColInTable ? 1 : 0) +
    (showExtraTimeCol ? 1 : 0) +
    (showHowMuchCompleteCol ? 1 : 0) +
    (showTaskReasonCol ? 1 : 0) +
    (showCompletedAtCol ? 1 : 0);

  const isUserAllFilter = userStatusFilter === 'all';
  const isUserAcceptFilter = userStatusFilter === 'accept';
  const isUserDeclineFilter = userStatusFilter === 'decline';
  const isUserRemainingFilter = userStatusFilter === 'remaining';
  const showUserStatusCol = isUserAllFilter || isUserRemainingFilter;
  const showUserOnTrackCol = isUserAcceptFilter;
  const showUserReasonCol = isUserDeclineFilter;
  const showUserSentCol = isUserAllFilter || isUserAcceptFilter || isUserRemainingFilter;
  const showUserDateColInTable = showUserDateCol && !isUserAllFilter;
  const userReasonWidth = isUserDeclineFilter ? '34%' : '22%';

  const userAllFilterColSpan = 6;
  const userTableColSpan =
    2 +
    (showUserDateColInTable ? 1 : 0) +
    (showUserStatusCol ? 1 : 0) +
    (showUserOnTrackCol ? 1 : 0) +
    (showUserReasonCol ? 1 : 0) +
    (showUserSentCol ? 1 : 0) +
    (isUserAllFilter ? 2 : 0);

  const groupedUsers = taskTableQuery.data?.groupedByUser ?? [];

  return (
    <div className="animate-fade-in min-h-[calc(100dvh-11rem)] max-md:min-h-0 flex flex-col w-full">
      <div className="flex-1 flex flex-col min-h-0">
        {/* TASK TAB */}
        {tab === 'task' && (
          <div className="space-y-6 max-md:space-y-4 flex flex-col flex-1 min-h-0">
            <div className="space-y-5 max-md:space-y-3">
              {taskCardsQuery.data && (
                <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 max-md:gap-2.5">
                  {overview ? (
                    <>
                      <StatCard
                        title="All Task"
                        value={taskCardsQuery.data.totalTask}
                        icon={ClipboardList}
                        iconColor="text-purple-600"
                        onClick={() => setTaskStatusFilter('all')}
                      />
                      <StatCard
                        title="No Action Task"
                        value={taskCardsQuery.data.notSendTask ?? 0}
                        icon={Clock}
                        iconColor="text-brand-primary"
                        onClick={() =>
                          setTaskStatusFilter(taskStatusFilter === 'notsend' ? 'all' : 'notsend')
                        }
                      />
                      <StatCard
                        title="Completed Task"
                        value={taskCardsQuery.data.complete}
                        icon={CheckCircle2}
                        iconColor="text-green-600"
                        onClick={() =>
                          setTaskStatusFilter(taskStatusFilter === 'completed' ? 'all' : 'completed')
                        }
                      />
                      <StatCard
                        title="Cancelled Task"
                        value={taskCardsQuery.data.cancelledTask}
                        icon={UserX}
                        iconColor="text-red-600"
                        onClick={() =>
                          setTaskStatusFilter(taskStatusFilter === 'cancelled' ? 'all' : 'cancelled')
                        }
                      />
                      <StatCard
                        title="Present Days"
                        value={taskCardsQuery.data.presentDays ?? 0}
                        icon={CalendarCheck}
                        iconColor="text-emerald-600"
                      />
                      <StatCard
                        title="Absent Days"
                        value={taskCardsQuery.data.absentDays ?? 0}
                        icon={UserX}
                        iconColor="text-orange-600"
                      />
                    </>
                  ) : (
                    <>
                      <StatCard
                        title="Remark"
                        value={taskCardsQuery.data.remarkTask}
                        icon={MessageSquare}
                        iconColor="text-amber-600"
                      />
                      <StatCard
                        title="Delayed"
                        value={taskCardsQuery.data.delayedTask}
                        icon={Clock}
                        iconColor="text-orange-600"
                      />
                      <StatCard
                        title="Cancelled"
                        value={taskCardsQuery.data.cancelledTask}
                        icon={UserX}
                        iconColor="text-red-600"
                      />
                      <StatCard
                        title="In Progress"
                        value={taskCardsQuery.data.inProgress}
                        icon={Activity}
                        iconColor="text-brand-primary"
                      />
                      <StatCard
                        title="Complete"
                        value={taskCardsQuery.data.complete}
                        icon={CheckCircle2}
                        iconColor="text-green-600"
                      />
                      <StatCard
                        title="All"
                        value={taskCardsQuery.data.totalTask}
                        icon={ClipboardList}
                        iconColor="text-purple-600"
                      />
                    </>
                  )}
                </div>
              )}

              {onAddTask && (
                <div className="flex justify-end items-end gap-2 max-md:w-full max-md:grid max-md:grid-cols-2">
                  
                  <button
                    type="button"
                    onClick={onAddTask}
                    className={`${ui.btnPrimary} max-md:flex-1`}
                  >
                    <Plus size={16} />
                    Add Task
                  </button>
                  <div ref={reportMenuRef} className="relative max-md:flex-1">
                    <button
                      type="button"
                      onClick={() => setReportMenuOpen((open) => !open)}
                      disabled={reportDownloading}
                      className="inline-flex items-center justify-center gap-2 px-6 py-2.5 bg-emerald-600 text-white rounded-xl text-sm font-medium hover:bg-emerald-700 transition-colors shadow-md shadow-emerald-500/25 disabled:opacity-50 disabled:cursor-not-allowed max-md:w-full"
                    >
                      {reportDownloading ? (
                        <Loader2 size={16} className="animate-spin" />
                      ) : (
                        <Download size={16} />
                      )}
                      Report
                      <ChevronDown size={16} />
                    </button>
                    {reportMenuOpen && (
                      <div className="absolute right-0 z-50 mt-2 w-40 max-md:w-full rounded-2xl border border-gray-200 bg-white p-2 shadow-xl">
                        <button
                          type="button"
                          onClick={() => handleDownloadReport('xlsx')}
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-emerald-50"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                            <FileSpreadsheet size={19} />
                          </span>
                          <span>
                            <span className="block text-sm font-semibold text-gray-800">Excel</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadReport('pdf')}
                          className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-red-50"
                        >
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-red-100 text-red-600">
                            <FileText size={19} />
                          </span>
                          <span>
                            <span className="block text-sm font-semibold text-gray-800">PDF</span>
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-col flex-1 min-h-0">
              {overview ? (
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 mb-4">
                  <div className="relative w-full lg:w-96">
                    <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input
                      value={userQuery}
                      onChange={(e) => {
                        setSelectedUser(null);
                        setUserQuery(e.target.value);
                      }}
                      placeholder="Search user name or number"
                      aria-label="Search user name or number"
                      className="w-full pl-9 pr-16 py-2.5 text-sm border border-gray-200 rounded-full focus:outline-none focus:ring-2 focus:ring-brand-primary/20 bg-white max-md:min-h-11"
                    />
                    {(selectedUser || userQuery) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedUser(null);
                          setUserQuery('');
                        }}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-gray-500 hover:text-gray-800"
                      >
                        Clear
                      </button>
                    )}
                    {userSearch.length > 0 && (
                      <div className="absolute z-40 mt-1 w-full rounded-xl border border-gray-200 bg-white shadow-lg max-h-56 overflow-y-auto">
                        {dashboardUsersQuery.isLoading && (
                          <p className="px-3 py-2 text-sm text-gray-400">Searching...</p>
                        )}
                        {!dashboardUsersQuery.isLoading &&
                          (dashboardUsersQuery.data?.length ?? 0) === 0 && (
                            <p className="px-3 py-2 text-sm text-gray-400">No user found</p>
                          )}
                        {dashboardUsersQuery.data?.map((user) => {
                          const checked = selectedUser?.id === user.id;
                          return (
                            <label
                              key={user.id}
                              className="flex w-full cursor-pointer items-start gap-2.5 px-3 py-2 text-left hover:bg-gray-50"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {
                                  setSelectedUser(checked ? null : user);
                                }}
                                aria-label={`Select ${user.name}`}
                                className="mt-1 h-4 w-4 shrink-0 rounded border-gray-300 text-brand-primary focus:ring-brand-primary/30"
                              />
                              <span className="flex min-w-0 flex-col">
                                <span className="text-sm font-medium text-gray-900">{user.name}</span>
                                <span className="text-xs text-gray-500">{user.number}</span>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <Dropdown
                      value={taskStatusFilter}
                      onChange={(value) => setTaskStatusFilter(value as TaskStatusFilter)}
                      options={OVERVIEW_TASK_STATUS_FILTER_OPTIONS}
                      align="right"
                    />
                    <input
                      type="date"
                      value={exactDate}
                      onChange={(e) => setExactDate(e.target.value)}
                      className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-primary/20 max-md:min-h-11"
                      aria-label="Pick a date"
                    />
                    <Dropdown
                      value={taskTimeRange}
                      onChange={(value) => {
                        setExactDate('');
                        setTaskTimeRange(value as TimeRange);
                      }}
                      options={taskTimeRangeOptions}
                      align="right"
                    />
                  </div>
                </div>
              ) : (
                <TableFilters
                  searchValue={searchInput}
                  onSearchChange={setSearchInput}
                  searchPlaceholder="Search tasks..."
                  timeRange={taskTimeRange}
                  timeRangeOptions={taskTimeRangeOptions}
                  onTimeRangeChange={setTaskTimeRange}
                  leftSlot={
                    <TaskStatusFilterBar value={taskStatusFilter} onChange={setTaskStatusFilter} />
                  }
                />
              )}

              {isLoading ? (
                <AdminTableSkeleton />
              ) : (
                <>
                  <DataTableShell>
                    <table className="w-full text-base table-fixed">
                      <colgroup>
                        <col style={{ width: isAllFilter ? '14%' : '16%' }} />
                        <col
                          style={{
                            width: isAllFilter ? '36%' : isRemarkFilter ? '32%' : '42%',
                          }}
                        />
                        {showTaskDateColInTable && <col style={{ width: '8%' }} />}
                        <col style={{ width: '11%' }} />
                        <col style={{ width: '11%' }} />
                        {showExtraTimeCol && <col style={{ width: '10%' }} />}
                        {showHowMuchCompleteCol && <col style={{ width: '12%' }} />}
                        {showTaskReasonCol && <col style={{ width: taskReasonWidth }} />}
                        {showCompletedAtCol && <col style={{ width: '12%' }} />}
                        <col style={{ width: '12%' }} />
                      </colgroup>
                      <thead>
                        <tr className="bg-gray-50 text-left text-sm uppercase tracking-wide text-gray-500">
                          <th className="px-4 py-3">User</th>
                          <th className="px-4 py-3">Task</th>
                          {showTaskDateColInTable && <th className="px-4 py-3">Date</th>}
                          <th className="px-4 py-3 pr-8">Start</th>
                          <th className="px-4 py-3 pl-2">End</th>
                          {showExtraTimeCol && <th className="px-4 py-3">Extra Time</th>}
                          {showHowMuchCompleteCol && (
                            <th className="px-4 py-3">How Much Complete</th>
                          )}
                          {showTaskReasonCol && <th className="px-4 py-3">Reason</th>}
                          {showCompletedAtCol && <th className="px-4 py-3">Completed At</th>}
                          <th className="px-2 py-3 whitespace-nowrap" aria-label="Status and actions">
                            {showTaskStatusCol ? 'Status' : ''}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {groupedUsers.map((group, groupIndex) => (
                          <Fragment key={group.userId}>
                            {group.tasks.map((task, taskIndex) => {
                              const detailData = isAllFilter
                                ? buildAllTaskDetailModal(group, task)
                                : buildFilterTaskDetailModal(group, task);
                              const showEye = isAllFilter
                                ? true
                                : !isPendingFilter && shouldShowRowEye(detailData, truncateLength);
                              const canEdit = isTaskEditable(task.startAt);

                              return (
                                <tr
                                  key={task.id}
                                  className={`border-t border-gray-100 hover:bg-gray-50/50 ${
                                    taskIndex === group.tasks.length - 1
                                      ? 'border-b-[6px] border-b-gray-100'
                                      : ''
                                  }`}
                                >
                                  {taskIndex === 0 && (
                                    <td
                                      rowSpan={group.tasks.length}
                                      className="px-4 py-3 align-top border-r border-gray-100 bg-gray-50/40"
                                    >
                                      <div className="flex flex-col">
                                        <div>
                                          <div className="font-medium text-gray-900">
                                            <TruncatedText text={group.name} maxLength={truncateLength} />
                                          </div>
                                          <div className="text-sm text-gray-500 mt-1">
                                            <TruncatedText text={group.number} maxLength={truncateLength} />
                                          </div>
                                        </div>
                                        <div className="pt-4 mt-2">
                                          <button
                                            type="button"
                                            onClick={() => openAddTaskModal(group)}
                                            className={ui.btnGhostBlue}
                                          >
                                            <Plus size={14} strokeWidth={2.5} />
                                            Task
                                          </button>
                                        </div>
                                      </div>
                                    </td>
                                  )}
                                  <td className="px-4 py-3 text-sm font-medium text-gray-900">
                                    <TruncatedText text={task.name} maxLength={truncateLength} />
                                  </td>
                                  {showTaskDateColInTable && (
                                    <td className="px-4 py-3 text-gray-700 whitespace-nowrap">
                                      {task.date ? formatShortDisplayDate(task.date) : '—'}
                                    </td>
                                  )}
                                  <td className="px-4 py-3 pr-8 text-gray-700">{task.rawStartTime}</td>
                                  <td className="px-4 py-3 pl-2 text-gray-700">{task.rawEndTime}</td>
                                  {showExtraTimeCol && (
                                    <td className="px-4 py-3 text-gray-700">
                                      {formatExtraTime(task.extratTme)}
                                    </td>
                                  )}
                                  {showHowMuchCompleteCol && (
                                    <td className="px-4 py-3 text-gray-700">
                                      <TruncatedText text={task.howmuchComplete} maxLength={truncateLength} />
                                    </td>
                                  )}
                                  {showTaskReasonCol && (
                                    <td className="px-4 py-3 text-gray-600">
                                      {isCancelledFilter ? (
                                        <TruncatedText text="user decline, for more info see in user tab" maxLength={truncateLength} />
                                      ) : (
                                        <TruncatedText text={task.remarkReason} maxLength={truncateLength} />
                                      )}
                                    </td>
                                  )}
                                  {showCompletedAtCol && (
                                    <td className="px-4 py-3 text-gray-700">
                                      {formatCompletedAtTime(task.completedAt)}
                                    </td>
                                  )}
                                  <td className="px-2 py-3 align-middle whitespace-nowrap">
                                    <div className="flex items-center w-full">
                                      {showTaskStatusCol && (
                                        <TaskStatusBadge
                                          status={
                                            isDelayedFilter
                                              ? task.status
                                              : getTaskDisplayStatus(task)
                                          }
                                          large
                                        />
                                      )}
                                      <span className="flex-1 flex items-center justify-center min-w-0">
                                        {canEdit ? (
                                          <button
                                            type="button"
                                            onClick={() => openTaskEditModal(group, task)}
                                            className="text-brand-primary hover:text-brand-primaryDark transition-colors"
                                            aria-label="Edit task"
                                          >
                                            <Pencil size={18} />
                                          </button>
                                        ) : null}
                                      </span>
                                      <span className="inline-flex w-[18px] shrink-0 items-center justify-center">
                                        {showEye ? (
                                          <button
                                            type="button"
                                            onClick={() => setTaskDetailModal(detailData)}
                                            className="text-brand-primary hover:text-brand-primaryDark transition-colors"
                                            aria-label={
                                              isAllFilter
                                                ? 'View full task details'
                                                : 'View full details'
                                            }
                                          >
                                            <Eye size={18} />
                                          </button>
                                        ) : null}
                                      </span>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                            {groupIndex < groupedUsers.length - 1 && (
                              <tr aria-hidden="true">
                                <td
                                  colSpan={taskGroupedColSpan}
                                  className="h-4 p-0 bg-gray-50/80 border-0"
                                />
                              </tr>
                            )}
                          </Fragment>
                        ))}
                        {!groupedUsers.length && (
                          <tr>
                            <td
                              colSpan={taskGroupedColSpan}
                              className={`${EMPTY_ROW_HEIGHT} align-middle text-center text-gray-400`}
                            >
                              No tasks for this period
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </DataTableShell>
                  <TaskTableMobileList
                    groups={groupedUsers}
                    isAllFilter={isAllFilter}
                    isPendingFilter={isPendingFilter}
                    isDelayedFilter={isDelayedFilter}
                    isCancelledFilter={isCancelledFilter}
                    showTaskStatusCol={showTaskStatusCol}
                    showTaskDateColInTable={showTaskDateColInTable}
                    showExtraTimeCol={showExtraTimeCol}
                    showHowMuchCompleteCol={showHowMuchCompleteCol}
                    showTaskReasonCol={showTaskReasonCol}
                    showCompletedAtCol={showCompletedAtCol}
                    truncateLength={truncateLength}
                    onAddTask={openAddTaskModal}
                    onEditTask={openTaskEditModal}
                    onViewTask={setTaskDetailModal}
                  />
                  <div className="flex items-center justify-between gap-4 pt-4 max-md:flex-col max-md:items-stretch">
                    <div className="min-w-0">
                      {taskTableQuery.data?.pagination && (
                        <PaginationBar
                          pagination={taskTableQuery.data.pagination}
                          onPageChange={setPage}
                          onLimitChange={(l) => {
                            setLimit(l);
                            setPage(1);
                          }}
                        />
                      )}
                    </div>
                    {!overview && (
                      <button
                        type="button"
                        onClick={() => setAddUserOpen(true)}
                        className={`${ui.btnPrimary} max-md:w-full`}
                      >
                        <UserPlus size={16} />
                        Add User
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* USER TAB */}
        {tab === 'user' && (
          <div className="space-y-12 max-md:space-y-6 flex flex-col flex-1 min-h-0">
            {userCardsQuery.data && (
              <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4 max-md:gap-2.5">
                <StatCard
                  title="Accepted"
                  value={userCardsQuery.data.accept}
                  icon={UserCheck}
                  iconColor="text-green-600"
                />
                <StatCard
                  title="Declined"
                  value={userCardsQuery.data.decline}
                  icon={UserX}
                  iconColor="text-red-600"
                />
                <StatCard
                  title="Remaining"
                  value={userCardsQuery.data.remaining}
                  icon={Clock}
                  iconColor="text-amber-600"
                />
                <StatCard
                  title="Attended"
                  value={userCardsQuery.data.attented}
                  icon={CalendarCheck}
                  iconColor="text-brand-primary"
                />
                <StatCard
                  title="Total Users"
                  value={userCardsQuery.data.totaluser}
                  icon={Users}
                  iconColor="text-purple-600"
                />
              </div>
            )}

            <div className="flex flex-col flex-1 min-h-0">
              <TableFilters
                searchValue={searchInput}
                onSearchChange={setSearchInput}
                searchPlaceholder="Search by name or number..."
                timeRange={userTimeRange}
                timeRangeOptions={userTimeRangeOptions}
                onTimeRangeChange={setUserTimeRange}
                leftSlot={
                  <UserStatusFilterBar value={userStatusFilter} onChange={setUserStatusFilter} />
                }
              />

              {isLoading ? (
                <AdminTableSkeleton />
              ) : (
                <>
                  <DataTableShell>
                    <table className="w-full text-base table-fixed">
                      <colgroup>
                        {isUserAllFilter ? (
                          <>
                            <col style={{ width: '22%' }} />
                            <col style={{ width: '18%' }} />
                            <col style={{ width: '14%' }} />
                            <col style={{ width: '10%' }} />
                            <col style={{ width: '12%' }} />
                            <col style={{ width: '6%' }} />
                          </>
                        ) : (
                          <>
                            <col style={{ width: '18%' }} />
                            <col style={{ width: '14%' }} />
                            {showUserDateColInTable && <col style={{ width: '8%' }} />}
                            {showUserStatusCol && <col style={{ width: '12%' }} />}
                            {showUserOnTrackCol && <col style={{ width: '12%' }} />}
                            {showUserReasonCol && <col style={{ width: userReasonWidth }} />}
                            {showUserSentCol && <col style={{ width: '8%' }} />}
                          </>
                        )}
                      </colgroup>
                      <thead>
                        <tr className="bg-gray-50 text-left text-sm uppercase tracking-wide text-gray-500">
                          <th className="px-4 py-3">User</th>
                          <th className="px-4 py-3">Number</th>
                          {showUserDateColInTable && (
                            <th className="px-4 py-3">Date</th>
                          )}
                          {showUserStatusCol && <th className="px-4 py-3">Status</th>}
                          {showUserOnTrackCol && <th className="px-4 py-3">On Track</th>}
                          {showUserReasonCol && <th className="px-4 py-3">Reason</th>}
                          {showUserSentCol && <th className="px-4 py-3">Delivery</th>}
                          {isUserAllFilter && <th className="px-4 py-3">Task</th>}
                          {isUserAllFilter && (
                            <th className="px-2 py-3" aria-label="View details" />
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {userTableQuery.data?.dailyTasks.map((dt) => {
                          const isRemainingRow = !dt.status || dt.status === 'remaining';
                          const useRemainingSentColors =
                            isUserRemainingFilter || (isUserAllFilter && isRemainingRow);

                          return (
                            <tr key={dt.id} className="border-t border-gray-100 hover:bg-gray-50/50">
                              <td className="px-4 py-3 font-medium text-gray-900">
                                {dt.user?.name || '—'}
                              </td>
                              <td className="px-4 py-3 text-gray-600">{dt.user?.number || '—'}</td>
                              {showUserDateColInTable && (
                                <td className="px-4 py-3 text-gray-700 whitespace-nowrap">
                                  {dt.date ? formatShortDisplayDate(dt.date) : '—'}
                                </td>
                              )}
                              {showUserStatusCol && (
                                <td className="px-4 py-3">
                                  <UserStatusBadge
                                    status={dt.status}
                                    deliveryStatus={
                                      useRemainingSentColors ? dt.deliveryStatus : undefined
                                    }
                                    large
                                  />
                                </td>
                              )}
                              {showUserOnTrackCol && (
                                <td className="px-4 py-3 text-gray-600">{dt.finaldecision || '—'}</td>
                              )}
                              {showUserReasonCol && (
                                <td className="px-4 py-3 text-gray-600">
                                  <TruncatedText text={dt.remarkReason} maxLength={truncateLength} />
                                </td>
                              )}
                              {showUserSentCol && (
                                <td className="px-4 py-3">
                                  <span
                                    className={`text-sm font-semibold capitalize ${getDeliveryStatusClassName(dt.deliveryStatus)}`}
                                  >
                                    {formatDeliveryStatusLabel(dt.deliveryStatus)}
                                  </span>
                                  {!isUserAllFilter && dt.assignRetry && (
                                    <div className="mt-1.5">
                                      <ResendAssignButton
                                        row={dt}
                                        sendingId={resendingAssignId}
                                        onResend={handleResendAssign}
                                      />
                                    </div>
                                  )}
                                </td>
                              )}
                              {isUserAllFilter && (
                                <td className="px-4 py-3">
                                  <div className="flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        goToUserTasks(dt.user?.name || '', dt.user?.number || '')
                                      }
                                      className={ui.linkPrimary}
                                    >
                                      Task
                                    </button>
                                    <ResendAssignButton
                                      row={dt}
                                      sendingId={resendingAssignId}
                                      onResend={handleResendAssign}
                                    />
                                  </div>
                                </td>
                              )}
                              {isUserAllFilter && (
                                <td className="px-2 py-3 text-center align-middle">
                                  <button
                                    type="button"
                                    onClick={() => setUserDetailModal(dt)}
                                    className="text-brand-primary hover:text-brand-primaryDark transition-colors"
                                    aria-label="View full user details"
                                  >
                                    <Eye size={18} />
                                  </button>
                                </td>
                              )}
                            </tr>
                          );
                        })}
                        {!userTableQuery.data?.dailyTasks.length && (
                          <tr>
                            <td
                              colSpan={isUserAllFilter ? userAllFilterColSpan : userTableColSpan}
                              className={`${EMPTY_ROW_HEIGHT} align-middle text-center text-gray-400`}
                            >
                              No users for this period
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </DataTableShell>
                  <UserTableMobileList
                    rows={userTableQuery.data?.dailyTasks ?? []}
                    isUserAllFilter={isUserAllFilter}
                    isUserRemainingFilter={isUserRemainingFilter}
                    showUserDateColInTable={showUserDateColInTable}
                    showUserStatusCol={showUserStatusCol}
                    showUserOnTrackCol={showUserOnTrackCol}
                    showUserReasonCol={showUserReasonCol}
                    showUserSentCol={showUserSentCol}
                    onViewUser={setUserDetailModal}
                    onGoToTasks={goToUserTasks}
                    resendingAssignId={resendingAssignId}
                    onResendAssign={handleResendAssign}
                  />
                  {userTableQuery.data?.pagination && (
                    <PaginationBar
                      pagination={userTableQuery.data.pagination}
                      onPageChange={setPage}
                      onLimitChange={(l) => {
                        setLimit(l);
                        setPage(1);
                      }}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>

      <Modal
        open={!!userDetailModal}
        onClose={() => setUserDetailModal(null)}
        title="User Details"
        size="xl"
      >
        {userDetailModal && (
          <ModalDetailGrid>
            <ModalDetailRow label="User Name" value={userDetailModal.user?.name || '—'} />
            <ModalDetailRow label="Number" value={userDetailModal.user?.number || '—'} />
            <ModalDetailRow
              label="Date"
              value={
                userDetailModal.date ? formatShortDisplayDate(userDetailModal.date) : '—'
              }
            />
            <ModalDetailRow
              label="Status"
              value={formatUserStatusLabel(
                userDetailModal.status,
                !userDetailModal.status || userDetailModal.status === 'remaining'
                  ? userDetailModal.deliveryStatus
                  : undefined,
              )}
              valueClassName={getUserStatusClassName(
                userDetailModal.status,
                !userDetailModal.status || userDetailModal.status === 'remaining'
                  ? userDetailModal.deliveryStatus
                  : undefined,
              )}
            />
            <ModalDetailRow
              label="On Track"
              value={userDetailModal.finaldecision || '—'}
              valueClassName={getOnTrackStatusClassName(userDetailModal.finaldecision)}
              hideWhenEmpty={false}
            />
            <ModalDetailRow
              label="Delivery"
              value={formatDeliveryStatusLabel(userDetailModal.deliveryStatus)}
              valueClassName={getDeliveryStatusClassName(userDetailModal.deliveryStatus)}
            />
            {userDetailModal.assignRetry && (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-red-100 bg-red-50/40 px-4 py-3 sm:col-span-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-500">Assign message failed</p>
                  <p className="text-sm font-semibold text-red-600 break-words">
                    {userDetailModal.assignRetry.errorTitle || 'Delivery failed'}
                  </p>
                </div>
                <ResendAssignButton
                  row={userDetailModal}
                  sendingId={resendingAssignId}
                  onResend={handleResendAssign}
                />
              </div>
            )}
            <ModalDetailRow
              label="Decline Reason"
              value={userDetailModal.remarkReason || '—'}
              fullWidth
            />
            <ModalDetailRow
              label="Absent Reason"
              value={userDetailModal.absentReason || '—'}
              fullWidth
            />
          </ModalDetailGrid>
        )}
      </Modal>

      <AddUserTaskModal
        open={addUserOpen}
        onClose={() => setAddUserOpen(false)}
        onSubmit={handleCreateAddUser}
        isSubmitting={createTaskMutation.isPending}
      />

      <Modal
        open={!!addTaskForm}
        onClose={() => !createTaskMutation.isPending && setAddTaskForm(null)}
        title="Add Task"
        size="xl"
        headerRight={
          addTaskForm ? (
            <span className="text-lg font-medium text-amber-800 tabular-nums whitespace-nowrap">
              {addTaskForm.dateLabel}
            </span>
          ) : null
        }
        footer={
          <div className="flex justify-end gap-3 max-md:flex-col">
            <button
              type="button"
              onClick={() => setAddTaskForm(null)}
              disabled={createTaskMutation.isPending}
              className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 max-md:w-full"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleCreateAddTask}
              disabled={
                createTaskMutation.isPending ||
                !addTaskForm?.name.trim() ||
                !addTaskForm?.start.trim() ||
                !addTaskForm?.end.trim()
              }
              className={`${ui.btnPrimary} max-md:w-full`}
            >
              {createTaskMutation.isPending ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Creating…
                </>
              ) : (
                'Create'
              )}
            </button>
          </div>
        }
      >
        {addTaskForm && (
          <ModalDetailGrid>
            <ModalDetailRow label="User Name" value={addTaskForm.userName} />
            <ModalDetailRow label="User Number" value={addTaskForm.userNumber} />
            <div className="sm:col-span-2 rounded-xl border border-gray-100 bg-white px-4 py-3.5 shadow-sm">
              <p className="mb-1.5 text-sm font-medium text-gray-500">Task name</p>
              <input
                type="text"
                value={addTaskForm.name}
                onChange={(e) =>
                  setAddTaskForm((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                }
                placeholder="Task name"
                className={ui.inputEditable}
              />
            </div>
            <div className="rounded-xl border border-gray-100 bg-white px-4 py-3.5 shadow-sm">
              <p className="mb-1.5 text-sm font-medium text-gray-500">Start time</p>
              <input
                type="text"
                value={addTaskForm.start}
                onChange={(e) =>
                  setAddTaskForm((prev) => (prev ? { ...prev, start: e.target.value } : prev))
                }
                placeholder="e.g. 9am"
                className={ui.inputEditable}
              />
            </div>
            <div className="rounded-xl border border-gray-100 bg-white px-4 py-3.5 shadow-sm">
              <p className="mb-1.5 text-sm font-medium text-gray-500">End time</p>
              <input
                type="text"
                value={addTaskForm.end}
                onChange={(e) =>
                  setAddTaskForm((prev) => (prev ? { ...prev, end: e.target.value } : prev))
                }
                placeholder="e.g. 11am"
                className={ui.inputEditable}
              />
            </div>
          </ModalDetailGrid>
        )}
      </Modal>

      <Modal
        open={!!taskEditForm}
        onClose={() => !editTaskMutation.isPending && setTaskEditForm(null)}
        title="Edit Task"
        size="md"
        headerRight={
          taskEditForm ? (
            <span className="text-lg font-semibold text-amber-800 tabular-nums whitespace-nowrap">
              {taskEditForm.dateLabel}
            </span>
          ) : null
        }
        footer={
          <div className="flex justify-end gap-3 max-md:flex-col">
            <button
              type="button"
              onClick={() => setTaskEditForm(null)}
              disabled={editTaskMutation.isPending}
              className="px-4 py-2 text-sm font-medium text-white bg-red-500 rounded-lg hover:bg-red-600 disabled:opacity-50 max-md:w-full"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => taskEditForm && editTaskMutation.mutate(taskEditForm)}
              disabled={
                editTaskMutation.isPending ||
                !taskEditForm?.name.trim() ||
                !taskEditForm?.start.trim() ||
                !taskEditForm?.end.trim()
              }
              className={`${ui.btnPrimary} max-md:w-full`}
            >
              {editTaskMutation.isPending ? (
                <>
                  <Loader2 size={16} className="animate-spin" />
                  Saving…
                </>
              ) : (
                'Save'
              )}
            </button>
          </div>
        }
      >
        {taskEditForm && (
          <div className="space-y-4">
            <p className="text-sm text-gray-500">
              User: <span className="font-medium text-gray-800">{taskEditForm.userName}</span>
            </p>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Task name</span>
              <input
                type="text"
                value={taskEditForm.name}
                onChange={(e) =>
                  setTaskEditForm((prev) => (prev ? { ...prev, name: e.target.value } : prev))
                }
                className={ui.inputEditable}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-gray-700">Start time</span>
              <input
                type="text"
                value={taskEditForm.start}
                onChange={(e) =>
                  setTaskEditForm((prev) => (prev ? { ...prev, start: e.target.value } : prev))
                }
                placeholder="e.g. 9am"
                className={ui.inputEditable}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-gray-700">End time</span>
              <input
                type="text"
                value={taskEditForm.end}
                onChange={(e) =>
                  setTaskEditForm((prev) => (prev ? { ...prev, end: e.target.value } : prev))
                }
                placeholder="e.g. 11am"
                className={ui.inputEditable}
              />
            </label>
          </div>
        )}
      </Modal>

      <Modal
        open={!!taskDetailModal}
        onClose={() => setTaskDetailModal(null)}
        title={taskDetailModal?.taskName || 'Task Details'}
        size="xl"
      >
        {taskDetailModal && (
          <ModalDetailGrid>
            <ModalDetailRow label="User Name" value={taskDetailModal.userName} />
            <ModalDetailRow label="User Number" value={taskDetailModal.userNumber} />
            {taskDetailModal.date !== undefined && (
              <ModalDetailRow
                label="Date"
                value={
                  taskDetailModal.date ? formatShortDisplayDate(taskDetailModal.date) : '—'
                }
              />
            )}
            {taskDetailModal.rawStartTime !== undefined && (
              <ModalDetailRow label="Start Time" value={taskDetailModal.rawStartTime || '—'} />
            )}
            {taskDetailModal.rawEndTime !== undefined && (
              <ModalDetailRow label="End Time" value={taskDetailModal.rawEndTime || '—'} />
            )}
            {taskDetailModal.startAt !== undefined && (
              <ModalDetailRow
                label="Scheduled Start"
                value={formatModalDateTime(taskDetailModal.startAt)}
              />
            )}
            {taskDetailModal.endAt !== undefined && (
              <ModalDetailRow
                label="Scheduled End"
                value={formatModalDateTime(taskDetailModal.endAt)}
              />
            )}
            {taskDetailModal.status !== undefined && (
              <ModalDetailRow
                label="Status"
                value={formatTaskStatusLabel(taskDetailModal.status)}
                valueClassName={getTaskStatusClassName(taskDetailModal.status)}
              />
            )}
            {taskDetailModal.deliveryStatus !== undefined && (
              <ModalDetailRow
                label="Delivery"
                value={formatDeliveryStatusLabel(taskDetailModal.deliveryStatus)}
                valueClassName={getDeliveryStatusClassName(taskDetailModal.deliveryStatus)}
              />
            )}
            {taskDetailModal.sendAt !== undefined && (
              <ModalDetailRow
                label="Sent At"
                value={formatModalDateTime(taskDetailModal.sendAt)}
              />
            )}
            {taskDetailModal.howmuchComplete !== undefined && (
              <ModalDetailRow
                label="How Much Complete"
                value={taskDetailModal.howmuchComplete || '—'}
              />
            )}
            {taskDetailModal.extratTme !== undefined && (
              <ModalDetailRow
                label="Extra Time"
                value={formatExtraTime(taskDetailModal.extratTme)}
              />
            )}
            {taskDetailModal.actualTime !== undefined && (
              <ModalDetailRow label="Actual Time" value={taskDetailModal.actualTime || '—'} />
            )}
            {taskDetailModal.totalTime !== undefined && (
              <ModalDetailRow label="Total Time" value={taskDetailModal.totalTime || '—'} />
            )}
            {taskDetailModal.description !== undefined && (
              <ModalDetailRow
                label="Description"
                value={taskDetailModal.description || '—'}
                fullWidth
              />
            )}
            <ModalDetailRow
              label="Remark Reason"
              value={taskDetailModal.remarkReason ?? taskDetailModal.reason}
              fullWidth
            />
          </ModalDetailGrid>
        )}
      </Modal>
    </div>
  );
}