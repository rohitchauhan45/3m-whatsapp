import { NextFunction, Request, Response, Router } from "express";
import { AppError } from "../../../libraries/error-handling/AppError";
import { authenticateToken, requireAdmin } from "../../../middlewares/jwt";
import { normalizeSheetDate } from "../../../libraries/util/Task/readfromxl";
import { resendFailedAssignTask } from "../../Task/Assign/service";
import {
    searchDashboardUsers,
    taskCardDetails,
    taskTable,
    userCardDetails,
    usertable,
    type timeRange,
    type PresetTimeRange,
    type UserStatusFilter,
    type TaskTableStatusFilter,
} from "./service";
import {
    conversationMessages,
    conversationTable,
    messageCardDetails,
    type ConversationStatusFilter,
    type MessageDirectionFilter,
    type MessageTimeRange,
} from "./messages";

const TIME_RANGES: PresetTimeRange[] = [
    "today",
    "tomorrow",
    "yesterday",
    "thisweek",
    "lastweek",
    "thismonth",
    "lastmonth",
    "thisyear",
];

function parseTimeRange(raw: unknown): timeRange {
    const value = String(raw ?? "today").trim();
    if (TIME_RANGES.includes(value as PresetTimeRange)) {
        return value as PresetTimeRange;
    }
    if (normalizeSheetDate(value)) {
        return value;
    }
    throw new AppError(
        "Validation error",
        `Invalid time range. Use: ${TIME_RANGES.join(", ")} or DD-MM-YYYY`,
        400,
    );
}

/** Task dashboard allows "all" (no date filter). Other tabs stay on a real range. */
function parseTaskTimeRange(raw: unknown): timeRange {
    if (String(raw ?? "today").trim().toLowerCase() === "all") return "all";
    return parseTimeRange(raw);
}

function parseOptionalUserId(raw: unknown): string | undefined {
    if (typeof raw !== "string") return undefined;
    const value = raw.trim();
    if (!value || value.length > 64) return undefined;
    return value;
}

/** Message tab also allows "all" (no date filter). */
function parseMessageTimeRange(raw: unknown): MessageTimeRange {
    if (String(raw ?? "").trim().toLowerCase() === "all") return "all";
    return parseTimeRange(raw);
}

function parseTaskStatusFilter(raw: unknown): TaskTableStatusFilter | undefined {
    if (typeof raw !== "string" || !raw.trim()) return undefined;
    const value = raw.trim().toLowerCase();
    if (value === "all") return "all";
    if (value === "remark") return "remark";
    if (value === "completed" || value === "complete") return "completed";
    if (value === "cancelled") return "cancelled";
    if (value === "delayed") return "delayed";
    if (value === "ontrack" || value === "inprogress") return "inprogress";
    if (value === "pending") return "pending";
    if (value === "notsend" || value === "not_send" || value === "noaction") return "notsend";
    throw new AppError(
        "Validation error",
        "Invalid status. Use: all, remark, inprogress, pending, completed, cancelled, delayed, notsend",
        400
    );
}

function parseUserStatusFilter(raw: unknown): UserStatusFilter | undefined {
    if (typeof raw !== "string" || !raw.trim()) return undefined;
    const value = raw.trim().toLowerCase();
    if (value === "all") return "all";
    if (value === "accept") return "accept";
    if (value === "remaining") return "remaining";
    if (value === "decline") return "decline";
    throw new AppError(
        "Validation error",
        "Invalid status. Use: all, accept, remaining, decline",
        400
    );
}

function parseConversationStatusFilter(raw: unknown): ConversationStatusFilter | undefined {
    if (typeof raw !== "string" || !raw.trim()) return undefined;
    const value = raw.trim().toLowerCase();
    if (value === "all") return "all";
    if (value === "open") return "open";
    if (value === "expired") return "expired";
    if (value === "failed") return "failed";
    throw new AppError(
        "Validation error",
        "Invalid status. Use: all, open, expired, failed",
        400,
    );
}

export const routes = (): Router => {
    const router = Router();

    router.get(
        "/task-cards",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const result = await taskCardDetails(parseTaskTimeRange(req.query.time), undefined, {
                    status: parseTaskStatusFilter(req.query.status),
                    userId: parseOptionalUserId(req.query.userId),
                });
                return res.status(result.status).json(result);
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/task-table",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const page = req.query.page ? Number(req.query.page) : 1;
                const limit = req.query.limit ? Number(req.query.limit) : 10;
                const search = typeof req.query.search === "string" ? req.query.search : undefined;
                const status = parseTaskStatusFilter(req.query.status);
                const userId = parseOptionalUserId(req.query.userId);
                const result = await taskTable(
                    { page, limit, search, status, userId },
                    parseTaskTimeRange(req.query.time)
                );
                return res.status(200).json({ success: true, status: 200, ...result });
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/user-cards",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const result = await userCardDetails(parseTimeRange(req.query.time));
                return res.status(result.status).json(result);
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/user-table",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const page = req.query.page ? Number(req.query.page) : 1;
                const limit = req.query.limit ? Number(req.query.limit) : 10;
                const search = typeof req.query.search === "string" ? req.query.search : undefined;
                const status = parseUserStatusFilter(req.query.status);
                const result = await usertable(
                    { page, limit, search, status },
                    parseTimeRange(req.query.time)
                );
                return res.status(200).json({ success: true, status: 200, ...result });
            } catch (error) {
                next(error);
            }
        },
    );

    router.post(
        "/daily-tasks/:id/resend-assign",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const result = await resendFailedAssignTask(req.params.id);
                return res.status(result.status).json(result);
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/users",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const search = typeof req.query.search === "string" ? req.query.search : "";
                const users = await searchDashboardUsers(search);
                return res.status(200).json({ success: true, status: 200, users });
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/message-cards",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const result = await messageCardDetails(parseMessageTimeRange(req.query.time));
                return res.status(result.status).json(result);
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/message-table",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const page = req.query.page ? Number(req.query.page) : 1;
                const limit = req.query.limit ? Number(req.query.limit) : 10;
                const search = typeof req.query.search === "string" ? req.query.search : undefined;
                const status = parseConversationStatusFilter(req.query.status);
                const result = await conversationTable(
                    { page, limit, search, status },
                    parseMessageTimeRange(req.query.time),
                );
                return res.status(200).json({ success: true, status: 200, ...result });
            } catch (error) {
                next(error);
            }
        },
    );

    router.get(
        "/conversations/:id/messages",
        authenticateToken,
        requireAdmin,
        async (req: Request, res: Response, next: NextFunction) => {
            try {
                const page = req.query.page ? Number(req.query.page) : 1;
                const limit = req.query.limit ? Number(req.query.limit) : 10;
                const search = typeof req.query.search === "string" ? req.query.search : undefined;
                const rawDirection =
                    typeof req.query.direction === "string" ? req.query.direction : "";
                const direction: MessageDirectionFilter =
                    rawDirection === "incoming" || rawDirection === "outgoing"
                        ? rawDirection
                        : "all";
                const result = await conversationMessages(req.params.id, {
                    page,
                    limit,
                    search,
                    direction,
                });
                return res.status(200).json({ success: true, status: 200, ...result });
            } catch (error) {
                next(error);
            }
        },
    );

    return router;
};
