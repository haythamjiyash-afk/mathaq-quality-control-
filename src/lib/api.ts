let inMemoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryToken;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  if (typeof navigator !== 'undefined' && !navigator.onLine && options.method && options.method !== 'GET') {
    throw new Error('أنت غير متصل بالإنترنت حاليًا. لا يمكن إرسال التعديلات حتى تعود الشبكة.');
  }

  const headers = new Headers(options.headers || {});
  headers.set('X-Requested-With', 'AlmathaqOpsApp');
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      ...options,
      headers,
      credentials: 'include',
    });
  } catch {
    throw new Error('تعذر الاتصال بالخادم. يرجى التحقق من اتصال الشبكة والمحاولة مجددًا.');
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
}
