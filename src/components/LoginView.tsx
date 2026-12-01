import React, { useMemo, useState } from 'react';
import { Lock, ShieldCheck, User, Eye, EyeOff, Utensils } from 'lucide-react';
import type { AuthUser, UserRole } from '../../shared/types';
import { setAuthToken } from '../lib/api';
import { BrandLogo } from './BrandLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountOption {
  username: string;
  fullName: string;
  role: UserRole;
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'مدير النظام',
  production_manager: 'مسؤول الإنتاج',
  supervisor: 'مشرف قسم',
};

const STORAGE_KEYS = {
  bootstrapped: 'mathaq_static_bootstrapped_v1',
  credentials: 'mathaq_static_credentials_v1',
};

interface LoginViewProps {
  bootstrapped: boolean;
  accounts: AccountOption[];
  onAuthenticated: (user: AuthUser) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  bootstrapped,
  accounts,
  onAuthenticated,
}) => {
  const isStaticBootstrapped =
    bootstrapped || localStorage.getItem(STORAGE_KEYS.bootstrapped) === 'true';

  const isAdminAccess = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('admin') === '1';
  }, []);

  const defaultAccounts: AccountOption[] =
    accounts.length > 0
      ? accounts
      : [
          { username: 'admin', fullName: 'مدير النظام', role: 'admin' },
          { username: 'manager', fullName: 'مسؤول الإنتاج', role: 'production_manager' },
          { username: 'supervisor', fullName: 'مشرف قسم', role: 'supervisor' },
        ];

  // إخفاء حساب admin من القائمة المنسدلة للمشرفين إلا عند الدخول بوضع الإدارة (?admin=1)
  const visibleAccounts = useMemo(() => {
    if (isAdminAccess) return defaultAccounts;
    return defaultAccounts.filter(
      (acc) => acc.role !== 'admin' && acc.username.toLowerCase() !== 'admin'
    );
  }, [defaultAccounts, isAdminAccess]);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const getStoredCredentials = (): Record<string, string> => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.credentials);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (adminPassword.trim().length < 6) {
      setError('يجب أن تكون كلمة مرور الإدارة 6 أحرف على الأقل');
      return;
    }
    setLoading(true);
    try {
      const adminPass = adminPassword.trim();
      const sharedTeamPass = teamPassword.trim() || adminPass;
      const creds: Record<string, string> = { admin: adminPass };

      for (const acc of defaultAccounts) {
        creds[acc.username] = acc.role === 'admin' ? adminPass : sharedTeamPass;
      }

      localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      localStorage.setItem(STORAGE_KEYS.bootstrapped, 'true');

      const adminAccount = defaultAccounts.find((a) => a.role === 'admin') || defaultAccounts[0];
      const user: AuthUser = {
        id: adminAccount.username,
        username: adminAccount.username,
        fullName: adminAccount.fullName,
        role: adminAccount.role,
      };

      setAuthToken(`static-session-${user.username}`);
      onAuthenticated(user);
    } catch (err: any) {
      setError(err?.message || 'تعذر تفعيل إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('يرجى إدخال اسم المستخدم ورمز الدخول');
      return;
    }
    setLoading(true);
    try {
      const cleanUser = username.trim();
      const creds = getStoredCredentials();
      const matchedAccount = defaultAccounts.find((a) => a.username === cleanUser);

      if (!creds[cleanUser]) {
        creds[cleanUser] = password;
        localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      } else if (creds[cleanUser] !== password) {
        setError('رمز الدخول غير صحيح');
        setLoading(false);
        return;
      }

      const role: UserRole =
        matchedAccount?.role || (cleanUser.toLowerCase() === 'admin' ? 'admin' : 'supervisor');
      const fullName = matchedAccount?.fullName || cleanUser;

      const user: AuthUser = {
        id: cleanUser,
        username: cleanUser,
        fullName,
        role,
      };

      setAuthToken(`static-session-${user.username}`);
      onAuthenticated(user);
    } catch (err: any) {
      setError(err?.message || 'فشل تسجيل الدخول إلى إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#F6EAD2] via-[#EBD4AA] to-[#CFA363] text-[#261209]">
      {/* Warm Kitchen & Hospitality Atmospheric Layers */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-28 -right-24 h-96 w-96 rounded-full bg-[#D8A33E]/30 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/3 -left-24 h-80 w-80 rounded-full bg-[#7A111B]/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-28 right-1/4 h-96 w-96 rounded-full bg-[#5C2C16]/20 blur-3xl"
      />

      {/* Top Quick Install Strip */}
      <div className="relative z-10 w-full max-w-md mx-auto flex items-center justify-between px-4 pt-4">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FFFDF9]/85 border border-[#D8A33E]/50 px-3 py-1 text-[11px] font-bold text-[#5C141B] shadow-xs">
          <Utensils className="w-3.5 h-3.5 text-[#C68B20]" />
          <span>شركة مطاعم المذاق اليمني</span>
        </span>
        <PWAInstallButton compact />
      </div>

      {/* Centered Showcase Login Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-6">
        <div className="w-full max-w-[430px] rounded-3xl bg-[#FFFDF9]/96 border-2 border-[#E3CFA8] shadow-2xl shadow-[#3A140A]/20 overflow-hidden backdrop-blur-xs">
          {/* Brand Header */}
          <div className="px-6 pt-7 pb-4 flex flex-col items-center text-center bg-gradient-to-b from-[#FAF3E3] to-[#FFFDF9]">
            <BrandLogo size="lg" variant="light" />
            <div className="mt-3 w-full border-t border-b border-[#E8D7B5] py-2">
              <p className="text-xs sm:text-sm font-bold text-[#2A140B]">
                إنتاج المذاق · فريق الإنتاج والرقابة التشغيلية
              </p>
            </div>
          </div>

          {/* Auth Form Body */}
          <div className="px-6 pb-7 pt-2">
            {!isStaticBootstrapped ? (
              <form onSubmit={handleBootstrap} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-lg font-extrabold font-display text-[#2A140B]">
                    إعداد رموز الدخول الأولية
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#8E1622]/10 px-2.5 py-0.5 text-[11px] font-bold text-[#8E1622]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#C68B20]" />
                    <span>التشغيل الأول</span>
                  </span>
                </div>

                <p className="text-xs text-[#6A4A38] leading-relaxed">
                  يرجى تعيين رمز دخول مدير النظام، ويمكنك تحديد رمز دخول أولي لفريق الإنتاج
                  والمشرفين أو تعديله لاحقاً من لوحة الإدارة.
                </p>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                    {error}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    رمز دخول مدير النظام *
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="6 أحرف أو أرقام على الأقل"
                      required
                      minLength={6}
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/50 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6A4A38] hover:text-[#2A140B]"
                      aria-label="إظهار أو إخفاء رمز الدخول"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    رمز الدخول الأولي لفريق الإنتاج والمشرفين (اختياري)
                  </label>
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={teamPassword}
                    onChange={(e) => setTeamPassword(e.target.value)}
                    placeholder="اتركه فارغاً لاستخدام نفس رمز الدخول مؤقتاً"
                    className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/50 px-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-gradient-to-l from-[#650E17] to-[#7A111B] py-3 text-sm font-bold text-[#FFF8EA] hover:from-[#520A11] hover:to-[#660E17] border border-[#D8A33E]/45 transition disabled:opacity-60 min-h-[46px] shadow-md shadow-[#650E17]/20"
                >
                  {loading ? 'جاري التفعيل...' : 'تفعيل إنتاج المذاق والدخول'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h1 className="text-lg font-extrabold font-display text-[#2A140B]">
                    تسجيل الدخول
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#FAF3E3] border border-[#DFC99E] px-2.5 py-0.5 text-[11px] font-bold text-[#6A4A38]">
                    <Lock className="w-3 h-3 text-[#C68B20]" />
                    <span>فريق الإنتاج</span>
                  </span>
                </div>

                {error && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                    {error}
                  </div>
                )}

                {visibleAccounts.length > 0 && (
                  <div>
                    <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                      الحساب الوظيفي المسجل
                    </label>
                    <select
                      value={
                        visibleAccounts.some((acc) => acc.username === username) ? username : ''
                      }
                      onChange={(e) => setUsername(e.target.value)}
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/55 px-3.5 py-2.5 text-sm font-medium text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    >
                      <option value="">-- اختر الحساب الوظيفي --</option>
                      {visibleAccounts.map((acc) => (
                        <option key={acc.username} value={acc.username}>
                          {acc.fullName} — ({ROLE_LABELS[acc.role]})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    اسم المستخدم
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      dir="ltr"
                      placeholder="أدخل اسم المستخدم"
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/45 pl-3.5 pr-10 py-2.5 text-sm text-left font-mono-num text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    />
                    <User className="w-4 h-4 text-[#7A111B]/75 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-[#4A1C16] mb-1">
                    رمز الدخول
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      placeholder="رمز الدخول"
                      className="w-full rounded-xl border border-[#D9C39A] bg-[#FAF3E3]/45 pl-10 pr-3.5 py-2.5 text-sm text-[#2A140B] focus:border-[#7A111B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D8A33E]/35"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6A4A38] hover:text-[#2A140B]"
                      aria-label="إظهار أو إخفاء رمز الدخول"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-gradient-to-l from-[#650E17] to-[#7A111B] py-3 text-sm font-bold text-[#FFF8EA] hover:from-[#520A11] hover:to-[#660E17] border border-[#D8A33E]/45 transition disabled:opacity-60 min-h-[46px] shadow-md shadow-[#650E17]/20"
                >
                  {loading ? 'جاري التحقق...' : 'الدخول'}
                </button>
              </form>
            )}
          </div>
        </div>
      </main>

      {/* Bottom Copyright & Identity Footer */}
      <footer className="relative z-10 w-full px-4 pb-5 pt-2 text-center">
        <p className="text-xs font-semibold text-[#3B190C]">
          بواسطة /هيثم جياش
        </p>
      </footer>
    </div>
  );
};
