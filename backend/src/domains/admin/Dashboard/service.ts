import {
    DailyTask,
    onTrackStatus,
    Prisma,
    Task,
    TaskFinalStatus,
    TaskStaus,
} from "@prisma/client";
import { prisma } from "../../../libraries/db";
import { AppError } from "../../../libraries/error-handling/AppError";
import logger from "../../../libraries/log/logger";
import { convertTimeRangeintoDate } from "../../../libraries/util/Admin/timing";
import { IST_OFFSET_MS } from "../../../libraries/util/Task/istDate";
import { notifyAdminError } from "../../../libraries/util/notifyAdminError";
import { isAssignRetryPending } from "../../Task/Assign/service";

export type PresetTimeRange =
    | "today"
    | "tomorrow"
    | "yesterday"
    | "thisweek"
    | "lastweek"
    | "thismonth"
    | "lastmonth"
    | "thisyear";

/** Preset range or calendar label from task cards (`DD-MM-YYYY`). */
export type timeRange = PresetTimeRange | string;

interface PaginationResult {
    tasks: (Task & { date: Date })[];
    groupedByUser?: TaskTableUserGroup[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

export type TaskTableUserTask = {
    id: string;
    name: string;
    description: string | null;
    rawStartTime: string;
    rawEndTime: string;
    startAt: Date;
    endAt: Date;
    status: TaskStaus | TaskFinalStatus;
    finaldecision: TaskFinalStatus | null;
    remarkReason: string | null;
    howmuchComplete: string | null;
    actualTime: string | null;
    extratTme: number | null;
    totalTime: string | null;
    deliveryStatus: string | null;
    sendAt: Date | null;
    completedAt: Date | null;
    date: Date;
};

export type TaskTableUserGroup = {
    userId: string;
    name: string;
    number: string;
    managerName: string;
    managerMobile: string;
    tasks: TaskTableUserTask[];
};

/** Pending failed "assignTask" message for this DailyTask (RetryFailedMessage). */
export type AssignRetryInfo = {
    failedAt: Date;
    errorTitle: string | null;
    retryCount: number;
    /** User's 24h window open → admin can re-send without template. */
    windowOpen: boolean;
};

export type UserTableRow = DailyTask & {
    user?: { name: string; number: string };
    assignRetry: AssignRetryInfo | null;
};

interface UserTablePaginationResult {
    dailyTasks: UserTableRow[];
    pagination: {
        page: number;
        limit: number;
        total: number;
        totalPages: number;
    };
}

export type UserStatusFilter = "all" | "accept" | "remaining" | "decline";

function buildUserTableStatusWhere(
    statusFilter: UserStatusFilter
): Prisma.DailyTaskWhereInput {
    switch (statusFilter) {
        case "all":
            return {};
        case "accept":
            return { status: "accept" };
        case "decline":
            return { status: "decline" };
        case "remaining":
            return { OR: [{ status: "remaining" }, { status: null }] };
        default:
            return { OR: [{ status: "remaining" }, { status: null }] };
    }
}

function taskDateFilter(time: timeRange): Prisma.DateTimeFilter | undefined {
    if (time.trim().toLowerCase() === "all") return undefined;
    return convertTimeRangeintoDate(time);
}

/** Attendance rows use real timestamps, so shift the calendar bounds into IST. */
function attendanceDateFilter(time: timeRange): Prisma.DateTimeFilter | undefined {
    const dateFilter = taskDateFilter(time);
    if (!dateFilter) return undefined;
    const gte = dateFilter.gte instanceof Date ? dateFilter.gte : undefined;
    const lte = dateFilter.lte instanceof Date ? dateFilter.lte : undefined;
    if (!gte || !lte) return undefined;
    return {
        gte: new Date(gte.getTime() - IST_OFFSET_MS),
        lte: new Date(lte.getTime() - IST_OFFSET_MS),
    };
}

function andTaskWhere(
    base: Prisma.TaskWhereInput,
    extra: Prisma.TaskWhereInput,
): Prisma.TaskWhereInput {
    return { AND: [base, extra] };
}

export const taskCardDetails = async (
    time: timeRange,
    managerId?: string,
    filters?: { status?: TaskTableStatusFilter; userId?: string },
) => {
    try {
        const dateFilter = taskDateFilter(time);
        const statusWhere = buildTaskTableStatusWhere(filters?.status ?? "all");
        const baseWhere: Prisma.TaskWhereInput = {
            deletedAt: null,
            ...(dateFilter ? { startAt: dateFilter } : {}),
            ...(filters?.userId ? { userId: filters.userId } : {}),
            dailyTask: {
                deletedAt: null,
            },
            ...(managerId
                ? { user: { parentId: managerId, deletedAt: null } }
                : {}),
            ...statusWhere,
        };

        const attendanceWhen = attendanceDateFilter(time);
        const [inProgress, delayed, complete, remark, cancelled, pending, totaltask, presentDays, absentDays, notSendTask] =
            await Promise.all([
            prisma.task.count({
                where: andTaskWhere(baseWhere, {
                    finaldecision: null,
                    status: { in: [TaskStaus.inProgress] },
                }),
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, {
                    finaldecision: null,
                    extratTme: { not: null, gt: 0 },
                }),
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, { finaldecision: TaskFinalStatus.completed }),
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, { finaldecision: null, status: TaskStaus.remark }),
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, { finaldecision: TaskFinalStatus.cancelled }),
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, { finaldecision: null, status: TaskStaus.pending }),
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, {
                    OR: [{ status: { notIn: [TaskStaus.deleted] } }],
                }),
            }),
            prisma.attendence.count({
                where: {
                    deletedAt: null,
                    ...(filters?.userId ? { userId: filters.userId } : {}),
                    ...(attendanceWhen ? { createdAt: attendanceWhen } : {}),
                },
            }),
            prisma.dailyTask.count({
                where: {
                    deletedAt: null,
                    finaldecision: onTrackStatus.absent,
                    ...(dateFilter ? { date: dateFilter } : {}),
                    ...(filters?.userId ? { userId: filters.userId } : {}),
                    user: { deletedAt: null },
                },
            }),
            prisma.task.count({
                where: andTaskWhere(baseWhere, {
                    finaldecision: null,
                    status: TaskStaus.notSend,
                }),
            }),
        ]);

        const data = {
            inProgress,
            delayedTask: delayed,
            complete,
            remarkTask: remark,
            cancelledTask: cancelled,
            pendingTask: pending,
            totalTask: totaltask,
            presentDays,
            absentDays,
            notSendTask,
        };

        return {
            status: 200,
            message: "Dashboard card summary get successfully",
            data,
        }

    } catch (error) {
        logger.error("Error in Admin-Dashboard detalis !", error)
        await notifyAdminError("Admin Dashboard summary");
        throw new AppError("Internal server Error while Fetch Dashboard summary", error.message)
    }
};

export type TaskTableStatusFilter =
    | "all"
    | "pending"
    | "delayed"
    | "inprogress"
    | "remark"
    | "completed"
    | "cancelled"
    | "notsend";

function buildTaskTableStatusWhere(
    statusFilter: TaskTableStatusFilter,
): Prisma.TaskWhereInput {
    if (statusFilter === "all") return {};
    if (statusFilter === "pending") return { finaldecision: null, status: TaskStaus.pending };
    if (statusFilter === "delayed") return { finaldecision: null, extratTme: { not: null, gt: 0 } };
    if (statusFilter === "inprogress") {
        return { finaldecision: null, status: { in: [TaskStaus.inProgress] } };
    }
    if (statusFilter === "remark") return { finaldecision: null, status: TaskStaus.remark };
    if (statusFilter === "completed") return { finaldecision: TaskFinalStatus.completed };
    if (statusFilter === "cancelled") return { finaldecision: TaskFinalStatus.cancelled };
    if (statusFilter === "notsend") return { finaldecision: null, status: TaskStaus.notSend };
    return {};
}

function buildTaskTableSearchWhere(searchTerm: string): Prisma.TaskWhereInput {
    return {
        OR: [
            { name: { contains: searchTerm, mode: "insensitive" } },
            { description: { contains: searchTerm, mode: "insensitive" } },
            {
                user: {
                    deletedAt: null,
                    OR: [
                        { name: { contains: searchTerm, mode: "insensitive" } },
                        { number: { contains: searchTerm, mode: "insensitive" } },
                    ],
                },
            },
        ],
    };
}

async function taskTableGroupedByUser(
    query: {
        page?: number;
        limit?: number;
        search?: string;
        status?: TaskTableStatusFilter;
        userId?: string;
    },
    time: timeRange,
): Promise<PaginationResult> {
    const page = query.page || 1;
    const limit = query.limit || 10;
    const skip = (page - 1) * limit;
    const searchTerm = query.search?.trim() || "";
    const dateFilter = taskDateFilter(time);
    const statusFilter = query.status ?? "remark";

    const where: Prisma.TaskWhereInput = {
        deletedAt: null,
        ...(query.userId ? { userId: query.userId } : {}),
        dailyTask: {
            deletedAt: null,
            ...(dateFilter ? { date: dateFilter } : {}),
        },
        ...buildTaskTableStatusWhere(statusFilter),
        ...(searchTerm ? buildTaskTableSearchWhere(searchTerm) : {}),
    };

    const taskRows = await prisma.task.findMany({
        where,
        orderBy: [{ user: { name: "asc" } }, { startAt: "asc" }],
        include: {
            user: {
                select: {
                    id: true,
                    name: true,
                    number: true,
                    parent: { select: { name: true, number: true } },
                },
            },
            dailyTask: { select: { date: true, remarkReason: true } },
        },
    });

    const groupMap = new Map<string, TaskTableUserGroup>();

    for (const { dailyTask, user, ...taskRow } of taskRows) {
        const existing = groupMap.get(taskRow.userId);
        const taskItem: TaskTableUserTask = {
            id: taskRow.id,
            name: taskRow.name,
            description: taskRow.description,
            rawStartTime: taskRow.rawStartTime,
            rawEndTime: taskRow.rawEndTime,
            startAt: taskRow.startAt,
            endAt: taskRow.endAt,
            status: taskRow.finaldecision ?? taskRow.status,
            finaldecision: taskRow.finaldecision,
            remarkReason: taskRow.remarkReason ?? dailyTask.remarkReason,
            extratTme: taskRow.extratTme,
            howmuchComplete: taskRow.howmuchComplete,
            actualTime: taskRow.actualTime,
            totalTime: taskRow.totalTime,
            deliveryStatus: taskRow.deliveryStatus,
            sendAt: taskRow.sendAt,
            completedAt: taskRow.completedAt,
            date: dailyTask.date,
        };

        if (existing) {
            existing.tasks.push(taskItem);
        } else {
            groupMap.set(taskRow.userId, {
                userId: taskRow.userId,
                name: user.name,
                number: user.number,
                managerName: user.parent?.name ?? "",
                managerMobile: user.parent?.number ?? "",
                tasks: [taskItem],
            });
        }
    }

    const allGroups = Array.from(groupMap.values());
    const total = allGroups.length;
    const totalPages = Math.ceil(total / limit) || 1;
    const groupedByUser = allGroups.slice(skip, skip + limit);

    return {
        tasks: [],
        groupedByUser,
        pagination: { page, limit, total, totalPages },
    };
}

export const searchDashboardUsers = async (search: string) => {
    const term = search.trim();
    if (!term) return [];

    const digits = term.replace(/\D/g, "");
    return prisma.user.findMany({
        where: {
            deletedAt: null,
            role: "user",
            OR: [
                { name: { contains: term, mode: "insensitive" } },
                { number: { contains: digits || term } },
            ],
        },
        select: { id: true, name: true, number: true },
        orderBy: { name: "asc" },
        take: 8,
    });
};

export const taskTable = async (
    query: {
        page?: number;
        limit?: number;
        search?: string;
        status?: TaskTableStatusFilter;
        userId?: string;
    } = {},
    time: timeRange,
): Promise<PaginationResult> => {
    try {
        return await taskTableGroupedByUser(query, time);
    } catch (error) {
        logger.error("Error in fetch task table Details !", error);
        await notifyAdminError("fetch task table details");
        throw new AppError("Internal server Error while fetch the Task Table Details", error.message);
    }
};

export const userCardDetails = async (time: timeRange, managerId?: string) => {
    try {
        const dateFilter = convertTimeRangeintoDate(time);
        const dailyTaskBase: Prisma.DailyTaskWhereInput = {
            deletedAt: null,
            date: dateFilter,
            ...(managerId
                ? { user: { parentId: managerId, deletedAt: null } }
                : {}),
        };

        const [accept, decline, remaining, attented, usersInRange] = await Promise.all([
            prisma.dailyTask.count({ where: { ...dailyTaskBase, status: "accept" } }),
            prisma.dailyTask.count({ where: { ...dailyTaskBase, status: "decline" } }),
            prisma.dailyTask.count({
                where: {
                    ...dailyTaskBase,
                    OR: [{ status: "remaining" }, { status: null }],
                },
            }),
            prisma.attendence.count({
                where: {
                    type: "morning",
                    deletedAt: null,
                    createdAt: dateFilter,
                    ...(managerId
                        ? { user: { parentId: managerId, deletedAt: null } }
                        : {}),
                },
            }),
            prisma.dailyTask.findMany({
                where: dailyTaskBase,
                select: { userId: true },
                distinct: ["userId"],
            }),
        ]);

        const data = {
            accept,
            decline,
            remaining,
            attented,
            totaluser: usersInRange.length,
        };

        return {
            status: 200,
            message: "Successfully fetch the user Details",
            data,
        };
    } catch (error) {
        logger.error("Error in fetch user dailyTask Details", error);
        await notifyAdminError("fetch user dailyTask details");
        throw new AppError("Internal server Error while fetch user detalis for Dashboard", error.message);
    }
};

export const usertable = async (
    query: { page?: number; limit?: number; search?: string; status?: UserStatusFilter } = {},
    time: timeRange,
): Promise<UserTablePaginationResult> => {
    try {
        const page = query.page || 1;
        const limit = query.limit || 10;
        const skip = (page - 1) * limit;

        const searchTerm = query.search?.trim() || "";
        const dateFilter = convertTimeRangeintoDate(time);
        const statusFilter = query.status ?? "remaining";

        const where: Prisma.DailyTaskWhereInput = {
            deletedAt: null,
            date: dateFilter,
            ...buildUserTableStatusWhere(statusFilter),
            ...(searchTerm
                ? {
                    user: {
                        deletedAt: null,
                        OR: [
                            { name: { contains: searchTerm, mode: "insensitive" } },
                            { number: { contains: searchTerm, mode: "insensitive" } },
                        ],
                    },
                }
                : {}),
        };

        const [dailyTasks, total] = await Promise.all([
            prisma.dailyTask.findMany({
                where,
                skip,
                take: limit,
                orderBy: { createdAt: "asc" },
                include: {
                    user: {
                        select: {
                            name: true,
                            number: true,
                            conversation: { select: { windowExpiresAt: true }, take: 1 },
                        },
                    },
                    retryFailedMessage: {
                        select: {
                            failedAt: true,
                            errorTitle: true,
                            retryCount: true,
                            resolvedAt: true,
                        },
                    },
                },
            }),
            prisma.dailyTask.count({ where }),
        ]);

        const totalPages = Math.ceil(total / limit);
        const now = Date.now();

        const rows: UserTableRow[] = dailyTasks.map(({ user, retryFailedMessage, ...dt }) => {
            const windowExpiresAt = user?.conversation[0]?.windowExpiresAt ?? null;
            return {
                ...dt,
                user: user ? { name: user.name, number: user.number } : undefined,
                assignRetry: isAssignRetryPending(dt.deliveryStatus, retryFailedMessage, dt.date)
                    ? {
                          failedAt: retryFailedMessage?.failedAt ?? dt.updatedAt,
                          errorTitle: retryFailedMessage?.errorTitle ?? null,
                          retryCount: retryFailedMessage?.retryCount ?? 0,
                          windowOpen: windowExpiresAt != null && windowExpiresAt.getTime() > now,
                      }
                    : null,
            };
        });

        return {
            dailyTasks: rows,
            pagination: {
                page,
                limit,
                total,
                totalPages,
            },
        };
    } catch (error) {
        logger.error("Error in fetch the dailyTask details for the Admin", error);
        await notifyAdminError("fetch dailyTask details for Admin");
        throw new AppError(
            "Internal server Error while fetcht the user-table data for Dashboard",
            error.message,
        );
    }
};