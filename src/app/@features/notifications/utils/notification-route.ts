import { INotification } from '../models/notification.model';

/** A resolved deep-link: router `commands` + optional `queryParams`. */
export interface NotificationRoute {
  commands: unknown[];
  queryParams?: Record<string, string>;
}

/** Normalise a result ref (string id or populated `{ _id }`) to its id. */
function resultId(
  ref: string | { _id: string } | null | undefined
): string | null {
  if (!ref) return null;
  return typeof ref === 'object' ? ref._id : ref;
}

/**
 * Single source of truth for where a notification / recent-activity item
 * navigates when clicked. Used by both the notification panel and the
 * dashboard's Recent Activity list. Returns null when the item isn't
 * navigable (e.g. legacy notifications with no `meta.type`).
 */
export function notificationRoute(
  notification: INotification
): NotificationRoute | null {
  const meta = notification.meta;

  switch (meta?.type) {
    case 'result': {
      const id = resultId(notification.relatedResult);
      if (!id || !meta.status) return null;
      return {
        commands: ['/result-management/edit-results'],
        queryParams: { resultId: id, status: meta.status },
      };
    }
    case 'moderation': {
      if (!meta.moderationId) return null;
      return { commands: ['/moderation', meta.moderationId] };
    }
    case 'transfer': {
      if (!meta.transferId) return null;
      return { commands: ['/transfers', meta.transferId] };
    }
    case 'dvc-result':
      // A sheet on its way to (or back from) the DVC.
      return {
        commands: meta.submissionId
          ? ['/dvc-results', meta.submissionId]
          : ['/dvc-results'],
      };
    case 'correction':
      // A result correction on its way up the chain (2026-12-09).
      return {
        commands: meta.correctionId
          ? ['/result-corrections', meta.correctionId]
          : ['/result-corrections'],
      };
    case 'old-result':
      // An old result sheet the department office sent the Head (2026-12-13).
      return {
        commands: meta.sheetId
          ? ['/department-office/sheets', meta.sheetId]
          : ['/department-office'],
      };
    case 'earlier-result':
      // A Course Advisor's earlier results, to or from the Head (2026-12-26).
      return {
        commands: meta.sheetId
          ? ['/earlier-results/sheets', meta.sheetId]
          : ['/earlier-results'],
      };
    case 'message':
      // Announcements arrive as notifications too; they open the Messages
      // page, where the thread sits at the top with its unread pill.
      return { commands: ['/messages'] };
    default:
      return null;
  }
}
