import { apiClient } from '@/lib/api/client';
import { formatTaskTabDate, IST_OFFSET_MS } from '@/lib/utils/taskTabDate';

export type PresetTimeRange =
  | 'today'
  | 'tomorrow'
  | 'yesterday'
  | 'thisweek'
  | 'lastweek'
  | 'thismonth'
  | 'lastmonth'
  | 'thisyear';

/** Preset range or calendar label from task cards (`DD-MM-YYYY`). */
export type TimeRange = PresetTimeRange | string;

const CALENDAR_DATE_LABEL_RE = /^\d{1,2}-\d{1,2}-\d{4}$/;

export function isCalendarDateLabel(value: string): boolean {
  return CALENDAR_DATE_LABEL_RE.test(value.trim());
}

export const TIME_RANGE_OPTIONS: { value: PresetTimeRange; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'tomorrow', label: 'Tomorrow' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'thisweek', label: 'This Week' },
  { value: 'lastweek', label: 'Last Week' },
  { value: 'thismonth', label: 'This Month' },
  { value: 'lastmonth', label: 'Last Month' },
  { value: 'thisyear', label: 'This Year' },
];

export function getTimeRangeOptions(current?: TimeRange): { value: TimeRange; label: string }[] {
  if (
    current &&
    isCalendarDateLabel(current) &&
    !TIME_RANGE_OPTIONS.some((option) => option.value === current)
  ) {
    return [{ value: current, label: formatTaskTabDate(current) }, ...TIME_RANGE_OPTIONS];
  }
  return TIME_RANGE_OPTIONS;
}

export interface TaskCardData {
  inProgress: number;
  delayedTask: number;
  complete: number;
  remarkTask: number;
  cancelledTask: number;
  totalTask: number;
  presentDays?: number;
  absentDays?: number;
  notSendTask?: number;
}

export interface UserCardData {
  accept: number;
  decline: number;
  remaining: number;
  attented: number;
  totaluser: number;
}

export interface DashboardTask {
  id: string;
  name: string;
  rawStartTime: string;
  rawEndTime: string;
  status: string;
  remarkReason: string | null;
  extratTme: number | null;
  howmuchComplete: string | null;
  startAt: string;
  endAt: string;
  date?: string;
  user?: { name: string; number: string };
}

export interface TaskTableUserTask {
  id: string;
  name: string;
  description: string | null;
  rawStartTime: string;
  rawEndTime: string;
  startAt: string;
  endAt: string;
  status: string;
  finaldecision: string | null;
  remarkReason: string | null;
  extratTme: number | null;
  howmuchComplete: string | null;
  actualTime: string | null;
  totalTime: string | null;
  deliveryStatus: string | null;
  sendAt: string | null;
  completedAt: string | null;
  date: string;
}

export interface TaskTableUserGroup {
  userId: string;
  name: string;
  number: string;
  managerName: string;
  managerMobile: string;
  tasks: TaskTableUserTask[];
}

export interface DashboardDailyTask {
  id: string;
  userId: string;
  status: string | null;
  finaldecision: string | null;
  remarkReason: string | null;
  absentReason: string | null;
  deliveryStatus: string | null;
  date: string;
  user?: { name: string; number: string };
  /** Pending failed "assignTask" message; null when nothing to re-send. */
  assignRetry: AssignRetryInfo | null;
}

export interface AssignRetryInfo {
  failedAt: string;
  errorTitle: string | null;
  retryCount: number;
  /** User's 24h window open → re-send allowed (non-template). */
  windowOpen: boolean;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export type TaskStatusFilter =
  | 'all'
  | 'remark'
  | 'inprogress'
  | 'pending'
  | 'completed'
  | 'cancelled'
  | 'delayed'
  | 'notsend';

export type UserStatusFilter = 'all' | 'accept' | 'remaining' | 'decline';

type TableQuery = {
  page?: number;
  limit?: number;
  search?: string;
  time: TimeRange;
  status?: TaskStatusFilter;
  userId?: string;
};

export type DashboardUserOption = {
  id: string;
  name: string;
  number: string;
};

type UserTableQuery = {
  page?: number;
  limit?: number;
  search?: string;
  time: TimeRange;
  status?: UserStatusFilter;
};

/** Show date column for multi-day ranges (not a single calendar day). */
export function showsDateColumn(time: TimeRange): boolean {
  if (isCalendarDateLabel(time)) return false;
  return time !== 'today' && time !== 'tomorrow' && time !== 'yesterday';
}

export { formatShortDisplayDate } from '@/lib/utils/taskTabDate';

export async function fetchTaskCards(
  time: TimeRange,
  filters?: { status?: TaskStatusFilter; userId?: string },
) {
  const { data } = await apiClient.get<{ data: TaskCardData }>('/admin/dashboard/task-cards', {
    params: {
      time,
      status: filters?.status,
      userId: filters?.userId,
    },
  });
  return data.data;
}

export async function searchDashboardUsers(search: string) {
  const { data } = await apiClient.get<{ users: DashboardUserOption[] }>(
    '/admin/dashboard/users',
    { params: { search } },
  );
  return data.users;
}

export async function fetchTaskTable(query: TableQuery) {
  const { data } = await apiClient.get<{
    tasks: DashboardTask[];
    groupedByUser?: TaskTableUserGroup[];
    pagination: PaginationMeta;
  }>('/admin/dashboard/task-table', { params: query });
  return data;
}

export async function resendFailedAssign(dailyTaskId: string) {
  const { data } = await apiClient.post<{ success: boolean; status: number; message: string }>(
    `/admin/dashboard/daily-tasks/${dailyTaskId}/resend-assign`,
  );
  return data;
}

export async function fetchUserCards(time: TimeRange) {
  const { data } = await apiClient.get<{ data: UserCardData }>('/admin/dashboard/user-cards', {
    params: { time },
  });
  return data.data;
}

export type ReportFileFormat = 'xlsx' | 'pdf';

function reportDateLabel(time: TimeRange): string {
  if (isCalendarDateLabel(time)) return time.trim();

  const ist = new Date(Date.now() + IST_OFFSET_MS);
  const shiftDays = time === 'yesterday' ? -1 : time === 'tomorrow' ? 1 : 0;
  ist.setUTCDate(ist.getUTCDate() + shiftDays);

  const day = String(ist.getUTCDate()).padStart(2, '0');
  const month = String(ist.getUTCMonth() + 1).padStart(2, '0');
  return `${day}-${month}-${ist.getUTCFullYear()}`;
}

export async function downloadTaskReport(
  time: TimeRange,
  format: ReportFileFormat = 'xlsx',
): Promise<void> {
  const response = await apiClient.get('/admin/report/tasks', {
    params: { time, format },
    responseType: 'blob',
  });

  const blob = new Blob([response.data], {
    type: format === 'pdf'
      ? 'application/pdf'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });

  const disposition = response.headers['content-disposition'];
  const filenameMatch =
    typeof disposition === 'string' ? /filename="([^"]+)"/.exec(disposition) : null;
  const filename = filenameMatch?.[1] ?? `report_${reportDateLabel(time)}.${format}`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export async function fetchUserTable(query: UserTableQuery) {
  const { data } = await apiClient.get<{
    dailyTasks: DashboardDailyTask[];
    pagination: PaginationMeta;
  }>('/admin/dashboard/user-table', { params: query });
  return data;
}
