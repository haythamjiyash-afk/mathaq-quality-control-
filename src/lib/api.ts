let inMemoryToken: string | null = null;

const TOKEN_STORAGE_KEY = 'mathaq_auth_token_v1';
const LOCAL_API_CACHE_KEY = 'mathaq_local_api_store_v1';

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
    // تجاهل أخطاء مساحة التخزين عند امتلائها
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
    // تجاهل أخطاء التخزين المحلي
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

function handleStaticFallback<T>(path: string, options: RequestInit): T {
  const method = (options.method || 'GET').toUpperCase();
  const store = readLocalStore();
  const cleanPath = path.split('?')[0];
  const parsedBody = parseBodySafely(options.body);

  // استجابة افتراضية لحالة النظام أو الحسابات إذا طُلبت من /api/
  if (cleanPath === '/api/auth/status' || cleanPath === '/api/bootstrap/status') {
    return {
      bootstrapped: true,
      accounts: [
        { username: 'admin', fullName: 'مدير النظام', role: 'admin' },
        { username: 'manager', fullName: 'مسؤول الإنتاج', role: 'production_manager' },
        { username: 'supervisor', fullName: 'مشرف قسم', role: 'supervisor' },
      ],
    } as unknown as T;
  }

  if (method === 'GET') {
    if (cleanPath in store) {
      return store[cleanPath] as T;
    }
    return {
      ok: true,
      items: [],
      data: [],
      records: [],
      evaluations: [],
      actions: [],
      accounts: [
        { username: 'admin', fullName: 'مدير النظام', role: 'admin' },
        { username: 'manager', fullName: 'مسؤول الإنتاج', role: 'production_manager' },
        { username: 'supervisor', fullName: 'مشرف قسم', role: 'supervisor' },
      ],
    } as unknown as T;
  }

  // في حال الإرسال أو التعديل أو الحذف (POST / PUT / PATCH / DELETE)
  const existing = store[cleanPath];
  if (method === 'DELETE') {
    delete store[cleanPath];
    writeLocalStore(store);
    return { ok: true, deleted: true } as unknown as T;
  }

  if (parsedBody && typeof parsedBody === 'object') {
    if (Array.isArray(existing)) {
      const updatedList = [...existing, { id: Date.now(), ...parsedBody }];
      store[cleanPath] = updatedList;
      writeLocalStore(store);
      return { ok: true, id: Date.now(), ...parsedBody, items: updatedList } as unknown as T;
    }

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
    throw new Error('أنت غير متصل بالإنترنت حاليًا. لا يمكن إرسال التعديلات حتى تعود الشبكة.');
  }

  // على الاستضافة الثابتة (مثل GitHub Pages) مسارات /api/* لا تملك خادماً خلفياً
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
