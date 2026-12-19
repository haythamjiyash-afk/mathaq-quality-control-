import {
  aggregateDepartmentPerformanceFromEmployees,
  aggregateFacilityPerformanceFromEmployees,
  calculateEmployeeEvaluationMetrics,
  calculateEvaluationMetrics,
  classifyEmployeePercentage,
  computeEmployeePercentageComparison,
  DEFAULT_AUTO_APPROVAL_MIN_SCORE,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  DEFAULT_RATING_THRESHOLDS,
  EMPLOYEE_EVALUATION_CRITERIA,
  evaluateAutoApproval,
  getComparisonPeriods,
  isNonPresentAttendanceStatus,
  round2,
  summarizeEmployeeAttendance,
  SYSTEM_AUTO_APPROVAL_LABEL,
} from '../../shared/calculations';

export const SERVER_UNREACHABLE_AUTH_MESSAGE =
  'تعذر الاتصال بخادم المصادقة، يرجى التحقق من تشغيل خادم الإنتاج والمحاولة مرة أخرى.';
export const SERVER_UNREACHABLE_API_MESSAGE =
  'تعذر الاتصال بخادم النظام، يرجى التحقق من الشبكة وتشغيل الخادم.';

export interface AuthRuntimeOptions {
  strictBackend?: boolean;
  fetchImpl?: typeof fetch;
}

export function isStrictBackendAuth(overrideStrict?: boolean): boolean {
  if (typeof overrideStrict === 'boolean') return overrideStrict;
  if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined') {
    if (import.meta.env.PROD) return true;
    if (import.meta.env.DEV) return false;
  }
  if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'production') {
    return true;
  }
  return false;
}

let inMemoryToken: string | null = null;

const TOKEN_STORAGE_KEY = 'mathaq_auth_token_v1';
const LOCAL_API_CACHE_KEY = 'mathaq_local_api_store_v1';
const STATIC_CREDENTIALS_KEY =
  typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV
    ? 'mathaq_static_credentials_v1'
    : '';
const STATIC_BOOTSTRAPPED_KEY =
  typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV
    ? 'mathaq_static_bootstrapped_v1'
    : '';
const SECTION_SCOPE_STORAGE_KEY = 'mathaq_user_section_scopes_v1';

const DEFAULT_PINS: Record<string, string> =
  typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && import.meta.env.DEV
    ? {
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
      }
    : {};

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
  if (!STATIC_CREDENTIALS_KEY) return {};
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(STATIC_CREDENTIALS_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function writeStaticCredentials(creds: Record<string, string>): void {
  if (!STATIC_CREDENTIALS_KEY) return;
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

const STATIC_USERNAME_ALIASES: Record<string, string> = {
  production: 'production_manager',
  'production.manager': 'production_manager',
  production_manager: 'production_manager',
  hr: 'hr',
  hr_manager: 'hr',
  'hr.manager': 'hr',
  haitham_j: 'haytham.jayash',
  'haitham.j': 'haytham.jayash',
  'haytham.jayash': 'haytham.jayash',
  akram: 'akram.aljaradi',
  'akram.aljaradi': 'akram.aljaradi',
  husam: 'hussam.almahya',
  'hussam.almahya': 'hussam.almahya',
  haitham_e: 'haytham.essa',
  'haitham.e': 'haytham.essa',
  'haytham.essa': 'haytham.essa',
};

function normalizeUsernameAlias(u: string): string {
  const clean = u.trim().toLowerCase();
  const dotted = clean.replace(/_/g, '.');
  return STATIC_USERNAME_ALIASES[clean] || STATIC_USERNAME_ALIASES[dotted] || dotted;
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

function getEmployeesList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/employees']) ? store['/api/employees'] : [];
}

function getEmployeeTransfersList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/employee_transfers']) ? store['/api/employee_transfers'] : [];
}

function getEmployeeAttendanceList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/employee_attendance']) ? store['/api/employee_attendance'] : [];
}

function getEmployeeEvaluationsList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/employee_evaluations']) ? store['/api/employee_evaluations'] : [];
}

function getEmployeeRevisionsList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/employee_evaluation_revisions'])
    ? store['/api/employee_evaluation_revisions']
    : [];
}

function getEmployeeIncentivesList(store: Record<string, any>): any[] {
  return Array.isArray(store['/api/employee_incentives']) ? store['/api/employee_incentives'] : [];
}

function resolveStaticSupervisorForActor(store: Record<string, any>, actor: any): any | null {
  if (!actor || actor.role !== 'supervisor') return null;
  const supervisors = getSupervisorsList(store);
  const actorAlias = actor.username ? normalizeUsernameAlias(actor.username) : '';
  return (
    supervisors.find((s) => actor.supervisorId && Number(s.id) === Number(actor.supervisorId)) ||
    supervisors.find((s) => actor.id && Number(s.userId) === Number(actor.id)) ||
    supervisors.find((s) => actorAlias && normalizeUsernameAlias(s.username || '') === actorAlias) ||
    supervisors.find((s) => actor.fullName && s.displayName === actor.fullName) ||
    null
  );
}

function resolveStaticAssignedDeptIds(store: Record<string, any>, actor: any): number[] | null {
  if (!actor) return [];
  if (actor.role === 'admin' || actor.role === 'production_manager' || actor.role === 'hr') {
    return null;
  }
  const sup = resolveStaticSupervisorForActor(store, actor);
  if (!sup) return [];
  if (Array.isArray(sup.departmentIds) && sup.departmentIds.length > 0) {
    return sup.departmentIds.map(Number);
  }
  if (Array.isArray(sup.assignedDepartmentIds) && sup.assignedDepartmentIds.length > 0) {
    return sup.assignedDepartmentIds.map(Number);
  }
  return getDepartmentsList(store)
    .filter((d) => Number(d.supervisorId) === Number(sup.id))
    .map((d) => Number(d.id));
}

function mapStaticEmployee(store: Record<string, any>, emp: any) {
  const departments = getDepartmentsList(store);
  const supervisors = getSupervisorsList(store);
  const dept = departments.find((d) => Number(d.id) === Number(emp.departmentId));
  const resolvedSupId = emp.supervisorId ?? dept?.supervisorId ?? null;
  const sup = supervisors.find((s) => Number(s.id) === Number(resolvedSupId));
  return {
    ...emp,
    departmentId: Number(emp.departmentId),
    departmentName: dept?.name || emp.departmentName || '',
    supervisorId: resolvedSupId ? Number(resolvedSupId) : null,
    supervisorName: sup?.displayName || dept?.supervisorName || emp.supervisorName || 'غير معيّن',
    fixedShift: emp.fixedShift || 'الوردية الصباحية',
    status: emp.status || 'active',
    notes: emp.notes || '',
  };
}

function throwForbidden(message: string): never {
  const err: any = new Error(message);
  err.status = 403;
  throw err;
}

function isStaticEmployeeAccessibleToActor(
  store: Record<string, any>,
  mappedEmp: any,
  actor: any
): boolean {
  if (!actor) return false;
  if (actor.role !== 'supervisor') return true;
  const assigned = resolveStaticAssignedDeptIds(store, actor) || [];
  const sup = resolveStaticSupervisorForActor(store, actor);
  if (!sup || assigned.length === 0) return false;
  if (!assigned.includes(Number(mappedEmp.departmentId))) return false;
  return Number(mappedEmp.supervisorId) === Number(sup.id);
}

function getStaticMonthRange(monthKey: string) {
  const [yStr, mStr] = monthKey.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    startDate: `${yStr}-${mStr}-01`,
    endDate: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
  };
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
    let deptNames: string[] = Array.isArray(found.departmentNames) ? found.departmentNames : [];
    if (found.role === 'supervisor') {
      const assignedIds = resolveStaticAssignedDeptIds(store, found);
      if (assignedIds !== null) {
        deptNames = getDepartmentsList(store)
          .filter((d) => (d.isActive ?? d.active ?? true) !== false && assignedIds.includes(Number(d.id)))
          .map((d) => d.name);
      }
    }
    return {
      id: found.id,
      username: found.username,
      fullName: found.fullName,
      role: found.role,
      supervisorId: found.supervisorId ?? null,
      isActive: true,
      departmentNames: deptNames,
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
  const effectiveToken =
    token && isStrictBackendAuth() && token.startsWith('static-session-') ? null : token;
  inMemoryToken = effectiveToken;
  try {
    if (typeof localStorage !== 'undefined') {
      if (effectiveToken) localStorage.setItem(TOKEN_STORAGE_KEY, effectiveToken);
      else localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // تجاهل أخطاء التخزين
  }
}

export function getAuthToken(): string | null {
  const strict = isStrictBackendAuth();
  if (inMemoryToken) {
    if (strict && inMemoryToken.startsWith('static-session-')) {
      inMemoryToken = null;
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(TOKEN_STORAGE_KEY);
        }
      } catch {
        // ignore
      }
      return null;
    }
    return inMemoryToken;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const stored = localStorage.getItem(TOKEN_STORAGE_KEY);
      if (stored && strict && stored.startsWith('static-session-')) {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        return null;
      }
      inMemoryToken = stored;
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
  const actor = resolveSessionUser(store);
  const assignedIds = resolveStaticAssignedDeptIds(store, actor);
  const departments = getDepartmentsList(store).filter(
    (d: any) =>
      (d.isActive ?? d.active ?? true) !== false &&
      (assignedIds === null || assignedIds.includes(Number(d.id)))
  );
  const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
  const employeeThresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

  const evalRows = getEmployeeEvaluationsList(store).filter(
    (r: any) => assignedIds === null || assignedIds.includes(Number(r?.departmentId))
  );
  const attRows = getEmployeeAttendanceList(store).filter(
    (a: any) => assignedIds === null || assignedIds.includes(Number(a?.departmentId))
  );
  const actions = (Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : []).filter(
    (a: any) => assignedIds === null || assignedIds.includes(Number(a?.departmentId))
  );

  const nonPresentSet = new Set(
    attRows
      .filter((a: any) => a?.attendanceStatus && isNonPresentAttendanceStatus(a.attendanceStatus))
      .map((a: any) => `${Number(a.employeeId)}:${String(a.workDate)}`)
  );
  const seenEvalKeys = new Set<string>();
  const validEvalRows = [...evalRows]
    .sort(
      (a: any, b: any) =>
        String(b?.workDate || '').localeCompare(String(a?.workDate || '')) ||
        Number(b?.id || 0) - Number(a?.id || 0)
    )
    .filter((r: any) => {
      const key = `${Number(r.employeeId)}:${String(r.workDate)}`;
      if (nonPresentSet.has(key) || seenEvalKeys.has(key)) return false;
      seenEvalKeys.add(key);
      return true;
    });

  const evalInputs = validEvalRows.map((r: any) => ({
    employeeId: Number(r.employeeId),
    departmentId: Number(r.departmentId),
    departmentName: r.departmentName || '',
    workDate: String(r.workDate),
    percentage: Number(r.percentage ?? 0),
    totalPoints: Number(r.totalPoints ?? 0),
    maxPoints: Number(r.maxPoints ?? 6),
  }));
  const attInputs = attRows.map((a: any) => ({
    employeeId: Number(a.employeeId),
    departmentId: Number(a.departmentId),
    departmentName: a.departmentName || '',
    workDate: String(a.workDate),
    attendanceStatus: a.attendanceStatus,
  }));

  const facilitySummary = aggregateFacilityPerformanceFromEmployees({
    departments: departments.map((d: any) => ({
      departmentId: Number(d.id),
      departmentName: d.name,
    })),
    evaluations: evalInputs,
    attendanceRecords: attInputs,
    thresholds: employeeThresholds,
  });

  const todayStr = toLocalDateStr(new Date());
  const now = new Date();
  const startWeekStr = toLocalDateStr(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  const startMonthStr = toLocalDateStr(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

  const dailyReportsCount = validEvalRows.filter((r: any) => r?.workDate === todayStr).length;
  const weeklyReportsCount = validEvalRows.filter((r: any) => r?.workDate >= startWeekStr).length;
  const monthlyReportsCount = validEvalRows.filter((r: any) => r?.workDate >= startMonthStr).length;

  const facilityAveragePercentage = facilitySummary.facilityAveragePercentage;
  const facilityAverageScore =
    facilityAveragePercentage !== null ? round2(facilityAveragePercentage / 10) : null;

  const deptSummaryMap = new Map(
    facilitySummary.departmentRows.map((row) => [Number(row.departmentId), row])
  );

  const departmentRows = departments.map((dept: any) => {
    const deptSummary = deptSummaryMap.get(Number(dept.id));
    const deptEvals = validEvalRows.filter((r: any) => Number(r?.departmentId) === Number(dept.id));
    const latestWithNote = deptEvals.find((r: any) => r?.generalNotes && String(r.generalNotes).trim().length > 0);
    const openActions = actions.filter(
      (a: any) => Number(a?.departmentId) === Number(dept.id) && a?.status !== 'completed'
    );
    const overdueCountForDept = openActions.filter(
      (a: any) => a?.targetDate && String(a.targetDate) < todayStr
    ).length;

    const averagePercentage = deptSummary?.averagePercentage ?? null;
    const averageScore = averagePercentage !== null ? round2(averagePercentage / 10) : null;

    return {
      departmentId: dept.id,
      departmentName: dept.name,
      supervisorName: dept.supervisorName || 'غير معيّن',
      evaluationsCount: deptSummary?.evaluationsCount ?? 0,
      approvedCount: deptSummary?.evaluationsCount ?? 0,
      averageScore,
      averagePercentage,
      ratingLabel: deptSummary?.ratingLabel ?? null,
      ratingColor: deptSummary?.ratingColor ?? null,
      lastEvaluationDate: deptSummary?.lastEvaluationDate ?? null,
      topHighlightNote: latestWithNote ? latestWithNote.generalNotes : null,
      openCorrectiveActions: openActions.length,
      overdueCorrectiveActions: overdueCountForDept,
      evaluatedEmployeesCount: deptSummary?.evaluatedEmployeesCount ?? 0,
      attendance: deptSummary?.attendance,
    };
  });

  const evaluatedRows = departmentRows
    .filter((r: any) => r.averageScore !== null && r.averagePercentage !== null)
    .map((r: any) => ({
      departmentId: r.departmentId,
      departmentName: r.departmentName,
      averageScore: r.averageScore!,
      averagePercentage: r.averagePercentage!,
      evaluationsCount: r.evaluationsCount,
    }));

  const topDepartments = [...evaluatedRows]
    .sort((a, b) => b.averagePercentage - a.averagePercentage)
    .slice(0, 5);
  const needsImprovementDepartments = evaluatedRows
    .filter((r) => r.averagePercentage < 70)
    .sort((a, b) => a.averagePercentage - b.averagePercentage)
    .slice(0, 5);

  const overdueActions = actions
    .filter((a: any) => a?.status !== 'completed' && a?.targetDate && String(a.targetDate) < todayStr)
    .map((a: any) => ({ ...a, isOverdue: true }));

  const recentApprovedReports = validEvalRows.slice(0, 8).map((r: any) => ({
    id: r.id,
    reportNumber: r.evaluationNumber,
    departmentId: r.departmentId,
    departmentName: r.departmentName,
    supervisorName: r.supervisorName || 'غير معيّن',
    employeeName: r.employeeName || '',
    overallScore: round2(Number(r.percentage ?? 0) / 10),
    overallPercentage: Number(r.percentage ?? 0),
    ratingLabel: r.ratingLabel ?? null,
    approvalMethod: null,
    approvedByName: r.evaluatedByName || null,
    approvedAt: r.createdAt || null,
    evaluationDate: r.workDate,
  }));

  const distinctDates = Array.from(new Set(validEvalRows.map((r: any) => String(r.workDate))))
    .sort((a, b) => a.localeCompare(b))
    .slice(-14);

  const trendSeries = distinctDates
    .map((date) => {
      const daySummary = aggregateFacilityPerformanceFromEmployees({
        departments: [],
        evaluations: evalInputs.filter((e) => e.workDate === date),
        attendanceRecords: attInputs.filter((a) => a.workDate === date),
        thresholds: employeeThresholds,
      });
      if (daySummary.facilityAveragePercentage === null) return null;
      return {
        date,
        averageScore: round2(daySummary.facilityAveragePercentage / 10),
        averagePercentage: daySummary.facilityAveragePercentage,
        reportsCount: daySummary.evaluationsCount,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  return {
    kpis: {
      totalActiveDepartments: departments.length,
      submittedReportsCount: facilitySummary.evaluationsCount,
      approvedReportsCount: facilitySummary.evaluationsCount,
      autoApprovedReportsCount: 0,
      underReviewReportsCount: 0,
      rejectedReportsCount: 0,
      facilityAverageScore,
      facilityAveragePercentage,
      dailyReportsCount,
      weeklyReportsCount,
      monthlyReportsCount,
      overdueActionsCount: overdueActions.length,
      openActionsCount: actions.filter((a: any) => a?.status !== 'completed').length,
      evaluatedEmployeesCount: facilitySummary.evaluatedEmployeesCount,
      evaluatedDepartmentsCount: facilitySummary.evaluatedDepartmentsCount,
      attendance: facilitySummary.attendance,
    },
    topDepartments,
    needsImprovementDepartments,
    recentApprovedReports,
    departmentRows,
    trendSeries,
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
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const includeInactive = new URLSearchParams(queryPart).get('includeInactive') === 'true' && actor?.role === 'admin';
    const criteriaMap = getCriteriaMap(store);
    const list = getDepartmentsList(store)
      .filter((d) => {
        if (!includeInactive && (d.isActive ?? d.active ?? true) === false) return false;
        if (assigned !== null && !assigned.includes(Number(d.id))) return false;
        return true;
      })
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
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    if (assigned !== null && !assigned.includes(deptId)) {
      throwForbidden('غير مصرح لك بالوصول إلى معايير هذا القسم');
    }
    const list = getDeptCriteria(store, deptId);
    const map = getCriteriaMap(store);
    return { criteria: list, items: list, isCustomized: Array.isArray(map[String(deptId)]) };
  }

  if (cleanPath === '/api/supervisors') {
    const actor = resolveSessionUser(store);
    const list = getSupervisorsList(store);
    if (actor?.role === 'supervisor') {
      const sup = resolveStaticSupervisorForActor(store, actor);
      const filtered = sup ? list.filter((s) => Number(s.id) === Number(sup.id)) : [];
      return { supervisors: filtered, items: filtered };
    }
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
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const reqDept = q.get('departmentId');
    if (assigned !== null && reqDept && !assigned.includes(Number(reqDept))) {
      throwForbidden('غير مصرح لك بالاطلاع على سجل اعتماد قسم غير مسند إليك');
    }
    const logs = (Array.isArray(store['/api/approval-logs']) ? store['/api/approval-logs'] : []).filter(
      (l: any) => assigned === null || assigned.includes(Number(l?.departmentId))
    );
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
      employees: getEmployeesList(store),
      employee_transfers: getEmployeeTransfersList(store),
      employee_attendance: getEmployeeAttendanceList(store),
      employee_evaluations: getEmployeeEvaluationsList(store),
      employee_evaluation_revisions: getEmployeeRevisionsList(store),
      employee_incentives: getEmployeeIncentivesList(store),
      auditLogs: Array.isArray(store['/api/admin/audit-logs']) ? store['/api/admin/audit-logs'] : [],
    };
  }

  if (cleanPath === '/api/reports/check-duplicate') {
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const deptId = Number(q.get('departmentId') || 0);
    if (assigned !== null && deptId > 0 && !assigned.includes(deptId)) {
      throwForbidden('غير مصرح لك بالوصول إلى تقارير قسم غير مسند إليك');
    }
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
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const found = reports.find((r: any) => Number(r?.id) === repId) || null;
    if (found && assigned !== null && !assigned.includes(Number(found.departmentId))) {
      throwForbidden('ليس لديك صلاحية لعرض هذا التقرير');
    }
    return { report: found };
  }

  if (cleanPath === '/api/reports') {
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const reqDept = q.get('departmentId');
    if (assigned !== null && reqDept && !assigned.includes(Number(reqDept))) {
      throwForbidden('غير مصرح لك بالاطلاع على تقارير قسم غير مسند إليك');
    }
    const reports = (Array.isArray(store['/api/reports']) ? store['/api/reports'] : []).filter(
      (r: any) => assigned === null || assigned.includes(Number(r?.departmentId))
    );
    return { reports, items: reports, evaluations: reports };
  }

  if (cleanPath === '/api/corrective-actions') {
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const reqDept = q.get('departmentId');
    if (assigned !== null && reqDept && !assigned.includes(Number(reqDept))) {
      throwForbidden('غير مصرح لك بالاطلاع على إجراءات تصحيحية لقسم غير مسند إليك');
    }
    const todayStr = toLocalDateStr(new Date());
    const empEvalById = new Map(
      getEmployeeEvaluationsList(store).map((ev: any) => [Number(ev.id), ev])
    );
    const actions = (Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : [])
      .filter((a: any) => assigned === null || assigned.includes(Number(a?.departmentId)))
      .map((a: any) => {
        const linkedEv = a.employeeEvaluationId ? empEvalById.get(Number(a.employeeEvaluationId)) : null;
        return {
          ...a,
          employeeEvaluationId: a.employeeEvaluationId ?? null,
          employeeEvaluationNumber: a.employeeEvaluationNumber ?? linkedEv?.evaluationNumber ?? null,
          isOverdue: a.status !== 'completed' && Boolean(a.targetDate) && String(a.targetDate) < todayStr,
        };
      });
    return { actions, items: actions };
  }

  if (cleanPath === '/api/analytics/summary') {
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const rawDate = q.get('date') || toLocalDateStr(new Date());
    const rawDeptId = q.get('departmentId') ? Number(q.get('departmentId')) : null;
    const filterDeptId = rawDeptId && Number.isFinite(rawDeptId) && rawDeptId > 0 ? rawDeptId : null;
    if (assigned !== null && filterDeptId !== null && !assigned.includes(filterDeptId)) {
      throwForbidden('غير مصرح لك بالاطلاع على تحليلات قسم غير مسند إليك');
    }

    const periods = getComparisonPeriods(rawDate);
    const targetDate = periods.targetDate;
    const { currentStart: wStart, previousStart: wPrevStart, previousEnd: wPrevEnd } = periods.weekly;
    const { currentStart: mStart, previousStart: mPrevStart, previousEnd: mPrevEnd } = periods.monthly;
    const minLookback = mPrevStart < wPrevStart ? mPrevStart : wPrevStart;

    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const employeeThresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

    const scopeFilter = (rec: any) => {
      const deptId = Number(rec?.departmentId);
      if (assigned !== null && !assigned.includes(deptId)) return false;
      if (filterDeptId !== null && deptId !== filterDeptId) return false;
      const d = String(rec?.workDate || '');
      return d >= minLookback && d <= targetDate;
    };

    const allEvalRows = getEmployeeEvaluationsList(store).filter(scopeFilter);
    const allAttRows = getEmployeeAttendanceList(store).filter(scopeFilter);

    const nonPresentSet = new Set(
      allAttRows
        .filter((a: any) => a?.attendanceStatus && isNonPresentAttendanceStatus(a.attendanceStatus))
        .map((a: any) => `${Number(a.employeeId)}:${String(a.workDate)}`)
    );
    const seenEvalKeys = new Set<string>();
    const validEvalRows = allEvalRows.filter((r: any) => {
      const key = `${Number(r.employeeId)}:${String(r.workDate)}`;
      if (nonPresentSet.has(key) || seenEvalKeys.has(key)) return false;
      seenEvalKeys.add(key);
      return true;
    });

    const scopedDeptsRaw = getDepartmentsList(store).filter((d: any) => {
      if ((d.isActive ?? d.active ?? true) === false) return false;
      if (assigned !== null && !assigned.includes(Number(d.id))) return false;
      if (filterDeptId !== null && Number(d.id) !== filterDeptId) return false;
      return true;
    });
    const scopedDeptMap = new Map<number, any>(scopedDeptsRaw.map((d: any) => [Number(d.id), d]));
    for (const ev of validEvalRows) {
      const depId = Number(ev.departmentId);
      if (!scopedDeptMap.has(depId)) {
        scopedDeptMap.set(depId, {
          id: depId,
          name: ev.departmentName || `قسم #${depId}`,
          supervisorId: ev.supervisorId ?? null,
          supervisorName: ev.supervisorName || 'غير معيّن',
        });
      }
    }
    const activeScopedDepts = Array.from(scopedDeptMap.values());
    const activeDeptDefs = activeScopedDepts.map((d: any) => ({
      departmentId: Number(d.id),
      departmentName: d.name,
    }));

    const toEvalInputs = (rows: any[]) =>
      rows.map((r: any) => ({
        employeeId: Number(r.employeeId),
        departmentId: Number(r.departmentId),
        departmentName: r.departmentName || '',
        workDate: String(r.workDate),
        percentage: Number(r.percentage ?? 0),
        totalPoints: Number(r.totalPoints ?? 0),
        maxPoints: Number(r.maxPoints ?? 6),
      }));
    const toAttInputs = (rows: any[]) =>
      rows.map((a: any) => ({
        employeeId: Number(a.employeeId),
        departmentId: Number(a.departmentId),
        departmentName: a.departmentName || '',
        workDate: String(a.workDate),
        attendanceStatus: a.attendanceStatus,
      }));

    const dailyEvalRows = validEvalRows.filter((r: any) => r.workDate === targetDate);
    const dailyAttRows = allAttRows.filter((a: any) => a.workDate === targetDate);
    const dailyEvalInputs = toEvalInputs(dailyEvalRows);
    const dailyAttInputs = toAttInputs(dailyAttRows);

    const dailyFacilitySummary = aggregateFacilityPerformanceFromEmployees({
      departments: activeDeptDefs,
      evaluations: dailyEvalInputs,
      attendanceRecords: dailyAttInputs,
      thresholds: employeeThresholds,
    });

    const dailyReports = activeScopedDepts
      .map((dept: any) => {
        const deptSummary = aggregateDepartmentPerformanceFromEmployees({
          departmentId: Number(dept.id),
          departmentName: dept.name,
          evaluations: dailyEvalInputs,
          attendanceRecords: dailyAttInputs,
          thresholds: employeeThresholds,
        });
        if (deptSummary.evaluationsCount === 0) return null;
        const deptDayEvals = dailyEvalRows.filter((r: any) => Number(r.departmentId) === Number(dept.id));
        const avgScore =
          deptSummary.averagePercentage !== null ? round2(deptSummary.averagePercentage / 10) : null;
        return {
          id: deptDayEvals[0].id,
          reportNumber: `EMP-DEPT-${dept.id}-${targetDate}`,
          evaluationDate: targetDate,
          evaluationTime: deptDayEvals[0].createdAt?.slice(11, 16) || '—',
          shift: 'single',
          departmentId: Number(dept.id),
          departmentName: dept.name,
          supervisorId: dept.supervisorId ?? null,
          supervisorName: dept.supervisorName || deptDayEvals[0].supervisorName || 'غير معيّن',
          createdByUserId: deptDayEvals[0].evaluatedByUserId,
          createdByName: deptDayEvals[0].evaluatedByName,
          updatedByUserId: deptDayEvals[0].evaluatedByUserId,
          updatedByName: deptDayEvals[0].evaluatedByName,
          criteriaAverage: avgScore,
          disciplineScore: null,
          overallScore: avgScore,
          overallPercentage: deptSummary.averagePercentage,
          averagePoints: deptSummary.averagePoints,
          evaluatedEmployeesCount: deptSummary.evaluatedEmployeesCount,
          evaluationsCount: deptSummary.evaluationsCount,
          ratingLabel: deptSummary.ratingLabel,
          ratingColor: deptSummary.ratingColor,
          notes: deptDayEvals
            .map((r: any) => (r.generalNotes ? `${r.employeeName}: ${r.generalNotes}` : ''))
            .filter(Boolean)
            .join(' | '),
          improvementSuggestions: deptDayEvals
            .map((r: any) =>
              r.improvementSuggestion ? `${r.employeeName}: ${r.improvementSuggestion}` : ''
            )
            .filter(Boolean)
            .join(' | '),
          status: 'approved',
          attendance: deptSummary.attendance,
          createdAt: deptDayEvals[0].createdAt,
          updatedAt: deptDayEvals[0].createdAt,
        };
      })
      .filter(Boolean);

    const curWeekEvalRows = validEvalRows.filter((r: any) => r.workDate >= wStart && r.workDate <= targetDate);
    const prevWeekEvalRows = validEvalRows.filter((r: any) => r.workDate >= wPrevStart && r.workDate <= wPrevEnd);
    const curWeekAttRows = allAttRows.filter((a: any) => a.workDate >= wStart && a.workDate <= targetDate);
    const prevWeekAttRows = allAttRows.filter((a: any) => a.workDate >= wPrevStart && a.workDate <= wPrevEnd);

    const curWeekEvalInputs = toEvalInputs(curWeekEvalRows);
    const prevWeekEvalInputs = toEvalInputs(prevWeekEvalRows);
    const curWeekAttInputs = toAttInputs(curWeekAttRows);
    const prevWeekAttInputs = toAttInputs(prevWeekAttRows);

    const weeklyDepartmentComparison = activeScopedDepts.map((dept: any) => {
      const deptId = Number(dept.id);
      const curAgg = aggregateDepartmentPerformanceFromEmployees({
        departmentId: deptId,
        departmentName: dept.name,
        evaluations: curWeekEvalInputs,
        attendanceRecords: curWeekAttInputs,
        thresholds: employeeThresholds,
      });
      const prevAgg = aggregateDepartmentPerformanceFromEmployees({
        departmentId: deptId,
        departmentName: dept.name,
        evaluations: prevWeekEvalInputs,
        attendanceRecords: prevWeekAttInputs,
        thresholds: employeeThresholds,
      });
      const cmp = computeEmployeePercentageComparison(
        curWeekEvalInputs.filter((e) => e.departmentId === deptId).map((e) => e.percentage),
        prevWeekEvalInputs.filter((e) => e.departmentId === deptId).map((e) => e.percentage)
      );
      const currentAverage = curAgg.averagePercentage !== null ? round2(curAgg.averagePercentage / 10) : null;
      const previousAverage = prevAgg.averagePercentage !== null ? round2(prevAgg.averagePercentage / 10) : null;
      const delta = cmp.deltaPercentage !== null ? round2(cmp.deltaPercentage / 10) : null;
      return {
        departmentId: deptId,
        departmentName: dept.name,
        currentAverage,
        previousAverage,
        currentAveragePercentage: curAgg.averagePercentage,
        previousAveragePercentage: prevAgg.averagePercentage,
        delta,
        deltaPercentage: cmp.deltaPercentage,
        trendStatus: cmp.trendStatus,
        trendLabel: cmp.trendLabel,
        evaluationsCount: curAgg.evaluationsCount,
        evaluatedEmployeesCount: curAgg.evaluatedEmployeesCount,
        previousEvaluationsCount: prevAgg.evaluationsCount,
        attendance: curAgg.attendance,
      };
    });

    const curMonthEvalRows = validEvalRows.filter((r: any) => r.workDate >= mStart && r.workDate <= targetDate);
    const prevMonthEvalRows = validEvalRows.filter((r: any) => r.workDate >= mPrevStart && r.workDate <= mPrevEnd);
    const curMonthAttRows = allAttRows.filter((a: any) => a.workDate >= mStart && a.workDate <= targetDate);
    const prevMonthAttRows = allAttRows.filter((a: any) => a.workDate >= mPrevStart && a.workDate <= mPrevEnd);

    const curMonthEvalInputs = toEvalInputs(curMonthEvalRows);
    const prevMonthEvalInputs = toEvalInputs(prevMonthEvalRows);
    const curMonthAttInputs = toAttInputs(curMonthAttRows);
    const prevMonthAttInputs = toAttInputs(prevMonthAttRows);

    const monthlyDepartmentSummary = activeScopedDepts.map((dept: any) => {
      const deptId = Number(dept.id);
      const curAgg = aggregateDepartmentPerformanceFromEmployees({
        departmentId: deptId,
        departmentName: dept.name,
        evaluations: curMonthEvalInputs,
        attendanceRecords: curMonthAttInputs,
        thresholds: employeeThresholds,
      });
      const prevAgg = aggregateDepartmentPerformanceFromEmployees({
        departmentId: deptId,
        departmentName: dept.name,
        evaluations: prevMonthEvalInputs,
        attendanceRecords: prevMonthAttInputs,
        thresholds: employeeThresholds,
      });
      const cmp = computeEmployeePercentageComparison(
        curMonthEvalInputs.filter((e) => e.departmentId === deptId).map((e) => e.percentage),
        prevMonthEvalInputs.filter((e) => e.departmentId === deptId).map((e) => e.percentage)
      );
      const currentAverage = curAgg.averagePercentage !== null ? round2(curAgg.averagePercentage / 10) : null;
      const previousAverage = prevAgg.averagePercentage !== null ? round2(prevAgg.averagePercentage / 10) : null;
      const delta = cmp.deltaPercentage !== null ? round2(cmp.deltaPercentage / 10) : null;
      return {
        departmentId: deptId,
        departmentName: dept.name,
        evaluationsCount: curAgg.evaluationsCount,
        evaluatedEmployeesCount: curAgg.evaluatedEmployeesCount,
        approvedCount: curAgg.evaluationsCount,
        previousEvaluationsCount: prevAgg.evaluationsCount,
        averageScore: currentAverage,
        averagePercentage: curAgg.averagePercentage,
        averagePoints: curAgg.averagePoints,
        disciplineAverage: null,
        currentAverage,
        previousAverage,
        delta,
        deltaPercentage: cmp.deltaPercentage,
        trendStatus: cmp.trendStatus,
        trendLabel: cmp.trendLabel,
        attendance: curAgg.attendance,
      };
    });

    const sup = actor?.role === 'supervisor' ? resolveStaticSupervisorForActor(store, actor) : null;
    const supsList =
      actor?.role === 'supervisor'
        ? sup
          ? getSupervisorsList(store).filter((s) => Number(s.id) === Number(sup.id))
          : []
        : getSupervisorsList(store);

    const allDeptsList = getDepartmentsList(store);
    const supervisorMetrics = supsList.map((s: any) => {
      const supDeptIds: number[] = Array.isArray(s.departmentIds)
        ? s.departmentIds.map(Number)
        : Array.isArray(s.assignedDepartmentIds)
        ? s.assignedDepartmentIds.map(Number)
        : [];
      const supDepts = allDeptsList.filter((d: any) => supDeptIds.includes(Number(d.id)));
      const supEvalRows = curMonthEvalRows.filter(
        (r: any) => Number(r.supervisorId) === Number(s.id) || Number(r.evaluatedByUserId) === Number(s.userId)
      );
      const supAttRows = curMonthAttRows.filter(
        (a: any) => Number(a.supervisorId) === Number(s.id) || Number(a.recordedByUserId) === Number(s.userId)
      );
      const supEvalInputs = toEvalInputs(supEvalRows);
      const supAttInputs = toAttInputs(supAttRows);
      const supSummary = aggregateFacilityPerformanceFromEmployees({
        departments: supDepts.map((d: any) => ({ departmentId: Number(d.id), departmentName: d.name })),
        evaluations: supEvalInputs,
        attendanceRecords: supAttInputs,
        thresholds: employeeThresholds,
      });
      const avgPct = supSummary.facilityAveragePercentage;
      const sortedSupEvals = [...supEvalRows].sort((a: any, b: any) =>
        String(b.workDate).localeCompare(String(a.workDate))
      );
      return {
        supervisorId: s.id,
        supervisorName: s.displayName,
        assignedDepartmentsCount: supDepts.length,
        assignedDepartmentNames: supDepts.map((d: any) => d.name),
        evaluationsSubmittedCount: supSummary.evaluationsCount,
        evaluatedEmployeesCount: supSummary.evaluatedEmployeesCount,
        activeMonitoringDaysCount: new Set(supEvalRows.map((r: any) => String(r.workDate))).size,
        approvedReportsCount: supSummary.evaluationsCount,
        departmentsAverageScore: avgPct !== null ? round2(avgPct / 10) : null,
        departmentsAveragePercentage: avgPct,
        attendance: summarizeEmployeeAttendance(supAttInputs),
        lastSubmissionDate: sortedSupEvals[0]?.workDate ?? null,
      };
    });

    return {
      targetDate,
      daily: {
        date: targetDate,
        reports: dailyReports,
        averageScore:
          dailyFacilitySummary.facilityAveragePercentage !== null
            ? round2(dailyFacilitySummary.facilityAveragePercentage / 10)
            : null,
        averagePercentage: dailyFacilitySummary.facilityAveragePercentage,
        attendance: dailyFacilitySummary.attendance,
      },
      weekly: {
        startDate: wStart,
        endDate: targetDate,
        previousStartDate: wPrevStart,
        previousEndDate: wPrevEnd,
        totalEvaluations: curWeekEvalInputs.length,
        previousTotalEvaluations: prevWeekEvalInputs.length,
        attendance: summarizeEmployeeAttendance(curWeekAttInputs),
        departments: weeklyDepartmentComparison,
        recurringIssues: curWeekEvalRows
          .filter((r: any) => r.generalNotes && String(r.generalNotes).trim())
          .slice(0, 15)
          .map((r: any) => ({
            reportNumber: r.evaluationNumber,
            departmentName: r.departmentName,
            employeeName: r.employeeName,
            date: r.workDate,
            note: r.generalNotes,
          })),
      },
      monthly: {
        startDate: mStart,
        endDate: targetDate,
        previousStartDate: mPrevStart,
        previousEndDate: mPrevEnd,
        totalEvaluations: curMonthEvalInputs.length,
        approvedTotalEvaluations: curMonthEvalInputs.length,
        previousTotalEvaluations: prevMonthEvalInputs.length,
        attendance: summarizeEmployeeAttendance(curMonthAttInputs),
        departments: monthlyDepartmentSummary,
        recommendations: curMonthEvalRows
          .filter((r: any) => r.improvementSuggestion && String(r.improvementSuggestion).trim())
          .slice(0, 20)
          .map((r: any) => ({
            reportNumber: r.evaluationNumber,
            departmentName: r.departmentName,
            employeeName: r.employeeName,
            date: r.workDate,
            suggestion: r.improvementSuggestion,
          })),
      },
      supervisors: supervisorMetrics,
    };
  }

  // Employee Directory & History
  if (cleanPath === '/api/employees') {
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const deptFilter = q.get('departmentId');
    const statusFilter = q.get('status');
    const search = (q.get('search') || '').trim().toLowerCase();

    if (assigned !== null && deptFilter && deptFilter !== 'all' && !assigned.includes(Number(deptFilter))) {
      throwForbidden('غير مصرح لك بالاطلاع على موظفي قسم غير مسند إليك');
    }

    const list = getEmployeesList(store)
      .map((emp) => mapStaticEmployee(store, emp))
      .filter((emp) => {
        if (!isStaticEmployeeAccessibleToActor(store, emp, actor)) return false;
        if (deptFilter && deptFilter !== 'all' && emp.departmentId !== Number(deptFilter)) return false;
        if (statusFilter && statusFilter !== 'all' && emp.status !== statusFilter) return false;
        if (search) {
          const hay = `${emp.fullName} ${emp.employeeCode} ${emp.departmentName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
    return { employees: list };
  }

  const empHistMatch = cleanPath.match(/^\/api\/employees\/(\d+)\/history$/);
  if (empHistMatch) {
    const actor = resolveSessionUser(store);
    const employeeId = Number(empHistMatch[1]);
    const emp = getEmployeesList(store).find((e) => Number(e.id) === employeeId);
    if (!emp) {
      const err: any = new Error('الموظف غير موجود');
      err.status = 404;
      throw err;
    }
    const mappedEmp = mapStaticEmployee(store, emp);
    if (!isStaticEmployeeAccessibleToActor(store, mappedEmp, actor)) {
      throwForbidden('غير مصرح لك بالاطلاع على سجل موظف خارج أقسامك أو إشرافك');
    }
    return {
      employee: mappedEmp,
      transfers: getEmployeeTransfersList(store).filter((t) => Number(t.employeeId) === employeeId),
      evaluations: getEmployeeEvaluationsList(store).filter((e) => Number(e.employeeId) === employeeId),
      attendance: getEmployeeAttendanceList(store).filter((a) => Number(a.employeeId) === employeeId),
    };
  }

  // Daily Employee Evaluation Board
  if (cleanPath === '/api/employee-evaluations/daily-board') {
    const actor = resolveSessionUser(store);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const workDate = q.get('date') || toLocalDateStr(new Date());
    const requestedDeptId = q.get('departmentId') ? Number(q.get('departmentId')) : null;

    const assigned = resolveStaticAssignedDeptIds(store, actor);
    if (assigned !== null && requestedDeptId && !assigned.includes(requestedDeptId)) {
      throwForbidden('غير مصرح لك بالوصول إلى قسم غير مسند إليك');
    }

    const allDepts = getDepartmentsList(store).filter((d) => (d.isActive ?? d.active ?? true) !== false);
    const visibleDepts =
      assigned === null
        ? allDepts
        : allDepts.filter((d) => assigned.includes(Number(d.id)));

    const selectedDept =
      (requestedDeptId ? visibleDepts.find((d) => Number(d.id) === requestedDeptId) : null) ||
      visibleDepts[0] ||
      null;

    if (!selectedDept) {
      return {
        workDate,
        supervisorName: actor?.fullName || 'المشرف',
        criteria: EMPLOYEE_EVALUATION_CRITERIA,
        departments: [],
        selectedDepartmentId: null,
        departmentContext: null,
        rows: [],
        summary: {
          totalEmployees: 0,
          presentCount: 0,
          absentOrLeaveCount: 0,
          permissionCount: 0,
          evaluatedCount: 0,
          pendingCount: 0,
        },
      };
    }

    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const deptReport = reports.find(
      (r: any) =>
        r &&
        r.status !== 'draft' &&
        Number(r.departmentId) === Number(selectedDept.id) &&
        String(r.evaluationDate || '') === workDate
    );

    const allAtt = getEmployeeAttendanceList(store);
    const allEvals = getEmployeeEvaluationsList(store);
    const employees = getEmployeesList(store)
      .map((e) => mapStaticEmployee(store, e))
      .filter((e) => {
        if (!isStaticEmployeeAccessibleToActor(store, e, actor)) return false;
        if (e.departmentId === Number(selectedDept.id) && e.status === 'active') return true;
        const hasAtt = allAtt.some(
          (a) => Number(a.employeeId) === e.id && Number(a.departmentId) === Number(selectedDept.id) && a.workDate === workDate
        );
        const hasEv = allEvals.some(
          (ev) => Number(ev.employeeId) === e.id && Number(ev.departmentId) === Number(selectedDept.id) && ev.workDate === workDate
        );
        return hasAtt || hasEv;
      });

    const rows = employees.map((emp) => {
      const ev = allEvals.find((item) => Number(item.employeeId) === emp.id && item.workDate === workDate) || null;
      return {
        employee: emp,
        attendance: allAtt.find((a) => Number(a.employeeId) === emp.id && a.workDate === workDate) || null,
        evaluation: ev
          ? {
              ...ev,
              evaluationStatus: ev.evaluationStatus ?? 'evaluated',
              isApproved: ev.isApproved ?? false,
              approvalWorkflow: ev.approvalWorkflow ?? 'none',
            }
          : null,
      };
    });

    return {
      workDate,
      supervisorName: actor?.fullName || 'المشرف',
      criteria: EMPLOYEE_EVALUATION_CRITERIA,
      departments: visibleDepts.map((d) => ({
        id: Number(d.id),
        name: d.name,
        code: d.code || `DEPT-${d.id}`,
        supervisorId: d.supervisorId ?? null,
        supervisorName: d.supervisorName || 'غير معيّن',
      })),
      selectedDepartmentId: Number(selectedDept.id),
      departmentContext: {
        departmentId: Number(selectedDept.id),
        departmentName: selectedDept.name,
        supervisorName: selectedDept.supervisorName || 'غير معيّن',
        hasDepartmentReport: Boolean(deptReport),
        departmentReportNumber: deptReport?.reportNumber || null,
        departmentReportStatus: deptReport?.status || null,
      },
      rows,
      summary: {
        totalEmployees: rows.length,
        presentCount: rows.filter((r) => r.attendance?.attendanceStatus === 'present').length,
        absentOrLeaveCount: rows.filter((r) => r.attendance && r.attendance.attendanceStatus !== 'present').length,
        permissionCount: rows.filter((r) => r.attendance?.attendanceStatus === 'permission').length,
        evaluatedCount: rows.filter((r) => r.evaluation !== null).length,
        pendingCount: rows.filter((r) => r.attendance === null).length,
      },
    };
  }

  const empEvalRevMatch = cleanPath.match(/^\/api\/employee-evaluations\/(\d+)\/revisions$/);
  if (empEvalRevMatch) {
    const actor = resolveSessionUser(store);
    const evalId = Number(empEvalRevMatch[1]);
    const ev = getEmployeeEvaluationsList(store).find((e) => Number(e.id) === evalId);
    if (ev && actor?.role === 'supervisor') {
      const empRaw = getEmployeesList(store).find((e) => Number(e.id) === Number(ev.employeeId));
      const mappedEmp = empRaw ? mapStaticEmployee(store, empRaw) : { departmentId: ev.departmentId, supervisorId: ev.supervisorId };
      if (!isStaticEmployeeAccessibleToActor(store, mappedEmp, actor)) {
        throwForbidden('غير مصرح لك بعرض سجل تعديلات موظف خارج أقسامك أو إشرافك');
      }
    }
    return {
      revisions: getEmployeeRevisionsList(store).filter((r) => Number(r.evaluationId) === evalId),
    };
  }

  if (cleanPath === '/api/employee-reports') {
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const periods = getComparisonPeriods(q.get('date') || toLocalDateStr(new Date()));
    const targetDate = periods.targetDate;
    const deptFilter = q.get('departmentId');
    const empFilter = q.get('employeeId');
    if (assigned !== null && deptFilter && deptFilter !== 'all' && !assigned.includes(Number(deptFilter))) {
      throwForbidden('غير مصرح لك بالاطلاع على تقارير موظفي قسم غير مسند إليك');
    }
    if (actor?.role === 'supervisor' && empFilter && empFilter !== 'all') {
      const empRaw = getEmployeesList(store).find((e) => Number(e.id) === Number(empFilter));
      if (empRaw && !isStaticEmployeeAccessibleToActor(store, mapStaticEmployee(store, empRaw), actor)) {
        throwForbidden('غير مصرح لك بالاطلاع على تقارير موظف غير تابع لك');
      }
    }
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const thresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

    const employees = getEmployeesList(store)
      .map((e) => mapStaticEmployee(store, e))
      .filter((e) => {
        if (!isStaticEmployeeAccessibleToActor(store, e, actor)) return false;
        if (deptFilter && deptFilter !== 'all' && e.departmentId !== Number(deptFilter)) return false;
        if (empFilter && empFilter !== 'all' && e.id !== Number(empFilter)) return false;
        return true;
      });

    const attList = getEmployeeAttendanceList(store);
    const evalList = getEmployeeEvaluationsList(store);

    const dailyRows = employees
      .map((emp) => {
        const att = attList.find((a) => Number(a.employeeId) === emp.id && a.workDate === targetDate) || null;
        const ev = evalList.find((e) => Number(e.employeeId) === emp.id && e.workDate === targetDate) || null;
        if (!att && !ev && emp.status !== 'active') return null;
        return {
          employee: emp,
          attendance: att,
          evaluation: ev
            ? {
                ...ev,
                evaluationStatus: ev.evaluationStatus ?? 'evaluated',
                isApproved: ev.isApproved ?? false,
                approvalWorkflow: ev.approvalWorkflow ?? 'none',
              }
            : null,
        };
      })
      .filter(Boolean);

    const dailyEvaluated = dailyRows.filter((r: any) => r.evaluation !== null);
    const dailyAveragePercentage =
      dailyEvaluated.length > 0
        ? round2(
            dailyEvaluated.reduce((s: number, r: any) => s + Number(r.evaluation.percentage), 0) /
              dailyEvaluated.length
          )
        : null;

    const { currentStart: wCurStart, previousStart: wPrevStart, previousEnd: wPrevEnd } = periods.weekly;
    const weeklyRows = employees
      .map((emp) => {
        const curAtt = attList.filter((a) => Number(a.employeeId) === emp.id && a.workDate >= wCurStart && a.workDate <= targetDate);
        const curEvals = evalList.filter((e) => Number(e.employeeId) === emp.id && e.workDate >= wCurStart && e.workDate <= targetDate);
        const prevEvals = evalList.filter((e) => Number(e.employeeId) === emp.id && e.workDate >= wPrevStart && e.workDate <= wPrevEnd);
        if (curAtt.length === 0 && curEvals.length === 0 && prevEvals.length === 0 && emp.status !== 'active') return null;
        const presentDays = curAtt.filter((a) => a.attendanceStatus === 'present').length;
        const leaveDays = curAtt.filter((a) => a.attendanceStatus === 'on_leave').length;
        const permissionDays = curAtt.filter((a) => a.attendanceStatus === 'permission').length;
        const absentDays = curAtt.filter((a) => ['absent', 'excused_absence', 'unexcused_absence'].includes(a.attendanceStatus)).length;
        const attendanceRegularityPct = curAtt.length > 0 ? round2((presentDays / curAtt.length) * 100) : null;
        const cmp = computeEmployeePercentageComparison(
          curEvals.map((e) => Number(e.percentage)),
          prevEvals.map((e) => Number(e.percentage))
        );
        const avgPoints = curEvals.length > 0 ? round2(curEvals.reduce((s, e) => s + Number(e.totalPoints), 0) / curEvals.length) : null;
        const rating = cmp.currentAverage !== null ? classifyEmployeePercentage(cmp.currentAverage, thresholds) : null;
        const excludedDays = absentDays + leaveDays;
        const excludedParts: string[] = [];
        if (excludedDays > 0) excludedParts.push(`${excludedDays} غياب/إجازة`);
        if (permissionDays > 0) excludedParts.push(`${permissionDays} استئذان`);
        return {
          employee: emp,
          evaluatedDaysCount: curEvals.length,
          previousEvaluatedDaysCount: prevEvals.length,
          presentDaysCount: presentDays,
          absentDaysCount: absentDays,
          leaveDaysCount: leaveDays,
          permissionDaysCount: permissionDays,
          attendanceRegularityPct,
          totalCorrect: curEvals.reduce((s, e) => s + Number(e.correctCount), 0),
          totalIncorrect: curEvals.reduce((s, e) => s + Number(e.incorrectCount), 0),
          averagePoints: avgPoints,
          averagePercentage: cmp.currentAverage,
          previousAveragePercentage: cmp.previousAverage,
          deltaPercentage: cmp.deltaPercentage,
          trendStatus: cmp.trendStatus,
          trendLabel: cmp.trendLabel,
          ratingLabel: rating?.label || null,
          ratingColor: rating?.color || null,
          fairnessContext:
            curEvals.length > 0
              ? `احتُسب المتوسط على ${curEvals.length} يوم تقييم فعلي${excludedParts.length > 0 ? ` (استُبعد ${excludedParts.join(' و ')})` : ''}`
              : 'لا توجد تقييمات في هذا الأسبوع',
        };
      })
      .filter(Boolean);

    const { currentStart: mCurStart, previousStart: mPrevStart, previousEnd: mPrevEnd } = periods.monthly;
    const monthlyRows = employees
      .map((emp) => {
        const curAtt = attList.filter((a) => Number(a.employeeId) === emp.id && a.workDate >= mCurStart && a.workDate <= targetDate);
        const curEvals = evalList.filter((e) => Number(e.employeeId) === emp.id && e.workDate >= mCurStart && e.workDate <= targetDate);
        const prevEvals = evalList.filter((e) => Number(e.employeeId) === emp.id && e.workDate >= mPrevStart && e.workDate <= mPrevEnd);
        if (curAtt.length === 0 && curEvals.length === 0 && prevEvals.length === 0 && emp.status !== 'active') return null;
        const presentDays = curAtt.filter((a) => a.attendanceStatus === 'present').length;
        const leaveDays = curAtt.filter((a) => a.attendanceStatus === 'on_leave').length;
        const permissionDays = curAtt.filter((a) => a.attendanceStatus === 'permission').length;
        const absentDays = curAtt.filter((a) => ['absent', 'excused_absence', 'unexcused_absence'].includes(a.attendanceStatus)).length;
        const attendanceRegularityPct = curAtt.length > 0 ? round2((presentDays / curAtt.length) * 100) : null;
        const cmp = computeEmployeePercentageComparison(
          curEvals.map((e) => Number(e.percentage)),
          prevEvals.map((e) => Number(e.percentage))
        );
        const avgPoints = curEvals.length > 0 ? round2(curEvals.reduce((s, e) => s + Number(e.totalPoints), 0) / curEvals.length) : null;
        const rating = cmp.currentAverage !== null ? classifyEmployeePercentage(cmp.currentAverage, thresholds) : null;
        const critStats = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
          let total = 0;
          let passed = 0;
          for (const ev of curEvals) {
            const found = Array.isArray(ev.scores) ? ev.scores.find((s: any) => Number(s.criterionId) === c.id) : null;
            if (found) {
              total += 1;
              if (found.passed) passed += 1;
            }
          }
          return {
            criterionId: c.id,
            title: c.title,
            total,
            passed,
            passRate: total > 0 ? round2((passed / total) * 100) : null,
          };
        }).filter((cs) => cs.total > 0);
        return {
          employee: emp,
          evaluatedDaysCount: curEvals.length,
          previousEvaluatedDaysCount: prevEvals.length,
          presentDaysCount: presentDays,
          absentDaysCount: absentDays,
          leaveDaysCount: leaveDays,
          permissionDaysCount: permissionDays,
          attendanceRegularityPct,
          averagePoints: avgPoints,
          averagePercentage: cmp.currentAverage,
          previousAveragePercentage: cmp.previousAverage,
          deltaPercentage: cmp.deltaPercentage,
          trendStatus: cmp.trendStatus,
          trendLabel: cmp.trendLabel,
          ratingLabel: rating?.label || null,
          ratingColor: rating?.color || null,
          strengths: critStats.filter((cs) => (cs.passRate ?? 0) >= 85),
          improvementAreas: critStats.filter((cs) => (cs.passRate ?? 0) < 85),
          criteriaBreakdown: critStats,
        };
      })
      .filter(Boolean);

    const dailyPermissionCount = dailyRows.filter(
      (r: any) => r.attendance?.attendanceStatus === 'permission'
    ).length;
    const dailyAbsentOrLeaveCount = dailyRows.filter(
      (r: any) =>
        r.attendance &&
        ['absent', 'excused_absence', 'unexcused_absence', 'on_leave'].includes(r.attendance.attendanceStatus)
    ).length;

    return {
      targetDate,
      periods,
      summary: {
        totalEmployees: dailyRows.length,
        dailyEvaluatedCount: dailyEvaluated.length,
        dailyPresentCount: dailyRows.filter((r: any) => r.attendance?.attendanceStatus === 'present').length,
        dailyAbsentOrLeaveCount,
        dailyPermissionCount,
        dailyAveragePercentage,
      },
      dailyRows,
      weeklyRows,
      monthlyRows,
    };
  }

  if (cleanPath === '/api/employee-incentives') {
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const q = new URLSearchParams(queryPart);
    const monthKey = q.get('month') || toLocalDateStr(new Date()).slice(0, 7);
    const deptFilter = q.get('departmentId');
    const { startDate, endDate } = getStaticMonthRange(monthKey);
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const thresholds = settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS;
    const evals = getEmployeeEvaluationsList(store).filter((e) => e.workDate >= startDate && e.workDate <= endDate);
    const atts = getEmployeeAttendanceList(store).filter((a) => a.workDate >= startDate && a.workDate <= endDate);
    const incentives = getEmployeeIncentivesList(store).filter((i) => i.monthKey === monthKey);

    const records = getEmployeesList(store)
      .map((e) => mapStaticEmployee(store, e))
      .filter((e) => !deptFilter || deptFilter === 'all' || e.departmentId === Number(deptFilter))
      .map((emp) => {
        const empEvals = evals.filter((e) => Number(e.employeeId) === emp.id);
        const empAtts = atts.filter((a) => Number(a.employeeId) === emp.id);
        const inc = incentives.find((i) => Number(i.employeeId) === emp.id);
        if (emp.status !== 'active' && empEvals.length === 0 && !inc) return null;
        const avgPct = empEvals.length > 0 ? round2(empEvals.reduce((s, e) => s + Number(e.percentage), 0) / empEvals.length) : null;
        const avgPts = empEvals.length > 0 ? round2(empEvals.reduce((s, e) => s + Number(e.totalPoints), 0) / empEvals.length) : null;
        const rating = avgPct !== null ? classifyEmployeePercentage(avgPct, thresholds) : null;
        return {
          id: inc?.id ?? null,
          monthKey,
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          departmentId: emp.departmentId,
          departmentName: emp.departmentName,
          supervisorName: emp.supervisorName,
          fixedShift: emp.fixedShift,
          employeeStatus: emp.status,
          evaluatedDaysCount: empEvals.length,
          presentDaysCount: empAtts.filter((a) => a.attendanceStatus === 'present').length,
          absentDaysCount: empAtts.filter((a) => ['absent', 'excused_absence', 'unexcused_absence'].includes(a.attendanceStatus)).length,
          leaveDaysCount: empAtts.filter((a) => a.attendanceStatus === 'on_leave').length,
          permissionDaysCount: empAtts.filter((a) => a.attendanceStatus === 'permission').length,
          monthlyAveragePercentage: avgPct,
          monthlyAveragePoints: avgPts,
          ratingLabel: rating?.label || null,
          supervisorNotesSummary: empEvals
            .map((e) => e.generalNotes || e.improvementSuggestion)
            .filter(Boolean)
            .slice(0, 3)
            .join(' | '),
          workflowStatus: inc?.workflowStatus || 'pending_nomination',
          productionRecommendation: inc?.productionRecommendation || '',
          suggestedAmount: inc?.suggestedAmount ?? null,
          nominatedByName: inc?.nominatedByName || null,
          nominatedAt: inc?.nominatedAt || null,
          hrDecision: inc?.hrDecision || null,
          hrNotes: inc?.hrNotes || '',
          hrReviewedByName: inc?.hrReviewedByName || null,
          hrReviewedAt: inc?.hrReviewedAt || null,
          finalDecisionNotes: inc?.finalDecisionNotes || '',
          finalDecisionByName: inc?.finalDecisionByName || null,
          finalDecisionAt: inc?.finalDecisionAt || null,
          updatedAt: inc?.updatedAt || null,
        };
      })
      .filter(Boolean);

    return { monthKey, startDate, endDate, records };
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
    if (Array.isArray(parsedBody.employees)) store['/api/employees'] = parsedBody.employees;
    if (Array.isArray(parsedBody.employee_transfers)) store['/api/employee_transfers'] = parsedBody.employee_transfers;
    if (Array.isArray(parsedBody.employee_attendance)) store['/api/employee_attendance'] = parsedBody.employee_attendance;
    if (Array.isArray(parsedBody.employee_evaluations)) store['/api/employee_evaluations'] = parsedBody.employee_evaluations;
    if (Array.isArray(parsedBody.employee_evaluation_revisions)) store['/api/employee_evaluation_revisions'] = parsedBody.employee_evaluation_revisions;
    if (Array.isArray(parsedBody.employee_incentives)) store['/api/employee_incentives'] = parsedBody.employee_incentives;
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
    if (!actor || (actor.role !== 'admin' && actor.role !== 'production_manager')) {
      throwForbidden('ليس لديك صلاحية لتغيير حالة التقرير');
    }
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
    const actor = resolveSessionUser(store);
    const assigned = resolveStaticAssignedDeptIds(store, actor);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const target = reports.find((r: any) => Number(r?.id) === repId);
    if (actor?.role === 'supervisor' && target && (!assigned || !assigned.includes(Number(target.departmentId)))) {
      throwForbidden('غير مصرح لك بتعديل تقرير قسم غير مسند إليك');
    }
    if (target?.status === 'approved') {
      const err: any = new Error('لا يمكن إعادة اعتماد أو تعديل تقرير معتمد مسبقاً بهذه الطريقة');
      err.status = 409;
      throw err;
    }
    const deptId = Number(parsedBody.departmentId ?? target?.departmentId ?? 0);
    if (actor?.role === 'supervisor' && (!assigned || !assigned.includes(deptId))) {
      throwForbidden('غير مصرح لك بتقييم قسم غير مسند إليك');
    }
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
    const actorPost = resolveSessionUser(store);
    const assignedPost = resolveStaticAssignedDeptIds(store, actorPost);
    if (actorPost?.role === 'supervisor' && (!assignedPost || !assignedPost.includes(Number(parsedBody.departmentId)))) {
      throwForbidden('غير مصرح لك بتقييم قسم غير مسند إليك');
    }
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
    const empEvalId =
      parsedBody.employeeEvaluationId !== undefined &&
      parsedBody.employeeEvaluationId !== null &&
      Number(parsedBody.employeeEvaluationId) > 0
        ? Number(parsedBody.employeeEvaluationId)
        : null;
    const linkedEmpEval = empEvalId
      ? getEmployeeEvaluationsList(store).find((e: any) => Number(e.id) === empEvalId)
      : null;
    const newAction = {
      id: Date.now(),
      actionCode: `CA-${String(nextSeq).padStart(4, '0')}`,
      reportId: parsedBody.reportId ?? null,
      reportNumber: null,
      employeeEvaluationId: empEvalId,
      employeeEvaluationNumber: linkedEmpEval?.evaluationNumber ?? parsedBody.employeeEvaluationNumber ?? null,
      departmentId: Number(parsedBody.departmentId),
      departmentName: dept?.name || 'قسم غير محدد',
      problemDescription: parsedBody.problemDescription || '',
      rootCause: parsedBody.rootCause || '',
      requiredAction: parsedBody.requiredAction || '',
      responsiblePerson: parsedBody.responsiblePerson || '',
      recordedDate: parsedBody.recordedDate || todayStr,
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
    return { ok: true, action: newAction, ...newAction } as unknown as T;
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

  // Employees CRUD, Transfer & Status
  if (cleanPath === '/api/employees' && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const actorEmpCreate = resolveSessionUser(store);
    if (actorEmpCreate?.role !== 'admin') {
      throwForbidden('ليس لديك صلاحية لإضافة موظفين');
    }
    const employees = getEmployeesList(store);
    const code = String(parsedBody.employeeCode || '').trim();
    const fullName = String(parsedBody.fullName || '').trim();
    const deptId = Number(parsedBody.departmentId);
    const startDate = String(parsedBody.startDate || '').trim();
    if (!code || !fullName || !deptId || !startDate) {
      const err: any = new Error('يرجى إدخال الرقم الوظيفي واسم الموظف والقسم وتاريخ بداية العمل');
      err.status = 400;
      throw err;
    }
    if (employees.some((e) => String(e.employeeCode || '').trim().toLowerCase() === code.toLowerCase())) {
      const err: any = new Error('الرقم الوظيفي مسجل مسبقًا لموظف آخر');
      err.status = 409;
      throw err;
    }
    const nextId = employees.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
    const nowIso = new Date().toISOString();
    const newEmp = mapStaticEmployee(store, {
      id: nextId,
      employeeCode: code,
      fullName,
      departmentId: deptId,
      supervisorId: parsedBody.supervisorId ? Number(parsedBody.supervisorId) : null,
      fixedShift: String(parsedBody.fixedShift || 'الوردية الصباحية').trim(),
      status: parsedBody.status || 'active',
      startDate,
      notes: String(parsedBody.notes || '').trim(),
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    store['/api/employees'] = [...employees, newEmp];
    appendAuditLog(store, 'CREATE_EMPLOYEE', 'employee', nextId, `إضافة الموظف ${fullName} (${code})`);
    writeLocalStore(store);
    return { employee: newEmp } as unknown as T;
  }

  const updateEmpMatch = cleanPath.match(/^\/api\/employees\/(\d+)$/);
  if (updateEmpMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const employeeId = Number(updateEmpMatch[1]);
    const actor = resolveSessionUser(store);
    if (actor?.role !== 'admin') {
      throwForbidden('ليس لديك صلاحية لتعديل بيانات الموظفين');
    }
    const employees = getEmployeesList(store);
    const existing = employees.find((e) => Number(e.id) === employeeId);
    if (!existing) {
      const err: any = new Error('الموظف غير موجود');
      err.status = 404;
      throw err;
    }
    const nextDeptId = parsedBody.departmentId ? Number(parsedBody.departmentId) : existing.departmentId;
    const nowIso = new Date().toISOString();
    if (Number(existing.departmentId) !== Number(nextDeptId)) {
      const transfers = getEmployeeTransfersList(store);
      const nextTrId = transfers.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;
      const fromDept = getDepartmentsList(store).find((d) => Number(d.id) === Number(existing.departmentId));
      const toDept = getDepartmentsList(store).find((d) => Number(d.id) === Number(nextDeptId));
      store['/api/employee_transfers'] = [
        {
          id: nextTrId,
          employeeId,
          fromDepartmentId: existing.departmentId,
          fromDepartmentName: fromDept?.name || existing.departmentName || '',
          toDepartmentId: nextDeptId,
          toDepartmentName: toDept?.name || '',
          fromSupervisorName: existing.supervisorName || 'غير معيّن',
          toSupervisorName: toDept?.supervisorName || 'غير معيّن',
          transferDate: toLocalDateStr(new Date()),
          reason: 'تحديث قسم الموظف من شاشة بيانات الموظفين',
          transferredByName: actor?.fullName || 'مدير النظام',
          createdAt: nowIso,
        },
        ...transfers,
      ];
    }
    let updatedEmp: any = null;
    store['/api/employees'] = employees.map((e) => {
      if (Number(e.id) !== employeeId) return e;
      updatedEmp = mapStaticEmployee(store, {
        ...e,
        employeeCode: parsedBody.employeeCode?.trim() || e.employeeCode,
        fullName: parsedBody.fullName?.trim() || e.fullName,
        departmentId: nextDeptId,
        supervisorId: parsedBody.supervisorId !== undefined ? parsedBody.supervisorId : e.supervisorId,
        fixedShift: parsedBody.fixedShift?.trim() || e.fixedShift,
        status: parsedBody.status || e.status,
        startDate: parsedBody.startDate || e.startDate,
        notes: parsedBody.notes !== undefined ? String(parsedBody.notes).trim() : e.notes,
        updatedAt: nowIso,
      });
      return updatedEmp;
    });
    appendAuditLog(store, 'UPDATE_EMPLOYEE', 'employee', employeeId, `تعديل بيانات الموظف ${updatedEmp.fullName}`);
    writeLocalStore(store);
    return { employee: updatedEmp } as unknown as T;
  }

  const transferEmpMatch = cleanPath.match(/^\/api\/employees\/(\d+)\/transfer$/);
  if (transferEmpMatch && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const employeeId = Number(transferEmpMatch[1]);
    const actor = resolveSessionUser(store);
    if (actor?.role !== 'admin') {
      throwForbidden('ليس لديك صلاحية لنقل الموظفين');
    }
    const employees = getEmployeesList(store);
    const existing = employees.find((e) => Number(e.id) === employeeId);
    if (!existing) {
      const err: any = new Error('الموظف غير موجود');
      err.status = 404;
      throw err;
    }
    const toDeptId = Number(parsedBody.toDepartmentId);
    const toDept = getDepartmentsList(store).find((d) => Number(d.id) === toDeptId);
    const nowIso = new Date().toISOString();
    const transfers = getEmployeeTransfersList(store);
    const nextTrId = transfers.reduce((m, t) => Math.max(m, Number(t.id) || 0), 0) + 1;
    store['/api/employee_transfers'] = [
      {
        id: nextTrId,
        employeeId,
        fromDepartmentId: existing.departmentId,
        fromDepartmentName: existing.departmentName || '',
        toDepartmentId: toDeptId,
        toDepartmentName: toDept?.name || '',
        fromSupervisorName: existing.supervisorName || 'غير معيّن',
        toSupervisorName: toDept?.supervisorName || 'غير معيّن',
        transferDate: parsedBody.transferDate || toLocalDateStr(new Date()),
        reason: String(parsedBody.reason || 'نقل تشغيلي بين الأقسام').trim(),
        transferredByName: actor?.fullName || 'مدير النظام',
        createdAt: nowIso,
      },
      ...transfers,
    ];
    let updatedEmp: any = null;
    store['/api/employees'] = employees.map((e) => {
      if (Number(e.id) !== employeeId) return e;
      updatedEmp = mapStaticEmployee(store, {
        ...e,
        departmentId: toDeptId,
        supervisorId: parsedBody.toSupervisorId || toDept?.supervisorId || null,
        status: parsedBody.markStatusAsTransferred ? 'transferred' : 'active',
        updatedAt: nowIso,
      });
      return updatedEmp;
    });
    appendAuditLog(store, 'TRANSFER_EMPLOYEE', 'employee', employeeId, `نقل الموظف ${existing.fullName} إلى ${toDept?.name || toDeptId}`);
    writeLocalStore(store);
    return { employee: updatedEmp } as unknown as T;
  }

  const statusEmpMatch = cleanPath.match(/^\/api\/employees\/(\d+)\/status$/);
  if (statusEmpMatch && method === 'PATCH' && parsedBody && typeof parsedBody === 'object') {
    const actorStatus = resolveSessionUser(store);
    if (actorStatus?.role !== 'admin') {
      throwForbidden('ليس لديك صلاحية لتغيير حالة الموظف');
    }
    const employeeId = Number(statusEmpMatch[1]);
    const employees = getEmployeesList(store);
    store['/api/employees'] = employees.map((e) =>
      Number(e.id) === employeeId
        ? { ...e, status: parsedBody.status, updatedAt: new Date().toISOString() }
        : e
    );
    appendAuditLog(store, 'CHANGE_EMPLOYEE_STATUS', 'employee', employeeId, `تغيير حالة الموظف إلى ${parsedBody.status}`);
    writeLocalStore(store);
    return { ok: true, status: parsedBody.status } as unknown as T;
  }

  // Daily Employee Evaluations
  if (cleanPath === '/api/employee-evaluations' && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const actor = resolveSessionUser(store);
    const employeeId = Number(parsedBody.employeeId);
    const workDate = String(parsedBody.workDate || '').trim();
    const attendanceStatus = String(parsedBody.attendanceStatus || '');
    const empRaw = getEmployeesList(store).find((e) => Number(e.id) === employeeId);
    if (!empRaw) {
      const err: any = new Error('الموظف غير موجود');
      err.status = 404;
      throw err;
    }
    const emp = mapStaticEmployee(store, empRaw);
    if (!isStaticEmployeeAccessibleToActor(store, emp, actor)) {
      throwForbidden('غير مصرح لك بتقييم موظف غير تابع لك أو خارج أقسامك');
    }
    const attList = getEmployeeAttendanceList(store);
    const evalList = getEmployeeEvaluationsList(store);
    if (
      attList.some((a) => Number(a.employeeId) === employeeId && a.workDate === workDate) ||
      evalList.some((ev) => Number(ev.employeeId) === employeeId && ev.workDate === workDate)
    ) {
      const err: any = new Error('تم تسجيل حضور أو تقييم هذا الموظف مسبقًا في نفس تاريخ العمل؛ لا يسمح بالتكرار');
      err.status = 409;
      throw err;
    }
    const nowIso = new Date().toISOString();
    const nextAttId = attList.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0) + 1;
    const savedAtt = {
      id: nextAttId,
      employeeId,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      departmentId: emp.departmentId,
      departmentName: emp.departmentName,
      supervisorId: emp.supervisorId,
      supervisorName: emp.supervisorName,
      workDate,
      attendanceStatus,
      absenceReason: String(parsedBody.absenceReason || '').trim(),
      recordedByUserId: actor?.id ?? 1,
      recordedByName: actor?.fullName || 'المشرف',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (attendanceStatus !== 'present') {
      if (['excused_absence', 'on_leave', 'permission'].includes(attendanceStatus) && !String(parsedBody.absenceReason || '').trim()) {
        const err: any = new Error('يرجى توضيح سبب الغياب بعذر أو الإجازة أو الاستئذان');
        err.status = 400;
        throw err;
      }
      store['/api/employee_attendance'] = [...attList, savedAtt];
      writeLocalStore(store);
      return { mode: 'attendance_only', attendance: savedAtt, evaluation: null } as unknown as T;
    }

    const rawScores = Array.isArray(parsedBody.scores) ? parsedBody.scores : [];
    const orderedScores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
      const entry = rawScores.find((s: any) => Number(s.criterionId) === c.id);
      if (!entry || typeof entry.passed !== 'boolean') {
        const err: any = new Error(`يرجى تحديد التقييم الصريح (صح / خطأ) لمعيار: ${c.title}`);
        err.status = 400;
        throw err;
      }
      const passed = entry.passed;
      const reason = String(entry.reason || '').trim();
      if (!passed && !reason) {
        const err: any = new Error(`يرجى كتابة سبب اختيار «خطأ» في معيار: ${c.title}`);
        err.status = 400;
        throw err;
      }
      return { criterionId: c.id, criterionTitle: c.title, sortOrder: c.sortOrder, passed, reason };
    });

    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const metrics = calculateEmployeeEvaluationMetrics(
      orderedScores.map((s) => s.passed),
      settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
    );
    const nextEvalId = evalList.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
    const savedEval = {
      id: nextEvalId,
      evaluationNumber: `EMP-${new Date().getFullYear()}-${String(nextEvalId).padStart(4, '0')}`,
      employeeId,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      fixedShift: emp.fixedShift,
      departmentId: emp.departmentId,
      departmentName: emp.departmentName,
      supervisorId: emp.supervisorId,
      supervisorName: emp.supervisorName,
      workDate,
      attendanceId: nextAttId,
      attendanceStatus: 'present',
      evaluationStatus: 'evaluated',
      isApproved: false,
      approvalWorkflow: 'none',
      ...metrics,
      generalNotes: String(parsedBody.generalNotes || '').trim(),
      improvementSuggestion: String(parsedBody.improvementSuggestion || '').trim(),
      evaluatedByUserId: actor?.id ?? 1,
      evaluatedByName: actor?.fullName || 'المشرف',
      updatedByUserId: actor?.id ?? 1,
      updatedByName: actor?.fullName || 'المشرف',
      revisionCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      scores: orderedScores,
    };
    store['/api/employee_attendance'] = [...attList, savedAtt];
    store['/api/employee_evaluations'] = [...evalList, savedEval];
    writeLocalStore(store);
    return { mode: 'evaluated', attendance: savedAtt, evaluation: savedEval } as unknown as T;
  }

  // Attendance Correction (PUT /api/employee-attendance/:id)
  const updateAttMatch = cleanPath.match(/^\/api\/employee-attendance\/(\d+)$/);
  if (updateAttMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const attId = Number(updateAttMatch[1]);
    const actor = resolveSessionUser(store);
    const attList = getEmployeeAttendanceList(store);
    const existingAtt = attList.find((a) => Number(a.id) === attId);
    if (!existingAtt) {
      const err: any = new Error('سجل الحضور غير موجود');
      err.status = 404;
      throw err;
    }
    const empRaw = getEmployeesList(store).find((e) => Number(e.id) === Number(existingAtt.employeeId));
    if (!empRaw) {
      const err: any = new Error('الموظف المرتبط بسجل الحضور غير موجود');
      err.status = 404;
      throw err;
    }
    const mappedEmp = mapStaticEmployee(store, empRaw);
    if (actor?.role === 'supervisor') {
      if (!isStaticEmployeeAccessibleToActor(store, mappedEmp, actor) || mappedEmp.departmentId !== Number(existingAtt.departmentId)) {
        throwForbidden('غير مصرح لك بتعديل سجل حضور لموظف خارج أقسامك أو إشرافك');
      }
      if (String(existingAtt.workDate) !== toLocalDateStr(new Date())) {
        throwForbidden('لا يمكن للمشرف تعديل سجل حضور يوم سابق؛ يرجى رفع طلب التصحيح لمدير النظام أو مسؤول الإنتاج');
      }
    }
    const editReason = String(parsedBody.editReason || '').trim();
    if (!editReason) {
      const err: any = new Error('يرجى كتابة سبب تصحيح سجل الحضور لتوثيقه في سجل التدقيق');
      err.status = 400;
      throw err;
    }
    const nextStatus = String(parsedBody.attendanceStatus || '');
    const nowIso = new Date().toISOString();
    const evalList = getEmployeeEvaluationsList(store);

    if (nextStatus !== 'present') {
      if (['excused_absence', 'on_leave', 'permission'].includes(nextStatus) && !String(parsedBody.absenceReason || '').trim()) {
        const err: any = new Error('يرجى توضيح سبب الغياب بعذر أو الإجازة أو الاستئذان');
        err.status = 400;
        throw err;
      }
      let updatedAtt: any = null;
      store['/api/employee_attendance'] = attList.map((a) => {
        if (Number(a.id) !== attId) return a;
        updatedAtt = {
          ...a,
          attendanceStatus: nextStatus,
          absenceReason: String(parsedBody.absenceReason || '').trim(),
          updatedAt: nowIso,
        };
        return updatedAtt;
      });
      store['/api/employee_evaluations'] = evalList.filter(
        (ev) => !(Number(ev.attendanceId) === attId || (Number(ev.employeeId) === Number(existingAtt.employeeId) && ev.workDate === existingAtt.workDate))
      );
      appendAuditLog(store, 'UPDATE_EMPLOYEE_ATTENDANCE', 'employee_attendance', attId, `تصحيح حضور ${mappedEmp.fullName}: ${nextStatus} — ${editReason}`);
      writeLocalStore(store);
      return { mode: 'attendance_only', attendance: updatedAtt, evaluation: null } as unknown as T;
    }

    const linkedEval = evalList.find(
      (ev) => Number(ev.attendanceId) === attId || (Number(ev.employeeId) === Number(existingAtt.employeeId) && ev.workDate === existingAtt.workDate)
    );
    if (existingAtt.attendanceStatus === 'present' && linkedEval) {
      const err: any = new Error('حالة الحضور مسجلة بالفعل كحاضر؛ لتعديل درجات التقييم استخدم مسار تصحيح التقييم');
      err.status = 400;
      throw err;
    }
    if (linkedEval) {
      const err: any = new Error('يوجد تقييم مسجل بالفعل لهذا الموظف في نفس التاريخ');
      err.status = 409;
      throw err;
    }
    const rawScores = Array.isArray(parsedBody.scores) ? parsedBody.scores : [];
    const orderedScores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
      const entry = rawScores.find((s: any) => Number(s.criterionId) === c.id);
      if (!entry || typeof entry.passed !== 'boolean') {
        const err: any = new Error(`يرجى تحديد التقييم الصريح (صح / خطأ) لمعيار: ${c.title}`);
        err.status = 400;
        throw err;
      }
      const passed = entry.passed;
      const reason = String(entry.reason || '').trim();
      if (!passed && !reason) {
        const err: any = new Error(`يرجى كتابة سبب اختيار «خطأ» في معيار: ${c.title}`);
        err.status = 400;
        throw err;
      }
      return { criterionId: c.id, criterionTitle: c.title, sortOrder: c.sortOrder, passed, reason };
    });
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const metrics = calculateEmployeeEvaluationMetrics(
      orderedScores.map((s) => s.passed),
      settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
    );
    let updatedAtt: any = null;
    store['/api/employee_attendance'] = attList.map((a) => {
      if (Number(a.id) !== attId) return a;
      updatedAtt = { ...a, attendanceStatus: 'present', absenceReason: '', updatedAt: nowIso };
      return updatedAtt;
    });
    const nextEvalId = evalList.reduce((m, e) => Math.max(m, Number(e.id) || 0), 0) + 1;
    const savedEval = {
      id: nextEvalId,
      evaluationNumber: `EMP-${new Date().getFullYear()}-${String(nextEvalId).padStart(4, '0')}`,
      employeeId: mappedEmp.id,
      employeeCode: mappedEmp.employeeCode,
      employeeName: mappedEmp.fullName,
      fixedShift: mappedEmp.fixedShift,
      departmentId: existingAtt.departmentId,
      departmentName: existingAtt.departmentName || mappedEmp.departmentName,
      supervisorId: existingAtt.supervisorId ?? mappedEmp.supervisorId,
      supervisorName: existingAtt.supervisorName || mappedEmp.supervisorName,
      workDate: existingAtt.workDate,
      attendanceId: attId,
      attendanceStatus: 'present',
      evaluationStatus: 'evaluated',
      isApproved: false,
      approvalWorkflow: 'none',
      ...metrics,
      generalNotes: String(parsedBody.generalNotes || '').trim(),
      improvementSuggestion: String(parsedBody.improvementSuggestion || '').trim(),
      evaluatedByUserId: actor?.id ?? 1,
      evaluatedByName: actor?.fullName || 'المشرف',
      updatedByUserId: actor?.id ?? 1,
      updatedByName: actor?.fullName || 'المشرف',
      revisionCount: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      scores: orderedScores,
    };
    store['/api/employee_evaluations'] = [...evalList, savedEval];
    appendAuditLog(store, 'UPDATE_EMPLOYEE_ATTENDANCE', 'employee_attendance', attId, `تصحيح حضور ${mappedEmp.fullName} إلى حاضر وتسجيل تقييم — ${editReason}`);
    writeLocalStore(store);
    return { mode: 'evaluated', attendance: updatedAtt, evaluation: savedEval } as unknown as T;
  }

  const updateEmpEvalMatch = cleanPath.match(/^\/api\/employee-evaluations\/(\d+)$/);
  if (updateEmpEvalMatch && method === 'PUT' && parsedBody && typeof parsedBody === 'object') {
    const evalId = Number(updateEmpEvalMatch[1]);
    const actor = resolveSessionUser(store);
    const evalList = getEmployeeEvaluationsList(store);
    const existing = evalList.find((e) => Number(e.id) === evalId);
    if (!existing) {
      const err: any = new Error('التقييم غير موجود');
      err.status = 404;
      throw err;
    }
    if (actor?.role === 'supervisor') {
      const empRaw = getEmployeesList(store).find((e) => Number(e.id) === Number(existing.employeeId));
      const mappedEmp = empRaw
        ? mapStaticEmployee(store, empRaw)
        : { departmentId: existing.departmentId, supervisorId: existing.supervisorId };
      if (!isStaticEmployeeAccessibleToActor(store, mappedEmp, actor)) {
        throwForbidden('غير مصرح لك بتعديل تقييم لموظف خارج أقسامك أو إشرافك');
      }
    }
    const editReason = String(parsedBody.editReason || '').trim();
    if (!editReason) {
      const err: any = new Error('يرجى كتابة سبب تصحيح التقييم لتوثيقه في سجل المراجعات');
      err.status = 400;
      throw err;
    }
    const rawScores = Array.isArray(parsedBody.scores) ? parsedBody.scores : [];
    const orderedScores = EMPLOYEE_EVALUATION_CRITERIA.map((c) => {
      const entry = rawScores.find((s: any) => Number(s.criterionId) === c.id);
      if (!entry || typeof entry.passed !== 'boolean') {
        const err: any = new Error(`يرجى تحديد التقييم الصريح (صح / خطأ) لمعيار: ${c.title}`);
        err.status = 400;
        throw err;
      }
      const passed = entry.passed;
      const reason = String(entry.reason || '').trim();
      if (!passed && !reason) {
        const err: any = new Error(`يرجى كتابة سبب اختيار «خطأ» في معيار: ${c.title}`);
        err.status = 400;
        throw err;
      }
      return {
        criterionId: c.id,
        criterionTitle: c.title,
        sortOrder: c.sortOrder,
        passed,
        reason,
      };
    });
    const settings = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}) };
    const metrics = calculateEmployeeEvaluationMetrics(
      orderedScores.map((s) => s.passed),
      settings.employeeRatingThresholds || DEFAULT_EMPLOYEE_RATING_THRESHOLDS
    );
    const nowIso = new Date().toISOString();
    const revisions = getEmployeeRevisionsList(store);
    const nextRevId = revisions.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
    store['/api/employee_evaluation_revisions'] = [
      {
        id: nextRevId,
        evaluationId: evalId,
        editedByUserId: actor?.id ?? 1,
        editedByName: actor?.fullName || 'المستخدم',
        editedByRole: actor?.role || 'admin',
        editReason,
        oldTotalPoints: existing.totalPoints,
        newTotalPoints: metrics.totalPoints,
        oldPercentage: existing.percentage,
        newPercentage: metrics.percentage,
        oldRatingLabel: existing.ratingLabel,
        newRatingLabel: metrics.ratingLabel,
        oldPayloadJson: JSON.stringify(existing),
        newPayloadJson: JSON.stringify({ ...existing, ...metrics, scores: orderedScores }),
        createdAt: nowIso,
      },
      ...revisions,
    ];
    let updatedEval: any = null;
    store['/api/employee_evaluations'] = evalList.map((e) => {
      if (Number(e.id) !== evalId) return e;
      updatedEval = {
        ...e,
        ...metrics,
        evaluationStatus: 'evaluated',
        isApproved: false,
        approvalWorkflow: 'none',
        scores: orderedScores,
        generalNotes: parsedBody.generalNotes !== undefined ? String(parsedBody.generalNotes).trim() : e.generalNotes,
        improvementSuggestion:
          parsedBody.improvementSuggestion !== undefined
            ? String(parsedBody.improvementSuggestion).trim()
            : e.improvementSuggestion,
        updatedByUserId: actor?.id ?? 1,
        updatedByName: actor?.fullName || 'المستخدم',
        revisionCount: Number(e.revisionCount || 0) + 1,
        updatedAt: nowIso,
      };
      return updatedEval;
    });
    writeLocalStore(store);
    return { evaluation: updatedEval } as unknown as T;
  }

  // Incentives workflow
  const nomIncMatch = cleanPath.match(/^\/api\/employee-incentives\/(\d+)\/nominate$/);
  if (nomIncMatch && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const employeeId = Number(nomIncMatch[1]);
    const actor = resolveSessionUser(store);
    const monthKey = String(parsedBody.monthKey || '').trim();
    const list = getEmployeeIncentivesList(store);
    const existing = list.find((i) => Number(i.employeeId) === employeeId && i.monthKey === monthKey);
    const nowIso = new Date().toISOString();
    let incId: number;
    if (existing) {
      incId = existing.id;
      store['/api/employee_incentives'] = list.map((i) =>
        i.id === incId
          ? {
              ...i,
              workflowStatus: 'nominated_by_production',
              productionRecommendation: String(parsedBody.productionRecommendation || '').trim(),
              suggestedAmount: parsedBody.suggestedAmount ?? null,
              nominatedByName: actor?.fullName || 'مسؤول الإنتاج',
              nominatedAt: nowIso,
              hrDecision: 'pending',
              updatedAt: nowIso,
            }
          : i
      );
    } else {
      incId = list.reduce((m, i) => Math.max(m, Number(i.id) || 0), 0) + 1;
      store['/api/employee_incentives'] = [
        ...list,
        {
          id: incId,
          monthKey,
          employeeId,
          workflowStatus: 'nominated_by_production',
          productionRecommendation: String(parsedBody.productionRecommendation || '').trim(),
          suggestedAmount: parsedBody.suggestedAmount ?? null,
          nominatedByName: actor?.fullName || 'مسؤول الإنتاج',
          nominatedAt: nowIso,
          hrDecision: 'pending',
          updatedAt: nowIso,
        },
      ];
    }
    writeLocalStore(store);
    return { ok: true, id: incId, workflowStatus: 'nominated_by_production' } as unknown as T;
  }

  const hrRevMatch = cleanPath.match(/^\/api\/employee-incentives\/(\d+)\/hr-review$/);
  if (hrRevMatch && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const incId = Number(hrRevMatch[1]);
    const actor = resolveSessionUser(store);
    const nextStatus = parsedBody.decision === 'verified' ? 'hr_approved' : 'hr_returned';
    const nowIso = new Date().toISOString();
    store['/api/employee_incentives'] = getEmployeeIncentivesList(store).map((i) =>
      Number(i.id) === incId
        ? {
            ...i,
            workflowStatus: nextStatus,
            hrDecision: parsedBody.decision,
            hrNotes: String(parsedBody.hrNotes || '').trim(),
            hrReviewedByName: actor?.fullName || 'الموارد البشرية',
            hrReviewedAt: nowIso,
            updatedAt: nowIso,
          }
        : i
    );
    writeLocalStore(store);
    return { ok: true, workflowStatus: nextStatus } as unknown as T;
  }

  const finalIncMatch = cleanPath.match(/^\/api\/employee-incentives\/(\d+)\/final-decision$/);
  if (finalIncMatch && method === 'POST' && parsedBody && typeof parsedBody === 'object') {
    const incId = Number(finalIncMatch[1]);
    const actor = resolveSessionUser(store);
    const nextStatus = parsedBody.decision === 'approved' ? 'final_approved' : 'final_rejected';
    const nowIso = new Date().toISOString();
    store['/api/employee_incentives'] = getEmployeeIncentivesList(store).map((i) =>
      Number(i.id) === incId
        ? {
            ...i,
            workflowStatus: nextStatus,
            suggestedAmount: parsedBody.suggestedAmount ?? i.suggestedAmount,
            finalDecisionNotes: String(parsedBody.finalDecisionNotes || '').trim(),
            finalDecisionByName: actor?.fullName || 'مدير النظام',
            finalDecisionAt: nowIso,
            updatedAt: nowIso,
          }
        : i
    );
    writeLocalStore(store);
    return { ok: true, workflowStatus: nextStatus } as unknown as T;
  }

  store[cleanPath] = parsedBody ?? { ok: true };
  writeLocalStore(store);
  return { ok: true, data: store[cleanPath] } as unknown as T;
}

function getConfiguredApiBaseUrl(): string {
  const raw =
    typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined'
      ? String(import.meta.env.VITE_API_BASE_URL || '').trim()
      : '';
  return raw.replace(/\/+$/, '');
}

function isCapacitorNativeRuntime(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean((window as any).Capacitor?.isNativePlatform?.());
  } catch {
    return false;
  }
}

export function resolveApiUrl(path: string): string {
  if (!path.startsWith('/api/')) return path;
  const baseUrl = getConfiguredApiBaseUrl();
  if (!baseUrl) {
    return path;
  }
  if (isCapacitorNativeRuntime()) {
    try {
      const parsed = new URL(baseUrl);
      const host = parsed.hostname.toLowerCase();
      if (
        parsed.protocol !== 'https:' ||
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '10.0.2.2'
      ) {
        throw new Error('إعداد الخادم غير صالح للتشغيل على الهاتف: يجب استخدام رابط خادم إنتاج عبر HTTPS.');
      }
    } catch (err: any) {
      if (err?.message?.includes('إعداد الخادم غير صالح')) throw err;
      throw new Error('رابط خادم الإنتاج غير صالح.');
    }
  }
  return `${baseUrl}${path}`;
}

function resolveFallbackError(path: string): Error {
  const cleanPath = path.split('?')[0];
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new Error('لا يوجد اتصال بالإنترنت حاليًا. يرجى التحقق من الشبكة والمحاولة مرة أخرى.');
  }
  return new Error(
    cleanPath.startsWith('/api/auth/')
      ? SERVER_UNREACHABLE_AUTH_MESSAGE
      : SERVER_UNREACHABLE_API_MESSAGE
  );
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
  runtimeOptions: AuthRuntimeOptions = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const cleanPath = path.split('?')[0];
  const strictBackend = isStrictBackendAuth(runtimeOptions.strictBackend);
  const fetchFn = runtimeOptions.fetchImpl || fetch;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    if (method !== 'GET') {
      throw new Error('أنت غير متصل بالإنترنت حاليًا. لا يمكن إرسال التعديلات حتى تعود الشبكة.');
    }
    if (strictBackend) {
      throw new Error('لا يوجد اتصال بالإنترنت حاليًا. يرجى التحقق من الشبكة والمحاولة مرة أخرى.');
    }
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
    const requestUrl = resolveApiUrl(path);
    const response = await fetchFn(requestUrl, { ...options, headers, credentials: 'include' });
    const contentType = response.headers.get('content-type') || '';
    if ((response.status === 404 || response.status === 405) && !contentType.includes('application/json')) {
      if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && !import.meta.env.DEV) {
        throw resolveFallbackError(path);
      }
      if (strictBackend) {
        throw resolveFallbackError(path);
      }
      return handleStaticFallback<T>(path, options);
    }

    let data: any = null;
    if (contentType.includes('application/json')) {
      data = await response.json();
    } else if (contentType.includes('text/html') || cleanPath.startsWith('/api/auth/')) {
      if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && !import.meta.env.DEV) {
        throw resolveFallbackError(path);
      }
      if (strictBackend) {
        throw resolveFallbackError(path);
      }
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
    if (strictBackend) {
      if (
        err?.message === SERVER_UNREACHABLE_AUTH_MESSAGE ||
        err?.message === SERVER_UNREACHABLE_API_MESSAGE ||
        err?.message?.includes('إعداد الخادم غير صالح') ||
        err?.message?.includes('لا يوجد اتصال بالإنترنت')
      ) {
        throw err;
      }
      throw resolveFallbackError(path);
    }
    if (
      err?.message &&
      !err.message.includes('Failed to fetch') &&
      !err.message.includes('NetworkError') &&
      !err.message.includes('fetch failed')
    ) {
      throw err;
    }
    if (typeof import.meta !== 'undefined' && typeof import.meta.env !== 'undefined' && !import.meta.env.DEV) {
      throw resolveFallbackError(path);
    }
    return handleStaticFallback<T>(path, options);
  }
}

export async function fetchAuthStatus(runtimeOptions: AuthRuntimeOptions = {}): Promise<{
  bootstrapped: boolean;
  accounts: Array<{ username: string; fullName: string; role: any }>;
  dbReady?: boolean;
  needsCredentialRecovery?: boolean;
  storageWarning?: string | null;
}> {
  const res = await apiRequest<{
    bootstrapped?: boolean;
    accounts?: Array<{ username: string; fullName: string; role: any }>;
    dbReady?: boolean;
    needsCredentialRecovery?: boolean;
    storageWarning?: string | null;
  }>('/api/auth/status', {}, runtimeOptions);

  if (!res || typeof res.bootstrapped !== 'boolean' || !Array.isArray(res.accounts)) {
    throw new Error(SERVER_UNREACHABLE_AUTH_MESSAGE);
  }

  return {
    bootstrapped: res.bootstrapped,
    accounts: res.accounts,
    dbReady: typeof res.dbReady === 'boolean' ? res.dbReady : true,
    needsCredentialRecovery: Boolean(res.needsCredentialRecovery),
    storageWarning: typeof res.storageWarning === 'string' ? res.storageWarning : null,
  };
}

export type ServerAuthAttemptResult =
  | { mode: 'server'; token: string; user: any }
  | { mode: 'fallback' };

export async function loginWithServer(
  username: string,
  password: string,
  runtimeOptions: AuthRuntimeOptions = {}
): Promise<ServerAuthAttemptResult> {
  const strictBackend = isStrictBackendAuth(runtimeOptions.strictBackend);
  const fetchFn = runtimeOptions.fetchImpl || fetch;

  if (typeof navigator !== 'undefined' && navigator.onLine === false && strictBackend) {
    throw new Error('لا يوجد اتصال بالإنترنت حاليًا. يرجى التحقق من الشبكة والمحاولة مرة أخرى.');
  }

  try {
    const res = await fetchFn(resolveApiUrl('/api/auth/login'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AlmathaqOpsApp' },
      credentials: 'include',
      body: JSON.stringify({ username, password }),
    });
    const ct = res.headers.get('content-type') || '';

    if (res.status === 404 || res.status === 405 || ct.includes('text/html') || !ct.includes('application/json')) {
      if (strictBackend) {
        throw new Error(SERVER_UNREACHABLE_AUTH_MESSAGE);
      }
      return { mode: 'fallback' };
    }

    const data = await res.json();
    if (!res.ok) {
      const err: any = new Error(data?.error || 'اسم المستخدم أو كلمة المرور غير صحيحة');
      err.status = res.status;
      throw err;
    }

    if (data?.token && data?.user) {
      setAuthToken(data.token);
      return { mode: 'server', token: data.token, user: data.user };
    }

    throw new Error('استجابة غير صالحة من خادم المصادقة، يرجى المحاولة مرة أخرى');
  } catch (err: any) {
    if (err && typeof err.status === 'number') {
      throw err;
    }
    if (strictBackend) {
      if (err?.message && err.message !== 'Failed to fetch' && err.message !== 'NetworkError' && err.message !== 'fetch failed') {
        throw err;
      }
      throw resolveFallbackError('/api/auth/login');
    }
    if (
      err?.message &&
      !err.message.includes('Failed to fetch') &&
      !err.message.includes('NetworkError') &&
      !err.message.includes('fetch failed')
    ) {
      throw err;
    }
    return { mode: 'fallback' };
  }
}

export async function bootstrapWithServer(
  adminPassword: string,
  teamPassword?: string,
  runtimeOptions: AuthRuntimeOptions = {}
): Promise<ServerAuthAttemptResult> {
  const strictBackend = isStrictBackendAuth(runtimeOptions.strictBackend);
  const fetchFn = runtimeOptions.fetchImpl || fetch;

  if (typeof navigator !== 'undefined' && navigator.onLine === false && strictBackend) {
    throw new Error('لا يوجد اتصال بالإنترنت حاليًا. يرجى التحقق من الشبكة والمحاولة مرة أخرى.');
  }

  try {
    const res = await fetchFn(resolveApiUrl('/api/auth/bootstrap'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'AlmathaqOpsApp' },
      credentials: 'include',
      body: JSON.stringify({
        adminPassword,
        teamPassword: teamPassword || undefined,
      }),
    });
    const ct = res.headers.get('content-type') || '';

    if (res.status === 404 || res.status === 405 || ct.includes('text/html') || !ct.includes('application/json')) {
      if (strictBackend) {
        throw new Error(SERVER_UNREACHABLE_AUTH_MESSAGE);
      }
      return { mode: 'fallback' };
    }

    const data = await res.json();
    if (!res.ok) {
      const err: any = new Error(data?.error || 'تعذر تفعيل إنتاج المذاق');
      err.status = res.status;
      throw err;
    }

    if (data?.token && data?.user) {
      setAuthToken(data.token);
      return { mode: 'server', token: data.token, user: data.user };
    }

    throw new Error('استجابة غير صالحة من خادم المصادقة، يرجى المحاولة مرة أخرى');
  } catch (err: any) {
    if (err && typeof err.status === 'number') {
      throw err;
    }
    if (strictBackend) {
      if (err?.message && err.message !== 'Failed to fetch' && err.message !== 'NetworkError' && err.message !== 'fetch failed') {
        throw err;
      }
      throw resolveFallbackError('/api/auth/bootstrap');
    }
    if (
      err?.message &&
      !err.message.includes('Failed to fetch') &&
      !err.message.includes('NetworkError') &&
      !err.message.includes('fetch failed')
    ) {
      throw err;
    }
    return { mode: 'fallback' };
  }
}
