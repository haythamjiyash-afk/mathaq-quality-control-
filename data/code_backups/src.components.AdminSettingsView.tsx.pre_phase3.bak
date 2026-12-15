import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Download,
  Plus,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import { DEFAULT_EMPLOYEE_RATING_THRESHOLDS } from '../../shared/calculations';
import type {
  AuditLogEntry,
  AuthUser,
  Department,
  EvaluationCriterion,
  SupervisorSummary,
  SystemSettings,
  UserRole,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { EmployeeManagementView } from './EmployeeManagementView';

type AdminTab = 'departments' | 'employees' | 'users' | 'settings' | 'backup';

const DEFAULT_ADMIN_USER: AuthUser = {
  id: 1,
  username: 'admin',
  fullName: 'مدير النظام',
  role: 'admin',
  supervisorId: null,
  isActive: true,
};

export const AdminSettingsView: React.FC<{ user?: AuthUser }> = ({ user }) => {
  const [tab, setTab] = useState<AdminTab>('departments');
  const [departments, setDepartments] = useState<Department[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorSummary[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Criteria Management State
  const [selectedDeptId, setSelectedDeptId] = useState<number | null>(null);
  const [criteria, setCriteria] = useState<EvaluationCriterion[]>([]);
  const [newCritTitle, setNewCritTitle] = useState('');
  const [newCritDesc, setNewCritDesc] = useState('');
  const [newCritRequired, setNewCritRequired] = useState(true);
  const [editingCrit, setEditingCrit] = useState<EvaluationCriterion | null>(null);

  // New Department State
  const [newDeptName, setNewDeptName] = useState('');
  const [newDeptSupervisorId, setNewDeptSupervisorId] = useState('');
  const [newDeptTargetCount, setNewDeptTargetCount] = useState('9');

  // New User State
  const [newUserUsername, setNewUserUsername] = useState('');
  const [newUserFullName, setNewUserFullName] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('supervisor');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [newUserDeptIds, setNewUserDeptIds] = useState<number[]>([]);

  // Edit User Modal
  const [editingUser, setEditingUser] = useState<any | null>(null);
  const [editUserPassword, setEditUserPassword] = useState('');

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = async () => {
    try {
      const [deptRes, supRes, usrRes, setRes, logRes] = await Promise.all([
        apiRequest<{ departments?: Department[] }>('/api/departments?includeInactive=true'),
        apiRequest<{ supervisors?: SupervisorSummary[] }>('/api/supervisors'),
        apiRequest<{ users?: any[]; accounts?: any[] }>('/api/admin/users'),
        apiRequest<{ settings?: SystemSettings | null }>('/api/settings'),
        apiRequest<{ logs?: AuditLogEntry[] }>('/api/admin/audit-logs'),
      ]);

      const safeDepts = Array.isArray(deptRes?.departments) ? deptRes.departments : [];
      const safeSups = Array.isArray(supRes?.supervisors) ? supRes.supervisors : [];
      const rawUsers = Array.isArray(usrRes?.users)
        ? usrRes.users
        : Array.isArray(usrRes?.accounts)
        ? usrRes.accounts
        : [];
      const safeLogs = Array.isArray(logRes?.logs) ? logRes.logs : [];

      setDepartments(safeDepts);
      setSupervisors(safeSups);
      setUsers(rawUsers);
      setSettings(setRes?.settings ?? null);
      setAuditLogs(safeLogs);

      if (!selectedDeptId && safeDepts.length > 0) {
        setSelectedDeptId(safeDepts[0].id);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات الإدارة');
    }
  };

  const loadCriteria = async (deptId: number) => {
    try {
      const res = await apiRequest<{ criteria?: EvaluationCriterion[] }>(
        `/api/departments/${deptId}/criteria`
      );
      setCriteria(Array.isArray(res?.criteria) ? res.criteria : []);
    } catch (err: any) {
      setCriteria([]);
      setError(err?.message || 'تعذر تحميل المعايير');
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  useEffect(() => {
    if (selectedDeptId) loadCriteria(selectedDeptId);
  }, [selectedDeptId]);

  const notifySuccess = (msg: string) => {
    setError(null);
    setMessage(msg);
    setTimeout(() => setMessage(null), 4000);
  };

  const handleCreateDept = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDeptName.trim()) return;
    try {
      await apiRequest('/api/departments', {
        method: 'POST',
        body: JSON.stringify({
          name: newDeptName.trim(),
          supervisorId: newDeptSupervisorId ? Number(newDeptSupervisorId) : null,
          targetCriteriaCount: Number(newDeptTargetCount) || 9,
        }),
      });
      setNewDeptName('');
      await loadAll();
      notifySuccess('تم إضافة القسم الجديد بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر إضافة القسم');
    }
  };

  const handleUpdateDept = async (dept: Department, patch: Partial<Department>) => {
    try {
      await apiRequest(`/api/departments/${dept.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: patch.name ?? dept.name,
          isActive: patch.isActive ?? dept.isActive,
          supervisorId: patch.supervisorId !== undefined ? patch.supervisorId : dept.supervisorId,
          targetCriteriaCount: patch.targetCriteriaCount ?? dept.targetCriteriaCount,
        }),
      });
      await loadAll();
      notifySuccess(`تم تحديث قسم ${dept.name}`);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث القسم');
    }
  };

  const handleAddCriterion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDeptId || !newCritTitle.trim()) return;
    try {
      await apiRequest(`/api/departments/${selectedDeptId}/criteria`, {
        method: 'POST',
        body: JSON.stringify({
          title: newCritTitle.trim(),
          description: newCritDesc.trim(),
          isRequired: newCritRequired,
        }),
      });
      setNewCritTitle('');
      setNewCritDesc('');
      await loadCriteria(selectedDeptId);
      await loadAll();
      notifySuccess('تمت إضافة المعيار الجديد');
    } catch (err: any) {
      setError(err?.message || 'تعذر إضافة المعيار');
    }
  };

  const handleSaveCriterionEdit = async () => {
    if (!editingCrit || !selectedDeptId) return;
    try {
      await apiRequest(`/api/criteria/${editingCrit.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: editingCrit.title,
          description: editingCrit.description,
          isRequired: editingCrit.isRequired,
        }),
      });
      setEditingCrit(null);
      await loadCriteria(selectedDeptId);
      notifySuccess('تم تحديث المعيار دون التأثير على التقارير التاريخية');
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ تعديل المعيار');
    }
  };

  const handleDeleteCriterion = async (critId: number) => {
    if (!selectedDeptId) return;
    try {
      await apiRequest(`/api/criteria/${critId}`, { method: 'DELETE' });
      await loadCriteria(selectedDeptId);
      await loadAll();
      notifySuccess('تم إزالة المعيار من القالب الحالي مع حفظ نسخه في التقارير القديمة');
    } catch (err: any) {
      setError(err?.message || 'تعذر حذف المعيار');
    }
  };

  const handleMoveCriterion = async (index: number, direction: -1 | 1) => {
    if (!selectedDeptId) return;
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= criteria.length) return;
    const reordered = [...criteria];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIndex, 0, moved);
    setCriteria(reordered);
    try {
      await apiRequest(`/api/departments/${selectedDeptId}/criteria/reorder`, {
        method: 'PUT',
        body: JSON.stringify({ orderedIds: reordered.map((c) => c.id) }),
      });
    } catch (err: any) {
      setError(err?.message || 'تعذر إعادة ترتيب المعايير');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiRequest('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          username: newUserUsername,
          fullName: newUserFullName,
          role: newUserRole,
          password: newUserPassword,
          departmentIds: newUserRole === 'supervisor' ? newUserDeptIds : [],
        }),
      });
      setNewUserUsername('');
      setNewUserFullName('');
      setNewUserPassword('');
      setNewUserDeptIds([]);
      await loadAll();
      notifySuccess('تم إنشاء الحساب الوظيفي بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر إنشاء الحساب');
    }
  };

  const handleSaveUserEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    try {
      await apiRequest(`/api/admin/users/${editingUser.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          fullName: editingUser.fullName,
          role: editingUser.role,
          isActive: editingUser.isActive,
          password: editUserPassword.trim() || undefined,
          departmentIds: editingUser.role === 'supervisor' ? editingUser.departmentIds : [],
        }),
      });
      setEditingUser(null);
      setEditUserPassword('');
      await loadAll();
      notifySuccess('تم تحديث بيانات المستخدم وتوزيع الأقسام');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث بيانات المستخدم');
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    try {
      const res = await apiRequest<{ settings?: SystemSettings }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      if (res?.settings) {
        setSettings(res.settings);
      }
      notifySuccess('تم حفظ إعدادات النظام وتصنيفات الأداء');
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ الإعدادات');
    }
  };

  const handleDownloadBackup = async () => {
    try {
      const backup = await apiRequest<any>('/api/admin/backup');
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `almathaq_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      notifySuccess('تم تنزيل ملف النسخة الاحتياطية الكاملة');
    } catch (err: any) {
      setError(err?.message || 'تعذر تنزيل النسخة الاحتياطية');
    }
  };

  const handleRestoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      await apiRequest('/api/admin/restore', {
        method: 'POST',
        body: JSON.stringify(parsed),
      });
      await loadAll();
      notifySuccess('تمت استعادة البيانات من النسخة الاحتياطية بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر استعادة النسخة الاحتياطية');
    } finally {
      e.target.value = '';
    }
  };

  const safeDepartments = Array.isArray(departments) ? departments : [];
  const safeSupervisors = Array.isArray(supervisors) ? supervisors : [];
  const safeUsers = Array.isArray(users) ? users : [];
  const safeCriteria = Array.isArray(criteria) ? criteria : [];
  const safeAuditLogs = Array.isArray(auditLogs) ? auditLogs : [];
  const safeThresholds = Array.isArray(settings?.ratingThresholds)
    ? settings.ratingThresholds
    : [];
  const safeEmployeeThresholds =
    Array.isArray(settings?.employeeRatingThresholds) && settings.employeeRatingThresholds.length > 0
      ? settings.employeeRatingThresholds
      : DEFAULT_EMPLOYEE_RATING_THRESHOLDS;

  const selectedDept = safeDepartments.find((d) => d.id === selectedDeptId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
          إدارة النظام والإعدادات
        </h1>
        <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
          إدارة الأقسام والمعايير، توزيع المشرفين، حدود التصنيف، والنسخ الاحتياطي
        </p>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 p-1.5 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8] w-fit">
        {(
          [
            { id: 'departments', label: 'الأقسام والمعايير' },
            { id: 'employees', label: 'إدارة الموظفين' },
            { id: 'users', label: 'المستخدمون والمشرفون' },
            { id: 'settings', label: 'إعدادات التقييم والتصنيف' },
            { id: 'backup', label: 'النسخ الاحتياطي وسجل التعديلات' },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
              tab === t.id
                ? 'bg-white text-[#9E1B2B] shadow-sm border border-[#E6DCC8]'
                : 'text-[#6B4B3A] hover:text-[#3B1E10]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {message && (
        <div className="rounded-xl border border-[#C88A1E]/50 bg-[#FDF6E7] px-4 py-3 text-xs font-semibold text-[#4A200D]">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B]">
          {error}
        </div>
      )}

      {tab === 'employees' && <EmployeeManagementView user={user || DEFAULT_ADMIN_USER} />}

      {/* TAB 1: Departments & Criteria */}
      {tab === 'departments' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Departments List & Add */}
          <div className="lg:col-span-5 space-y-4">
            <form
              onSubmit={handleCreateDept}
              className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs"
            >
              <h2 className="text-sm font-bold text-[#3B1E10]">إضافة قسم تشغيلي جديد</h2>
              <input
                type="text"
                required
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="اسم القسم الجديد..."
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newDeptSupervisorId}
                  onChange={(e) => setNewDeptSupervisorId(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                >
                  <option value="">-- تعيين مشرف --</option>
                  {safeSupervisors.map((s: any, idx: number) => (
                    <option key={s.id || s.supervisorId || idx} value={s.id || s.supervisorId || ''}>
                      {s.displayName || s.supervisorName}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={newDeptTargetCount}
                  onChange={(e) => setNewDeptTargetCount(e.target.value)}
                  placeholder="عدد المعايير"
                  className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#9E1B2B] py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                <Plus className="w-4 h-4 text-[#E5A93B]" />
                <span>إضافة القسم</span>
              </button>
            </form>

            <div className="bg-white rounded-xl border border-[#E6DCC8] divide-y divide-[#F2ECE0] max-h-[600px] overflow-y-auto shadow-xs">
              {safeDepartments.map((d) => {
                const isActive = d.isActive ?? (d as Department & { active?: boolean }).active ?? true;
                return (
                  <div
                    key={d.id}
                    className={`p-3.5 space-y-2 cursor-pointer transition ${
                      selectedDeptId === d.id
                        ? 'bg-[#FDF6E7] border-r-2 border-r-[#9E1B2B]'
                        : 'hover:bg-[#FAF7F0]'
                    }`}
                    onClick={() => setSelectedDeptId(d.id)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#3B1E10]">{d.name}</span>
                      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => handleUpdateDept(d, { isActive: !isActive })}
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-[#FAF7F0] text-[#6B4B3A] border-[#D8CBB3]'
                          }`}
                        >
                          {isActive ? 'مفعل' : 'موقوف'}
                        </button>
                      </div>
                    </div>
                    <div
                      className="flex items-center justify-between text-[11px] text-[#6B4B3A]"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <select
                        value={d.supervisorId || ''}
                        onChange={(e) =>
                          handleUpdateDept(d, {
                            supervisorId: e.target.value ? Number(e.target.value) : null,
                          })
                        }
                        className="rounded border border-[#D8CBB3] bg-white px-2 py-1 text-[11px] text-[#3B1E10]"
                      >
                        <option value="">بدون مشرف</option>
                        {safeSupervisors.map((s: any, idx: number) => (
                          <option
                            key={s.id || s.supervisorId || idx}
                            value={s.id || s.supervisorId || ''}
                          >
                            {s.displayName || s.supervisorName}
                          </option>
                        ))}
                      </select>
                      <span className="font-mono-num">
                        {d.criteriaCount ?? d.targetCriteriaCount ?? 9} / {d.targetCriteriaCount ?? 9} معيار
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Criteria Editor for Selected Department */}
          <div className="lg:col-span-7 space-y-4">
            {selectedDept ? (
              <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#F2ECE0] pb-3">
                  <div>
                    <h2 className="text-sm font-bold text-[#3B1E10]">
                      معايير التقييم لقسم: {selectedDept.name}
                    </h2>
                    <p className="text-[11px] text-[#6B4B3A]">
                      تعديل المعايير هنا لا يغير التقارير التاريخية المحفوظة مسبقًا
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-[#6B4B3A]">العدد المستهدف:</span>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={selectedDept.targetCriteriaCount ?? 9}
                      onChange={(e) =>
                        handleUpdateDept(selectedDept, {
                          targetCriteriaCount: Number(e.target.value) || 9,
                        })
                      }
                      className="w-16 rounded border border-[#D8CBB3] px-2 py-1 text-center font-mono-num text-xs"
                    />
                  </div>
                </div>

                {/* Criteria List */}
                <div className="divide-y divide-[#F2ECE0] border border-[#E6DCC8] rounded-xl overflow-hidden">
                  {safeCriteria.map((c, idx) => (
                    <div key={c.id} className="p-3 bg-white space-y-2">
                      {editingCrit?.id === c.id ? (
                        <div className="space-y-2">
                          <input
                            type="text"
                            value={editingCrit.title}
                            onChange={(e) =>
                              setEditingCrit({ ...editingCrit, title: e.target.value })
                            }
                            className="w-full rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-semibold focus:border-[#9E1B2B] focus:outline-none"
                          />
                          <textarea
                            rows={2}
                            value={editingCrit.description || ''}
                            onChange={(e) =>
                              setEditingCrit({ ...editingCrit, description: e.target.value })
                            }
                            className="w-full rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
                          />
                          <div className="flex items-center justify-between">
                            <label className="inline-flex items-center gap-1.5 text-xs text-[#4A200D]">
                              <input
                                type="checkbox"
                                checked={Boolean(editingCrit.isRequired)}
                                onChange={(e) =>
                                  setEditingCrit({ ...editingCrit, isRequired: e.target.checked })
                                }
                              />
                              <span>معيار إلزامي</span>
                            </label>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingCrit(null)}
                                className="px-3 py-1 text-xs rounded border border-[#D8CBB3] text-[#4A200D]"
                              >
                                إلغاء
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveCriterionEdit}
                                className="px-3 py-1 text-xs rounded bg-[#9E1B2B] text-white font-semibold"
                              >
                                حفظ
                              </button>
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-3">
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="font-mono-num font-bold text-[#9E1B2B]">
                                {idx + 1}.
                              </span>
                              <span className="font-bold text-[#3B1E10]">{c.title}</span>
                              {c.isRequired && (
                                <span className="text-[10px] text-[#9E1B2B] font-semibold">
                                  إلزامي
                                </span>
                              )}
                            </div>
                            {c.description && (
                              <p className="text-[11px] text-[#6B4B3A]">{c.description}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleMoveCriterion(idx, -1)}
                              disabled={idx === 0}
                              className="p-1.5 rounded hover:bg-[#FAF7F0] text-[#6B4B3A] disabled:opacity-30"
                              title="تحريك لأعلى"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveCriterion(idx, 1)}
                              disabled={idx === safeCriteria.length - 1}
                              className="p-1.5 rounded hover:bg-[#FAF7F0] text-[#6B4B3A] disabled:opacity-30"
                              title="تحريك لأسفل"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCrit(c)}
                              className="px-2 py-1 text-[11px] font-semibold text-[#4A200D] hover:bg-[#FAF7F0] rounded"
                            >
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteCriterion(c.id)}
                              className="p-1.5 rounded hover:bg-[#FDEEEF] text-[#9E1B2B]"
                              title="حذف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Add Criterion Form */}
                <form
                  onSubmit={handleAddCriterion}
                  className="bg-[#FAF7F0] rounded-xl p-4 space-y-2.5 border border-[#E6DCC8]"
                >
                  <h3 className="text-xs font-bold text-[#3B1E10]">إضافة معيار جديد للقسم</h3>
                  <input
                    type="text"
                    required
                    value={newCritTitle}
                    onChange={(e) => setNewCritTitle(e.target.value)}
                    placeholder="اسم المعيار الواضح..."
                    className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={newCritDesc}
                    onChange={(e) => setNewCritDesc(e.target.value)}
                    placeholder="وصف ما الذي يتم تقييمه في هذا المعيار..."
                    className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-1.5 text-xs text-[#4A200D]">
                      <input
                        type="checkbox"
                        checked={newCritRequired}
                        onChange={(e) => setNewCritRequired(e.target.checked)}
                      />
                      <span>سؤال إلزامي</span>
                    </label>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#E5A93B]" />
                      <span>إضافة المعيار</span>
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="bg-white rounded-xl border border-[#E6DCC8] p-8 text-center text-xs text-[#6B4B3A] shadow-xs">
                اختر قسمًا من القائمة لعرض وتعديل معاييره
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Users & Supervisors */}
      {tab === 'users' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreateUser}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <h2 className="text-sm font-bold text-[#3B1E10]">إضافة مستخدم أو مشرف قسم جديد</h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                dir="ltr"
                value={newUserUsername}
                onChange={(e) => setNewUserUsername(e.target.value)}
                placeholder="username"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num text-left focus:border-[#9E1B2B] focus:outline-none"
              />
              <input
                type="text"
                required
                value={newUserFullName}
                onChange={(e) => setNewUserFullName(e.target.value)}
                placeholder="الاسم الكامل بالعربية"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
              <select
                value={newUserRole}
                onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="supervisor">مشرف قسم</option>
                <option value="production_manager">مسؤول الإنتاج</option>
                <option value="hr">الموارد البشرية</option>
                <option value="admin">مدير النظام</option>
              </select>
              <input
                type="password"
                required
                minLength={6}
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                placeholder="كلمة المرور (6+ أحرف)"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            {newUserRole === 'supervisor' && (
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-[#4A200D]">
                  تعيين الأقسام التابعة للمشرف:
                </span>
                <div className="flex flex-wrap gap-2">
                  {safeDepartments.map((d) => {
                    const checked = newUserDeptIds.includes(d.id);
                    return (
                      <label
                        key={d.id}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                          checked
                            ? 'bg-[#FDF6E7] border-[#C88A1E] text-[#4A200D] font-semibold'
                            : 'bg-white border-[#E6DCC8] text-[#6B4B3A]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            if (e.target.checked) setNewUserDeptIds([...newUserDeptIds, d.id]);
                            else setNewUserDeptIds(newUserDeptIds.filter((id) => id !== d.id));
                          }}
                        />
                        <span>{d.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <span>إنشاء الحساب</span>
            </button>
          </form>

          {/* Users Table */}
          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">الاسم الكامل</th>
                  <th className="py-3 px-4 font-semibold">اسم المستخدم</th>
                  <th className="py-3 px-4 font-semibold">الصلاحية</th>
                  <th className="py-3 px-4 font-semibold">الأقسام المسندة</th>
                  <th className="py-3 px-4 font-semibold">الحالة</th>
                  <th className="py-3 px-4 font-semibold text-center">تعديل</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeUsers.map((u: any, idx: number) => {
                  const deptNames = Array.isArray(u?.departmentNames) ? u.departmentNames : [];
                  const isActive = u?.isActive ?? u?.active ?? true;
                  return (
                    <tr key={u?.id ?? idx} className="hover:bg-[#FAF7F0]/60">
                      <td className="py-3 px-4 font-bold text-[#3B1E10]">
                        {u?.fullName || u?.displayName || '—'}
                      </td>
                      <td className="py-3 px-4 font-mono-num text-[#6B4B3A]">{u?.username}</td>
                      <td className="py-3 px-4 text-[#4A200D]">
                        {u?.role === 'admin'
                          ? 'مدير النظام'
                          : u?.role === 'production_manager'
                          ? 'مسؤول الإنتاج'
                          : u?.role === 'hr'
                          ? 'الموارد البشرية'
                          : 'مشرف قسم'}
                      </td>
                      <td className="py-3 px-4 text-[#6B4B3A] max-w-sm">
                        {deptNames.length > 0 ? deptNames.join('، ') : 'جميع الأقسام / إداري'}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`text-xs font-semibold ${
                            isActive ? 'text-emerald-700' : 'text-[#9E1B2B]'
                          }`}
                        >
                          {isActive ? 'نشط' : 'موقوف'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingUser({ ...u, isActive });
                            setEditUserPassword('');
                          }}
                          className="rounded-md border border-[#D8CBB3] px-3 py-1 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                        >
                          تعديل
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {editingUser && (
            <div className="fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveUserEdit}
                className="w-full max-w-2xl bg-white rounded-2xl border border-[#E6DCC8] p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-xl"
              >
                <h3 className="text-base font-bold font-display text-[#3B1E10]">
                  تعديل الحساب: {editingUser.fullName}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                      الاسم الكامل
                    </label>
                    <input
                      type="text"
                      required
                      value={editingUser.fullName || ''}
                      onChange={(e) =>
                        setEditingUser({ ...editingUser, fullName: e.target.value })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A200D] mb-1">
                      كلمة مرور جديدة (اختياري)
                    </label>
                    <input
                      type="password"
                      minLength={6}
                      value={editUserPassword}
                      onChange={(e) => setEditUserPassword(e.target.value)}
                      placeholder="اتركه فارغًا للإبقاء"
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex items-end">
                    <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#4A200D] pb-2">
                      <input
                        type="checkbox"
                        checked={Boolean(editingUser.isActive)}
                        onChange={(e) =>
                          setEditingUser({ ...editingUser, isActive: e.target.checked })
                        }
                      />
                      <span>الحساب نشط</span>
                    </label>
                  </div>
                </div>

                {editingUser.role === 'supervisor' && (
                  <div className="space-y-2">
                    <span className="block text-xs font-semibold text-[#4A200D]">
                      الأقسام المسندة لهذا المشرف:
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {safeDepartments.map((d) => {
                        const curIds: number[] = Array.isArray(editingUser.departmentIds)
                          ? editingUser.departmentIds
                          : [];
                        const checked = curIds.includes(d.id);
                        return (
                          <label
                            key={d.id}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs cursor-pointer ${
                              checked
                                ? 'bg-[#FDF6E7] border-[#C88A1E] text-[#4A200D] font-semibold'
                                : 'bg-white border-[#E6DCC8] text-[#6B4B3A]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...curIds, d.id]
                                  : curIds.filter((id) => id !== d.id);
                                setEditingUser({ ...editingUser, departmentIds: next });
                              }}
                            />
                            <span>{d.name}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="rounded-lg border border-[#D8CBB3] px-4 py-2 text-xs font-semibold text-[#4A200D]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                  >
                    حفظ التغييرات
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Rating Thresholds & System Policies */}
      {tab === 'settings' && (
        settings ? (
          <form
            onSubmit={handleSaveSettings}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-5 max-w-3xl shadow-xs"
          >
            <div>
              <label className="block text-xs font-semibold text-[#4A200D] mb-1">اسم المنشأة</label>
              <input
                type="text"
                value={settings.facilityName || ''}
                onChange={(e) => setSettings({ ...settings, facilityName: e.target.value })}
                className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-sm focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>

            <div className="space-y-2 border-t border-[#F2ECE0] pt-4">
              <h3 className="text-sm font-bold text-[#3B1E10]">حدود تصنيف مستويات الأداء</h3>
              <div className="space-y-2">
                {safeThresholds.map((t: any, idx: number) => {
                  const colorValue =
                    t.color === '#15803D'
                      ? 'emerald'
                      : t.color === '#0F766E'
                        ? 'teal'
                        : t.color === '#1D4ED8'
                          ? 'blue'
                          : t.color === '#B45309'
                            ? 'amber'
                            : t.color === '#B91C1C'
                              ? 'red'
                              : t.color || 'emerald';
                  return (
                    <div key={t.id ?? idx} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center text-xs">
                      <input
                        type="text"
                        value={t.label || ''}
                        onChange={(e) => {
                          const next = [...safeThresholds];
                          next[idx] = { ...t, label: e.target.value };
                          setSettings({ ...settings, ratingThresholds: next });
                        }}
                        className="rounded-lg border border-[#D8CBB3] px-3 py-2"
                      />
                      <div className="flex items-center gap-2">
                        <span className="text-[#6B4B3A]">الحد الأدنى (من 10):</span>
                        <input
                          type="number"
                          step={0.5}
                          min={0}
                          max={10}
                          value={t.minScore ?? 0}
                          onChange={(e) => {
                            const next = [...safeThresholds];
                            next[idx] = { ...t, minScore: Number(e.target.value) };
                            setSettings({ ...settings, ratingThresholds: next });
                          }}
                          className="w-20 rounded-lg border border-[#D8CBB3] px-2 py-2 font-mono-num text-center"
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[#6B4B3A]">اللون:</span>
                        <select
                          value={colorValue}
                          onChange={(e) => {
                            const next = [...safeThresholds];
                            next[idx] = { ...t, color: e.target.value };
                            setSettings({ ...settings, ratingThresholds: next });
                          }}
                          className="rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-2 text-xs text-[#3B1E10]"
                        >
                          <option value="emerald">أخضر داكن</option>
                          <option value="teal">أخضر مائي</option>
                          <option value="blue">أزرق</option>
                          <option value="amber">برتقالي ذهبي</option>
                          <option value="red">أحمر</option>
                        </select>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 border-t border-[#F2ECE0] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#3B1E10]">
                  حدود تصنيف تقييم الموظفين اليومي (النسبة المئوية %)
                </h3>
                <span className="text-[11px] text-[#6B4B3A]">
                  تُحسب النسبة تلقائيًا من أصل 6 معايير (صح = 1، خطأ = 0)
                </span>
              </div>
              <div className="space-y-2">
                {safeEmployeeThresholds.map((t, idx) => (
                  <div key={t.id ?? idx} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-center text-xs">
                    <input
                      type="text"
                      value={t.label || ''}
                      onChange={(e) => {
                        const next = [...safeEmployeeThresholds];
                        next[idx] = { ...t, label: e.target.value };
                        setSettings({ ...settings, employeeRatingThresholds: next });
                      }}
                      className="rounded-lg border border-[#D8CBB3] px-3 py-2"
                    />
                    <div className="flex items-center gap-2">
                      <span className="text-[#6B4B3A]">الحد الأدنى (%):</span>
                      <input
                        type="number"
                        step={0.01}
                        min={0}
                        max={100}
                        value={t.minPercentage ?? 0}
                        onChange={(e) => {
                          const next = [...safeEmployeeThresholds];
                          next[idx] = { ...t, minPercentage: Number(e.target.value) };
                          setSettings({ ...settings, employeeRatingThresholds: next });
                        }}
                        className="w-24 rounded-lg border border-[#D8CBB3] px-2 py-2 font-mono-num text-center"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[#6B4B3A]">اللون:</span>
                      <select
                        value={t.color || 'blue'}
                        onChange={(e) => {
                          const next = [...safeEmployeeThresholds];
                          next[idx] = { ...t, color: e.target.value as any };
                          setSettings({ ...settings, employeeRatingThresholds: next });
                        }}
                        className="rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-2 text-xs text-[#3B1E10]"
                      >
                        <option value="emerald">أخضر داكن</option>
                        <option value="teal">أخضر مائي</option>
                        <option value="blue">أزرق</option>
                        <option value="amber">برتقالي ذهبي</option>
                        <option value="red">أحمر</option>
                      </select>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3 border-t border-[#F2ECE0] pt-4 text-xs text-[#4A200D]">
              <h3 className="text-sm font-bold text-[#3B1E10]">إعدادات الاعتماد التلقائي للتقارير</h3>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={settings.autoApprovalEnabled !== false}
                  onChange={(e) =>
                    setSettings({ ...settings, autoApprovalEnabled: e.target.checked })
                  }
                />
                <span>تفعيل الاعتماد التلقائي للتقارير المستوفية للشروط فور إرسالها</span>
              </label>

              <div className="flex flex-wrap items-center gap-3">
                <label className="text-[#4A200D] font-semibold">
                  حد الاعتماد التلقائي (الحد الأدنى للأداء العام من 10):
                </label>
                <input
                  type="number"
                  step={0.5}
                  min={0}
                  max={10}
                  value={settings.autoApprovalMinScore ?? 7.5}
                  onChange={(e) =>
                    setSettings({
                      ...settings,
                      autoApprovalMinScore: Math.max(0, Math.min(10, Number(e.target.value) || 0)),
                    })
                  }
                  className="w-24 rounded-lg border border-[#D8CBB3] px-2.5 py-1.5 font-mono-num text-center font-bold text-[#9E1B2B]"
                />
                <span className="text-[11px] text-[#6B4B3A]">
                  التقارير الأقل من هذا الحد أو التي تحتوي على مخالفة سلامة غذاء أو ملاحظة تستدعي تدخل مسؤول الإنتاج تُحوّل تلقائياً إلى «يحتاج إلى مراجعة».
                </span>
              </div>
            </div>

            <div className="space-y-2 border-t border-[#F2ECE0] pt-4 text-xs text-[#4A200D]">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(settings.allowSupervisorEditReturned)}
                  onChange={(e) =>
                    setSettings({ ...settings, allowSupervisorEditReturned: e.target.checked })
                  }
                />
                <span>السماح للمشرف بتعديل التقرير المُعاد لإجراء تصحيحي</span>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(settings.allowSupervisorEditApproved)}
                  onChange={(e) =>
                    setSettings({ ...settings, allowSupervisorEditApproved: e.target.checked })
                  }
                />
                <span>السماح للمشرف بتعديل التقرير بعد اعتماده (مع تسجيل سجل التدقيق)</span>
              </label>
            </div>

            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-xl bg-[#9E1B2B] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Save className="w-4 h-4 text-[#E5A93B]" />
              <span>حفظ الإعدادات</span>
            </button>
          </form>
        ) : (
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-6 text-center text-xs text-[#6B4B3A] max-w-3xl shadow-xs">
            جاري تحميل إعدادات النظام...
          </div>
        )
      )}

      {/* TAB 4: Backup & Restore & Audit Log */}
      {tab === 'backup' && (
        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">النسخ الاحتياطي واستعادة البيانات</h2>
              <p className="text-xs text-[#6B4B3A] mt-0.5">
                تنزيل نسخة احتياطية كاملة بصيغة JSON أو استعادة قاعدة البيانات بصلاحية مدير النظام
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="inline-flex items-center gap-2 rounded-xl bg-[#9E1B2B] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                <Download className="w-4 h-4 text-[#E5A93B]" />
                <span>تصدير نسخة احتياطية</span>
              </button>
              <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl border border-[#D8CBB3] bg-white px-4 py-2.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]">
                <Upload className="w-4 h-4 text-[#C88A1E]" />
                <span>استعادة من نسخة احتياطية</span>
                <input
                  type="file"
                  accept="application/json"
                  onChange={handleRestoreBackup}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            <div className="px-5 py-3.5 border-b border-[#E6DCC8]">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                سجل التعديلات والعمليات (Audit Log)
              </h3>
            </div>
            <div className="overflow-x-auto max-h-96">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-2.5 px-4">الوقت</th>
                    <th className="py-2.5 px-4">المستخدم</th>
                    <th className="py-2.5 px-4">العملية</th>
                    <th className="py-2.5 px-4">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {safeAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد عمليات مسجلة في سجل التعديلات حتى الآن
                      </td>
                    </tr>
                  ) : (
                    safeAuditLogs.map((log: any, idx: number) => (
                      <tr key={log?.id ?? idx} className="hover:bg-[#FAF7F0]/60">
                        <td className="py-2.5 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {log?.createdAt || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-semibold text-[#3B1E10] whitespace-nowrap">
                          {log?.userName || '—'}
                        </td>
                        <td className="py-2.5 px-4 font-mono-num text-[#9E1B2B] whitespace-nowrap">
                          {log?.action || '—'}
                        </td>
                        <td className="py-2.5 px-4 text-[#4A200D]">{log?.details || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
