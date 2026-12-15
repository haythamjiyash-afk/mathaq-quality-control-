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
  FoodSafetyPolicyConfig,
  HygieneCategory,
  HygieneChecklistTemplate,
  Product,
  SupervisorSummary,
  SystemSettings,
  TemperatureCheckpoint,
  TemperatureCheckpointCategory,
  UserRole,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { HYGIENE_CATEGORY_AR, TEMP_CATEGORY_AR } from '../lib/exportUtils';
import { EmployeeManagementView } from './EmployeeManagementView';

export type AdminTab =
  | 'departments'
  | 'products'
  | 'food_safety'
  | 'employees'
  | 'users'
  | 'settings'
  | 'backup';

const DEFAULT_ADMIN_USER: AuthUser = {
  id: 1,
  username: 'admin',
  fullName: 'مدير النظام',
  role: 'admin',
  supervisorId: null,
  isActive: true,
};

export const AdminSettingsView: React.FC<{ user?: AuthUser; initialTab?: AdminTab }> = ({
  user,
  initialTab = 'departments',
}) => {
  const [tab, setTab] = useState<AdminTab>(initialTab);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorSummary[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);

  // Products Management State
  const [products, setProducts] = useState<Product[]>([]);
  const [productDeptFilter, setProductDeptFilter] = useState<string>('');
  const [newProdDeptId, setNewProdDeptId] = useState<string>('');
  const [newProdName, setNewProdName] = useState('');
  const [newProdUnit, setNewProdUnit] = useState('');
  const [newProdCode, setNewProdCode] = useState('');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Food Safety Settings State (Admin-only configurable policy, checkpoints, hygiene templates)
  const [fsPolicy, setFsPolicy] = useState<FoodSafetyPolicyConfig>({
    defaultUnit: '°C',
    requireHygieneCheckDaily: true,
    dailyCutoffTime: '',
  });
  const [checkpoints, setCheckpoints] = useState<TemperatureCheckpoint[]>([]);
  const [cpDeptFilter, setCpDeptFilter] = useState<string>('');
  const [newCpDeptId, setNewCpDeptId] = useState<string>('');
  const [newCpName, setNewCpName] = useState('');
  const [newCpCategory, setNewCpCategory] = useState<TemperatureCheckpointCategory>('chiller');
  const [newCpMinLimit, setNewCpMinLimit] = useState('');
  const [newCpMaxLimit, setNewCpMaxLimit] = useState('');
  const [newCpUnit, setNewCpUnit] = useState('°C');
  const [newCpExpectedPerDay, setNewCpExpectedPerDay] = useState('1');
  const [editingCheckpoint, setEditingCheckpoint] = useState<{
    id: number;
    name: string;
    category: TemperatureCheckpointCategory;
    minLimit: string;
    maxLimit: string;
    unit: string;
    expectedChecksPerDay: string;
    isActive: boolean;
  } | null>(null);

  const [hygieneTemplates, setHygieneTemplates] = useState<HygieneChecklistTemplate[]>([]);
  const [newTplDeptId, setNewTplDeptId] = useState<string>('');
  const [newTplCategory, setNewTplCategory] = useState<HygieneCategory>('surfaces_equipment');
  const [newTplTitle, setNewTplTitle] = useState('');
  const [newTplOrder, setNewTplOrder] = useState('1');
  const [editingTemplate, setEditingTemplate] = useState<HygieneChecklistTemplate | null>(null);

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
      const [deptRes, supRes, usrRes, setRes, logRes, prodRes, fsPolRes, fsCpRes, fsTplRes] =
        await Promise.all([
          apiRequest<{ departments?: Department[] }>('/api/departments?includeInactive=true'),
          apiRequest<{ supervisors?: SupervisorSummary[] }>('/api/supervisors'),
          apiRequest<{ users?: any[]; accounts?: any[] }>('/api/admin/users'),
          apiRequest<{ settings?: SystemSettings | null }>('/api/settings'),
          apiRequest<{ logs?: AuditLogEntry[] }>('/api/admin/audit-logs'),
          apiRequest<{ products?: Product[] }>('/api/products?includeInactive=true'),
          apiRequest<{ policy?: FoodSafetyPolicyConfig }>('/api/food-safety/policy'),
          apiRequest<{ checkpoints?: TemperatureCheckpoint[] }>(
            '/api/food-safety/checkpoints?includeInactive=true'
          ),
          apiRequest<{ templates?: HygieneChecklistTemplate[] }>(
            '/api/food-safety/hygiene-templates?includeInactive=true'
          ),
        ]);

      const safeDepts = Array.isArray(deptRes?.departments) ? deptRes.departments : [];
      const safeSups = Array.isArray(supRes?.supervisors) ? supRes.supervisors : [];
      const rawUsers = Array.isArray(usrRes?.users)
        ? usrRes.users
        : Array.isArray(usrRes?.accounts)
        ? usrRes.accounts
        : [];
      const safeLogs = Array.isArray(logRes?.logs) ? logRes.logs : [];
      const safeProds = Array.isArray(prodRes?.products) ? prodRes.products : [];

      setDepartments(safeDepts);
      setSupervisors(safeSups);
      setUsers(rawUsers);
      setSettings(setRes?.settings ?? null);
      setAuditLogs(safeLogs);
      setProducts(safeProds);
      if (fsPolRes?.policy) {
        setFsPolicy(fsPolRes.policy);
        setNewCpUnit(fsPolRes.policy.defaultUnit || '°C');
      }
      setCheckpoints(Array.isArray(fsCpRes?.checkpoints) ? fsCpRes.checkpoints : []);
      setHygieneTemplates(Array.isArray(fsTplRes?.templates) ? fsTplRes.templates : []);

      if (!selectedDeptId && safeDepts.length > 0) {
        setSelectedDeptId(safeDepts[0].id);
      }
      if (!newProdDeptId && safeDepts.length > 0) {
        setNewProdDeptId(String(safeDepts[0].id));
      }
      if (!newCpDeptId && safeDepts.length > 0) {
        setNewCpDeptId(String(safeDepts[0].id));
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
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (selectedDeptId) loadCriteria(selectedDeptId);
  }, [selectedDeptId]);

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProdDeptId || !newProdName.trim()) return;
    try {
      await apiRequest('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          departmentId: Number(newProdDeptId),
          name: newProdName.trim(),
          unit: newProdUnit.trim(),
          code: newProdCode.trim(),
        }),
      });
      setNewProdName('');
      setNewProdUnit('');
      setNewProdCode('');
      await loadAll();
      notifySuccess('تم إضافة المنتج بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر إضافة المنتج');
    }
  };

  const handleSaveProductEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    try {
      await apiRequest(`/api/products/${editingProduct.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          departmentId: editingProduct.departmentId,
          name: editingProduct.name.trim(),
          unit: editingProduct.unit.trim(),
          code: editingProduct.code.trim(),
          isActive: editingProduct.isActive,
        }),
      });
      setEditingProduct(null);
      await loadAll();
      notifySuccess('تم تحديث بيانات المنتج');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث بيانات المنتج');
    }
  };

  const handleToggleProductActive = async (prod: Product) => {
    try {
      await apiRequest(`/api/products/${prod.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !prod.isActive }),
      });
      await loadAll();
      notifySuccess(`تم ${prod.isActive ? 'إيقاف' : 'تفعيل'} المنتج ${prod.name}`);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة المنتج');
    }
  };

  const notifySuccess = (msg: string) => {
    setError(null);
    setMessage(msg);
    setTimeout(() => setMessage(null), 4000);
  };

  const handleSaveFoodSafetyPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiRequest<{ policy: FoodSafetyPolicyConfig }>('/api/food-safety/policy', {
        method: 'PUT',
        body: JSON.stringify(fsPolicy),
      });
      if (res?.policy) setFsPolicy(res.policy);
      notifySuccess('تم حفظ سياسة سلامة الغذاء والجودة');
    } catch (err: any) {
      setError(err?.message || 'تعذر حفظ سياسة سلامة الغذاء');
    }
  };

  const handleCreateCheckpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCpDeptId || !newCpName.trim()) return;
    try {
      await apiRequest('/api/food-safety/checkpoints', {
        method: 'POST',
        body: JSON.stringify({
          departmentId: Number(newCpDeptId),
          name: newCpName.trim(),
          category: newCpCategory,
          minLimit: newCpMinLimit.trim() === '' ? null : Number(newCpMinLimit),
          maxLimit: newCpMaxLimit.trim() === '' ? null : Number(newCpMaxLimit),
          unit: newCpUnit.trim() || fsPolicy.defaultUnit || '°C',
          expectedChecksPerDay: Number(newCpExpectedPerDay) || 1,
        }),
      });
      setNewCpName('');
      setNewCpMinLimit('');
      setNewCpMaxLimit('');
      await loadAll();
      notifySuccess('تمت إضافة نقطة قياس الحرارة بنجاح');
    } catch (err: any) {
      setError(err?.message || 'تعذر إضافة نقطة قياس الحرارة');
    }
  };

  const handleSaveCheckpointEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCheckpoint) return;
    try {
      await apiRequest(`/api/food-safety/checkpoints/${editingCheckpoint.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editingCheckpoint.name.trim(),
          category: editingCheckpoint.category,
          minLimit: editingCheckpoint.minLimit.trim() === '' ? null : Number(editingCheckpoint.minLimit),
          maxLimit: editingCheckpoint.maxLimit.trim() === '' ? null : Number(editingCheckpoint.maxLimit),
          unit: editingCheckpoint.unit.trim() || '°C',
          expectedChecksPerDay: Number(editingCheckpoint.expectedChecksPerDay) || 0,
          isActive: editingCheckpoint.isActive,
        }),
      });
      setEditingCheckpoint(null);
      await loadAll();
      notifySuccess('تم تحديث نقطة قياس الحرارة وحدودها');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث نقطة قياس الحرارة');
    }
  };

  const handleToggleCheckpointActive = async (cp: TemperatureCheckpoint) => {
    try {
      await apiRequest(`/api/food-safety/checkpoints/${cp.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !cp.isActive }),
      });
      await loadAll();
      notifySuccess(`تم ${cp.isActive ? 'إيقاف' : 'تفعيل'} نقطة القياس ${cp.name}`);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة نقطة القياس');
    }
  };

  const handleCreateHygieneTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTplTitle.trim()) return;
    try {
      await apiRequest('/api/food-safety/hygiene-templates', {
        method: 'POST',
        body: JSON.stringify({
          departmentId: newTplDeptId ? Number(newTplDeptId) : null,
          category: newTplCategory,
          title: newTplTitle.trim(),
          sortOrder: Number(newTplOrder) || 1,
        }),
      });
      setNewTplTitle('');
      await loadAll();
      notifySuccess('تم إضافة بند فحص النظافة');
    } catch (err: any) {
      setError(err?.message || 'تعذر إضافة بند فحص النظافة');
    }
  };

  const handleSaveTemplateEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTemplate) return;
    try {
      await apiRequest(`/api/food-safety/hygiene-templates/${editingTemplate.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          departmentId: editingTemplate.departmentId,
          category: editingTemplate.category,
          title: editingTemplate.title.trim(),
          sortOrder: editingTemplate.sortOrder,
          isActive: editingTemplate.isActive,
        }),
      });
      setEditingTemplate(null);
      await loadAll();
      notifySuccess('تم تحديث بند فحص النظافة');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث بند فحص النظافة');
    }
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
            { id: 'products', label: 'المنتجات' },
            { id: 'food_safety', label: 'سلامة الغذاء والجودة' },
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

      {tab === 'food_safety' && (
        <div className="space-y-6">
          {/* 1. Policy Config */}
          <form
            onSubmit={handleSaveFoodSafetyPolicy}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">سياسة سلامة الغذاء والجودة العامة</h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                لا تُفرض أي حدود حرارية رقمية افتراضياً في النظام؛ تُضبط جميع الحدود لكل نقطة قياس أدناه وفق سياسة المنشأة.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                  وحدة القياس الافتراضية
                </label>
                <input
                  type="text"
                  value={fsPolicy.defaultUnit}
                  onChange={(e) => setFsPolicy({ ...fsPolicy, defaultUnit: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                  وقت القطع اليومي للمتابعة (اختياري)
                </label>
                <input
                  type="time"
                  value={fsPolicy.dailyCutoffTime}
                  onChange={(e) => setFsPolicy({ ...fsPolicy, dailyCutoffTime: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                />
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A200D] py-2">
                <input
                  type="checkbox"
                  checked={fsPolicy.requireHygieneCheckDaily}
                  onChange={(e) =>
                    setFsPolicy({ ...fsPolicy, requireHygieneCheckDaily: e.target.checked })
                  }
                />
                <span>طلب فحص نظافة يومي للأقسام</span>
              </label>
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Save className="w-4 h-4 text-[#E5A93B]" />
              <span>حفظ السياسة</span>
            </button>
          </form>

          {/* 2. Temperature Checkpoints */}
          <form
            onSubmit={handleCreateCheckpoint}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">إضافة نقطة قياس حرارة (ثلاجة / حفظ / تسخين)</h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                اترك الحد الأدنى والحد الأقصى فارغين إذا لم تُعتمد الحدود بعد (ستظهر بحالة «غير مضبوط بعد»).
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <select
                required
                value={newCpDeptId}
                onChange={(e) => setNewCpDeptId(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
              >
                <option value="">-- اختر القسم --</option>
                {safeDepartments
                  .filter((d) => d.isActive)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
              <input
                type="text"
                required
                value={newCpName}
                onChange={(e) => setNewCpName(e.target.value)}
                placeholder="اسم النقطة / الجهاز..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
              <select
                value={newCpCategory}
                onChange={(e) => setNewCpCategory(e.target.value as TemperatureCheckpointCategory)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
              >
                {Object.entries(TEMP_CATEGORY_AR).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="number"
                step="0.1"
                value={newCpMinLimit}
                onChange={(e) => setNewCpMinLimit(e.target.value)}
                placeholder="الحد الأدنى (اختياري)"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
              />
              <input
                type="number"
                step="0.1"
                value={newCpMaxLimit}
                onChange={(e) => setNewCpMaxLimit(e.target.value)}
                placeholder="الحد الأقصى (اختياري)"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
              />
              <input
                type="number"
                min={0}
                max={24}
                value={newCpExpectedPerDay}
                onChange={(e) => setNewCpExpectedPerDay(e.target.value)}
                placeholder="الفحوصات اليومية المتوقعة"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <span>إضافة نقطة القياس</span>
            </button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-[#E6DCC8] flex flex-wrap items-center justify-between gap-3 bg-[#FAF7F0]">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                نقاط قياس الحرارة المعرّفة ({checkpoints.filter((c) => !cpDeptFilter || String(c.departmentId) === cpDeptFilter).length})
              </h3>
              <select
                value={cpDeptFilter}
                onChange={(e) => setCpDeptFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs"
              >
                <option value="">جميع الأقسام</option>
                {safeDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">نقطة القياس</th>
                    <th className="py-3 px-4 font-semibold">القسم</th>
                    <th className="py-3 px-4 font-semibold">التصنيف</th>
                    <th className="py-3 px-4 font-semibold">الحدود المعتمدة</th>
                    <th className="py-3 px-4 font-semibold">الفحوصات/يوم</th>
                    <th className="py-3 px-4 font-semibold">الحالة</th>
                    <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {checkpoints.filter((c) => !cpDeptFilter || String(c.departmentId) === cpDeptFilter).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد نقاط قياس حرارة مسجلة بعد. أضف نقاط القياس من النموذج أعلاه.
                      </td>
                    </tr>
                  ) : (
                    checkpoints
                      .filter((c) => !cpDeptFilter || String(c.departmentId) === cpDeptFilter)
                      .map((cp) => (
                        <tr key={cp.id} className="hover:bg-[#FAF7F0]/60">
                          <td className="py-3 px-4 font-bold text-[#3B1E10]">{cp.name}</td>
                          <td className="py-3 px-4 text-[#4A200D]">{cp.departmentName}</td>
                          <td className="py-3 px-4 text-[#6B4B3A]">
                            {TEMP_CATEGORY_AR[cp.category] || cp.category}
                          </td>
                          <td className="py-3 px-4 font-mono-num">
                            {!cp.boundsConfigured ? (
                              <span className="inline-block rounded-md bg-amber-50 border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                غير مضبوط بعد
                              </span>
                            ) : (
                              <span className="font-semibold text-[#3B1E10]">
                                {cp.minLimit !== null ? `من ${cp.minLimit}` : '—'}{' '}
                                {cp.maxLimit !== null ? `إلى ${cp.maxLimit}` : ''} {cp.unit}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono-num">{cp.expectedChecksPerDay}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`text-xs font-semibold ${
                                cp.isActive ? 'text-emerald-700' : 'text-[#9E1B2B]'
                              }`}
                            >
                              {cp.isActive ? 'نشط' : 'موقوف'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center space-x-2 space-x-reverse">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingCheckpoint({
                                  id: cp.id,
                                  name: cp.name,
                                  category: cp.category,
                                  minLimit: cp.minLimit !== null ? String(cp.minLimit) : '',
                                  maxLimit: cp.maxLimit !== null ? String(cp.maxLimit) : '',
                                  unit: cp.unit,
                                  expectedChecksPerDay: String(cp.expectedChecksPerDay),
                                  isActive: cp.isActive,
                                })
                              }
                              className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                            >
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleCheckpointActive(cp)}
                              className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#6B4B3A] hover:bg-[#FAF7F0]"
                            >
                              {cp.isActive ? 'إيقاف' : 'تفعيل'}
                            </button>
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {editingCheckpoint && (
            <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveCheckpointEdit}
                className="bg-white rounded-2xl border border-[#E6DCC8] max-w-lg w-full p-5 space-y-4 shadow-xl"
              >
                <h3 className="text-sm font-bold text-[#3B1E10]">تعديل نقطة قياس الحرارة</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">الاسم</label>
                    <input
                      type="text"
                      required
                      value={editingCheckpoint.name}
                      onChange={(e) =>
                        setEditingCheckpoint({ ...editingCheckpoint, name: e.target.value })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">التصنيف</label>
                    <select
                      value={editingCheckpoint.category}
                      onChange={(e) =>
                        setEditingCheckpoint({
                          ...editingCheckpoint,
                          category: e.target.value as TemperatureCheckpointCategory,
                        })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                    >
                      {Object.entries(TEMP_CATEGORY_AR).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">
                      الحد الأدنى (اتركه فارغاً لعدم التحديد)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={editingCheckpoint.minLimit}
                      onChange={(e) =>
                        setEditingCheckpoint({ ...editingCheckpoint, minLimit: e.target.value })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">
                      الحد الأقصى (اتركه فارغاً لعدم التحديد)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      value={editingCheckpoint.maxLimit}
                      onChange={(e) =>
                        setEditingCheckpoint({ ...editingCheckpoint, maxLimit: e.target.value })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">الوحدة</label>
                    <input
                      type="text"
                      value={editingCheckpoint.unit}
                      onChange={(e) =>
                        setEditingCheckpoint({ ...editingCheckpoint, unit: e.target.value })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-[#4A200D] mb-1">الفحوصات اليومية المتوقعة</label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={editingCheckpoint.expectedChecksPerDay}
                      onChange={(e) =>
                        setEditingCheckpoint({
                          ...editingCheckpoint,
                          expectedChecksPerDay: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 font-mono-num"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingCheckpoint(null)}
                    className="rounded-lg border border-[#D8CBB3] px-4 py-2 text-xs font-semibold text-[#4A200D]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                  >
                    حفظ التعديلات
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* 3. Hygiene Templates */}
          <form
            onSubmit={handleCreateHygieneTemplate}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">إدارة بنود قوائم فحص النظافة</h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                أضف بنود الفحص ضمن المحاور الأربعة (عامة لجميع الأقسام أو مخصصة لقسم معين).
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                value={newTplDeptId}
                onChange={(e) => setNewTplDeptId(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
              >
                <option value="">عام لجميع الأقسام</option>
                {safeDepartments
                  .filter((d) => d.isActive)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
              <select
                value={newTplCategory}
                onChange={(e) => setNewTplCategory(e.target.value as HygieneCategory)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
              >
                {Object.entries(HYGIENE_CATEGORY_AR).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={newTplTitle}
                onChange={(e) => setNewTplTitle(e.target.value)}
                placeholder="عنوان بند الفحص..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
              />
              <input
                type="number"
                min={1}
                value={newTplOrder}
                onChange={(e) => setNewTplOrder(e.target.value)}
                placeholder="الترتيب"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <span>إضافة بند فحص نظافة</span>
            </button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-[#E6DCC8] bg-[#FAF7F0]">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                بنود قوائم فحص النظافة المعتمدة ({hygieneTemplates.length})
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">المحور</th>
                    <th className="py-3 px-4 font-semibold">عنوان البند</th>
                    <th className="py-3 px-4 font-semibold">النطاق</th>
                    <th className="py-3 px-4 font-semibold">الترتيب</th>
                    <th className="py-3 px-4 font-semibold">الحالة</th>
                    <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {hygieneTemplates.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد بنود نظافة مسجلة بعد. أضف البنود من النموذج أعلاه.
                      </td>
                    </tr>
                  ) : (
                    hygieneTemplates.map((tpl) => (
                      <tr key={tpl.id} className="hover:bg-[#FAF7F0]/60">
                        <td className="py-3 px-4 font-semibold text-[#4A200D]">
                          {HYGIENE_CATEGORY_AR[tpl.category] || tpl.category}
                        </td>
                        <td className="py-3 px-4 font-bold text-[#3B1E10]">{tpl.title}</td>
                        <td className="py-3 px-4 text-[#6B4B3A]">{tpl.departmentName}</td>
                        <td className="py-3 px-4 font-mono-num">{tpl.sortOrder}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`text-xs font-semibold ${
                              tpl.isActive ? 'text-emerald-700' : 'text-[#9E1B2B]'
                            }`}
                          >
                            {tpl.isActive ? 'نشط' : 'موقوف'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-center space-x-2 space-x-reverse">
                          <button
                            type="button"
                            onClick={() => setEditingTemplate({ ...tpl })}
                            className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                          >
                            تعديل
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiRequest(`/api/food-safety/hygiene-templates/${tpl.id}`, {
                                method: 'PUT',
                                body: JSON.stringify({ isActive: !tpl.isActive }),
                              });
                              await loadAll();
                            }}
                            className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#6B4B3A] hover:bg-[#FAF7F0]"
                          >
                            {tpl.isActive ? 'إيقاف' : 'تفعيل'}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {editingTemplate && (
            <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveTemplateEdit}
                className="bg-white rounded-2xl border border-[#E6DCC8] max-w-md w-full p-5 space-y-4 shadow-xl text-xs"
              >
                <h3 className="text-sm font-bold text-[#3B1E10]">تعديل بند فحص النظافة</h3>
                <select
                  value={editingTemplate.category}
                  onChange={(e) =>
                    setEditingTemplate({
                      ...editingTemplate,
                      category: e.target.value as HygieneCategory,
                    })
                  }
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  {Object.entries(HYGIENE_CATEGORY_AR).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={editingTemplate.title}
                  onChange={(e) =>
                    setEditingTemplate({ ...editingTemplate, title: e.target.value })
                  }
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2"
                />
                <input
                  type="number"
                  min={1}
                  value={editingTemplate.sortOrder}
                  onChange={(e) =>
                    setEditingTemplate({
                      ...editingTemplate,
                      sortOrder: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 font-mono-num"
                />
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingTemplate(null)}
                    className="rounded-lg border border-[#D8CBB3] px-4 py-2 font-semibold text-[#4A200D]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#9E1B2B] px-5 py-2 font-semibold text-white"
                  >
                    حفظ
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {tab === 'products' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateProduct}
            className="bg-white rounded-xl border border-[#E6DCC8] p-5 space-y-4 shadow-xs"
          >
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">إضافة منتج جديد لقسم تشغيلي</h2>
              <p className="text-[11px] text-[#6B4B3A] mt-0.5">
                تظهر المنتجات النشطة في وحدة تخطيط الإنتاج اليومي لاختيارها ضمن خطة كل قسم.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <select
                required
                value={newProdDeptId}
                onChange={(e) => setNewProdDeptId(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">-- اختر القسم --</option>
                {safeDepartments
                  .filter((d) => d.isActive)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </select>
              <input
                type="text"
                required
                value={newProdName}
                onChange={(e) => setNewProdName(e.target.value)}
                placeholder="اسم المنتج..."
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
              <input
                type="text"
                value={newProdUnit}
                onChange={(e) => setNewProdUnit(e.target.value)}
                placeholder="وحدة القياس (حبة / كيلو / صحن...)"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              />
              <input
                type="text"
                value={newProdCode}
                onChange={(e) => setNewProdCode(e.target.value)}
                placeholder="رمز المنتج (اختياري)"
                className="rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
            >
              <Plus className="w-4 h-4 text-[#E5A93B]" />
              <span>إضافة المنتج</span>
            </button>
          </form>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-[#E6DCC8] flex flex-wrap items-center justify-between gap-3 bg-[#FAF7F0]">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                قائمة المنتجات المعتمدة ({products.filter((p) => !productDeptFilter || String(p.departmentId) === productDeptFilter).length})
              </h3>
              <select
                value={productDeptFilter}
                onChange={(e) => setProductDeptFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الأقسام</option>
                {safeDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                  <tr>
                    <th className="py-3 px-4 font-semibold">اسم المنتج</th>
                    <th className="py-3 px-4 font-semibold">القسم</th>
                    <th className="py-3 px-4 font-semibold">وحدة القياس</th>
                    <th className="py-3 px-4 font-semibold">الرمز</th>
                    <th className="py-3 px-4 font-semibold">الحالة</th>
                    <th className="py-3 px-4 font-semibold text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2ECE0]">
                  {products.filter((p) => !productDeptFilter || String(p.departmentId) === productDeptFilter).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-[#6B4B3A]">
                        لا توجد منتجات مسجلة بعد. أضف منتجات كل قسم من النموذج أعلاه لاستخدامها في خطط الإنتاج اليومية.
                      </td>
                    </tr>
                  ) : (
                    products
                      .filter((p) => !productDeptFilter || String(p.departmentId) === productDeptFilter)
                      .map((prod) => (
                        <tr key={prod.id} className="hover:bg-[#FAF7F0]/60">
                          <td className="py-3 px-4 font-bold text-[#3B1E10]">{prod.name}</td>
                          <td className="py-3 px-4 text-[#4A200D]">{prod.departmentName}</td>
                          <td className="py-3 px-4 text-[#6B4B3A]">{prod.unit || '—'}</td>
                          <td className="py-3 px-4 font-mono-num text-[#6B4B3A]">{prod.code || '—'}</td>
                          <td className="py-3 px-4">
                            <span
                              className={`text-xs font-semibold ${
                                prod.isActive ? 'text-emerald-700' : 'text-[#9E1B2B]'
                              }`}
                            >
                              {prod.isActive ? 'نشط' : 'موقوف'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center space-x-2 space-x-reverse">
                            <button
                              type="button"
                              onClick={() => setEditingProduct({ ...prod })}
                              className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                            >
                              تعديل
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleProductActive(prod)}
                              className="rounded-md border border-[#D8CBB3] px-2.5 py-1 text-xs font-semibold text-[#6B4B3A] hover:bg-[#FAF7F0]"
                            >
                              {prod.isActive ? 'إيقاف' : 'تفعيل'}
                            </button>
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {editingProduct && (
            <div className="fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm flex items-center justify-center p-4">
              <form
                onSubmit={handleSaveProductEdit}
                className="w-full max-w-lg bg-white rounded-2xl border border-[#E6DCC8] p-6 space-y-4 shadow-xl"
              >
                <h3 className="text-base font-bold font-display text-[#3B1E10]">
                  تعديل المنتج: {editingProduct.name}
                </h3>
                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#4A200D] mb-1">القسم</label>
                    <select
                      value={editingProduct.departmentId}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, departmentId: Number(e.target.value) })
                      }
                      className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs"
                    >
                      {safeDepartments.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A200D] mb-1">اسم المنتج</label>
                    <input
                      type="text"
                      required
                      value={editingProduct.name}
                      onChange={(e) => setEditingProduct({ ...editingProduct, name: e.target.value })}
                      className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#4A200D] mb-1">وحدة القياس</label>
                      <input
                        type="text"
                        value={editingProduct.unit}
                        onChange={(e) => setEditingProduct({ ...editingProduct, unit: e.target.value })}
                        className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#4A200D] mb-1">الرمز</label>
                      <input
                        type="text"
                        value={editingProduct.code}
                        onChange={(e) => setEditingProduct({ ...editingProduct, code: e.target.value })}
                        className="w-full rounded-lg border border-[#D8CBB3] px-3 py-2 text-xs font-mono-num"
                      />
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#4A200D]">
                    <input
                      type="checkbox"
                      checked={editingProduct.isActive}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, isActive: e.target.checked })
                      }
                    />
                    <span>المنتج نشط ومتاح في خطط الإنتاج</span>
                  </label>
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingProduct(null)}
                    className="rounded-lg border border-[#D8CBB3] px-4 py-2 text-xs font-semibold text-[#4A200D]"
                  >
                    إلغاء
                  </button>
                  <button
                    type="submit"
                    className="rounded-lg bg-[#9E1B2B] px-5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                  >
                    حفظ التعديلات
                  </button>
                </div>
              </form>
            </div>
          )}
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
