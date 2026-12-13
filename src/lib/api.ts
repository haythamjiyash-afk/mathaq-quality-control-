import {
  calculateEvaluationMetrics,
  computePeriodComparison,
  DEFAULT_AUTO_APPROVAL_MIN_SCORE,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  DEFAULT_RATING_THRESHOLDS,
  evaluateAutoApproval,
  getComparisonPeriods,
  round2,
  SYSTEM_AUTO_APPROVAL_LABEL,
} from '../../shared/calculations';

let inMemoryToken: string | null = null;

const TOKEN_STORAGE_KEY = 'mathaq_auth_token_v1';
const LOCAL_API_CACHE_KEY = 'mathaq_local_api_store_v1';
const STATIC_CREDENTIALS_KEY = 'mathaq_static_credentials_v1';
const STATIC_BOOTSTRAPPED_KEY = 'mathaq_static_bootstrapped_v1';
const SECTION_SCOPE_STORAGE_KEY = 'mathaq_user_section_scopes_v1';

const DEFAULT_PINS: Record<string, string> = {
  admin: '202600',
  production_manager: '202601',
  hr: '202602',
  'haytham.jayash': '1001',
  haytham_jayash: '1001',
  'akram.aljaradi': '2002',
  akram_aljaradi: '2002',
  'haytham.essa': '3003',
  haytham_essa: '3003',
  'hussam.almahya': '4004',
  hussam_almahya: '4004',
};

const DEFAULT_DEPARTMENTS = [
  { id: 1, code: 'DEPT-01', name: 'المضغوط والشواية', supervisorId: 101, supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 2, code: 'DEPT-02', name: 'الفحم والمضبي', supervisorId: 101, supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 3, code: 'DEPT-03', name: 'البروست والبيتزا', supervisorId: 101, supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 4, code: 'DEPT-04', name: 'تجميع الأرز', supervisorId: 101, supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 5, code: 'DEPT-05', name: 'السفري', supervisorId: 102, supervisorName: 'أكرم الجرادي', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 6, code: 'DEPT-06', name: 'المحروقات', supervisorId: 102, supervisorName: 'أكرم الجرادي', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 7, code: 'DEPT-07', name: 'العصائر', supervisorId: 102, supervisorName: 'أكرم الجرادي', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 8, code: 'DEPT-08', name: 'التجميع الحار المحلي', supervisorId: 103, supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 9, code: 'DEPT-09', name: 'التجميع البارد المحلي', supervisorId: 103, supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 10, code: 'DEPT-10', name: 'تجميع العوائل', supervisorId: 103, supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 11, code: 'DEPT-11', name: 'الحلويات', supervisorId: 103, supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 12, code: 'DEPT-12', name: 'الأرز والدجاج والسخان', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 13, code: 'DEPT-13', name: 'اللحوم', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 14, code: 'DEPT-14', name: 'فرن الخبز', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 15, code: 'DEPT-15', name: 'تقطيع الدجاج', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 16, code: 'DEPT-16', name: 'تقطيع الخضار', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 17, code: 'DEPT-17', name: 'الإدامات', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 18, code: 'DEPT-18', name: 'تغذية الموظفين', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
  { id: 19, code: 'DEPT-19', name: 'المطبخ المركزي', supervisorId: 104, supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 5, targetCriteriaCount: 9 },
];

const DEFAULT_SUPERVISORS = [
  {
    id: 101,
    userId: 2,
    username: 'haytham.jayash',
    displayName: 'هيثم جياش',
    phone: '',
    notes: '',
    isActive: true,
    departmentIds: [1, 2, 3, 4],
    departmentNames: ['المضغوط والشواية', 'الفحم والمضبي', 'البروست والبيتزا', 'تجميع الأرز'],
    assignedDepartmentIds: [1, 2, 3, 4],
    assignedDepartmentNames: ['المضغوط والشواية', 'الفحم والمضبي', 'البروست والبيتزا', 'تجميع الأرز'],
    evaluationsSubmittedCount: 0,
    activeMonitoringDaysCount: 0,
    approvedReportsCount: 0,
    departmentsAverageScore: null,
    departmentsAveragePercentage: null,
    lastSubmissionDate: null,
  },
  {
    id: 102,
    userId: 3,
    username: 'akram.aljaradi',
    displayName: 'أكرم الجرادي',
    phone: '',
    notes: '',
    isActive: true,
    departmentIds: [5, 6, 7],
    departmentNames: ['السفري', 'المحروقات', 'العصائر'],
    assignedDepartmentIds: [5, 6, 7],
    assignedDepartmentNames: ['السفري', 'المحروقات', 'العصائر'],
    evaluationsSubmittedCount: 0,
    activeMonitoringDaysCount: 0,
    approvedReportsCount: 0,
    departmentsAverageScore: null,
    departmentsAveragePercentage: null,
    lastSubmissionDate: null,
  },
  {
    id: 103,
    userId: 5,
    username: 'hussam.almahya',
    displayName: 'حسام المحيا',
    phone: '',
    notes: '',
    isActive: true,
    departmentIds: [8, 9, 10, 11],
    departmentNames: ['التجميع الحار المحلي', 'التجميع البارد المحلي', 'تجميع العوائل', 'الحلويات'],
    assignedDepartmentIds: [8, 9, 10, 11],
    assignedDepartmentNames: ['التجميع الحار المحلي', 'التجميع البارد المحلي', 'تجميع العوائل', 'الحلويات'],
    evaluationsSubmittedCount: 0,
    activeMonitoringDaysCount: 0,
    approvedReportsCount: 0,
    departmentsAverageScore: null,
    departmentsAveragePercentage: null,
    lastSubmissionDate: null,
  },
  {
    id: 104,
    userId: 4,
    username: 'haytham.essa',
    displayName: 'هيثم عيسى',
    phone: '',
    notes: '',
    isActive: true,
    departmentIds: [12, 13, 14, 15, 16, 17, 18, 19],
    departmentNames: [
      'الأرز والدجاج والسخان',
      'اللحوم',
      'فرن الخبز',
      'تقطيع الدجاج',
      'تقطيع الخضار',
      'الإدامات',
      'تغذية الموظفين',
      'المطبخ المركزي',
    ],
    assignedDepartmentIds: [12, 13, 14, 15, 16, 17, 18, 19],
    assignedDepartmentNames: [
      'الأرز والدجاج والسخان',
      'اللحوم',
      'فرن الخبز',
      'تقطيع الدجاج',
      'تقطيع الخضار',
      'الإدامات',
      'تغذية الموظفين',
      'المطبخ المركزي',
    ],
    evaluationsSubmittedCount: 0,
    activeMonitoringDaysCount: 0,
    approvedReportsCount: 0,
    departmentsAverageScore: null,
    departmentsAveragePercentage: null,
    lastSubmissionDate: null,
  },
];

const DEFAULT_ACCOUNTS = [
  { id: 1, username: 'admin', fullName: 'مدير النظام', role: 'admin', supervisorId: null, isActive: true, active: true, departmentIds: [], departmentNames: [] },
  { id: 6, username: 'production_manager', fullName: 'مسؤول الإنتاج', role: 'production_manager', supervisorId: null, isActive: true, active: true, departmentIds: [], departmentNames: [] },
  { id: 7, username: 'hr', fullName: 'الموارد البشرية', role: 'hr', supervisorId: null, isActive: true, active: true, departmentIds: [], departmentNames: [] },
  { id: 2, username: 'haytham.jayash', fullName: 'هيثم جياش', role: 'supervisor', supervisorId: 101, isActive: true, active: true, departmentIds: [1, 2, 3, 4], departmentNames: ['المضغوط والشواية', 'الفحم والمضبي', 'البروست والبيتزا', 'تجميع الأرز'] },
  { id: 3, username: 'akram.aljaradi', fullName: 'أكرم الجرادي', role: 'supervisor', supervisorId: 102, isActive: true, active: true, departmentIds: [5, 6, 7], departmentNames: ['السفري', 'المحروقات', 'العصائر'] },
  { id: 4, username: 'haytham.essa', fullName: 'هيثم عيسى', role: 'supervisor', supervisorId: 104, isActive: true, active: true, departmentIds: [12, 13, 14, 15, 16, 17, 18, 19], departmentNames: ['الأرز والدجاج والسخان', 'اللحوم', 'فرن الخبز', 'تقطيع الدجاج', 'تقطيع الخضار', 'الإدامات', 'تغذية الموظفين', 'المطبخ المركزي'] },
  { id: 5, username: 'hussam.almahya', fullName: 'حسام المحيا', role: 'supervisor', supervisorId: 103, isActive: true, active: true, departmentIds: [8, 9, 10, 11], departmentNames: ['التجميع الحار المحلي', 'التجميع البارد المحلي', 'تجميع العوائل', 'الحلويات'] },
];

const DEFAULT_SETTINGS = {
  facilityName: 'مطاعم المذاق اليمني',
  allowSupervisorEditReturned: true,
  allowSupervisorEditApproved: false,
  autoApprovalEnabled: true,
  autoApprovalMinScore: DEFAULT_AUTO_APPROVAL_MIN_SCORE,
  ratingThresholds: DEFAULT_RATING_THRESHOLDS,
  employeeRatingThresholds: DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
};

function toLocalDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildDepartmentCriteria(deptId: number, deptName: string) {
  const defaults = [
    { title: 'النظافة العامة والتعقيم', description: `نظافة الأسطح والأدوات والالتزام باشتراطات التعقيم في ${deptName}` },
    { title: 'الالتزام بمعايير سلامة الغذاء', description: `تطبيق ضوابط سلامة الغذاء وتخزين المواد في ${deptName}` },
    { title: 'جودة التحضير والمذاق والالتزام بالوصفة', description: `تطابق الطعم والقوام والأوزان مع الوصفة القياسية لقسم ${deptName}` },
    { title: 'الالتزام بدرجات الحرارة القياسية', description: `متابعة درجات الحرارة في الطهي والحفظ داخل ${deptName}` },
    { title: 'سرعة الإنجاز وانسيابية التشغيل', description: `كفاءة التجهيز وتغطية الطلبات خلال الذروة دون تأخير في ${deptName}` },
    { title: 'التغليف والوزن والتقديم المطابق للمعايير', description: `سلامة التغليف ونظافة العرض ودقة الكميات في ${deptName}` },
    { title: 'ترتيب موقع العمل وتنظيم المخزون', description: `تنظيم المواد وتطبيق مبدأ الأولوية الصلاحية في ${deptName}` },
    { title: 'كفاءة استخدام المعدات والخامات', description: `تقليل الهدر والحفاظ على جاهزية المعدات في ${deptName}` },
    { title: 'انضباط الطاقم والزي والمعدات', description: `التزام فريق العمل بالزي الرسمي ومعدات السلامة والتعليمات التشغيلية` },
  ];
  return defaults.map((c, i) => ({
    id: deptId * 100 + (i + 1),
    departmentId: deptId,
    sortOrder: i + 1,
    title: c.title,
    description: c.description,
    isRequired: true,
    isActive: true,
    maxScore: 10,
  }));
}

function readLocalStore(): Record<string, any> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(LOCAL_API_CACHE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeLocalStore(store: Record<string, any>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(LOCAL_API_CACHE_KEY, JSON.stringify(store));
  } catch {
    // تجاهل أخطاء التخزين
  }
}

function readStaticCredentials(): Record<string, string> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STATIC_CREDENTIALS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeStaticCredentials(creds: Record<string, string>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STATIC_CREDENTIALS_KEY, JSON.stringify(creds));
  } catch {
    // ignore
  }
}

function updateUserSectionScopeStorage(username: string, deptNames: string[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(SECTION_SCOPE_STORAGE_KEY);
    const scopes = raw ? JSON.parse(raw) : {};
    scopes[username] = deptNames;
    localStorage.setItem(SECTION_SCOPE_STORAGE_KEY, JSON.stringify(scopes));
  } catch {
    // ignore
  }
}

function appendAuditLog(
  store: Record<string, any>,
  action: string,
  entityType: string,
  entityId: string | number,
  details: string
): void {
  const actor = resolveSessionUser(store);
  const logs = Array.isArray(store['/api/admin/audit-logs']) ? store['/api/admin/audit-logs'] : [];
  const entry = {
    id: Date.now(),
    userId: actor?.id ?? 0,
    userName: actor?.fullName || 'النظام',
    userRole: actor?.role || 'system',
    action,
    entityType,
    entityId: String(entityId),
    details,
    createdAt: new Date().toISOString().replace('T', ' ').slice(0, 19),
  };
  store['/api/admin/audit-logs'] = [entry, ...logs].slice(0, 200);
}

function normalizeUsernameAlias(u: string): string {
  return u.trim().toLowerCase().replace(/_/g, '.');
}

function getUsersList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/admin/users']) ? store['/api/admin/users'] : [...DEFAULT_ACCOUNTS];
}

function getDepartmentsList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/departments']) ? store['/api/departments'] : [...DEFAULT_DEPARTMENTS];
}

function getSupervisorsList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/supervisors']) ? store['/api/supervisors'] : [...DEFAULT_SUPERVISORS];
}

function getCriteriaMap(store: Record<string, any>): Record<string, any[]> {
  if (store['/api/criteria_by_dept'] && typeof store['/api/criteria_by_dept'] === 'object') {
    return store['/api/criteria_by_dept'];
  }
  return {};
}

function getDeptCriteria(store: Record<string, any>, deptId: number): any[] {
  const map = getCriteriaMap(store);
  const key = String(deptId);
  if (Array.isArray(map[key])) {
    return map[key];
  }
  const depts = getDepartmentsList(store);
  const dept = depts.find((d) => Number(d.id) === deptId);
  return buildDepartmentCriteria(deptId, dept?.name || `قسم ${deptId}`);
}

function resolveSessionUser(store: Record<string, any>): any | null {
  const token = getAuthToken();
  if (!token || !token.startsWith('static-session-')) return null;
  const rawUsername = token.slice('static-session-'.length).trim();
  if (!rawUsername) return null;

  const users = getUsersList(store);
  const alias = normalizeUsernameAlias(rawUsername);
  const found = users.find(
    (u) =>
      u.username.toLowerCase() === rawUsername.toLowerCase() ||
      normalizeUsernameAlias(u.username) === alias
  );
  if (found) {
    if (found.isActive === false || found.active === false) return null;
    return {
      id: found.id,
      username: found.username,
      fullName: found.fullName,
      role: found.role,
      supervisorId: found.supervisorId ?? null,
      isActive: true,
      departmentNames: Array.isArray(found.departmentNames) ? found.departmentNames : [],
    };
  }
  return null;
}

export function clearLocalApiCache(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(LOCAL_API_CACHE_KEY);
    }
  } catch {
    // تجاهل أخطاء التخزين
  }
}

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  try {
    if (typeof localStorage !== 'undefined') {
      if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
      else localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // تجاهل أخطاء التخزين
  }
}

export function getAuthToken(): string | null {
  if (inMemoryToken) return inMemoryToken;
  try {
    if (typeof localStorage !== 'undefined') {
      inMemoryToken = localStorage.getItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // تجاهل أخطاء القراءة
  }
  return inMemoryToken;
}

function parseBodySafely(body: BodyInit | null | undefined): any {
  if (!body || typeof body !== 'string') return null;
  try {
    return JSON.parse(body);
  } catch {
    return body;
  }
}

function buildDashboardPayload(store: Record<string, any>) {
  const departments = getDepartmentsList(store).filter((d: any) => (d.isActive ?? d.active ?? true) !== false);
  const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
  const actions = Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : [];
  const submittedReports = reports.filter((r: any) => r?.status && r.status !== 'draft');
  const approvedReports = reports.filter((r: any) => r?.status === 'approved');

  const validScores = submittedReports
    .map((r: any) => Number(r?.overallScore))
    .filter((n: number) => !Number.isNaN(n) && n >= 0 && n <= 10);

  const facilityAvg =
    validScores.length > 0
      ? Number((validScores.reduce((a: number, b: number) => a + b, 0) / validScores.length).toFixed(2))
      : null;

  const todayStr = toLocalDateStr(new Date());

  const departmentRows = departments.map((dept: any) => {
    const deptReports = submittedReports.filter((r: any) => Number(r?.departmentId) === Number(dept.id));
    const count = deptReports.length;
    const avg =
      count > 0
        ? Number(
            (
              deptReports.reduce((sum: number, r: any) => sum + Number(r?.overallScore ?? 0), 0) / count
            ).toFixed(2)
          )
        : null;

    const ratingLabel =
      avg === null
        ? 'غير مقيّم'
        : avg >= 9
        ? 'ممتاز'
        : avg >= 8
        ? 'جيد جدًا'
        : avg >= 7
        ? 'جيد'
        : avg >= 6
        ? 'مقبول'
        : 'يحتاج إلى تحسين';

    const ratingColor =
      avg === null
        ? null
        : avg >= 9
        ? 'emerald'
        : avg >= 8
        ? 'teal'
        : avg >= 7
        ? 'blue'
        : avg >= 6
        ? 'amber'
        : 'red';

    const lastRep = count > 0 ? deptReports[deptReports.length - 1] : null;
    const openActions = actions.filter(
      (a: any) => Number(a?.departmentId) === Number(dept.id) && a?.status !== 'completed'
    );
    const overdueCountForDept = openActions.filter(
      (a: any) => a?.targetDate && String(a.targetDate) < todayStr
    ).length;

    return {
      departmentId: dept.id,
      departmentName: dept.name,
      supervisorName: dept.supervisorName || 'غير معيّن',
      evaluationsCount: count,
      approvedCount: deptReports.filter((r: any) => r?.status === 'approved').length,
      averageScore: avg,
      averagePercentage: avg !== null ? Number(((avg / 10) * 100).toFixed(1)) : null,
      ratingLabel,
      ratingColor,
      lastEvaluationDate: lastRep?.evaluationDate || null,
      topHighlightNote: lastRep?.notes || 'بانتظار تسجيل أول تقييم',
      openCorrectiveActions: openActions.length,
      overdueCorrectiveActions: overdueCountForDept,
    };
  });

  const evaluatedRows = departmentRows.filter((r: any) => r.averageScore !== null);
  const topDepartments = [...evaluatedRows].sort((a: any, b: any) => b.averageScore - a.averageScore).slice(0, 5);
  const needsImprovementDepartments = [...evaluatedRows]
    .filter((r: any) => r.averageScore < 7)
    .sort((a: any, b: any) => a.averageScore - b.averageScore);

  const now = new Date();
  const startWeekStr = toLocalDateStr(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  const startMonthStr = toLocalDateStr(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

  const dailySubmitted = submittedReports.filter((r: any) => r?.evaluationDate === todayStr);
  const weeklySubmitted = submittedReports.filter(
    (r: any) => r?.evaluationDate >= startWeekStr && r?.evaluationDate <= todayStr
  );
  const monthlySubmitted = submittedReports.filter(
    (r: any) => r?.evaluationDate >= startMonthStr && r?.evaluationDate <= todayStr
  );

  const overdueActions = actions
    .filter((a: any) => a?.status !== 'completed' && a?.targetDate && String(a.targetDate) < todayStr)
    .map((a: any) => ({ ...a, isOverdue: true }));

  const autoApprovedReportsCount = submittedReports.filter(
    (r: any) => r?.status === 'approved' && r?.approvalMethod === 'auto'
  ).length;
  const underReviewReportsCount = submittedReports.filter(
    (r: any) => r?.status === 'under_review'
  ).length;
  const rejectedReportsCount = submittedReports.filter(
    (r: any) => r?.status === 'rejected'
  ).length;
  const recentApprovedReports = [...approvedReports]
    .sort((a: any, b: any) => String(b?.approvedAt || b?.updatedAt || '').localeCompare(String(a?.approvedAt || a?.updatedAt || '')))
    .slice(0, 8)
    .map((r: any) => ({
      id: r.id,
      reportNumber: r.reportNumber,
      departmentId: r.departmentId,
      departmentName: r.departmentName,
      supervisorName: r.supervisorName,
      overallScore: r.overallScore ?? null,
      overallPercentage: r.overallPercentage ?? null,
      ratingLabel: r.ratingLabel ?? null,
      approvalMethod: r.approvalMethod ?? null,
      approvedByName: r.approvedByName ?? null,
      approvedAt: r.approvedAt ?? null,
      evaluationDate: r.evaluationDate,
    }));

  return {
    kpis: {
      facilityAverageScore: facilityAvg,
      facilityAveragePercentage: facilityAvg !== null ? Number(((facilityAvg / 10) * 100).toFixed(1)) : null,
      totalActiveDepartments: departments.length,
      submittedReportsCount: submittedReports.length,
      approvedReportsCount: approvedReports.length,
      autoApprovedReportsCount,
      underReviewReportsCount,
      rejectedReportsCount,
      dailyReportsCount: dailySubmitted.length,
      weeklyReportsCount: weeklySubmitted.length,
      monthlyReportsCount: monthlySubmitted.length,
      openActionsCount: actions.filter((a: any) => a?.status !== 'completed').length,
      overdueActionsCount: overdueActions.length,
    },
    topDepartments,
    needsImprovementDepartments,
    recentApprovedReports,
    departmentRows,
    trendSeries: [],
    overdueActions,
  };
}

function getFallbackForGet(cleanPath: string, fullPath: string, store: Record<string, any>): any {
  if (cleanPath === '/api/health') {
    return { ok: true, timestamp: new Date().toISOString() };
  }

  if (cleanPath === '/api/auth/status') {
    const users = getUsersList(store).filter((u) => (u.isActive ?? u.active ?? true) !== false);
    const isBootstrapped =
      typeof localStorage === 'undefined' ||
      localStorage.getItem(STATIC_BOOTSTRAPPED_KEY) !== 'false';
    return {
      bootstrapped: isBootstrapped,
      accounts: users.map((u) => ({
        username: u.username,
        fullName: u.fullName,
        role: u.role,
      })),
    };
  }

  if (cleanPath === '/api/auth/me') {
    const user = resolveSessionUser(store);
    if (!user) {
      throw new Error('انتهت جلسة الدخول، يرجى إعادة تسجيل الدخول');
    }
    return { user };
  }

  if (cleanPath.startsWith('/api/dashboard')) return buildDashboardPayload(store);

  if (cleanPath === '/api/departments') {
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const includeInactive = new URLSearchParams(queryPart).get('includeInactive') === 'true';
    const criteriaMap = getCriteriaMap(store);
    const list = getDepartmentsList(store)
      .filter((d) => includeInactive || (d.isActive ?? d.active ?? true) !== false)
      .map((d) => {
        const customCrit = criteriaMap[String(d.id)];
        return {
          ...d,
          criteriaCount: Array.isArray(customCrit) ? customCrit.length : d.criteriaCount ?? 5,
        };
      });
    return { departments: list, items: list };
  }

  const critMatch = cleanPath.match(/^\/api\/departments\/(\d+)\/criteria$/);
  if (critMatch) {
    const deptId = Number(critMatch[1]);
    const list = getDeptCriteria(store, deptId);
    const map = getCriteriaMap(store);
    return { criteria: list, items: list, isCustomized: Array.isArray(map[String(deptId)]) };
  }

  if (cleanPath === '/api/supervisors') {
    const list = getSupervisorsList(store);
    return { supervisors: list, items: list };
  }

  if (cleanPath === '/api/admin/users' || cleanPath === '/api/users' || cleanPath === '/api/accounts') {
    const users = getUsersList(store);
    return { users, accounts: users, items: users };
  }

  if (cleanPath === '/api/settings') {
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    return { settings };
  }

  if (cleanPath === '/api/approval-logs') {
    const logs = Array.isArray(store['/api/approval-logs']) ? store['/api/approval-logs'] : [];
    return { logs };
  }

  if (cleanPath === '/api/admin/audit-logs') {
    const logs = Array.isArray(store['/api/admin/audit-logs']) ? store['/api/admin/audit-logs'] : [];
    return { logs };
  }

  if (cleanPath === '/api/admin/backup') {
    return {
      exportedAt: new Date().toISOString(),
      version: 1,
      settings: store['/api/settings']?.settings || DEFAULT_SETTINGS,
      departments: getDepartmentsList(store),
      criteriaByDept: getCriteriaMap(store),
      users: getUsersList(store),
      supervisors: getSupervisorsList(store),
      reports: Array.isArray(store['/api/reports']) ? store['/api/reports'] : [],
      correctiveActions: Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : [],
      auditLogs: Array.isArray(store['/api/admin/audit-logs']) ? store['/api/admin/audit-logs'] : [],
    };
  }

  if (cleanPath === '/api/reports/check-duplicate') {
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const deptId = Number(q.get('departmentId') || 0);
    const evalDate = String(q.get('evaluationDate') || '');
    const excludeId = Number(q.get('excludeReportId') || 0);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const existing = reports.find(
      (r: any) =>
        r &&
        r.status !== 'draft' &&
        Number(r.departmentId) === deptId &&
        String(r.evaluationDate || '') === evalDate &&
        (!excludeId || Number(r.id) !== excludeId)
    );
    return {
      duplicate: Boolean(existing),
      message: existing ? 'لقد تم التقييم سابقاً' : null,
      existingReport: existing || null,
    };
  }

  const singleReportMatch = cleanPath.match(/^\/api\/reports\/(\d+)$/);
  if (singleReportMatch) {
    const repId = Number(singleReportMatch[1]);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const found = reports.find((r: any) => Number(r?.id) === repId) || null;
    return { report: found };
  }

  if (cleanPath === '/api/reports') {
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    return { reports, items: reports, evaluations: reports };
  }

  if (cleanPath === '/api/corrective-actions') {
    const todayStr = toLocalDateStr(new Date());
    const actions = (Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : []).map(
      (a: any) => ({
        ...a,
        isOverdue: a.status !== 'completed' && Boolean(a.targetDate) && String(a.targetDate) < todayStr,
      })
    );
    return { actions, items: actions };
  }

  if (cleanPath === '/api/analytics/summary') {
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const rawDate = new URLSearchParams(queryPart).get('date') || toLocalDateStr(new Date());
    const periods = getComparisonPeriods(rawDate);
    const targetDate = periods.targetDate;
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const approvedReports = reports.filter(
      (r: any) =>
        r &&
        r.status === 'approved' &&
        typeof r.overallScore === 'number' &&
        Number.isFinite(r.overallScore)
    );

    const dailyReports = reports.filter(
      (r: any) => r && r.status !== 'draft' && r.evaluationDate === targetDate
    );

    const { currentStart: wStart, previousStart: wPrevStart, previousEnd: wPrevEnd } = periods.weekly;
    const { currentStart: mStart, previousStart: mPrevStart, previousEnd: mPrevEnd } = periods.monthly;

    const wCur = approvedReports.filter((r: any) => r.evaluationDate >= wStart && r.evaluationDate <= targetDate);
    const wPrev = approvedReports.filter((r: any) => r.evaluationDate >= wPrevStart && r.evaluationDate <= wPrevEnd);

    const mAll = reports.filter((r: any) => r && r.status !== 'draft' && r.evaluationDate >= mStart && r.evaluationDate <= targetDate);
    const mCur = approvedReports.filter((r: any) => r.evaluationDate >= mStart && r.evaluationDate <= targetDate);
    const mPrev = approvedReports.filter((r: any) => r.evaluationDate >= mPrevStart && r.evaluationDate <= mPrevEnd);

    const depts = getDepartmentsList(store);

    return {
      targetDate,
      daily: { date: targetDate, averageScore: null, reports: dailyReports },
      weekly: {
        startDate: wStart,
        endDate: targetDate,
        previousStartDate: wPrevStart,
        previousEndDate: wPrevEnd,
        totalEvaluations: wCur.length,
        previousTotalEvaluations: wPrev.length,
        departments: depts.map((d) => {
          const curScores = wCur.filter((r: any) => Number(r.departmentId) === Number(d.id)).map((r: any) => Number(r.overallScore));
          const prevScores = wPrev.filter((r: any) => Number(r.departmentId) === Number(d.id)).map((r: any) => Number(r.overallScore));
          const cmp = computePeriodComparison(curScores, prevScores);
          return {
            departmentId: d.id,
            departmentName: d.name,
            evaluationsCount: curScores.length,
            previousEvaluationsCount: prevScores.length,
            currentAverage: cmp.currentAverage,
            previousAverage: cmp.previousAverage,
            delta: cmp.delta,
            deltaPercentage: cmp.deltaPercentage,
            trendStatus: cmp.trendStatus,
            trendLabel: cmp.trendLabel,
          };
        }),
        recurringIssues: [],
      },
      monthly: {
        startDate: mStart,
        endDate: targetDate,
        previousStartDate: mPrevStart,
        previousEndDate: mPrevEnd,
        totalEvaluations: mAll.length,
        approvedTotalEvaluations: mCur.length,
        previousTotalEvaluations: mPrev.length,
        departments: depts.map((d) => {
          const allDept = mAll.filter((r: any) => Number(r.departmentId) === Number(d.id));
          const curDept = mCur.filter((r: any) => Number(r.departmentId) === Number(d.id));
          const prevDept = mPrev.filter((r: any) => Number(r.departmentId) === Number(d.id));
          const cmp = computePeriodComparison(
            curDept.map((r: any) => Number(r.overallScore)),
            prevDept.map((r: any) => Number(r.overallScore))
          );
          const discVals = curDept
            .map((r: any) => r.disciplineScore)
            .filter((v: any): v is number => typeof v === 'number' && Number.isFinite(v));
          const discAvg = discVals.length > 0 ? round2(discVals.reduce((a: number, b: number) => a + b, 0) / discVals.length) : null;
          return {
            departmentId: d.id,
            departmentName: d.name,
            evaluationsCount: allDept.length,
            approvedCount: curDept.length,
            previousEvaluationsCount: prevDept.length,
            averageScore: cmp.currentAverage,
            averagePercentage: cmp.currentAverage !== null ? round2((cmp.currentAverage / 10) * 100) : null,
            disciplineAverage: discAvg,
            currentAverage: cmp.currentAverage,
            previousAverage: cmp.previousAverage,
            delta: cmp.delta,
            deltaPercentage: cmp.deltaPercentage,
            trendStatus: cmp.trendStatus,
            trendLabel: cmp.trendLabel,
          };
        }),
        recommendations: [],
      },
      supervisors: getSupervisorsList(store),
    };
  }

  if (cleanPath in store) return store[cleanPath];
  return { ok: true, items: [], data: [] };
}

function handleStaticFallback<T>(path: string, options: RequestInit): T {
  const method = (options.method || 'GET').toUpperCase();
  const store = readLocalStore();
  const cleanPath = path.split('?')[0];
  const parsedBody = parseBodySafely(options.body);

  if (method === 'GET') {
    return getFallbackForGet(cleanPath, path, store) as T;
  }

  // Auth logout
  if (cleanPath === '/api/auth/logout') {
    setAuthToken(null);
    return { ok: true } as unknown as T;
  }

  // Change own password
  if (cleanPath === '/api/auth/change-password' && parsedBody && typeof parsedBody === 'object') {
    const user = resolveSessionUser(store);
    if (!user) {
      throw new Error('يرجى تسجيل الدخول أولاً');
    }
    const { currentPassword, newPassword } = parsedBody as {
      currentPassword?: string;
      newPassword?: string;
    };
    const trimmedNew = (newPassword || '').trim();
    if (trimmedNew.length < 6) {
      throw new Error('يجب أن تكون كلمة المرور الجديدة 6 أحرف على الأقل');
    }
    const creds = readStaticCredentials();
    const expected = creds[user.username] || DEFAULT_PINS[user.username] || DEFAULT_PINS[normalizeUsernameAlias(user.username)];
    if (expected && currentPassword !== expected) {
      throw new Error('كلمة المرور الحالية غير صحيحة');
    }
    creds[user.username] = trimmedNew;
    writeStaticCredentials(creds);
    appendAuditLog(store, 'CHANGE_PASSWORD', 'user', user.id, `تغيير كلمة المرور للحساب (${user.username})`);
    writeLocalStore(store);
    return { ok: true, message: 'تم تحديث كلمة المرور بنجاح' } as unknown as T;
  }

  // Settings
  if (cleanPath === '/api/settings' && parsedBody && typeof parsedBody === 'object') {
    const updated = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}), ...parsedBody };
    store['/api/settings'] = { settings: updated };
    appendAuditLog(store, 'UPDATE_SETTINGS', 'settings', 'system_config', 'تحديث إعدادات النظام وحدود التصنيف');
    writeLocalStore(store);
    return { ok: true, settings: updated } as unknown as T;
  }

  // Backup restore
  if (cleanPath === '/api/admin/restore' && parsedBody && typeof parsedBody === 'object') {
    if (parsedBody.settings) store['/api/settings'] = { settings: parsedBody.settings };
    if (Array.isArray(parsedBody.departments)) store['/api/departments'] = parsedBody.departments;
    if (parsedBody.criteriaByDept && typeof parsedBody.criteriaByDept === 'object') {
      store['/api/criteria_by_dept'] = parsedBody.criteriaByDept;
    }
    if (Array.isArray(parsedBody.users)) store['/api/admin/users'] = parsedBody.users;
    if (Array.isArray(parsedBody.supervisors)) store['/api/supervisors'] = parsedBody.supervisors;
    if (Array.isArray(parsedBody.reports)) store['/api/reports'] = parsedBody.reports;
    if (Array.isArray(parsedBody.correctiveActions)) store['/api/corrective-actions'] = parsedBody.correctiveActions;
    appendAuditLog(store, 'RESTORE_BACKUP', 'system', 'restore', 'استعادة البيانات من نسخة احتياطية');
    writeLocalStore(store);
    return { ok: true } as unknown as T;
  }

  // Departments CRUD
  if (cleanPath === '/api/departments' && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const depts = getDepartmentsList(store);
    const supervisors = getSupervisorsList(store);
    const sup = supervisors.find((s) => Number(s.id) === Number(parsedBody.supervisorId));
    const nextId = depts.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0) + 1;
    const newDept = {
      id: nextId,
      code: `DEPT-${String(nextId).padStart(2, '0')}`,
      name: String(parsedBody.name || '').trim(),
      supervisorId: sup ? sup.id : null,
      supervisorName: sup ? sup.displayName : null,
      isActive: true,
      active: true,
      criteriaCount: 5,
      targetCriteriaCount: Number(parsedBody.targetCriteriaCount) || 9,
    };
    store['/api/departments'] = [...depts, newDept];
    appendAuditLog(store, 'CREATE_DEPARTMENT', 'department', nextId, `إضافة قسم ${newDept.name}`);
    writeLocalStore(store);
    return { ok: true, department: newDept } as unknown as T;
  }

  const updateDeptMatch = cleanPath.match(/^\/api\/departments\/(\d+)$/);
  if (updateDeptMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const deptId = Number(updateDeptMatch[1]);
    const depts = getDepartmentsList(store);
    const supervisors = getSupervisorsList(store);
    const sup =
      parsedBody.supervisorId !== undefined && parsedBody.supervisorId !== null
        ? supervisors.find((s) => Number(s.id) === Number(parsedBody.supervisorId))
        : null;
    const nextDepts = depts.map((d) => {
      if (Number(d.id) !== deptId) return d;
      const isActive = parsedBody.isActive ?? d.isActive ?? true;
      return {
        ...d,
        name: parsedBody.name ?? d.name,
        isActive,
        active: isActive,
        supervisorId: parsedBody.supervisorId !== undefined ? parsedBody.supervisorId : d.supervisorId,
        supervisorName:
          parsedBody.supervisorId !== undefined
            ? sup?.displayName || null
            : d.supervisorName,
        targetCriteriaCount: parsedBody.targetCriteriaCount ?? d.targetCriteriaCount,
      };
    });
    store['/api/departments'] = nextDepts;
    appendAuditLog(store, 'UPDATE_DEPARTMENT', 'department', deptId, `تحديث بيانات القسم #${deptId}`);
    writeLocalStore(store);
    return { ok: true } as unknown as T;
  }

  // Criteria Reorder
  const reorderCritMatch = cleanPath.match(/^\/api\/departments\/(\d+)\/criteria\/reorder$/);
  if (reorderCritMatch && method === 'PUT' && Array.isArray(parsedBody?.orderedIds)) {
    const deptId = Number(reorderCritMatch[1]);
    const current = getDeptCriteria(store, deptId);
    const byId = new Map(current.map((c) => [Number(c.id), c]));
    const reordered = (parsedBody.orderedIds as number[])
      .map((id, idx) => {
        const item = byId.get(Number(id));
        return item ? { ...item, sortOrder: idx + 1 } : null;
      })
      .filter(Boolean);
    const map = getCriteriaMap(store);
    map[String(deptId)] = reordered;
    store['/api/criteria_by_dept'] = map;
    writeLocalStore(store);
    return { ok: true, criteria: reordered } as unknown as T;
  }

  // Add Criterion
  const addCritMatch = cleanPath.match(/^\/api\/departments\/(\d+)\/criteria$/);
  if (addCritMatch && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const deptId = Number(addCritMatch[1]);
    const current = getDeptCriteria(store, deptId);
    const nextId = Date.now();
    const newCrit = {
      id: nextId,
      departmentId: deptId,
      title: String(parsedBody.title || '').trim(),
      description: String(parsedBody.description || '').trim(),
      sortOrder: current.length + 1,
      isRequired: parsedBody.isRequired !== false,
      isActive: true,
      maxScore: 10,
    };
    const nextList = [...current, newCrit];
    const map = getCriteriaMap(store);
    map[String(deptId)] = nextList;
    store['/api/criteria_by_dept'] = map;
    store['/api/departments'] = getDepartmentsList(store).map((d) =>
      Number(d.id) === deptId ? { ...d, criteriaCount: nextList.length } : d
    );
    appendAuditLog(store, 'CREATE_CRITERION', 'criterion', nextId, `إضافة معيار: ${newCrit.title}`);
    writeLocalStore(store);
    return { ok: true, criterion: newCrit } as unknown as T;
  }

  // Update / Delete Criterion
  const critItemMatch = cleanPath.match(/^\/api\/criteria\/(\d+)$/);
  if (critItemMatch && (method === 'PUT' || method === 'DELETE')) {
    const critId = Number(critItemMatch[1]);
    const map = { ...getCriteriaMap(store) };
    // Ensure we materialize criteria if not already materialized
    const depts = getDepartmentsList(store);
    for (const d of depts) {
      const list = map[String(d.id)] || getDeptCriteria(store, Number(d.id));
      const idx = list.findIndex((c: any) => Number(c.id) === critId);
      if (idx !== -1) {
        if (method === 'DELETE') {
          const updated = list
            .filter((c: any) => Number(c.id) !== critId)
            .map((c: any, i: number) => ({ ...c, sortOrder: i + 1 }));
          map[String(d.id)] = updated;
          store['/api/departments'] = depts.map((dept) =>
            Number(dept.id) === Number(d.id) ? { ...dept, criteriaCount: updated.length } : dept
          );
        } else if (parsedBody && typeof parsedBody === 'object') {
          const updated = list.map((c: any) =>
            Number(c.id) === critId
              ? {
                  ...c,
                  title: parsedBody.title ?? c.title,
                  description: parsedBody.description ?? c.description,
                  isRequired: parsedBody.isRequired ?? c.isRequired,
                }
              : c
          );
          map[String(d.id)] = updated;
        }
        store['/api/criteria_by_dept'] = map;
        appendAuditLog(
          store,
          method === 'DELETE' ? 'DELETE_CRITERION' : 'UPDATE_CRITERION',
          'criterion',
          critId,
          method === 'DELETE' ? `حذف معيار #${critId}` : `تحديث معيار #${critId}`
        );
        writeLocalStore(store);
        return { ok: true } as unknown as T;
      }
    }
    return { ok: true } as unknown as T;
  }

  // Users CRUD
  if (
    (cleanPath === '/api/admin/users' || cleanPath === '/api/users') &&
    method === 'POST' &&
    parsedBody &&
    typeof parsedBody === 'object'
  ) {
    const users = getUsersList(store);
    const username = String(parsedBody.username || '').trim();
    if (!username) throw new Error('يرجى إدخال اسم المستخدم');
    if (users.some((u) => normalizeUsernameAlias(u.username) === normalizeUsernameAlias(username))) {
      throw new Error('اسم المستخدم مسجل مسبقاً');
    }
    const depts = getDepartmentsList(store);
    const deptIds: number[] = Array.isArray(parsedBody.departmentIds)
      ? parsedBody.departmentIds.map(Number)
      : [];
    const deptNames = depts
      .filter((d) => deptIds.includes(Number(d.id)))
      .map((d) => d.name);
    const nextId = users.reduce((m, u) => Math.max(m, Number(u.id) || 0), 0) + 1;
    const supervisorId = parsedBody.role === 'supervisor' ? 100 + nextId : null;
    const newUser = {
      id: nextId,
      username,
      fullName: String(parsedBody.fullName || username).trim(),
      role: parsedBody.role || 'supervisor',
      supervisorId,
      isActive: true,
      active: true,
      departmentIds: parsedBody.role === 'supervisor' ? deptIds : [],
      departmentNames: parsedBody.role === 'supervisor' ? deptNames : [],
    };
    store['/api/admin/users'] = [...users, newUser];
    if (parsedBody.password) {
      const creds = readStaticCredentials();
      creds[username] = String(parsedBody.password).trim();
      writeStaticCredentials(creds);
    }
    if (newUser.role === 'supervisor') {
      updateUserSectionScopeStorage(username, newUser.departmentNames);
      const sups = getSupervisorsList(store);
      store['/api/supervisors'] = [
        ...sups,
        {
          id: supervisorId,
          userId: nextId,
          username,
          displayName: newUser.fullName,
          phone: '',
          notes: '',
          isActive: true,
          departmentIds: deptIds,
          departmentNames: deptNames,
          assignedDepartmentIds: deptIds,
          assignedDepartmentNames: deptNames,
          evaluationsSubmittedCount: 0,
          activeMonitoringDaysCount: 0,
          approvedReportsCount: 0,
          departmentsAverageScore: null,
          departmentsAveragePercentage: null,
          lastSubmissionDate: null,
        },
      ];
    }
    appendAuditLog(store, 'CREATE_USER', 'user', nextId, `إنشاء حساب ${newUser.fullName} (${username})`);
    writeLocalStore(store);
    return { ok: true, user: newUser } as unknown as T;
  }

  const updateUserMatch = cleanPath.match(/^\/api\/admin\/users\/(\d+)$/);
  if (updateUserMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const userId = Number(updateUserMatch[1]);
    const users = getUsersList(store);
    const depts = getDepartmentsList(store);
    let targetUsername = '';
    const nextUsers = users.map((u) => {
      if (Number(u.id) !== userId) return u;
      targetUsername = u.username;
      const role = parsedBody.role ?? u.role;
      const deptIds: number[] =
        role === 'supervisor'
          ? Array.isArray(parsedBody.departmentIds)
            ? parsedBody.departmentIds.map(Number)
            : u.departmentIds || []
          : [];
      const deptNames = depts.filter((d) => deptIds.includes(Number(d.id))).map((d) => d.name);
      const isActive = parsedBody.isActive ?? u.isActive ?? true;
      if (role === 'supervisor') {
        updateUserSectionScopeStorage(u.username, deptNames);
      }
      return {
        ...u,
        fullName: parsedBody.fullName ?? u.fullName,
        role,
        isActive,
        active: isActive,
        departmentIds: deptIds,
        departmentNames: deptNames,
      };
    });
    store['/api/admin/users'] = nextUsers;
    if (targetUsername && parsedBody.password && String(parsedBody.password).trim().length >= 6) {
      const creds = readStaticCredentials();
      creds[targetUsername] = String(parsedBody.password).trim();
      writeStaticCredentials(creds);
    }
    appendAuditLog(store, 'UPDATE_USER', 'user', userId, `تحديث حساب المستخدم #${userId}`);
    writeLocalStore(store);
    return { ok: true } as unknown as T;
  }

  // Reports CRUD & Status
  const statusMatch = cleanPath.match(/^\/api\/reports\/(\d+)\/status$/);
  if (statusMatch && method === 'PATCH' && parsedBody && typeof parsedBody === 'object') {
    const repId = Number(statusMatch[1]);
    const actor = resolveSessionUser(store);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const target = reports.find((r: any) => Number(r?.id) === repId);
    if (target?.status === 'approved' && parsedBody.status === 'approved') {
      const err: any = new Error('لا يمكن اعتماد التقرير أكثر من مرة؛ التقرير معتمد بالفعل');
      err.status = 409;
      err.code = 'ALREADY_APPROVED';
      throw err;
    }
    const nowIso = new Date().toISOString();
    const reviewReason = parsedBody.reviewReason ? String(parsedBody.reviewReason).trim() : null;
    let updatedReport: any = null;
    store['/api/reports'] = reports.map((r: any) => {
      if (Number(r?.id) !== repId) return r;
      updatedReport = {
        ...r,
        status: parsedBody.status,
        reviewReason: parsedBody.status === 'approved' ? null : (reviewReason ?? r.reviewReason ?? null),
        updatedAt: nowIso,
        ...(parsedBody.status === 'approved'
          ? {
              approvalMethod: 'manual',
              approvedByName: actor?.fullName || 'مدير النظام',
              approvedAt: nowIso,
            }
          : {}),
      };
      return updatedReport;
    });
    if (updatedReport) {
      const approvalLogs = Array.isArray(store['/api/approval-logs']) ? store['/api/approval-logs'] : [];
      store['/api/approval-logs'] = [
        {
          id: Date.now(),
          reportId: updatedReport.id,
          reportNumber: updatedReport.reportNumber,
          departmentId: updatedReport.departmentId,
          departmentName: updatedReport.departmentName || '',
          supervisorName: updatedReport.supervisorName || '',
          submittedAt: updatedReport.submittedAt || updatedReport.createdAt || nowIso,
          approvedAt: parsedBody.status === 'approved' ? nowIso : null,
          approvalMethod: 'manual',
          decisionStatus: parsedBody.status,
          reviewReason,
          actorUserId: actor?.id ?? null,
          actorName: actor?.fullName || 'مدير النظام',
          createdAt: nowIso,
        },
        ...approvalLogs,
      ].slice(0, 300);
    }
    appendAuditLog(store, 'UPDATE_REPORT_STATUS', 'report', repId, `تغيير حالة التقرير #${repId} إلى ${parsedBody.status}`);
    writeLocalStore(store);
    return { ok: true, report: updatedReport } as unknown as T;
  }

  const updateReportMatch = cleanPath.match(/^\/api\/reports\/(\d+)$/);
  if (updateReportMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const repId = Number(updateReportMatch[1]);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const target = reports.find((r: any) => Number(r?.id) === repId);
    if (target?.status === 'approved') {
      const err: any = new Error('لا يمكن إعادة اعتماد أو تعديل تقرير معتمد مسبقاً بهذه الطريقة');
      err.status = 409;
      throw err;
    }
    const deptId = Number(parsedBody.departmentId ?? target?.departmentId ?? 0);
    const evalDate = String(parsedBody.evaluationDate ?? target?.evaluationDate ?? '');
    const isSubmitting = parsedBody.action !== 'draft' && parsedBody.status !== 'draft';
    if (isSubmitting) {
      const dup = reports.find(
        (r: any) =>
          r &&
          r.status !== 'draft' &&
          Number(r.id) !== repId &&
          Number(r.departmentId) === deptId &&
          String(r.evaluationDate || '') === evalDate
      );
      if (dup) {
        const err: any = new Error('لقد تم التقييم سابقاً');
        err.status = 409;
        throw err;
      }
    }
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const nowIso = new Date().toISOString();
    const actor = resolveSessionUser(store);
    const rawScores = Array.isArray(parsedBody.scores) ? parsedBody.scores : [];
    const numericScores = rawScores.map((s: any) => Number(s?.score)).filter((n: number) => Number.isFinite(n));
    const discScore = Number(parsedBody.disciplineScore);
    let calcFields: Record<string, any> = {};
    if (isSubmitting && numericScores.length > 0 && Number.isFinite(discScore)) {
      const metrics = calculateEvaluationMetrics(numericScores, discScore, settings.ratingThresholds);
      const decision = evaluateAutoApproval({
        autoApprovalEnabled: settings.autoApprovalEnabled !== false,
        autoApprovalMinScore: Number(settings.autoApprovalMinScore ?? DEFAULT_AUTO_APPROVAL_MIN_SCORE),
        hasMissingOrInvalidData: rawScores.length === 0,
        overallScore: metrics.overallScore,
        hasCriticalFoodSafetyViolation: Boolean(parsedBody.hasCriticalFoodSafetyViolation),
        requiresManagerReview: Boolean(parsedBody.requiresManagerReview),
        notes: parsedBody.notes || '',
        improvementSuggestions: parsedBody.improvementSuggestions || '',
      });
      calcFields = {
        ...metrics,
        status: decision.status,
        approvalMethod: decision.approvalMethod,
        approvedByName: decision.approvedByName,
        approvedAt: decision.approved ? nowIso : null,
        reviewReason: decision.reviewReason,
        submittedAt: nowIso,
      };
    }

    let updatedReport: any = null;
    if (target) {
      store['/api/reports'] = reports.map((r: any) => {
        if (Number(r?.id) !== repId) return r;
        updatedReport = {
          ...r,
          ...parsedBody,
          ...calcFields,
          id: r.id,
          reportNumber: r.reportNumber,
          createdAt: r.createdAt,
          updatedAt: nowIso,
        };
        return updatedReport;
      });
    } else {
      updatedReport = {
        ...parsedBody,
        ...calcFields,
        id: repId,
        updatedAt: nowIso,
      };
      store['/api/reports'] = [updatedReport, ...reports];
    }
    if (isSubmitting && updatedReport) {
      const approvalLogs = Array.isArray(store['/api/approval-logs']) ? store['/api/approval-logs'] : [];
      store['/api/approval-logs'] = [
        {
          id: Date.now(),
          reportId: updatedReport.id,
          reportNumber: updatedReport.reportNumber,
          departmentId: updatedReport.departmentId,
          departmentName: updatedReport.departmentName || '',
          supervisorName: updatedReport.supervisorName || '',
          submittedAt: updatedReport.submittedAt || nowIso,
          approvedAt: updatedReport.approvedAt || null,
          approvalMethod: updatedReport.approvalMethod || 'auto',
          decisionStatus: updatedReport.status,
          reviewReason: updatedReport.reviewReason || null,
          actorUserId: actor?.id ?? null,
          actorName: updatedReport.approvedByName || SYSTEM_AUTO_APPROVAL_LABEL,
          createdAt: nowIso,
        },
        ...approvalLogs,
      ].slice(0, 300);
    }
    appendAuditLog(store, 'UPDATE_REPORT', 'report', updatedReport?.reportNumber || repId, `تعديل التقرير ${updatedReport?.reportNumber || repId}`);
    writeLocalStore(store);
    return { ok: true, report: updatedReport } as unknown as T;
  }

  if (cleanPath === '/api/reports' && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const isSubmitting = parsedBody.action !== 'draft' && parsedBody.status !== 'draft';
    if (isSubmitting) {
      const dup = reports.find(
        (r: any) =>
          r &&
          r.status !== 'draft' &&
          Number(r.departmentId) === Number(parsedBody.departmentId) &&
          String(r.evaluationDate || '') === String(parsedBody.evaluationDate || '')
      );
      if (dup) {
        const err: any = new Error('لقد تم التقييم سابقاً');
        err.status = 409;
        throw err;
      }
    }
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const nowIso = new Date().toISOString();
    const actor = resolveSessionUser(store);
    const rawScores = Array.isArray(parsedBody.scores) ? parsedBody.scores : [];
    const numericScores = rawScores.map((s: any) => Number(s?.score)).filter((n: number) => Number.isFinite(n));
    const discScore = Number(parsedBody.disciplineScore);
    let calcFields: Record<string, any> = {};
    if (isSubmitting && numericScores.length > 0 && Number.isFinite(discScore)) {
      const metrics = calculateEvaluationMetrics(numericScores, discScore, settings.ratingThresholds);
      const decision = evaluateAutoApproval({
        autoApprovalEnabled: settings.autoApprovalEnabled !== false,
        autoApprovalMinScore: Number(settings.autoApprovalMinScore ?? DEFAULT_AUTO_APPROVAL_MIN_SCORE),
        hasMissingOrInvalidData: rawScores.length === 0,
        overallScore: metrics.overallScore,
        hasCriticalFoodSafetyViolation: Boolean(parsedBody.hasCriticalFoodSafetyViolation),
        requiresManagerReview: Boolean(parsedBody.requiresManagerReview),
        notes: parsedBody.notes || '',
        improvementSuggestions: parsedBody.improvementSuggestions || '',
      });
      calcFields = {
        ...metrics,
        status: decision.status,
        approvalMethod: decision.approvalMethod,
        approvedByName: decision.approvedByName,
        approvedAt: decision.approved ? nowIso : null,
        reviewReason: decision.reviewReason,
        submittedAt: nowIso,
      };
    }

    const newItem = {
      id: parsedBody.id || Date.now(),
      ...parsedBody,
      ...calcFields,
      createdAt: parsedBody.createdAt || nowIso,
      updatedAt: nowIso,
    };
    store['/api/reports'] = [...reports, newItem];
    if (isSubmitting) {
      const approvalLogs = Array.isArray(store['/api/approval-logs']) ? store['/api/approval-logs'] : [];
      store['/api/approval-logs'] = [
        {
          id: Date.now(),
          reportId: newItem.id,
          reportNumber: newItem.reportNumber,
          departmentId: newItem.departmentId,
          departmentName: newItem.departmentName || '',
          supervisorName: newItem.supervisorName || '',
          submittedAt: newItem.submittedAt || nowIso,
          approvedAt: newItem.approvedAt || null,
          approvalMethod: newItem.approvalMethod || 'auto',
          decisionStatus: newItem.status,
          reviewReason: newItem.reviewReason || null,
          actorUserId: actor?.id ?? null,
          actorName: newItem.approvedByName || SYSTEM_AUTO_APPROVAL_LABEL,
          createdAt: nowIso,
        },
        ...approvalLogs,
      ].slice(0, 300);
    }
    appendAuditLog(store, isSubmitting ? 'SUBMIT_REPORT' : 'SAVE_DRAFT_REPORT', 'report', newItem.reportNumber || newItem.id, `${isSubmitting ? 'إرسال تقييم' : 'حفظ مسودة'} لقسم ${newItem.departmentName || ''}`);
    writeLocalStore(store);
    return { ok: true, report: newItem, item: newItem } as unknown as T;
  }

  // Corrective Actions CRUD
  if (cleanPath === '/api/corrective-actions' && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const actions = Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : [];
    const depts = getDepartmentsList(store);
    const actor = resolveSessionUser(store);
    const dept = depts.find((d) => Number(d.id) === Number(parsedBody.departmentId));
    const nextSeq = actions.length + 1;
    const todayStr = toLocalDateStr(new Date());
    const newAction = {
      id: Date.now(),
      actionCode: `CA-${String(nextSeq).padStart(4, '0')}`,
      reportId: parsedBody.reportId ?? null,
      reportNumber: null,
      departmentId: Number(parsedBody.departmentId),
      departmentName: dept?.name || 'قسم غير محدد',
      problemDescription: parsedBody.problemDescription || '',
      rootCause: parsedBody.rootCause || '',
      requiredAction: parsedBody.requiredAction || '',
      responsiblePerson: parsedBody.responsiblePerson || '',
      recordedDate: todayStr,
      targetDate: parsedBody.targetDate || todayStr,
      status: 'new',
      followupNotes: '',
      verificationResult: '',
      createdByName: actor?.fullName || 'مدير النظام',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      isOverdue: Boolean(parsedBody.targetDate) && String(parsedBody.targetDate) < todayStr,
    };
    store['/api/corrective-actions'] = [newAction, ...actions];
    appendAuditLog(store, 'CREATE_CORRECTIVE_ACTION', 'corrective_action', newAction.actionCode, `تسجيل إجراء تصحيحي لقسم ${newAction.departmentName}`);
    writeLocalStore(store);
    return { ok: true, action: newAction } as unknown as T;
  }

  const updateActionMatch = cleanPath.match(/^\/api\/corrective-actions\/(\d+)$/);
  if (updateActionMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const actionId = Number(updateActionMatch[1]);
    const todayStr = toLocalDateStr(new Date());
    const actions = Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : [];
    let updatedAction: any = null;
    store['/api/corrective-actions'] = actions.map((a: any) => {
      if (Number(a?.id) !== actionId) return a;
      const nextStatus = parsedBody.status ?? a.status;
      updatedAction = {
        ...a,
        status: nextStatus,
        followupNotes: parsedBody.followupNotes ?? a.followupNotes,
        verificationResult: parsedBody.verificationResult ?? a.verificationResult,
        updatedAt: new Date().toISOString(),
        isOverdue: nextStatus !== 'completed' && Boolean(a.targetDate) && String(a.targetDate) < todayStr,
      };
      return updatedAction;
    });
    appendAuditLog(store, 'UPDATE_CORRECTIVE_ACTION', 'corrective_action', actionId, `تحديث الإجراء التصحيحي #${actionId}`);
    writeLocalStore(store);
    return { ok: true, action: updatedAction } as unknown as T;
  }

  store[cleanPath] = parsedBody ?? { ok: true };
  writeLocalStore(store);
  return { ok: true, data: store[cleanPath] } as unknown as T;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();

  if (typeof navigator !== 'undefined' && !navigator.onLine && method !== 'GET') {
    throw new Error('أنت غير متصل بالإنترنت حاليًا. لا يمكن إرسال التعديلات حتى تعود الشبكة.');
  }

  const activeToken = getAuthToken();
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'AlmathaqOpsApp');
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (activeToken && !activeToken.startsWith('static-session-')) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  try {
    const response = await fetch(path, { ...options, headers, credentials: 'include' });
    const contentType = response.headers.get('content-type') || '';
    if ((response.status === 404 || response.status === 405) && !contentType.includes('application/json')) {
      return handleStaticFallback<T>(path, options);
    }

    let data: any = null;
    if (contentType.includes('application/json')) {
      data = await response.json();
    } else if (contentType.includes('text/html')) {
      return handleStaticFallback<T>(path, options);
    }

    if (!response.ok) {
      const err: any = new Error(data?.error || `حدث خطأ غير متوقع (رمز ${response.status})`);
      err.status = response.status;
      if (data?.code) err.code = data.code;
      throw err;
    }

    return data as T;
  } catch (err: any) {
    if (err && typeof err.status === 'number') {
      throw err;
    }
    if (err?.message && !err.message.includes('Failed to fetch') && !err.message.includes('NetworkError')) {
      throw err;
    }
    return handleStaticFallback<T>(path, options);
  }
}
