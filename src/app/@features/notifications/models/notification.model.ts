export interface INotification {
  id: string;
  title: string;
  message: string;
  createdAt: Date;
  status: 'READ' | 'UNREAD';
  /** The result this notification is about (when result-related). */
  relatedResult?: string | { _id: string } | null;
  /** Deep-link context set by the backend. */
  meta?: INotificationMeta;
}

/** Routing context the backend attaches so a notification/activity can deep-link. */
export interface INotificationMeta {
  /** What the notification points at. Absent → not navigable (legacy). */
  type?:
    | 'result'
    | 'moderation'
    | 'transfer'
    | 'message'
    | 'dvc-result'
    | 'correction'
    | 'old-result'
    | 'earlier-result';
  /** For `result` — the result's status at the time (drives the target page). */
  status?: string;
  /** For `moderation` — the moderation id to open. */
  moderationId?: string;
  /** For `transfer` — the department-transfer request to open. */
  transferId?: string;
  /** For `dvc-result` — the DVC sheet to open (absent for a batch). */
  submissionId?: string;
  /** For `correction` — the result correction to open (absent for a batch). */
  correctionId?: string;
  /**
   * For `old-result` — a department office's old result sheet (2026-12-13);
   * for `earlier-result` — a Course Advisor's sheet of earlier results.
   */
  sheetId?: string;
  /** On `type: 'message'` (announcements and new messages). */
  conversationId?: string;
  [key: string]: unknown;
}
