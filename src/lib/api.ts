let inMemoryToken: string | null = null;

const TOKEN_STORAGE_KEY = 'mathaq_auth_token_v1';
const LOCAL_API_CACHE_KEY = 'mathaq_local_api_store_v1';

const DEFAULT_ACCOUNTS = [
  {
    id: 1,
    username: 'admin',
    fullName: 'مدير النظام',
    role: 'admin',
    active: true,
    assignedDepartmentIds: [] as number[],
  },
  {
    id: 2,
    username: 'production_manager',
    fullName: 'مسؤول الإنتاج',
    role: 'production_manager',
    active: true,
    assignedDepartmentIds: [] as number[],
  },
  {
    id: 3,
    username: 'supervisor',
    fullName: 'مشرف قسم',
    role: 'supervisor',
    active: true,
    assignedDepartmentIds: [1, 2, 3],
  },
];

const DEFAULT_DEPARTMENTS = [
  {
    id: 1,
    name: 'قسم المضغوط',
    supervisorName: 'مشرف المضغوط',
    active: true,
    criteriaCount: 9,
  },
  {
    id: 2,
    name: 'قسم الشواية',
    supervisorName: 'مشرف الشواية',
    active: true,
    criteriaCount: 9,
  },
  {
    id: 3,
    name: 'قسم تجميع الأرز',
    supervisorName: 'مشرف تجميع الأرز',
    active: true,
    criteriaCount: 9,
  },
  {
    id: 4,
    name: 'قسم السفري',
    supervisorName: 'مشرف السفري',
    active: true,
    criteriaCount: 9,
  },
  {
    id: 5,
    name: 'المطبخ المركزي',
    supervisorName: 'مشرف المطبخ المركزي',
    active: true,
    criteriaCount: 9,
  },
  {
    id: 6,
    name: 'قسم الفحم والمضبي',
    supervisorName: 'مشرف الفحم والمضبي',
    active: true,
    criteriaCount: 9,
  },
];

const DEFAULT_CRITERIA_TEMPLATES = [
  { id: 1, title: 'الالتزام بالنظافة الشخصية والزي الرسمي', weight: 1, maxScore: 10 },
  { id: 2, title: 'سلامة وجودة المواد الخام واللحوم والأرز', weight: 1, maxScore: 10 },
  { id: 3, title: 'التزام درجات حرارة الطهي والحفظ الساخن', weight: 1, maxScore: 10 },
  { id: 4, title: 'معايير النكهة والكمية والمظهر النهائي', weight: 1, maxScore: 10 },
  { id: 5, title: 'سرعة التجهيز وانسيابية الطلبات', weight: 1, maxScore: 10 },
  { id: 6, title: 'نظافة المعدات والأرضيات وأسطح العمل', weight: 1, maxScore: 10 },
  { id: 7, title: 'الانضباط بالحضور والالتزام بالورديات', weight: 1, maxScore: 10 },
  { id: 8, title: 'تقليل الهدر والفاقد التشغيلي', weight: 1, maxScore: 10 },
  { id: 9, title: 'تطبيق اشتراطات السلامة المهنية والوقاية', weight: 1, maxScore: 10 },
];

function buildDefaultDashboard() {
  const departmentRows = DEFAULT_DEPARTMENTS.map((dept) => ({
    departmentId: dept.id,
    departmentName: dept.name,
    supervisorName: dept.supervisorName,
    evaluationsCount: 0,
    averageScore: null,
    averagePercentage: null,
    ratingLabel: 'غير مقيّم',
    ratingColor: '#8E6A52',
    lastEvaluationDate: null,
    topHighlightNote: 'بانتظار تسجيل أول تقييم',
    openCorrectiveActions: 0,
    overdueCorrectiveActions: 0,
  }));

  return {
    kpis: {
      facilityAverageScore: null,
      facilityAveragePercentage: null,
      totalActiveDepartments: DEFAULT_DEPARTMENTS.length,
      submittedReportsCount: 0,
      approvedReportsCount: 0,
      dailyReportsCount: 0,
      weeklyReportsCount: 0,
      monthlyReportsCount: 0,
    },
    topDepartments: [],
    needsImprovementDepartments: [],
    departmentRows,
    trendSeries: [],
    overdueActions: [],
  };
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

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
  try {
    if (typeof localStorage !== 'undefined') {
      if (token) {
        localStorage.setItem(TOKEN_STORAGE_KEY, token);
      } else {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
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

function getFallbackForGet(cleanPath: string, store: Record<string, any>): any {
  if (cleanPath in store) {
    return store[cleanPath];
  }

  if (cleanPath.startsWith('/api/dashboard')) {
    const reports = Array.isArray(store['/api/reports']) ? store['/api/reports'] : [];
    const actions = Array.isArray(store['/api/corrective-actions'])
      ? store['/api/corrective-actions']
      : [];
    const departments = Array.isArray(store['/api/departments'])
      ? store['/api/departments']
      : DEFAULT_DEPARTMENTS;

    const base = buildDefaultDashboard();
    base.kpis.totalActiveDepartments = departments.length;
    base.kpis.submittedReportsCount = reports.length;
    base.kpis.approvedReportsCount = reports.filter(
      (r: any) => r?.status === 'approved'
    ).length;

    if (reports.length > 0) {
      const scores = reports
        .map((r: any) => Number(r?.averageScore ?? r?.score ?? 0))
        .filter((n: number) => !Number.isNaN(n) && n > 0);
      if (scores.length > 0) {
        const avg = scores.reduce((a: number, b: number) => a + b, 0) / scores.length;
        base.kpis.facilityAverageScore = Number(avg.toFixed(2));
        base.kpis.facilityAveragePercentage = Number(((avg / 10) * 100).toFixed(1));
      }
    }

    base.departmentRows = departments.map((dept: any) => {
      const deptReports = reports.filter(
        (r: any) => Number(r?.departmentId) === Number(dept.id)
      );
      const count = deptReports.length;
      const avgScore =
        count > 0
          ? deptReports.reduce(
              (sum: number, r: any) => sum + Number(r?.averageScore ?? r?.score ?? 8),
              0
            ) / count
          : null;

      return {
        departmentId: dept.id,
        departmentName: dept.name,
        supervisorName: dept.supervisorName || 'مشرف القسم',
        evaluationsCount: count,
        averageScore: avgScore !== null ? Number(avgScore.toFixed(2)) : null,
        averagePercentage: avgScore !== null ? Number(((avgScore / 10) * 100).toFixed(1)) : null,
        ratingLabel: avgScore === null ? 'غير مقيّم' : avgScore >= 7 ? 'جيد' : 'يحتاج تحسين',
        ratingColor: avgScore === null ? '#8E6A52' : avgScore >= 7 ? '#15803D' : '#9E1B2B',
        lastEvaluationDate:
          count > 0 ? deptReports[deptReports.length - 1]?.evaluationDate || null : null,
        topHighlightNote:
          count > 0
            ? deptReports[deptReports.length - 1]?.notes || 'تم تسجيل التقييم'
            : 'بانتظار تسجيل أول تقييم',
        openCorrectiveActions: actions.filter(
          (a: any) => Number(a?.departmentId) === Number(dept.id) && a?.status !== 'closed'
        ).length,
        overdueCorrectiveActions: 0,
      };
    });

    return base;
  }

  if (cleanPath === '/api/auth/status' || cleanPath === '/api/bootstrap/status') {
    const users = Array.isArray(store['/api/users']) ? store['/api/users'] : DEFAULT_ACCOUNTS;
    return {
      bootstrapped: true,
      accounts: users.map((u: any) => ({
        username: u.username,
        fullName: u.fullName,
        role: u.role,
      })),
    };
  }

  if (cleanPath === '/api/departments') {
    return { departments: DEFAULT_DEPARTMENTS, items: DEFAULT_DEPARTMENTS };
  }

  if (cleanPath === '/api/criteria' || cleanPath.startsWith('/api/criteria/')) {
    return {
      criteria: DEFAULT_CRITERIA_TEMPLATES,
      items: DEFAULT_CRITERIA_TEMPLATES,
    };
  }

  if (cleanPath === '/api/reports' || cleanPath.startsWith('/api/reports/')) {
    return { reports: [], items: [], evaluations: [] };
  }

  if (cleanPath === '/api/corrective-actions') {
    return { actions: [], items: [] };
  }

  if (cleanPath === '/api/users' || cleanPath === '/api/accounts') {
    return { users: DEFAULT_ACCOUNTS, accounts: DEFAULT_ACCOUNTS, items: DEFAULT_ACCOUNTS };
  }

  if (cleanPath === '/api/settings') {
    return {
      settings: {
        facilityName: 'مطاعم المذاق اليمني',
        passScore: 7,
      },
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
    return getFallbackForGet(cleanPath, store) as T;
  }

  if (method === 'DELETE') {
    delete store[cleanPath];
    writeLocalStore(store);
    return { ok: true, deleted: true } as unknown as T;
  }

  const listKey =
    cleanPath === '/api/users' || cleanPath === '/api/accounts'
      ? '/api/users'
      : cleanPath === '/api/departments'
      ? '/api/departments'
      : cleanPath === '/api/reports'
      ? '/api/reports'
      : cleanPath === '/api/corrective-actions'
      ? '/api/corrective-actions'
      : null;

  if (listKey && parsedBody && typeof parsedBody === 'object') {
    const existingList = Array.isArray(store[listKey])
      ? store[listKey]
      : listKey === '/api/users'
      ? [...DEFAULT_ACCOUNTS]
      : listKey === '/api/departments'
      ? [...DEFAULT_DEPARTMENTS]
      : [];

    const newItem = {
      id: parsedBody.id || Date.now(),
      ...parsedBody,
      createdAt: new Date().toISOString(),
    };
    const updatedList = [...existingList, newItem];
    store[listKey] = updatedList;
    writeLocalStore(store);
    return { ok: true, item: newItem, ...newItem, items: updatedList } as unknown as T;
  }

  const existing = store[cleanPath];
  if (parsedBody && typeof parsedBody === 'object') {
    const merged = {
      ...(existing && typeof existing === 'object' ? existing : {}),
      ...parsedBody,
      updatedAt: new Date().toISOString(),
    };
    store[cleanPath] = merged;
    writeLocalStore(store);
    return { ok: true, ...merged } as unknown as T;
  }

  store[cleanPath] = parsedBody ?? { ok: true };
  writeLocalStore(store);
  return { ok: true, data: store[cleanPath] } as unknown as T;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();

  if (typeof navigator !== 'undefined' && !navigator.onLine && method !== 'GET') {
    throw new Error(
      'أنت غير متصل بالإنترنت حاليًا. لا يمكن إرسال التعديلات حتى تعود الشبكة.'
    );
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
    const response = await fetch(path, {
      ...options,
      headers,
      credentials: 'include',
    });

    if (response.status === 404 || response.status === 405) {
      return handleStaticFallback<T>(path, options);
    }

    let data: any = null;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await response.json();
    }

    if (!response.ok) {
      const message = data?.error || `حدث خطأ غير متوقع (رمز ${response.status})`;
      throw new Error(message);
    }

    return data as T;
  } catch (err: any) {
    if (err?.message && !err.message.includes('Failed to fetch')) {
      throw err;
    }
    return handleStaticFallback<T>(path, options);
  }
}
