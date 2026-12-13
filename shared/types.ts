export type UserRole = 'admin' | 'production_manager' | 'supervisor' | 'hr';

export type ShiftType = 'single' | 'morning' | 'evening';

export type EmployeeStatus = 'active' | 'suspended' | 'transferred';

export type EmployeeAttendanceStatus =
  | 'present'
  | 'absent'
  | 'on_leave'
  | 'excused_absence'
  | 'unexcused_absence';

export type IncentiveWorkflowStatus =
  | 'pending_nomination'
  | 'nominated_by_production'
  | 'hr_approved'
  | 'hr_returned'
  | 'final_approved'
  | 'final_rejected';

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

export interface EmployeeRatingThreshold {
  id: string;
  label: string;
  minPercentage: number;
  color: 'emerald' | 'teal' | 'blue' | 'amber' | 'red';
}

export interface SystemSettings {
  facilityName: string;
  allowSupervisorEditReturned: boolean;
  allowSupervisorEditApproved: boolean;
  autoApprovalEnabled: boolean;
  autoApprovalMinScore: number;
  ratingThresholds: RatingThreshold[];
  employeeRatingThresholds?: EmployeeRatingThreshold[];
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

export interface Employee {
  id: number;
  employeeCode: string;
  fullName: string;
  departmentId: number;
  departmentName: string;
  supervisorId: number | null;
  supervisorName: string;
  fixedShift: string;
  status: EmployeeStatus;
  startDate: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeTransferRecord {
  id: number;
  employeeId: number;
  fromDepartmentId: number | null;
  fromDepartmentName: string;
  toDepartmentId: number;
  toDepartmentName: string;
  fromSupervisorName: string;
  toSupervisorName: string;
  transferDate: string;
  reason: string;
  transferredByName: string;
  createdAt: string;
}

export interface EmployeeCriterionDefinition {
  id: number;
  title: string;
  description: string;
  sortOrder: number;
}

export interface EmployeeScoreItem {
  id?: number;
  criterionId: number;
  criterionTitle: string;
  sortOrder: number;
  passed: boolean;
  reason: string;
}

export interface EmployeeAttendanceRecord {
  id: number;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentId: number;
  departmentName: string;
  supervisorId: number | null;
  supervisorName: string;
  workDate: string;
  attendanceStatus: EmployeeAttendanceStatus;
  absenceReason: string;
  recordedByUserId: number;
  recordedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeEvaluation {
  id: number;
  evaluationNumber: string;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  fixedShift: string;
  departmentId: number;
  departmentName: string;
  supervisorId: number | null;
  supervisorName: string;
  workDate: string;
  attendanceId: number | null;
  attendanceStatus: EmployeeAttendanceStatus;
  totalPoints: number;
  maxPoints: number;
  correctCount: number;
  incorrectCount: number;
  percentage: number;
  ratingLabel: string;
  ratingColor: string;
  generalNotes: string;
  improvementSuggestion: string;
  evaluatedByUserId: number;
  evaluatedByName: string;
  updatedByUserId: number;
  updatedByName: string;
  revisionCount: number;
  createdAt: string;
  updatedAt: string;
  scores: EmployeeScoreItem[];
}

export interface EmployeeEvaluationRevision {
  id: number;
  evaluationId: number;
  editedByUserId: number;
  editedByName: string;
  editedByRole: string;
  editReason: string;
  oldTotalPoints: number;
  newTotalPoints: number;
  oldPercentage: number;
  newPercentage: number;
  oldRatingLabel: string;
  newRatingLabel: string;
  oldPayloadJson: string;
  newPayloadJson: string;
  createdAt: string;
}

export interface EmployeeDailyBoardRow {
  employee: Employee;
  attendance: EmployeeAttendanceRecord | null;
  evaluation: EmployeeEvaluation | null;
}

export interface EmployeeIncentiveRecord {
  id: number | null;
  monthKey: string;
  employeeId: number;
  employeeCode: string;
  employeeName: string;
  departmentId: number;
  departmentName: string;
  supervisorName: string;
  fixedShift: string;
  employeeStatus: EmployeeStatus;
  evaluatedDaysCount: number;
  presentDaysCount: number;
  absentDaysCount: number;
  leaveDaysCount: number;
  monthlyAveragePercentage: number | null;
  monthlyAveragePoints: number | null;
  ratingLabel: string | null;
  supervisorNotesSummary: string;
  workflowStatus: IncentiveWorkflowStatus;
  productionRecommendation: string;
  suggestedAmount: number | null;
  nominatedByName: string | null;
  nominatedAt: string | null;
  hrDecision: 'pending' | 'verified' | 'returned' | null;
  hrNotes: string;
  hrReviewedByName: string | null;
  hrReviewedAt: string | null;
  finalDecisionNotes: string;
  finalDecisionByName: string | null;
  finalDecisionAt: string | null;
  updatedAt: string | null;
}

