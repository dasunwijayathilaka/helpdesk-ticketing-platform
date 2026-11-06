export type Role = 'admin' | 'agent' | 'customer';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  isActive?: boolean;
}

export type TicketStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
export type TicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TicketCategory = 'bug' | 'question' | 'feature' | 'billing' | 'access' | 'other';

export const STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed'
};

export const PRIORITY_LABELS: Record<TicketPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent'
};

export const CATEGORY_LABELS: Record<TicketCategory, string> = {
  bug: 'Bug',
  question: 'Question',
  feature: 'Feature request',
  billing: 'Billing',
  access: 'Access',
  other: 'Other'
};

export const PRIORITIES: TicketPriority[] = ['low', 'normal', 'high', 'urgent'];
export const STATUSES: TicketStatus[] = ['open', 'in_progress', 'resolved', 'closed'];
export const CATEGORIES: TicketCategory[] = ['bug', 'question', 'feature', 'billing', 'access', 'other'];

export interface TicketListItem {
  id: string;
  ticket_no: number;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
  requester_id: string;
  assignee_id: string | null;
  requester_name: string;
  requester_email: string;
  assignee_name: string | null;
  comment_count: number;
  /** Staff only - omitted for customers. */
  note_count?: number;
}

export interface TicketDetail extends TicketListItem {
  body: string;
  /** Staff only - omitted for customers. */
  assignee_email?: string;
}

export interface TicketComment {
  id: string;
  ticket_id: string;
  author_id: string;
  body: string;
  is_internal: boolean;
  created_at: string;
  author_name: string;
  author_role: Role;
}

export type TicketEventType = 'created' | 'commented' | 'note_added' | 'status_changed' | 'priority_changed' | 'assigned';

export interface TicketEvent {
  id: string;
  ticket_id: string;
  actor_id: string | null;
  type: TicketEventType;
  from_value: string | null;
  to_value: string | null;
  created_at: string;
  actor_name: string | null;
}

export interface RecentTicket {
  id: string;
  ticket_no: number;
  subject: string;
  status: TicketStatus;
  priority: TicketPriority;
  category: TicketCategory;
  created_at: string;
  updated_at: string;
  requester_name: string;
  assignee_name: string | null;
}

export interface Dashboard {
  scope: 'all' | 'mine';
  counts: {
    total: number;
    open: number;
    in_progress: number;
    resolved: number;
    closed: number;
    unassigned: number;
    urgent: number;
    /** Staff only - tickets assigned to the caller. */
    mine?: number;
  };
  priority: Record<string, number>;
  category: Record<string, number>;
  recent: RecentTicket[];
  /** Staff only - open workload per active agent. */
  workload?: { id: string; displayName: string; open: number; total: number }[];
}

export interface AgentOption {
  id: string;
  displayName: string;
}
