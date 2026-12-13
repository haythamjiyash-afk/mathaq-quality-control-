export type UserRole = 'admin' | 'production_manager' | 'supervisor';

export type ShiftType = 'single' | 'morning' | 'evening';

export type ReportStatus =
  | 'draft'
  | 'submitted'
  | 'under_review'
  | 'approved'
  | 'needs_corrective_action'
  | 'rejected';

export type ApprovalMethod = 'auto' | 'manual';

export type CorrectiveActionStatus =
  | 'new'
  | 'in_progress'
  | 'completed'
  | 'not_resolved'
  | 'needs_followup';

export interface RatingThreshold {
  id: string;
  label: string;
  minScore: number;
  color: 'emerald' | 'teal' | 'blue' | 'amber' | 'red';
}

export interface SystemSettings {
  facilityName: string;
  allowSupervisorEditReturned: boolean;
  allowSupervisorEditApproved: boolean;
  autoApprovalEnabled: boolean;
  autoApprovalMinScore: number;
  ratingThresholds: RatingThreshold[];
}

export interface AuthUser {
  id: number;
  username: string;
  fullName: string;
  role: UserRole;
  supervisorId: number | null;
  isActive: boolean;
  departmentNames?: string[];
}

export interface Department {
  id: number;
  name: string;
  code: string;
  isActive: boolean;
  supervisorId: number | null;
  supervisorName: string | null;
  criteriaCount: number;
  targetCriteriaCount: number;
}

export interface EvaluationCriterion {
  id: number;
  departmentId: number;
  title: string;
  description: string;
  sortOrder: number;
  isRequired: boolean;
  isActive: boolean;
}

export interface ReportScoreItem {
  id?: number;
  snapshotCriterionId: number;
  originalCriterionId?: number | null;
  title: string;
  description: string;
  sortOrder: number;
  isRequired: boolean;
  score: number | null;
  criterionNote?: string;
}

export interface ReportAttachment {
  id?: number;
  fileName: string;
  mimeType: string;
  fileDataUrl: string;
}

export interface EvaluationReport {
  id: number;
  reportNumber: string;
  evaluationDate: string;
  evaluationTime: string;
  shift: ShiftType;
  departmentId: number;
  departmentName: string;
  supervisorId: number | null;
  supervisorName: string;
  createdByUserId: number;
  createdByName: string;
  updatedByUserId: number;
  updatedByName: string;
  criteriaAverage: number | null;
  disciplineScore: number | null;
  overallScore: number | null;
  overallPercentage: number | null;
  ratingLabel: string | null;
  ratingColor: string | null;
  notes: string;
  improvementSuggestions: string;
  status: ReportStatus;
  approvedByName?: string | null;
  approvedAt?: string | null;
  approvalMethod?: ApprovalMethod | null;
  reviewReason?: string | null;
  submittedAt?: string | null;
  hasCriticalFoodSafetyViolation?: boolean;
  requiresManagerReview?: boolean;
  createdAt: string;
  updatedAt: string;
  scores?: ReportScoreItem[];
  attachments?: ReportAttachment[];
}

export interface ApprovalLogEntry {
  id: number;
  reportId: number;
  reportNumber: string;
  departmentId: number;
  departmentName: string;
  supervisorName: string;
  submittedAt: string | null;
  approvedAt: string | null;
  approvalMethod: ApprovalMethod;
  decisionStatus: ReportStatus;
  reviewReason: string | null;
  actorUserId: number | null;
  actorName: string;
  createdAt: string;
}

export interface CorrectiveAction {
  id: number;
  actionCode: string;
  reportId: number | null;
  reportNumber?: string | null;
  departmentId: number;
  departmentName: string;
  problemDescription: string;
  rootCause: string;
  requiredAction: string;
  responsiblePerson: string;
  recordedDate: string;
  targetDate: string;
  status: CorrectiveActionStatus;
  followupNotes: string;
  verificationResult: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  isOverdue: boolean;
}

export interface AuditLogEntry {
  id: number;
  userId: number;
  userName: string;
  userRole: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
  createdAt: string;
}

export interface SupervisorSummary {
  id: number;
  userId: number;
  username: string;
  displayName: string;
  phone: string;
  notes: string;
  isActive: boolean;
  departmentIds: number[];
  departmentNames: string[];
}

export interface DashboardData {
  kpis: {
    totalActiveDepartments: number;
    submittedReportsCount: number;
    approvedReportsCount: number;
    autoApprovedReportsCount?: number;
    underReviewReportsCount?: number;
    rejectedReportsCount?: number;
    facilityAverageScore: number | null;
    facilityAveragePercentage: number | null;
    dailyReportsCount: number;
    weeklyReportsCount: number;
    monthlyReportsCount: number;
    overdueActionsCount: number;
    openActionsCount: number;
  };
  topDepartments: Array<{
    departmentId: number;
    departmentName: string;
    averageScore: number;
    averagePercentage: number;
    evaluationsCount: number;
  }>;
  needsImprovementDepartments: Array<{
    departmentId: number;
    departmentName: string;
    averageScore: number;
    averagePercentage: number;
    evaluationsCount: number;
  }>;
  recentApprovedReports?: Array<{
    id: number;
    reportNumber: string;
    departmentId: number;
    departmentName: string;
    supervisorName: string;
    overallScore: number | null;
    overallPercentage: number | null;
    ratingLabel: string | null;
    approvalMethod: ApprovalMethod | null;
    approvedByName: string | null;
    approvedAt: string | null;
    evaluationDate: string;
  }>;
  departmentRows: Array<{
    departmentId: number;
    departmentName: string;
    supervisorName: string;
    evaluationsCount: number;
    approvedCount: number;
    averageScore: number | null;
    averagePercentage: number | null;
    ratingLabel: string | null;
    ratingColor: string | null;
    lastEvaluationDate: string | null;
    topHighlightNote: string | null;
    openCorrectiveActions: number;
    overdueCorrectiveActions: number;
  }>;
  trendSeries: Array<{
    date: string;
    averageScore: number;
    reportsCount: number;
  }>;
  overdueActions: CorrectiveAction[];
}
