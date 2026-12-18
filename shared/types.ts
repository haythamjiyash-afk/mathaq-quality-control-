export type UserRole = 'admin' | 'production_manager' | 'supervisor' | 'hr';

export type ShiftType = 'single' | 'morning' | 'evening';

export type EmployeeStatus = 'active' | 'suspended' | 'transferred';

export type EmployeeAttendanceStatus =
  | 'present'
  | 'absent'
  | 'on_leave'
  | 'excused_absence'
  | 'unexcused_absence'
  | 'permission';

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
  employeeEvaluationId?: number | null;
  employeeEvaluationNumber?: string | null;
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
    evaluatedEmployeesCount?: number;
    evaluatedDepartmentsCount?: number;
    attendance?: EmployeeAttendanceSummary;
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
    evaluatedEmployeesCount?: number;
    attendance?: EmployeeAttendanceSummary;
  }>;
  trendSeries: Array<{
    date: string;
    averageScore: number;
    averagePercentage?: number | null;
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
  evaluationStatus?: 'evaluated';
  isApproved?: boolean;
  approvalWorkflow?: 'none';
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
  permissionDaysCount?: number;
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

export type ProductionPlanStatus =
  | 'not_started'
  | 'in_progress'
  | 'completed'
  | 'needs_review';

export interface Product {
  id: number;
  departmentId: number;
  departmentName: string;
  name: string;
  code: string;
  unit: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductionPlanItem {
  id?: number;
  planId?: number;
  productId: number;
  productName: string;
  unit: string;
  targetQuantity: number;
  actualQuantity: number;
  remainingQuantity: number;
  varianceQuantity: number;
  varianceReason: string;
  notes: string;
  sortOrder: number;
  updatedByUserId?: number | null;
  updatedByName?: string;
  updatedAt?: string;
}

export interface ProductionPlanRevision {
  id: number;
  planId: number;
  actionType: 'CREATE_PLAN' | 'UPDATE_PLAN' | 'RECORD_EXECUTION';
  editedByUserId: number;
  editedByName: string;
  editedByRole: string;
  editReason: string;
  summary: string;
  createdAt: string;
}

export interface ProductionPlan {
  id: number;
  planNumber: string;
  planDate: string;
  departmentId: number;
  departmentName: string;
  shift: 'single';
  status: ProductionPlanStatus;
  notes: string;
  totalTarget: number;
  totalActual: number;
  totalRemaining: number;
  totalVariance: number;
  completionPercentage: number;
  itemsCount?: number;
  createdByUserId: number;
  createdByName: string;
  updatedByUserId: number;
  updatedByName: string;
  revisionCount: number;
  createdAt: string;
  updatedAt: string;
  items?: ProductionPlanItem[];
  revisions?: ProductionPlanRevision[];
}

export interface DepartmentProductionSummary {
  departmentId: number;
  departmentName: string;
  planId: number | null;
  planNumber: string | null;
  status: ProductionPlanStatus | null;
  itemsCount: number;
  totalTarget: number;
  totalActual: number;
  totalRemaining: number;
  totalVariance: number;
  completionPercentage: number;
  updatedByName: string | null;
  updatedAt: string | null;
}

export interface ProductionHallSummary {
  date: string;
  totalDepartments: number;
  plannedDepartmentsCount: number;
  notStartedPlansCount: number;
  inProgressPlansCount: number;
  completedPlansCount: number;
  needsReviewPlansCount: number;
  totalTarget: number;
  totalActual: number;
  totalRemaining: number;
  totalVariance: number;
  completionPercentage: number;
  departments: DepartmentProductionSummary[];
}

export type TemperatureCheckpointCategory =
  | 'chiller'
  | 'freezer'
  | 'hot_holding'
  | 'cooking'
  | 'prep_area'
  | 'other';

export type TemperatureRangeStatus = 'within_range' | 'out_of_range' | 'unconfigured';

export interface TemperatureCheckpoint {
  id: number;
  departmentId: number;
  departmentName: string;
  name: string;
  category: TemperatureCheckpointCategory;
  minLimit: number | null;
  maxLimit: number | null;
  unit: string;
  expectedChecksPerDay: number;
  isActive: boolean;
  boundsConfigured: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TemperatureLog {
  id: number;
  checkpointId: number;
  checkpointName: string;
  checkpointCategory: TemperatureCheckpointCategory;
  departmentId: number;
  departmentName: string;
  recordedValue: number;
  unit: string;
  minLimitSnapshot: number | null;
  maxLimitSnapshot: number | null;
  isOutOfRange: boolean;
  rangeStatus: TemperatureRangeStatus;
  inspectionDate: string;
  inspectionTime: string;
  responsiblePerson: string;
  recordedByUserId: number;
  recordedByName: string;
  notes: string;
  linkedViolationId: number | null;
  createdAt: string;
}

export type HygieneCategory =
  | 'surfaces_equipment'
  | 'floors_utensils'
  | 'staff_ppe'
  | 'equipment_prep_area';

export type HygieneItemResult = 'pass' | 'attention' | 'fail';

export type HygieneOverallResult = 'compliant' | 'needs_followup' | 'non_compliant';

export interface HygieneChecklistTemplate {
  id: number;
  departmentId: number | null;
  departmentName: string;
  category: HygieneCategory;
  title: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HygieneInspectionItem {
  id?: number;
  inspectionId?: number;
  templateItemId: number | null;
  category: HygieneCategory;
  itemTitle: string;
  result: HygieneItemResult;
  note: string;
}

export interface HygieneInspection {
  id: number;
  inspectionCode: string;
  departmentId: number;
  departmentName: string;
  inspectionDate: string;
  inspectionTime: string;
  inspectorUserId: number;
  inspectorName: string;
  overallResult: HygieneOverallResult;
  notes: string;
  itemsCount?: number;
  failedCount?: number;
  attentionCount?: number;
  items?: HygieneInspectionItem[];
  linkedViolationId?: number | null;
  createdAt: string;
}

export type QualityCriterionResult = 'pass' | 'attention' | 'fail';

export type QualityOverallResult = 'pass' | 'needs_action' | 'fail';

export interface ProductQualityCheck {
  id: number;
  checkCode: string;
  departmentId: number;
  departmentName: string;
  productId: number;
  productName: string;
  productUnit: string;
  productionPlanId: number | null;
  planNumber: string | null;
  checkDate: string;
  checkTime: string;
  recipeAdherence: QualityCriterionResult;
  tasteConsistency: QualityCriterionResult;
  donenessPresentation: QualityCriterionResult;
  specCompliance: QualityCriterionResult;
  overallResult: QualityOverallResult;
  requiredAction: string;
  notes: string;
  checkedByUserId: number;
  checkedByName: string;
  linkedViolationId: number | null;
  createdAt: string;
}

export type ViolationSeverity = 'low' | 'medium' | 'high' | 'critical';

export type ViolationStatus = 'open' | 'in_progress' | 'pending_reinspection' | 'closed';

export type ViolationSourceType =
  | 'temperature_log'
  | 'hygiene_inspection'
  | 'product_quality_check'
  | 'report'
  | 'manual';

export type ReinspectionResult = 'passed' | 'failed' | 'partial';

export interface FoodSafetyViolation {
  id: number;
  violationCode: string;
  departmentId: number;
  departmentName: string;
  sourceType: ViolationSourceType;
  sourceId: number | null;
  reportId: number | null;
  reportNumber: string | null;
  correctiveActionId: number | null;
  correctiveActionCode: string | null;
  correctiveActionStatus: CorrectiveActionStatus | null;
  correctiveActionTargetDate: string | null;
  correctiveActionResponsible: string | null;
  correctiveActionRequired: string | null;
  correctiveActionFollowupNotes: string | null;
  violationDate: string;
  title: string;
  description: string;
  severity: ViolationSeverity;
  status: ViolationStatus;
  followupNotes: string;
  reinspectionDate: string | null;
  reinspectionResult: ReinspectionResult | null;
  reinspectionNotes: string;
  verifiedByUserId: number | null;
  verifiedByName: string;
  closedAt: string | null;
  createdByUserId: number;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface FoodSafetyPolicyConfig {
  defaultUnit: string;
  requireHygieneCheckDaily: boolean;
  dailyCutoffTime: string;
}

export interface FoodSafetyDepartmentSummaryRow {
  departmentId: number;
  departmentName: string;
  expectedDailyTempChecks: number;
  completedTodayTempChecks: number;
  overdueTempChecks: number;
  tempLogsCount: number;
  outOfRangeTempCount: number;
  unconfiguredTempCount: number;
  hygieneInspectionsCount: number;
  hygieneCompliantCount: number;
  productQualityChecksCount: number;
  productQualityPassCount: number;
  openViolationsCount: number;
  pendingReinspectionCount: number;
  closedViolationsCount: number;
  needsFollowup: boolean;
  compliancePercentage: number | null;
}

export interface FoodSafetyDashboardSummary {
  date: string;
  range: 'daily' | 'weekly';
  fromDate: string;
  toDate: string;
  kpis: {
    expectedDailyTempChecks: number;
    completedTodayTempChecks: number;
    overdueTempChecksCount: number;
    totalTempLogsInRange: number;
    outOfRangeTempLogsCount: number;
    unconfiguredTempLogsCount: number;
    totalHygieneInspectionsInRange: number;
    nonCompliantHygieneCount: number;
    totalProductQualityChecksInRange: number;
    failedProductQualityCount: number;
    openViolationsCount: number;
    pendingReinspectionCount: number;
    closedViolationsInRangeCount: number;
    criticalOpenViolationsCount: number;
    compliancePercentage: number | null;
  };
  departmentRows: FoodSafetyDepartmentSummaryRow[];
  recentOutOfRangeTemps: TemperatureLog[];
  openViolations: FoodSafetyViolation[];
}

export interface EmployeeAttendanceSummary {
  presentDaysCount: number;
  absentDaysCount: number;
  excusedAbsenceDaysCount: number;
  unexcusedAbsenceDaysCount: number;
  leaveDaysCount: number;
  permissionDaysCount: number;
  totalRecordedAttendanceDays: number;
  attendanceRegularityPercentage: number | null;
}

export interface EmployeeEvaluationAggregateInput {
  employeeId: number;
  departmentId: number;
  departmentName?: string;
  workDate: string;
  percentage: number;
  totalPoints?: number;
  maxPoints?: number;
}

export interface EmployeeAttendanceAggregateInput {
  employeeId: number;
  departmentId: number;
  departmentName?: string;
  workDate: string;
  attendanceStatus: EmployeeAttendanceStatus;
}

export interface EmployeeAggregatedMetrics {
  employeeId: number;
  evaluatedDaysCount: number;
  averagePercentage: number | null;
  averagePoints: number | null;
  ratingLabel: string | null;
  ratingColor: EmployeeRatingThreshold['color'] | null;
  lastEvaluationDate: string | null;
  attendance: EmployeeAttendanceSummary;
}

export interface DepartmentPerformanceFromEmployees {
  departmentId: number;
  departmentName: string;
  evaluatedEmployeesCount: number;
  evaluationsCount: number;
  averagePercentage: number | null;
  averagePoints: number | null;
  ratingLabel: string | null;
  ratingColor: EmployeeRatingThreshold['color'] | null;
  lastEvaluationDate: string | null;
  attendance: EmployeeAttendanceSummary;
}

export interface FacilityPerformanceFromEmployees {
  evaluatedDepartmentsCount: number;
  totalDepartmentsCount: number;
  evaluatedEmployeesCount: number;
  evaluationsCount: number;
  facilityAveragePercentage: number | null;
  facilityAveragePoints: number | null;
  ratingLabel: string | null;
  ratingColor: EmployeeRatingThreshold['color'] | null;
  attendance: EmployeeAttendanceSummary;
  departmentRows: DepartmentPerformanceFromEmployees[];
}




