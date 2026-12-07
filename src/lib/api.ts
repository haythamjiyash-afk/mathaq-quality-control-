let inMemoryToken: string | null = null;

const TOKEN_STORAGE_KEY = 'mathaq_auth_token_v1';
const LOCAL_API_CACHE_KEY = 'mathaq_local_api_store_v1';

const DEFAULT_DEPARTMENTS = [
  { id: 1, name: 'المضغوط والشواية', supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 2, name: 'الفحم والمضبي', supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 3, name: 'البروست والبيتزا', supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 4, name: 'تجميع الأرز', supervisorName: 'هيثم جياش', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 5, name: 'السفري', supervisorName: 'أكرم الجرادي', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 6, name: 'المحروقات', supervisorName: 'أكرم الجرادي', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 7, name: 'العصائر', supervisorName: 'أكرم الجرادي', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 8, name: 'التجميع الحار المحلي', supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 9, name: 'التجميع البارد المحلي', supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 10, name: 'تجميع العوائل', supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 11, name: 'الحلويات', supervisorName: 'حسام المحيا', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 12, name: 'الأرز والدجاج والسخان', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 13, name: 'اللحوم', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 14, name: 'فرن الخبز', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 15, name: 'تقطيع الدجاج', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 16, name: 'تقطيع الخضار', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 17, name: 'الإدامات', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 18, name: 'تغذية الموظفين', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
  { id: 19, name: 'المطبخ المركزي', supervisorName: 'هيثم عيسى', isActive: true, active: true, criteriaCount: 9, targetCriteriaCount: 9 },
];

const DEFAULT_SUPERVISORS = [
  {
    id: 101,
    displayName: 'هيثم جياش',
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
    displayName: 'أكرم الجرادي',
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
    displayName: 'حسام المحيا',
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
    displayName: 'هيثم عيسى',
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
  { id: 1, username: 'admin', fullName: 'مدير النظام', role: 'admin', isActive: true, active: true, departmentIds: [], departmentNames: [] },
  { id: 2, username: 'production_manager', fullName: 'مسؤول الإنتاج', role: 'production_manager', isActive: true, active: true, departmentIds: [], departmentNames: [] },
  { id: 3, username: 'haytham_jayash', fullName: 'هيثم جياش', role: 'supervisor', isActive: true, active: true, departmentIds: [1, 2, 3, 4], departmentNames: ['المضغوط والشواية', 'الفحم والمضبي', 'البروست والبيتزا', 'تجميع الأرز'] },
  { id: 4, username: 'akram_aljaradi', fullName: 'أكرم الجرادي', role: 'supervisor', isActive: true, active: true, departmentIds: [5, 6, 7], departmentNames: ['السفري', 'المحروقات', 'العصائر'] },
  { id: 5, username: 'hussam_almahya', fullName: 'حسام المحيا', role: 'supervisor', isActive: true, active: true, departmentIds: [8, 9, 10, 11], departmentNames: ['التجميع الحار المحلي', 'التجميع البارد المحلي', 'تجميع العوائل', 'الحلويات'] },
  { id: 6, username: 'haytham_essa', fullName: 'هيثم عيسى', role: 'supervisor', isActive: true, active: true, departmentIds: [12, 13, 14, 15, 16, 17, 18, 19], departmentNames: ['الأرز والدجاج والسخان', 'اللحوم', 'فرن الخبز', 'تقطيع الدجاج', 'تقطيع الخضار', 'الإدامات', 'تغذية الموظفين', 'المطبخ المركزي'] },
];

const DEFAULT_SETTINGS = {
  facilityName: 'مطاعم المذاق اليمني',
  allowSupervisorEditReturned: true,
  allowSupervisorEditApproved: false,
  ratingThresholds: [
    { id: 1, label: 'ممتاز', minScore: 9, color: '#15803D' },
    { id: 2, label: 'جيد جدًا', minScore: 8, color: '#1D4ED8' },
    { id: 3, label: 'جيد', minScore: 7, color: '#0F766E' },
    { id: 4, label: 'مقبول', minScore: 6, color: '#B45309' },
    { id: 5, label: 'يحتاج إلى تحسين', minScore: 0, color: '#9E1B2B' },
  ],
};

function buildDepartmentCriteria(deptId: number, deptName: string) {
  return Array.from({ length: 9 }, (_, i) => ({
    id: deptId * 100 + (i + 1),
    departmentId: deptId,
    sortOrder: i + 1,
    title: `معيار ${i + 1} — ${deptName}`,
    description: `تقييم الالتزام التشغيلي والجودة للمعيار رقم ${i + 1} في قسم ${deptName}`,
    isRequired: true,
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
  const departments = Array.isArray(store['/api/departments']) ? store['/api/departments'] : DEFAULT_DEPARTMENTS;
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
        ? '#8E6A52'
        : avg >= 9
        ? '#15803D'
        : avg >= 7
        ? '#0F766E'
        : avg >= 6
        ? '#B45309'
        : '#9E1B2B';

    const lastRep = count > 0 ? deptReports[deptReports.length - 1] : null;
    const openActions = actions.filter(
      (a: any) => Number(a?.departmentId) === Number(dept.id) && a?.status !== 'مكتمل' && a?.status !== 'closed'
    );

    return {
      departmentId: dept.id,
      departmentName: dept.name,
      supervisorName: dept.supervisorName || 'غير معيّن',
      evaluationsCount: count,
      averageScore: avg,
      averagePercentage: avg !== null ? Number(((avg / 10) * 100).toFixed(1)) : null,
      ratingLabel,
      ratingColor,
      lastEvaluationDate: lastRep?.evaluationDate || null,
      topHighlightNote: lastRep?.notes || 'بانتظار تسجيل أول تقييم',
      openCorrectiveActions: openActions.length,
      overdueCorrectiveActions: 0,
    };
  });

  const evaluatedRows = departmentRows.filter((r: any) => r.averageScore !== null);
  const topDepartments = [...evaluatedRows].sort((a: any, b: any) => b.averageScore - a.averageScore).slice(0, 5);
  const needsImprovementDepartments = [...evaluatedRows]
    .filter((r: any) => r.averageScore < 7)
    .sort((a: any, b: any) => a.averageScore - b.averageScore);

  const now = new Date();
  const toLocalStr = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const todayStr = toLocalStr(now);
  const startWeekStr = toLocalStr(new Date(now.getTime() - 6 * 24 * 60 * 60 * 1000));
  const startMonthStr = toLocalStr(new Date(now.getTime() - 29 * 24 * 60 * 60 * 1000));

  const dailySubmitted = submittedReports.filter((r: any) => r?.evaluationDate === todayStr);
  const weeklySubmitted = submittedReports.filter(
    (r: any) => r?.evaluationDate >= startWeekStr && r?.evaluationDate <= todayStr
  );
  const monthlySubmitted = submittedReports.filter(
    (r: any) => r?.evaluationDate >= startMonthStr && r?.evaluationDate <= todayStr
  );

  return {
    kpis: {
      facilityAverageScore: facilityAvg,
      facilityAveragePercentage: facilityAvg !== null ? Number(((facilityAvg / 10) * 100).toFixed(1)) : null,
      totalActiveDepartments: departments.filter((d: any) => (d.isActive ?? d.active ?? true) !== false).length,
      submittedReportsCount: submittedReports.length,
      approvedReportsCount: approvedReports.length,
      dailyReportsCount: dailySubmitted.length,
      weeklyReportsCount: weeklySubmitted.length,
      monthlyReportsCount: monthlySubmitted.length,
    },
    topDepartments,
    needsImprovementDepartments,
    departmentRows,
    trendSeries: [],
    overdueActions: [],
  };
}

function getFallbackForGet(cleanPath: string, fullPath: string, store: Record<string, any>): any {
  if (cleanPath in store) return store[cleanPath];

  if (cleanPath.startsWith('/api/dashboard')) return buildDashboardPayload(store);

  if (cleanPath === '/api/departments') {
    return { departments: DEFAULT_DEPARTMENTS, items: DEFAULT_DEPARTMENTS };
  }

  const critMatch = cleanPath.match(/^\/api\/departments\/(\d+)\/criteria$/);
  if (critMatch) {
    const deptId = Number(critMatch[1]);
    const dept = DEFAULT_DEPARTMENTS.find((d) => d.id === deptId);
    const list = buildDepartmentCriteria(deptId, dept?.name || `قسم ${deptId}`);
    return { criteria: list, items: list };
  }

  if (cleanPath === '/api/supervisors') {
    return { supervisors: DEFAULT_SUPERVISORS, items: DEFAULT_SUPERVISORS };
  }

  if (cleanPath === '/api/admin/users' || cleanPath === '/api/users' || cleanPath === '/api/accounts') {
    return { users: DEFAULT_ACCOUNTS, accounts: DEFAULT_ACCOUNTS, items: DEFAULT_ACCOUNTS };
  }

  if (cleanPath === '/api/settings') {
    return { settings: DEFAULT_SETTINGS };
  }

  if (cleanPath === '/api/admin/audit-logs') {
    return { logs: [] };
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

  if (cleanPath === '/api/reports' || cleanPath.startsWith('/api/reports/')) {
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    return { reports, items: reports, evaluations: reports };
  }

  if (cleanPath === '/api/corrective-actions') {
    const actions = Array.isArray(store['/api/corrective-actions']) ? store['/api/corrective-actions'] : [];
    return { actions, items: actions };
  }

  if (cleanPath === '/api/analytics/summary') {
    const queryPart = fullPath.includes('?') ? fullPath.split('?')[1] : '';
    const targetDate = new URLSearchParams(queryPart).get('date') || new Date().toISOString().slice(0, 10);
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const dailyReports = reports.filter(
      (r: any) => r && r.status !== 'draft' && r.evaluationDate === targetDate
    );
    return {
      targetDate,
      daily: { date: targetDate, averageScore: null, reports: dailyReports },
      weekly: {
        startDate: targetDate,
        totalEvaluations: reports.length,
        departments: DEFAULT_DEPARTMENTS.map((d) => ({
          departmentId: d.id,
          departmentName: d.name,
          evaluationsCount: 0,
          currentAverage: null,
          previousAverage: null,
          delta: null,
        })),
        recurringIssues: [],
      },
      monthly: {
        startDate: targetDate,
        totalEvaluations: reports.length,
        departments: DEFAULT_DEPARTMENTS.map((d) => ({
          departmentId: d.id,
          departmentName: d.name,
          evaluationsCount: 0,
          approvedCount: 0,
          averageScore: null,
          averagePercentage: null,
          disciplineAverage: null,
        })),
        recommendations: [],
      },
      supervisors: DEFAULT_SUPERVISORS,
    };
  }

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

  if (cleanPath === '/api/settings' && parsedBody && typeof parsedBody === 'object') {
    const updated = { ...DEFAULT_SETTINGS, ...(store['/api/settings']?.settings || {}), ...parsedBody };
    store['/api/settings'] = { settings: updated };
    writeLocalStore(store);
    return { ok: true, settings: updated } as unknown as T;
  }

  const listKey =
    cleanPath === '/api/departments'
      ? '/api/departments'
      : cleanPath === '/api/admin/users' || cleanPath === '/api/users'
      ? '/api/admin/users'
      : cleanPath === '/api/reports'
      ? '/api/reports'
      : cleanPath === '/api/corrective-actions'
      ? '/api/corrective-actions'
      : null;

  if (listKey && parsedBody && typeof parsedBody === 'object') {
    const baseList =
      listKey === '/api/departments'
        ? [...DEFAULT_DEPARTMENTS]
        : listKey === '/api/admin/users'
        ? [...DEFAULT_ACCOUNTS]
        : [];
    const current = Array.isArray(store[listKey]) ? store[listKey] : baseList;
    const newItem = { id: parsedBody.id || Date.now(), ...parsedBody, createdAt: new Date().toISOString() };
    const nextList = [...current, newItem];
    store[listKey] = nextList;
    writeLocalStore(store);
    return { ok: true, item: newItem, ...newItem, items: nextList } as unknown as T;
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

  if (path.startsWith('/api/')) {
    return handleStaticFallback<T>(path, options);
  }

  const activeToken = getAuthToken();
  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'AlmathaqOpsApp');
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  try {
    const response = await fetch(path, { ...options, headers, credentials: 'include' });
    if (response.status === 404 || response.status === 405) {
      return handleStaticFallback<T>(path, options);
    }

    let data: any = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await response.json();
    }

    if (!response.ok) {
      throw new Error(data?.error || `حدث خطأ غير متوقع (رمز ${response.status})`);
    }

    return data as T;
  } catch (err: any) {
    if (err?.message && !err.message.includes('Failed to fetch')) {
      throw err;
    }
    return handleStaticFallback<T>(path, options);
  }
}
