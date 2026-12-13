import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Edit3,
  History,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthUser,
  Department,
  Employee,
  EmployeeAttendanceRecord,
  EmployeeEvaluation,
  EmployeeStatus,
  EmployeeTransferRecord,
  SupervisorSummary,
} from '../../shared/types';
import { apiRequest } from '../lib/api';

interface EmployeeManagementViewProps {
  user: AuthUser;
}

const STATUS_META: Record<EmployeeStatus, { label: string; badgeClass: string }> = {
  active: {
    label: 'على رأس العمل',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  suspended: {
    label: 'موقوف',
    badgeClass: 'bg-red-50 text-red-800 border-red-200',
  },
  transferred: {
    label: 'منقول',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

const SHIFT_OPTIONS = [
  'الوردية الصباحية',
  'الوردية المسائية',
  'وردية ثابتة (كاملة)',
];

const ATTENDANCE_LABELS: Record<string, string> = {
  present: 'حاضر وعمل',
  absent: 'غائب',
  on_leave: 'إجازة',
  excused_absence: 'غياب بعذر',
  unexcused_absence: 'غياب دون عذر',
};

export const EmployeeManagementView: React.FC<EmployeeManagementViewProps> = ({ user }) => {
  const isAdmin = user.role === 'admin';

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorSummary[]>([]);
  const [loading, setLoading] = useState(true);

  const [filterDeptId, setFilterDeptId] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showAddForm, setShowAddForm] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newDeptId, setNewDeptId] = useState('');
  const [newSupId, setNewSupId] = useState('');
  const [newShift, setNewShift] = useState('الوردية الصباحية');
  const [newStartDate, setNewStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newNotes, setNewNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [transferringEmp, setTransferringEmp] = useState<Employee | null>(null);
  const [transferToDeptId, setTransferToDeptId] = useState('');
  const [transferDate, setTransferDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [transferReason, setTransferReason] = useState('');
  const [markAsTransferred, setMarkAsTransferred] = useState(false);

  const [historyModal, setHistoryModal] = useState<{
    employee: Employee;
    transfers: EmployeeTransferRecord[];
    evaluations: EmployeeEvaluation[];
    attendance: EmployeeAttendanceRecord[];
  } | null>(null);

  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const [empRes, deptRes, supRes] = await Promise.all([
        apiRequest<{ employees: Employee[] }>('/api/employees'),
        apiRequest<{ departments: Department[] }>('/api/departments'),
        apiRequest<{ supervisors: SupervisorSummary[] }>('/api/supervisors'),
      ]);
      const depts = Array.isArray(deptRes?.departments) ? deptRes.departments : [];
      setEmployees(Array.isArray(empRes?.employees) ? empRes.employees : []);
      setDepartments(depts);
      setSupervisors(Array.isArray(supRes?.supervisors) ? supRes.supervisors : []);
      if (!newDeptId && depts.length > 0) {
        setNewDeptId(String(depts[0].id));
        if (depts[0].supervisorId) {
          setNewSupId(String(depts[0].supervisorId));
        }
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات الموظفين');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const notify = (msg: string) => {
    setError(null);
    setMessage(msg);
    setTimeout(() => setMessage(null), 4000);
  };

  const filteredEmployees = useMemo(() => {
    return employees.filter((emp) => {
      if (filterDeptId !== 'all' && emp.departmentId !== Number(filterDeptId)) return false;
      if (filterStatus !== 'all' && emp.status !== filterStatus) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const hay = `${emp.fullName} ${emp.employeeCode} ${emp.departmentName} ${emp.supervisorName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [employees, filterDeptId, filterStatus, searchQuery]);

  const counts = useMemo(() => {
    return {
      total: employees.length,
      active: employees.filter((e) => e.status === 'active').length,
      suspended: employees.filter((e) => e.status === 'suspended').length,
      transferred: employees.filter((e) => e.status === 'transferred').length,
    };
  }, [employees]);

  const handleAddDepartmentChange = (deptIdStr: string) => {
    setNewDeptId(deptIdStr);
    const d = departments.find((item) => item.id === Number(deptIdStr));
    if (d?.supervisorId) {
      setNewSupId(String(d.supervisorId));
    } else {
      setNewSupId('');
    }
  };

  const handleCreateEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!newDeptId) {
      setError('يرجى اختيار القسم التشغيلي للموظف');
      return;
    }
    setSaving(true);
    try {
      const res = await apiRequest<{ employee?: Employee }>('/api/employees', {
        method: 'POST',
        body: JSON.stringify({
          employeeCode: newCode.trim(),
          fullName: newName.trim(),
          departmentId: Number(newDeptId),
          supervisorId: newSupId ? Number(newSupId) : null,
          fixedShift: newShift,
          status: 'active',
          startDate: newStartDate,
          notes: newNotes.trim(),
        }),
      });
      if (!res?.employee || !res.employee.id) {
        throw new Error('لم يرد تأكيد حفظ الموظف في قاعدة البيانات. يرجى المحاولة مرة أخرى.');
      }
      const createdEmp = res.employee;
      setEmployees((prev) => [createdEmp, ...prev.filter((item) => item.id !== createdEmp.id)]);
      setFilterDeptId('all');
      setFilterStatus('all');
      setSearchQuery('');
      setNewCode('');
      setNewName('');
      setNewNotes('');
      setShowAddForm(false);
      await loadData();
      notify(`تمت إضافة الموظف (${createdEmp.fullName}) وحفظه في قاعدة البيانات بنجاح`);
    } catch (err: any) {
      setError(err?.message || 'تعذر إضافة الموظف');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingEmp) return;
    setError(null);
    setSaving(true);
    try {
      await apiRequest(`/api/employees/${editingEmp.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          employeeCode: editingEmp.employeeCode,
          fullName: editingEmp.fullName,
          departmentId: editingEmp.departmentId,
          supervisorId: editingEmp.supervisorId,
          fixedShift: editingEmp.fixedShift,
          status: editingEmp.status,
          startDate: editingEmp.startDate,
          notes: editingEmp.notes,
        }),
      });
      setEditingEmp(null);
      await loadData();
      notify('تم تحديث بيانات الموظف دون المساس بسجلاته السابقة');
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث بيانات الموظف');
    } finally {
      setSaving(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferringEmp || !transferToDeptId) return;
    setError(null);
    setSaving(true);
    try {
      await apiRequest(`/api/employees/${transferringEmp.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify({
          toDepartmentId: Number(transferToDeptId),
          transferDate,
          reason: transferReason.trim(),
          markStatusAsTransferred: markAsTransferred,
        }),
      });
      setTransferringEmp(null);
      setTransferReason('');
      setMarkAsTransferred(false);
      await loadData();
      notify('تم نقل الموظف وحفظ سجل النقل مع الاحتفاظ بجميع تقييماته السابقة');
    } catch (err: any) {
      setError(err?.message || 'تعذر إتمام نقل الموظف');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (emp: Employee, nextStatus: EmployeeStatus) => {
    setError(null);
    try {
      await apiRequest(`/api/employees/${emp.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadData();
      notify(
        nextStatus === 'suspended'
          ? `تم إيقاف الموظف (${emp.fullName}) مع الاحتفاظ بكامل سجلاته التاريخية`
          : `تمت إعادة تفعيل الموظف (${emp.fullName}) على رأس العمل`
      );
    } catch (err: any) {
      setError(err?.message || 'تعذر تغيير حالة الموظف');
    }
  };

  const handleOpenHistory = async (empId: number) => {
    setError(null);
    try {
      const res = await apiRequest<{
        employee: Employee;
        transfers: EmployeeTransferRecord[];
        evaluations: EmployeeEvaluation[];
        attendance: EmployeeAttendanceRecord[];
      }>(`/api/employees/${empId}/history`);
      setHistoryModal(res);
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل سجل الموظف');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            إدارة الموظفين
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {isAdmin
              ? 'إضافة الموظفين، ربطهم بالأقسام والمشرفين، ونقلهم أو إيقافهم مع حفظ جميع السجلات التاريخية'
              : 'استعراض بيانات الموظفين، حالاتهم الوظيفية، وسجلات النقل والتقييم اليومي'}
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#A31929] to-[#6E0D18] border border-[#E5B856]/60 px-4 py-2.5 text-xs font-extrabold text-white shadow hover:brightness-105 transition"
          >
            <Plus className="w-4 h-4 text-[#F7D070]" />
            <span>{showAddForm ? 'إغلاق نموذج الإضافة' : 'إضافة موظف جديد'}</span>
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-[#FFFDF7] rounded-xl border border-[#E6C78B] p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-[#6B4B3A]">إجمالي الموظفين</div>
          <div className="text-2xl font-extrabold font-mono-num text-[#3A1214] mt-1">
            {counts.total}
          </div>
        </div>
        <div className="bg-[#FFFDF7] rounded-xl border border-emerald-200 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-emerald-700">على رأس العمل</div>
          <div className="text-2xl font-extrabold font-mono-num text-emerald-800 mt-1">
            {counts.active}
          </div>
        </div>
        <div className="bg-[#FFFDF7] rounded-xl border border-amber-200 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-amber-700">منقول</div>
          <div className="text-2xl font-extrabold font-mono-num text-amber-800 mt-1">
            {counts.transferred}
          </div>
        </div>
        <div className="bg-[#FFFDF7] rounded-xl border border-red-200 p-3.5 shadow-xs">
          <div className="text-[11px] font-semibold text-red-700">موقوف</div>
          <div className="text-2xl font-extrabold font-mono-num text-red-800 mt-1">
            {counts.suspended}
          </div>
        </div>
      </div>

      {message && (
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-bold text-emerald-800">
          {message}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-800">
          {error}
        </div>
      )}

      {/* Add Employee Form (Admin Only) */}
      {isAdmin && showAddForm && (
        <form
          onSubmit={handleCreateEmployee}
          className="bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] p-5 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between border-b border-[#EFE0C0] pb-2.5">
            <h2 className="text-sm font-extrabold text-[#3A1214] flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#8E1422]" />
              <span>تسجيل موظف جديد في قاعدة البيانات</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-xs font-bold text-[#6B4B3A] hover:text-[#8E1422]"
            >
              إلغاء
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
            <div>
              <label className="block font-bold text-[#4A200D] mb-1">الرقم الوظيفي *</label>
              <input
                type="text"
                required
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                placeholder="مثال: EMP-101"
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num focus:border-[#8E1422] focus:outline-none"
              />
            </div>

            <div>
              <label className="block font-bold text-[#4A200D] mb-1">اسم الموظف الكامل *</label>
              <input
                type="text"
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="الاسم الرباعي للموظف"
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
              />
            </div>

            <div>
              <label className="block font-bold text-[#4A200D] mb-1">القسم *</label>
              <select
                required
                value={newDeptId}
                onChange={(e) => handleAddDepartmentChange(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
              >
                <option value="">-- اختر القسم --</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#4A200D] mb-1">المشرف المباشر</label>
              <select
                value={newSupId}
                onChange={(e) => setNewSupId(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
              >
                <option value="">مشرف القسم التلقائي</option>
                {supervisors.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#4A200D] mb-1">الوردية الثابتة *</label>
              <select
                value={newShift}
                onChange={(e) => setNewShift(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
              >
                {SHIFT_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold text-[#4A200D] mb-1">تاريخ بداية العمل *</label>
              <input
                type="date"
                required
                value={newStartDate}
                onChange={(e) => setNewStartDate(e.target.value)}
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num focus:border-[#8E1422] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-bold text-[#4A200D] mb-1">ملاحظات إضافية (اختياري)</label>
              <input
                type="text"
                value={newNotes}
                onChange={(e) => setNewNotes(e.target.value)}
                placeholder="المسمى الوظيفي أو ملاحظات التعيين..."
                className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#8E1422] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#6E0D18] disabled:opacity-60"
            >
              <Plus className="w-4 h-4 text-[#F7D070]" />
              <span>{saving ? 'جاري الحفظ...' : 'حفظ بيانات الموظف'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Search & Filters */}
      <div className="bg-[#FFFDF7] rounded-xl border border-[#E6C78B] p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs shadow-xs">
        <div className="relative">
          <Search className="w-4 h-4 text-[#7C5A46] absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالاسم أو الرقم الوظيفي..."
            className="w-full rounded-lg border border-[#D8CBB3] bg-white pr-9 pl-3 py-2 focus:border-[#8E1422] focus:outline-none"
          />
        </div>

        <select
          value={filterDeptId}
          onChange={(e) => setFilterDeptId(e.target.value)}
          className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
        >
          <option value="all">
            {user.role === 'supervisor' ? 'جميع أقسامي المسندة' : 'جميع الأقسام'}
          </option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 focus:border-[#8E1422] focus:outline-none"
        >
          <option value="all">جميع الحالات</option>
          <option value="active">على رأس العمل</option>
          <option value="transferred">منقول</option>
          <option value="suspended">موقوف</option>
        </select>
      </div>

      {/* Employees Table */}
      <div className="bg-[#FFFDF7] rounded-2xl border border-[#E6C78B] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#FAF3E3] text-[#4A200D] border-b border-[#E6C78B]">
              <tr>
                <th className="py-3 px-3.5 font-bold">الرقم الوظيفي</th>
                <th className="py-3 px-3.5 font-bold">اسم الموظف</th>
                <th className="py-3 px-3.5 font-bold">القسم</th>
                <th className="py-3 px-3.5 font-bold">المشرف المباشر</th>
                <th className="py-3 px-3.5 font-bold">الوردية الثابتة</th>
                <th className="py-3 px-3.5 font-bold">تاريخ المباشرة</th>
                <th className="py-3 px-3.5 font-bold">الحالة</th>
                <th className="py-3 px-3.5 font-bold text-center">الإجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE0]">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-[#6B4B3A]">
                    جاري تحميل سجل الموظفين...
                  </td>
                </tr>
              ) : filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-xs text-[#6B4B3A]">
                    <div className="flex flex-col items-center gap-2">
                      <Users className="w-7 h-7 text-[#C88A1E]/70" />
                      <span>لا توجد سجلات موظفين مطابقة للبحث الحالي</span>
                    </div>
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => {
                  const st = STATUS_META[emp.status] || STATUS_META.active;
                  return (
                    <tr key={emp.id} className="hover:bg-[#FAF7F0]/70 transition">
                      <td className="py-3 px-3.5 font-mono-num font-bold text-[#8E1422] whitespace-nowrap">
                        {emp.employeeCode}
                      </td>
                      <td className="py-3 px-3.5 font-bold text-[#3A1214]">
                        {emp.fullName}
                        {emp.notes && (
                          <div className="text-[10px] font-normal text-[#6B4B3A] mt-0.5">
                            {emp.notes}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3.5 font-semibold text-[#4A200D]">
                        {emp.departmentName}
                      </td>
                      <td className="py-3 px-3.5 text-[#5E3A24]">{emp.supervisorName}</td>
                      <td className="py-3 px-3.5 text-[#5E3A24]">{emp.fixedShift}</td>
                      <td className="py-3 px-3.5 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                        {emp.startDate}
                      </td>
                      <td className="py-3 px-3.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${st.badgeClass}`}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3 px-3.5">
                        <div className="flex items-center justify-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => handleOpenHistory(emp.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#4A200D] hover:bg-[#FAF3E3]"
                            title="عرض السجل الكامل للموظف"
                          >
                            <History className="w-3.5 h-3.5 text-[#C88A1E]" />
                            <span>السجل</span>
                          </button>

                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditingEmp({ ...emp })}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#D8CBB3] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#4A200D] hover:bg-[#FAF3E3]"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-[#8E1422]" />
                                <span>تعديل</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setTransferringEmp(emp);
                                  const other = departments.find((d) => d.id !== emp.departmentId);
                                  setTransferToDeptId(other ? String(other.id) : String(emp.departmentId));
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                              >
                                <ArrowLeftRight className="w-3.5 h-3.5" />
                                <span>نقل</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleToggleStatus(
                                    emp,
                                    emp.status === 'suspended' ? 'active' : 'suspended'
                                  )
                                }
                                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
                                  emp.status === 'suspended'
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                    : 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100'
                                }`}
                              >
                                {emp.status === 'suspended' ? (
                                  <>
                                    <PlayCircle className="w-3.5 h-3.5" />
                                    <span>تفعيل</span>
                                  </>
                                ) : (
                                  <>
                                    <PauseCircle className="w-3.5 h-3.5" />
                                    <span>إيقاف</span>
                                  </>
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Edit Employee Modal */}
      {isAdmin && editingEmp && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-xl bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] p-5 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-[#EFE0C0] pb-3">
              <h3 className="text-base font-extrabold text-[#3A1214]">
                تعديل بيانات الموظف: {editingEmp.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="p-1 text-[#6B4B3A] hover:text-[#8E1422]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">الرقم الوظيفي</label>
                <input
                  type="text"
                  required
                  value={editingEmp.employeeCode}
                  onChange={(e) => setEditingEmp({ ...editingEmp, employeeCode: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num"
                />
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">اسم الموظف</label>
                <input
                  type="text"
                  required
                  value={editingEmp.fullName}
                  onChange={(e) => setEditingEmp({ ...editingEmp, fullName: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                />
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">القسم</label>
                <select
                  value={editingEmp.departmentId}
                  onChange={(e) => {
                    const nextD = Number(e.target.value);
                    const deptObj = departments.find((d) => d.id === nextD);
                    setEditingEmp({
                      ...editingEmp,
                      departmentId: nextD,
                      supervisorId: deptObj?.supervisorId ?? editingEmp.supervisorId,
                    });
                  }}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">المشرف المباشر</label>
                <select
                  value={editingEmp.supervisorId || ''}
                  onChange={(e) =>
                    setEditingEmp({
                      ...editingEmp,
                      supervisorId: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  <option value="">مشرف القسم التلقائي</option>
                  {supervisors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">الوردية الثابتة</label>
                <select
                  value={editingEmp.fixedShift}
                  onChange={(e) => setEditingEmp({ ...editingEmp, fixedShift: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  {SHIFT_OPTIONS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">الحالة الوظيفية</label>
                <select
                  value={editingEmp.status}
                  onChange={(e) =>
                    setEditingEmp({ ...editingEmp, status: e.target.value as EmployeeStatus })
                  }
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  <option value="active">على رأس العمل</option>
                  <option value="transferred">منقول</option>
                  <option value="suspended">موقوف</option>
                </select>
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">تاريخ بداية العمل</label>
                <input
                  type="date"
                  required
                  value={editingEmp.startDate}
                  onChange={(e) => setEditingEmp({ ...editingEmp, startDate: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num"
                />
              </div>
              <div>
                <label className="block font-bold text-[#4A200D] mb-1">ملاحظات</label>
                <input
                  type="text"
                  value={editingEmp.notes}
                  onChange={(e) => setEditingEmp({ ...editingEmp, notes: e.target.value })}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingEmp(null)}
                className="rounded-xl border border-[#D8CBB3] px-4 py-2 text-xs font-bold text-[#4A200D]"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#8E1422] px-5 py-2 text-xs font-extrabold text-white hover:bg-[#6E0D18] disabled:opacity-60"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ التعديلات'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Transfer Employee Modal */}
      {isAdmin && transferringEmp && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleTransferSubmit}
            className="w-full max-w-md bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#EFE0C0] pb-3">
              <h3 className="text-base font-extrabold text-[#3A1214]">
                نقل الموظف: {transferringEmp.fullName}
              </h3>
              <button
                type="button"
                onClick={() => setTransferringEmp(null)}
                className="p-1 text-[#6B4B3A] hover:text-[#8E1422]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-xs space-y-3">
              <div className="rounded-xl bg-[#FAF3E3] border border-[#E6C78B] p-3 text-[#4A200D]">
                القسم الحالي: <strong>{transferringEmp.departmentName}</strong> — لن تتأثر أي تقييمات
                أو سجلات حضور سابقة بهذا النقل.
              </div>

              <div>
                <label className="block font-bold text-[#4A200D] mb-1">القسم المنقول إليه *</label>
                <select
                  required
                  value={transferToDeptId}
                  onChange={(e) => setTransferToDeptId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-[#4A200D] mb-1">تاريخ النقل</label>
                <input
                  type="date"
                  required
                  value={transferDate}
                  onChange={(e) => setTransferDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 font-mono-num"
                />
              </div>

              <div>
                <label className="block font-bold text-[#4A200D] mb-1">سبب / تفاصيل النقل</label>
                <input
                  type="text"
                  value={transferReason}
                  onChange={(e) => setTransferReason(e.target.value)}
                  placeholder="إعادة توزيع تشغيلي، دعم ضغط العمل..."
                  className="w-full rounded-lg border border-[#D8CBB3] bg-white px-3 py-2"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[#4A200D]">
                <input
                  type="checkbox"
                  checked={markAsTransferred}
                  onChange={(e) => setMarkAsTransferred(e.target.checked)}
                />
                <span>وضع الحالة كـ «منقول» (إيقاف التقييم اليومي له في القائمة النشطة)</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTransferringEmp(null)}
                className="rounded-xl border border-[#D8CBB3] px-4 py-2 text-xs font-bold text-[#4A200D]"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#8E1422] px-5 py-2 text-xs font-extrabold text-white hover:bg-[#6E0D18] disabled:opacity-60"
              >
                {saving ? 'جاري التنفيذ...' : 'تأكيد النقل'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Employee Full History Modal */}
      {historyModal && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-3xl bg-[#FFFDF7] rounded-2xl border-2 border-[#E2B24E] shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 bg-[#3A1214] text-white flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-[#F7D070]">
                  السجل التاريخي للموظف: {historyModal.employee.fullName}
                </h3>
                <p className="text-[11px] text-[#FAF0DC]/85">
                  الرقم الوظيفي: {historyModal.employee.employeeCode} · القسم الحالي:{' '}
                  {historyModal.employee.departmentName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModal(null)}
                className="p-1.5 rounded-lg text-[#FAF3E3]/80 hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-5 text-xs">
              {/* Transfers */}
              <div className="space-y-2">
                <h4 className="font-extrabold text-[#3A1214] border-b border-[#EFE0C0] pb-1.5">
                  سجل التنقلات بين الأقسام ({historyModal.transfers.length})
                </h4>
                {historyModal.transfers.length === 0 ? (
                  <p className="text-[#6B4B3A]">لم يسبق نقل الموظف بين الأقسام.</p>
                ) : (
                  <div className="space-y-2">
                    {historyModal.transfers.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-xl border border-[#E6C78B] bg-[#FAF7F0] p-3 flex flex-wrap justify-between gap-2"
                      >
                        <div>
                          <span className="font-bold text-[#8E1422]">
                            من {t.fromDepartmentName} ← إلى {t.toDepartmentName}
                          </span>
                          {t.reason && (
                            <div className="text-[11px] text-[#5E3A24] mt-0.5">{t.reason}</div>
                          )}
                        </div>
                        <div className="text-left text-[11px] text-[#6B4B3A] font-mono-num">
                          <div>{t.transferDate}</div>
                          <div>بواسطة: {t.transferredByName}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Attendance */}
              <div className="space-y-2">
                <h4 className="font-extrabold text-[#3A1214] border-b border-[#EFE0C0] pb-1.5">
                  سجل الحضور والغياب والإجازات ({historyModal.attendance.length})
                </h4>
                {historyModal.attendance.length === 0 ? (
                  <p className="text-[#6B4B3A]">لا توجد سجلات حضور مسجلة حتى الآن.</p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {historyModal.attendance.slice(0, 12).map((a) => (
                      <div
                        key={a.id}
                        className="rounded-lg border border-[#E6DCC8] bg-white px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-mono-num font-bold text-[#3A1214]">
                            {a.workDate}
                          </span>
                          <span className="mx-1.5 text-[#C88A1E]">·</span>
                          <span className="font-semibold text-[#5E3A24]">
                            {ATTENDANCE_LABELS[a.attendanceStatus] || a.attendanceStatus}
                          </span>
                          {a.absenceReason && (
                            <div className="text-[10px] text-[#6B4B3A] mt-0.5">
                              السبب: {a.absenceReason}
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] text-[#6B4B3A]">{a.departmentName}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Evaluations */}
              <div className="space-y-2">
                <h4 className="font-extrabold text-[#3A1214] border-b border-[#EFE0C0] pb-1.5">
                  آخر التقييمات اليومية المحفوظة ({historyModal.evaluations.length})
                </h4>
                {historyModal.evaluations.length === 0 ? (
                  <p className="text-[#6B4B3A]">لا توجد تقييمات أداء مسجلة لهذا الموظف بعد.</p>
                ) : (
                  <div className="space-y-2">
                    {historyModal.evaluations.slice(0, 10).map((ev) => (
                      <div
                        key={ev.id}
                        className="rounded-xl border border-[#E6DCC8] bg-white p-3 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <div className="font-bold text-[#3A1214]">
                            <span className="font-mono-num">{ev.workDate}</span> — {ev.departmentName}
                          </div>
                          <div className="text-[11px] text-[#6B4B3A] mt-0.5">
                            المشرف: {ev.evaluatedByName} · رقم التقييم:{' '}
                            <span className="font-mono-num">{ev.evaluationNumber}</span>
                          </div>
                        </div>
                        <div className="text-left">
                          <span className="font-mono-num font-extrabold text-sm text-[#8E1422]">
                            {ev.totalPoints}/6 ({ev.percentage}%)
                          </span>
                          <div className="text-[11px] font-bold text-[#5E3A24]">{ev.ratingLabel}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
