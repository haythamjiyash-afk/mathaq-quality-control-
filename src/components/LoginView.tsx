import React, { useState } from 'react';
import { Lock, ShieldCheck, UserCheck, Eye, EyeOff } from 'lucide-react';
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

  const defaultAccounts: AccountOption[] =
    accounts.length > 0
      ? accounts
      : [
          { username: 'admin', fullName: 'مدير النظام', role: 'admin' },
          { username: 'manager', fullName: 'مسؤول الإنتاج', role: 'production_manager' },
          { username: 'supervisor', fullName: 'مشرف قسم', role: 'supervisor' },
        ];

  const [username, setUsername] = useState(defaultAccounts[0]?.username || 'admin');
  const [password, setPassword] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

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
      setError('يجب أن تكون كلمة مرور مدير النظام 6 أحرف على الأقل');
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
      setError('يرجى إدخال اسم المستخدم وكلمة المرور');
      return;
    }
    setLoading(true);
    try {
      const cleanUser = username.trim();
      const creds = getStoredCredentials();
      const matchedAccount = defaultAccounts.find((a) => a.username === cleanUser);

      // إذا لم تكن هناك كلمات مرور محفوظة مسبقاً على هذا المتصفح، نعتمد أول كلمة مرور يدخلها المستخدم محلياً
      if (!creds[cleanUser]) {
        creds[cleanUser] = password;
        localStorage.setItem(STORAGE_KEYS.credentials, JSON.stringify(creds));
      } else if (creds[cleanUser] !== password) {
        setError('كلمة المرور غير صحيحة');
        setLoading(false);
        return;
      }

      const role: UserRole =
        matchedAccount?.role || (cleanUser === 'admin' ? 'admin' : 'supervisor');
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
    <div className="min-h-screen bg-[#FAF7F0] flex flex-col lg:flex-row">
      {/* Right Visual Branding Panel */}
      <div className="relative lg:w-1/2 bg-[#3B1E10] text-[#FAF7F0] flex flex-col justify-between p-6 sm:p-10 lg:p-12 overflow-hidden border-b-4 lg:border-b-0 lg:border-l-4 border-[#C88A1E]">
        {!heroImgFailed && (
          <img
            src={`${import.meta.env.BASE_URL}src/assets/images/almathaq_identity_bg_1795881353881.jpg`}
            alt="إنتاج المذاق — مطاعم المذاق اليمني"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover object-center opacity-45"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#1E0C05]/95 via-[#3B1E10]/70 to-[#241007]/80" />

        <div className="relative z-10 flex items-center justify-between gap-4">
          <BrandLogo size="md" variant="dark" />
          <PWAInstallButton compact darkSurface />
        </div>

        <div className="relative z-10 my-8 lg:my-0 space-y-5 max-w-xl">
          <div className="inline-block px-3 py-1 rounded-lg bg-[#9E1B2B]/90 border border-[#C88A1E]/50 text-xs font-semibold text-[#FAF7F0]">
            إنتاج المذاق · فريق الإنتاج والرقابة التشغيلية
          </div>
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold font-display leading-snug text-balance text-[#FAF7F0]">
            إنتاج المذاق — متابعة وجودة فريق الإنتاج في مطاعم المذاق اليمني
          </h1>
          <p className="text-sm sm:text-base text-[#E6DCC8]/90 leading-relaxed">
            منصة متكاملة لفريق الإنتاج في شركة مطاعم المذاق اليمني لمتابعة جودة الأداء اليومي،
            الالتزام، النظافة، وسرعة التجهيز عبر أقسام المضغوط، الشواية، تجميع الأرز، السفري،
            المطبخ المركزي، والفحم والمضبي، مع حساب النتائج والمتوسطات وتوثيق الملاحظات
            والإجراءات التصحيحية بدقة وموثوقية.
          </p>
          <div className="grid grid-cols-3 gap-3 pt-4 border-t border-[#C88A1E]/30 text-xs">
            <div>
              <div className="font-mono-num text-xl font-bold text-[#E5A93B]">19</div>
              <div className="text-[#E6DCC8]/80">قسمًا تشغيليًا</div>
            </div>
            <div>
              <div className="font-mono-num text-xl font-bold text-[#E5A93B]">171</div>
              <div className="text-[#E6DCC8]/80">معيار تقييم متخصص</div>
            </div>
            <div>
              <div className="font-mono-num text-xl font-bold text-[#E5A93B]">100%</div>
              <div className="text-[#E6DCC8]/80">حسابات ونسخ تاريخية</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-[#E5A93B]/85 font-medium">
          إنتاج المذاق · شركة مطاعم المذاق اليمني — الجودة والانضباط التشغيلي
        </div>
      </div>

      {/* Left Auth Form Panel */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md bg-white rounded-2xl border border-[#E6DCC8] p-6 sm:p-8 shadow-sm space-y-6">
          <div className="flex items-center justify-center pb-4 border-b border-[#F2ECE0]">
            <BrandLogo size="lg" variant="light" />
          </div>

          {!isStaticBootstrapped ? (
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-bold text-[#9E1B2B]">
                  <ShieldCheck className="w-4 h-4 text-[#C88A1E]" />
                  <span>التشغيل الأول لإنتاج المذاق</span>
                </div>
                <h2 className="text-xl font-bold font-display text-[#2A150B]">
                  إعداد كلمات المرور الأولية
                </h2>
                <p className="text-xs text-[#6B4B3A] leading-relaxed">
                  لضمان أمان النظام، يرجى تعيين كلمة مرور مدير النظام (ويمكنك تعيين كلمة مرور موحدة
                  أولية لفريق الإنتاج والمشرفين ثم تعديلها لاحقًا من لوحة الإدارة).
                </p>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                  كلمة مرور مدير النظام (admin) *
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="6 أحرف أو أرقام على الأقل"
                    required
                    minLength={6}
                    className="w-full rounded-xl border border-[#D8CBB3] bg-[#FAF7F0]/40 px-3.5 py-2.5 text-sm focus:border-[#9E1B2B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#9E1B2B]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6B4B3A] hover:text-[#2A150B]"
                    aria-label="إظهار أو إخفاء كلمة المرور"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                  كلمة المرور الأولية لفريق الإنتاج والمشرفين (اختياري)
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={teamPassword}
                  onChange={(e) => setTeamPassword(e.target.value)}
                  placeholder="اتركه فارغًا لاستخدام نفس كلمة المرور مؤقتًا"
                  className="w-full rounded-xl border border-[#D8CBB3] bg-[#FAF7F0]/40 px-3.5 py-2.5 text-sm focus:border-[#9E1B2B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#9E1B2B]/15"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#9E1B2B] py-3 text-sm font-semibold text-white hover:bg-[#7F1422] transition disabled:opacity-60 min-h-[46px] shadow-sm"
              >
                {loading ? 'جاري التفعيل...' : 'تفعيل إنتاج المذاق والدخول كمدير النظام'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-xs font-bold text-[#9E1B2B]">
                  <Lock className="w-4 h-4 text-[#C88A1E]" />
                  <span>بوابة دخول فريق الإنتاج</span>
                </div>
                <h2 className="text-xl font-bold font-display text-[#2A150B]">
                  تسجيل الدخول إلى إنتاج المذاق
                </h2>
                <p className="text-xs text-[#6B4B3A]">
                  اختر حسابك الوظيفي في فريق الإنتاج وأدخل كلمة المرور للمتابعة
                </p>
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                  {error}
                </div>
              )}

              {defaultAccounts.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                    الحساب الوظيفي المسجل
                  </label>
                  <select
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full rounded-xl border border-[#D8CBB3] bg-[#FAF7F0]/50 px-3.5 py-2.5 text-sm text-[#2A150B] focus:border-[#9E1B2B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#9E1B2B]/15"
                  >
                    {defaultAccounts.map((acc) => (
                      <option key={acc.username} value={acc.username}>
                        {acc.fullName} — ({ROLE_LABELS[acc.role]})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                  اسم المستخدم
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    required
                    dir="ltr"
                    className="w-full rounded-xl border border-[#D8CBB3] bg-[#FAF7F0]/40 px-3.5 py-2.5 text-sm text-left font-mono-num text-[#2A150B] focus:border-[#9E1B2B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#9E1B2B]/15"
                  />
                  <UserCheck className="w-4 h-4 text-[#8C6D58] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A200D] mb-1.5">
                  كلمة المرور
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    placeholder="أدخل كلمة المرور"
                    className="w-full rounded-xl border border-[#D8CBB3] bg-[#FAF7F0]/40 px-3.5 py-2.5 text-sm text-[#2A150B] focus:border-[#9E1B2B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#9E1B2B]/15"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6B4B3A] hover:text-[#2A150B]"
                    aria-label="إظهار أو إخفاء كلمة المرور"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#9E1B2B] py-3 text-sm font-semibold text-white hover:bg-[#7F1422] transition disabled:opacity-60 min-h-[46px] shadow-sm"
              >
                {loading ? 'جاري التحقق...' : 'تسجيل الدخول'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
