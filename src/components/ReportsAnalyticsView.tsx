import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  FileSpreadsheet,
  Filter,
  Printer,
  Search,
  Wrench,
  Edit3,
} from 'lucide-react';
import {
  computePeriodComparison,
  getComparisonPeriods,
  round2,
} from '../../shared/calculations';
import type {
  ApprovalLogEntry,
  AuthUser,
  Department,
  EvaluationReport,
  ReportStatus,
  SupervisorSummary,
  SystemSettings,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { exportReportsToExcel, SHIFT_AR } from '../lib/exportUtils';
import * as evaluationSyncModule from '../services/evaluationSync';
import { PrintReportModal } from './PrintReportModal';
import { RatingLabel, ReportStatusLabel } from './ScoreBadge';

interface ScopedReportsUser extends AuthUser {
  assignedSections?: string[];
}

interface ReportsAnalyticsViewProps {
  user: ScopedReportsUser;
  onEditReport: (reportId: number) => void;
  onCreateCorrectiveActionFromReport: (report: EvaluationReport) => void;
}

type AnalyticsTab = 'list' | 'approvals' | 'daily' | 'weekly' | 'monthly' | 'supervisors';

const LOCAL_CLOUD_REPORTS_KEY = 'mathaq_cloud_evaluations_v1';

const VALID_STATUSES: ReportStatus[] = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'needs_corrective_action',
  'rejected',
];

function normalizeReportStatus(raw: unknown): ReportStatus {
  if (typeof raw === 'string' && (VALID_STATUSES as string[]).includes(raw)) {
    return raw as ReportStatus;
  }
  return 'submitted';
}

function normalizeArabicToken(value: string): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآا]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ');
}

function isDepartmentAllowed(
  user: ScopedReportsUser,
  deptName?: string,
  deptId?: number
): boolean {
  if (user.role === 'admin' || user.role === 'production_manager') return true;
  const assigned = Array.isArray(user.assignedSections) ? user.assignedSections : [];
  if (assigned.length === 0) return false;

  const stripPrefix = (v: string) => (v.startsWith('قسم ') ? v.slice(4).trim() : v);
  const cleanName = stripPrefix(normalizeArabicToken(deptName || ''));
  const cleanId = deptId !== undefined ? String(deptId).trim() : '';

  return assigned.some((item) => {
    const rawToken = (item || '').trim();
    const token = stripPrefix(normalizeArabicToken(rawToken));
    if (!token) return false;
    return (cleanName && cleanName === token) || (cleanId && cleanId === rawToken);
  });
}

function parseScoreFromText(scoreText?: string): {
  overallScore: number | null;
  overallPercentage: number | null;
} {
  if (!scoreText || typeof scoreText !== 'string') {
    return { overallScore: null, overallPercentage: null };
  }
  const scoreMatch = scoreText.match(/(\d+(?:\.\d+)?)\s*\/\s*10/);
  const pctMatch = scoreText.match(/(\d+(?:\.\d+)?)\s*%/);
  const overallScore = scoreMatch ? Number(scoreMatch[1]) : null;
  const overallPercentage = pctMatch
    ? Number(pctMatch[1])
    : overallScore !== null
      ? overallScore * 10
      : null;
  return {
    overallScore: overallScore !== null && Number.isFinite(overallScore) ? overallScore : null,
    overallPercentage:
      overallPercentage !== null && Number.isFinite(overallPercentage) ? overallPercentage : null,
  };
}

function normalizeSingleShift(): 'single' {
  return 'single';
}

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeDeptDedupeKey(deptName?: string, deptId?: number): string {
  let clean = normalizeArabicToken(deptName || '');
  if (clean.startsWith('قسم ') && clean !== 'قسم غير محدد') {
    clean = clean.slice(4).trim();
  }
  return clean || String(deptId || 'unknown');
}

function inferDateFromText(text?: string, fallback = ''): string {
  const t = String(text || '');
  const match = t.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  return match ? match[1] : fallback;
}

function mapRawItemToReport(item: any, index: number): EvaluationReport | null {
  if (!item || typeof item !== 'object') return null;

  const parsedFromScore = parseScoreFromText(item.score || item.scoreSummary);
  const rawOverall =
    typeof item.overallScore === 'number'
      ? item.overallScore
      : item.overallScore !== undefined && item.overallScore !== null && item.overallScore !== ''
        ? Number(item.overallScore)
        : parsedFromScore.overallScore;

  const fallbackNumericScore =
    rawOverall !== null && Number.isFinite(rawOverall)
      ? rawOverall
      : typeof item.criteriaAverage === 'number' && Number.isFinite(item.criteriaAverage)
        ? item.criteriaAverage
        : typeof item.disciplineScore === 'number' && Number.isFinite(item.disciplineScore)
          ? item.disciplineScore
          : null;

  const overallScore = fallbackNumericScore;

  const overallPercentage =
    typeof item.overallPercentage === 'number' && Number.isFinite(item.overallPercentage)
      ? item.overallPercentage
      : item.overallPercentage !== undefined &&
          item.overallPercentage !== null &&
          item.overallPercentage !== '' &&
          Number.isFinite(Number(item.overallPercentage))
        ? Number(item.overallPercentage)
        : overallScore !== null
          ? overallScore * 10
          : parsedFromScore.overallPercentage;

  const notesText = typeof item.notes === 'string' ? item.notes.trim() : '';
  const createdMs =
    typeof item.createdAtMs === 'number' && Number.isFinite(item.createdAtMs) && item.createdAtMs > 0
      ? item.createdAtMs
      : 0;
  const createdMsDate = createdMs > 0 ? toLocalDateStr(new Date(createdMs)) : '';
  const createdAtStrDate =
    item.createdAt && typeof item.createdAt === 'string' ? String(item.createdAt).slice(0, 10) : '';
  const evalDate =
    item.evaluationDate ||
    item.date ||
    createdMsDate ||
    createdAtStrDate ||
    inferDateFromText(notesText, '');

  if (!evalDate) {
    return null;
  }

  const createdMsTime =
    createdMs > 0
      ? `${String(new Date(createdMs).getHours()).padStart(2, '0')}:${String(
          new Date(createdMs).getMinutes()
        ).padStart(2, '0')}`
      : '';
  const evalTime =
    item.evaluationTime ||
    item.time ||
    createdMsTime ||
    (item.createdAt && String(item.createdAt).includes('T')
      ? String(item.createdAt).split('T')[1].slice(0, 5)
      : '00:00');

  const shiftValue = normalizeSingleShift();

  const deptNameRaw = String(item.departmentName || item.department || '').trim();
  const supNameRaw = String(item.supervisorName || item.supervisor || '').trim();

  const hasRealDept =
    Boolean(deptNameRaw) && normalizeArabicToken(deptNameRaw) !== 'قسم غير محدد';
  const hasContent =
    overallScore !== null ||
    overallPercentage !== null ||
    Boolean(notesText) ||
    (Array.isArray(item.scores) && item.scores.length > 0);
  if (!hasRealDept && !hasContent) {
    return null;
  }

  const deptName = hasRealDept ? deptNameRaw : 'قسم غير محدد';
  const supName = supNameRaw || 'مشرف';

  const reportNumber =
    item.reportNumber ||
    item.code ||
    `CLD-${evalDate.replace(/-/g, '')}-${String(index + 1).padStart(3, '0')}`;

  const numericId =
    typeof item.id === 'number'
      ? item.id
      : Number(String(item.id || '').replace(/\D/g, '')) || 900000 + index + 1;

  let ratingLabel = item.ratingLabel || '';
  let ratingColor = item.ratingColor || '';
  if (!ratingLabel && overallScore !== null) {
    if (overallScore >= 9) {
      ratingLabel = 'ممتاز';
      ratingColor = 'emerald';
    } else if (overallScore >= 7.5) {
      ratingLabel = 'جيد جداً';
      ratingColor = 'blue';
    } else if (overallScore >= 6) {
      ratingLabel = 'جيد';
      ratingColor = 'amber';
    } else {
      ratingLabel = 'يحتاج متابعة';
      ratingColor = 'red';
    }
  }

  return {
    id: numericId,
    reportNumber,
    departmentId: typeof item.departmentId === 'number' ? item.departmentId : 0,
    departmentName: deptName,
    supervisorId: typeof item.supervisorId === 'number' ? item.supervisorId : 0,
    supervisorName: supName,
    createdByUserId: item.createdByUserId ?? item.supervisorId,
    evaluationDate: evalDate,
    evaluationTime: evalTime,
    shift: shiftValue,
    status: normalizeReportStatus(item.status),
    criteriaAverage:
      typeof item.criteriaAverage === 'number' ? item.criteriaAverage : overallScore,
    disciplineScore: typeof item.disciplineScore === 'number' ? item.disciplineScore : null,
    overallScore,
    overallPercentage,
    ratingLabel,
    ratingColor,
    notes: notesText,
    improvementSuggestions: item.improvementSuggestions || '',
    approvedByName: item.approvedByName ?? null,
    approvedAt: item.approvedAt ?? null,
    approvalMethod: item.approvalMethod ?? null,
    reviewReason: item.reviewReason ?? null,
    submittedAt: item.submittedAt ?? null,
    attachments: Array.isArray(item.attachments) ? item.attachments : [],
    scores: Array.isArray(item.scores) ? item.scores : [],
    ...(createdMs > 0 ? { createdAtMs: createdMs } : {}),
  } as EvaluationReport;
}

function readLocalStoredReports(): EvaluationReport[] {
  try {
    const raw = localStorage.getItem(LOCAL_CLOUD_REPORTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    let changed = false;
    const cleanedRaw = parsed.filter((item: any) => {
      if (!item || typeof item !== 'object') {
        changed = true;
        return false;
      }
      const num = String(item.reportNumber || '');
      if (/^CLD-\d{8}-\d{3}$/.test(num)) {
        changed = true;
        return false;
      }
      const ms =
        typeof item.createdAtMs === 'number' && item.createdAtMs > 0
          ? item.createdAtMs
          : typeof item.createdAt === 'string' && !Number.isNaN(Date.parse(item.createdAt))
            ? Date.parse(item.createdAt)
            : 0;
      if (ms > 0) {
        const realDate = toLocalDateStr(new Date(ms));
        if (item.evaluationDate && item.evaluationDate !== realDate) {
          item.evaluationDate = realDate;
          changed = true;
        }
      }
      return true;
    });
    if (changed || cleanedRaw.length !== parsed.length) {
      localStorage.setItem(LOCAL_CLOUD_REPORTS_KEY, JSON.stringify(cleanedRaw));
    }
    return cleanedRaw
      .map((item, idx) => mapRawItemToReport(item, idx))
      .filter((r): r is EvaluationReport => Boolean(r));
  } catch {
    return [];
  }
}

function scoreReportQuality(r: EvaluationReport): number {
  let rank = 0;
  const st = normalizeReportStatus(r.status);
  if (st !== 'draft') rank += 1000;
  if (st === 'approved') rank += 500;
  if (!String(r.reportNumber || '').startsWith('CLD-')) rank += 200;
  if (Array.isArray(r.scores) && r.scores.length > 0) rank += 100;
  if (r.departmentId && r.departmentId > 0) rank += 50;
  if (r.notes && r.notes.trim()) rank += 10;
  return rank;
}

function pickPreferredReport(a: EvaluationReport, b: EvaluationReport): EvaluationReport {
  const rankA = scoreReportQuality(a);
  const rankB = scoreReportQuality(b);
  const timeCompare = String(b.evaluationTime || '').localeCompare(String(a.evaluationTime || ''));
  const aWins = rankA !== rankB ? rankA > rankB : timeCompare <= 0;
  const primary = aWins ? a : b;
  const secondary = aWins ? b : a;

  return {
    ...secondary,
    ...primary,
    status:
      normalizeReportStatus(primary.status) === 'approved' ||
      normalizeReportStatus(secondary.status) === 'approved'
        ? 'approved'
        : normalizeReportStatus(primary.status ?? secondary.status),
    departmentId: primary.departmentId > 0 ? primary.departmentId : secondary.departmentId,
    overallScore: primary.overallScore ?? secondary.overallScore,
    overallPercentage: primary.overallPercentage ?? secondary.overallPercentage,
    ratingLabel: primary.ratingLabel || secondary.ratingLabel,
    ratingColor: primary.ratingColor || secondary.ratingColor,
    notes: primary.notes || secondary.notes,
    improvementSuggestions: primary.improvementSuggestions || secondary.improvementSuggestions,
    approvedByName: primary.approvedByName || secondary.approvedByName || null,
    approvedAt: primary.approvedAt || secondary.approvedAt || null,
    approvalMethod: primary.approvalMethod || secondary.approvalMethod || null,
    reviewReason: primary.reviewReason || secondary.reviewReason || null,
    submittedAt: primary.submittedAt || secondary.submittedAt || null,
    scores:
      Array.isArray(primary.scores) && primary.scores.length > 0
        ? primary.scores
        : secondary.scores,
  };
}

function mergeUniqueReports(...lists: EvaluationReport[][]): EvaluationReport[] {
  const map = new Map<string, EvaluationReport>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      if (!raw) continue;
      const r: EvaluationReport = { ...raw, status: normalizeReportStatus(raw.status) };
      const key =
        r.status !== 'draft'
          ? `dayDept:${r.evaluationDate}|${normalizeDeptDedupeKey(r.departmentName, r.departmentId)}`
          : r.reportNumber
            ? `draftNum:${r.reportNumber}`
            : `draftId:${r.id}:${r.evaluationDate}:${normalizeDeptDedupeKey(r.departmentName, r.departmentId)}`;

      if (!map.has(key)) {
        map.set(key, r);
      } else {
        map.set(key, pickPreferredReport(map.get(key)!, r));
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const dateCmp = String(b.evaluationDate || '').localeCompare(String(a.evaluationDate || ''));
    if (dateCmp !== 0) return dateCmp;
    return String(b.evaluationTime || '').localeCompare(String(a.evaluationTime || ''));
  });
}

function deduplicateDailyReports(reports: EvaluationReport[], targetDate: string): EvaluationReport[] {
  const exactDateList = reports.filter((r) => r && r.evaluationDate === targetDate);
  const seen = new Map<string, EvaluationReport>();

  for (const r of exactDateList) {
    const deptKey = normalizeDeptDedupeKey(r.departmentName, r.departmentId);
    const dupSignature = `${r.evaluationDate}|${deptKey}`;

    if (!seen.has(dupSignature)) {
      seen.set(dupSignature, r);
    } else {
      seen.set(dupSignature, pickPreferredReport(seen.get(dupSignature)!, r));
    }
  }

  return Array.from(seen.values());
}

function resolveCanonicalDept(
  deptName: string | undefined,
  deptId: number | undefined,
  departments: Department[]
): { key: string; departmentId: number; departmentName: string } {
  if (typeof deptId === 'number' && deptId > 0) {
    const byId = departments.find((d) => d.id === deptId);
    if (byId) {
      return { key: `id:${byId.id}`, departmentId: byId.id, departmentName: byId.name };
    }
    return {
      key: `id:${deptId}`,
      departmentId: deptId,
      departmentName: (deptName || 'قسم غير محدد').trim(),
    };
  }
  const normalizedTarget = normalizeDeptDedupeKey(deptName, deptId);
  const byName = departments.find(
    (d) => normalizeDeptDedupeKey(d.name, d.id) === normalizedTarget
  );
  if (byName) {
    return { key: `id:${byName.id}`, departmentId: byName.id, departmentName: byName.name };
  }
  return {
    key: `name:${normalizedTarget}`,
    departmentId: deptId || 0,
    departmentName: (deptName || 'قسم غير محدد').trim(),
  };
}

function getComparisonActivityScore(list: any[]): number {
  if (!Array.isArray(list) || list.length === 0) return 0;
  return list.reduce(
    (sum, d) =>
      sum +
      (Number(d?.evaluationsCount) || 0) +
      (Number(d?.approvedCount) || 0) +
      (Number(d?.previousEvaluationsCount) || 0),
    0
  );
}

function enrichComparisonRow(row: any) {
  const cur =
    row?.currentAverage !== null && row?.currentAverage !== undefined
      ? Number(row.currentAverage)
      : row?.averageScore !== null && row?.averageScore !== undefined
        ? Number(row.averageScore)
        : null;
  const prev =
    row?.previousAverage !== null && row?.previousAverage !== undefined
      ? Number(row.previousAverage)
      : null;

  if (cur !== null && prev !== null && Number.isFinite(cur) && Number.isFinite(prev)) {
    const delta =
      row?.delta !== null && row?.delta !== undefined && Number.isFinite(Number(row.delta))
        ? round2(Number(row.delta))
        : round2(cur - prev);
    const deltaPercentage =
      row?.deltaPercentage !== null &&
      row?.deltaPercentage !== undefined &&
      Number.isFinite(Number(row.deltaPercentage))
        ? round2(Number(row.deltaPercentage))
        : round2(delta * 10);
    const trendStatus =
      delta > 0 ? 'improved' : delta < 0 ? 'declined' : 'stable';
    const trendLabel =
      delta > 0 ? 'تحسن' : delta < 0 ? 'تراجع' : 'ثابت';
    return {
      ...row,
      currentAverage: round2(cur),
      previousAverage: round2(prev),
      delta,
      deltaPercentage,
      trendStatus,
      trendLabel,
    };
  }

  return {
    ...row,
    currentAverage: cur !== null && Number.isFinite(cur) ? round2(cur) : null,
    previousAverage: prev !== null && Number.isFinite(prev) ? round2(prev) : null,
    delta: null,
    deltaPercentage: null,
    trendStatus: 'no_data',
    trendLabel: 'لا توجد بيانات مقارنة',
  };
}

function computeDerivedAnalytics(
  allReports: EvaluationReport[],
  rawTargetDate: string,
  departments: Department[] = []
) {
  const periods = getComparisonPeriods(rawTargetDate);
  const targetDate = periods.targetDate;

  const submittedReports = allReports.filter((r) => r.status !== 'draft');
  const approvedReports = submittedReports.filter(
    (r) =>
      r.status === 'approved' &&
      typeof r.overallScore === 'number' &&
      Number.isFinite(r.overallScore)
  );

  const dailyReports = deduplicateDailyReports(submittedReports, targetDate);
  const dailyScores = dailyReports
    .map((r) => r.overallScore)
    .filter((s): s is number => typeof s === 'number' && Number.isFinite(s));
  const dailyAvg =
    dailyScores.length > 0
      ? round2(dailyScores.reduce((acc, v) => acc + v, 0) / dailyScores.length)
      : null;

  const {
    currentStart: startWeekDate,
    previousStart: prevWeekStartDate,
    previousEnd: prevWeekEndDate,
  } = periods.weekly;

  const {
    currentStart: startMonthDate,
    previousStart: prevMonthStartDate,
    previousEnd: prevMonthEndDate,
  } = periods.monthly;

  const weekAllReports = submittedReports.filter(
    (r) => r.evaluationDate >= startWeekDate && r.evaluationDate <= targetDate
  );
  const weekCurApproved = approvedReports.filter(
    (r) => r.evaluationDate >= startWeekDate && r.evaluationDate <= targetDate
  );
  const weekPrevApproved = approvedReports.filter(
    (r) => r.evaluationDate >= prevWeekStartDate && r.evaluationDate <= prevWeekEndDate
  );

  const monthAllReports = submittedReports.filter(
    (r) => r.evaluationDate >= startMonthDate && r.evaluationDate <= targetDate
  );
  const monthCurApproved = approvedReports.filter(
    (r) => r.evaluationDate >= startMonthDate && r.evaluationDate <= targetDate
  );
  const monthPrevApproved = approvedReports.filter(
    (r) => r.evaluationDate >= prevMonthStartDate && r.evaluationDate <= prevMonthEndDate
  );

  const deptCatalogMap = new Map<string, { departmentId: number; departmentName: string }>();
  for (const d of departments) {
    deptCatalogMap.set(`id:${d.id}`, { departmentId: d.id, departmentName: d.name });
  }
  for (const r of [
    ...weekCurApproved,
    ...weekPrevApproved,
    ...monthAllReports,
    ...monthPrevApproved,
  ]) {
    const resolved = resolveCanonicalDept(r.departmentName, r.departmentId, departments);
    if (!deptCatalogMap.has(resolved.key)) {
      deptCatalogMap.set(resolved.key, {
        departmentId: resolved.departmentId,
        departmentName: resolved.departmentName,
      });
    }
  }

  const canonicalDepts = Array.from(deptCatalogMap.entries());

  const weeklyDepartments = canonicalDepts.map(([deptKey, deptMeta]) => {
    const curScores = weekCurApproved
      .filter(
        (r) =>
          resolveCanonicalDept(r.departmentName, r.departmentId, departments).key === deptKey
      )
      .map((r) => r.overallScore as number);
    const prevScores = weekPrevApproved
      .filter(
        (r) =>
          resolveCanonicalDept(r.departmentName, r.departmentId, departments).key === deptKey
      )
      .map((r) => r.overallScore as number);

    const cmp = computePeriodComparison(curScores, prevScores);
    return {
      departmentId: deptMeta.departmentId,
      departmentName: deptMeta.departmentName,
      evaluationsCount: curScores.length,
      previousEvaluationsCount: prevScores.length,
      currentAverage: cmp.currentAverage,
      previousAverage: cmp.previousAverage,
      delta: cmp.delta,
      deltaPercentage: cmp.deltaPercentage,
      trendStatus: cmp.trendStatus,
      trendLabel: cmp.trendLabel,
    };
  });

  const recurringIssues = weekAllReports
    .filter((r) => r.notes && r.notes.trim())
    .map((r) => ({
      departmentId: r.departmentId,
      departmentName: r.departmentName,
      note: r.notes,
      reportNumber: r.reportNumber,
      date: r.evaluationDate,
    }));

  const monthlyDepartments = canonicalDepts.map(([deptKey, deptMeta]) => {
    const allInMonth = monthAllReports.filter(
      (r) =>
        resolveCanonicalDept(r.departmentName, r.departmentId, departments).key === deptKey
    );
    const curApproved = monthCurApproved.filter(
      (r) =>
        resolveCanonicalDept(r.departmentName, r.departmentId, departments).key === deptKey
    );
    const prevApproved = monthPrevApproved.filter(
      (r) =>
        resolveCanonicalDept(r.departmentName, r.departmentId, departments).key === deptKey
    );

    const curScores = curApproved.map((r) => r.overallScore as number);
    const prevScores = prevApproved.map((r) => r.overallScore as number);
    const cmp = computePeriodComparison(curScores, prevScores);

    const discValues = curApproved
      .map((r) => r.disciplineScore)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const disciplineAverage =
      discValues.length > 0
        ? round2(discValues.reduce((a, b) => a + b, 0) / discValues.length)
        : null;

    return {
      departmentId: deptMeta.departmentId,
      departmentName: deptMeta.departmentName,
      evaluationsCount: allInMonth.length,
      approvedCount: curApproved.length,
      previousEvaluationsCount: prevApproved.length,
      averageScore: cmp.currentAverage,
      averagePercentage:
        cmp.currentAverage !== null ? round2((cmp.currentAverage / 10) * 100) : null,
      disciplineAverage,
      currentAverage: cmp.currentAverage,
      previousAverage: cmp.previousAverage,
      delta: cmp.delta,
      deltaPercentage: cmp.deltaPercentage,
      trendStatus: cmp.trendStatus,
      trendLabel: cmp.trendLabel,
    };
  });

  const recommendations = monthAllReports
    .filter((r) => r.improvementSuggestions && r.improvementSuggestions.trim())
    .map((r) => ({
      departmentId: r.departmentId,
      departmentName: r.departmentName,
      suggestion: r.improvementSuggestions,
      date: r.evaluationDate,
    }));

  const supMap = new Map<
    string,
    {
      supervisorId: number | string;
      supervisorName: string;
      assignedDepartmentNames: Set<string>;
      evaluationsSubmittedCount: number;
      activeDays: Set<string>;
      approvedReportsCount: number;
      scores: number[];
      percentages: number[];
      lastSubmissionDate: string;
    }
  >();

  for (const r of submittedReports) {
    const supName = (r.supervisorName || 'مشرف').trim();
    const key = normalizeArabicToken(supName) || String(r.supervisorId || 'sup');
    if (!supMap.has(key)) {
      supMap.set(key, {
        supervisorId: r.supervisorId || key,
        supervisorName: supName,
        assignedDepartmentNames: new Set<string>(),
        evaluationsSubmittedCount: 0,
        activeDays: new Set<string>(),
        approvedReportsCount: 0,
        scores: [],
        percentages: [],
        lastSubmissionDate: '',
      });
    }
    const entry = supMap.get(key)!;
    entry.evaluationsSubmittedCount += 1;
    if (r.departmentName) entry.assignedDepartmentNames.add(r.departmentName);
    if (r.evaluationDate) {
      entry.activeDays.add(r.evaluationDate);
      if (!entry.lastSubmissionDate || r.evaluationDate > entry.lastSubmissionDate) {
        entry.lastSubmissionDate = r.evaluationDate;
      }
    }
    if (r.status === 'approved') entry.approvedReportsCount += 1;
    if (typeof r.overallScore === 'number' && Number.isFinite(r.overallScore)) {
      entry.scores.push(r.overallScore);
    }
    if (typeof r.overallPercentage === 'number' && Number.isFinite(r.overallPercentage)) {
      entry.percentages.push(r.overallPercentage);
    }
  }

  const derivedSupervisors = Array.from(supMap.values()).map((s) => ({
    supervisorId: s.supervisorId,
    supervisorName: s.supervisorName,
    assignedDepartmentNames: Array.from(s.assignedDepartmentNames),
    evaluationsSubmittedCount: s.evaluationsSubmittedCount,
    activeMonitoringDaysCount: s.activeDays.size,
    approvedReportsCount: s.approvedReportsCount,
    departmentsAverageScore:
      s.scores.length > 0 ? round2(s.scores.reduce((a, b) => a + b, 0) / s.scores.length) : null,
    departmentsAveragePercentage:
      s.percentages.length > 0
        ? round2(s.percentages.reduce((a, b) => a + b, 0) / s.percentages.length)
        : null,
    lastSubmissionDate: s.lastSubmissionDate || null,
  }));

  return {
    targetDate,
    daily: {
      date: targetDate,
      averageScore: dailyAvg,
      reports: dailyReports,
    },
    weekly: {
      startDate: startWeekDate,
      endDate: targetDate,
      previousStartDate: prevWeekStartDate,
      previousEndDate: prevWeekEndDate,
      totalEvaluations: weekCurApproved.length,
      previousTotalEvaluations: weekPrevApproved.length,
      departments: weeklyDepartments,
      recurringIssues,
    },
    monthly: {
      startDate: startMonthDate,
      endDate: targetDate,
      previousStartDate: prevMonthStartDate,
      previousEndDate: prevMonthEndDate,
      totalEvaluations: monthAllReports.length,
      approvedTotalEvaluations: monthCurApproved.length,
      previousTotalEvaluations: monthPrevApproved.length,
      departments: monthlyDepartments,
      recommendations,
    },
    supervisors: derivedSupervisors,
  };
}

function normalizeAnalytics(raw: any, fallbackDate: string, derivedFallback?: any) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const dailySrc = src.daily && typeof src.daily === 'object' ? src.daily : {};
  const weeklySrc = src.weekly && typeof src.weekly === 'object' ? src.weekly : {};
  const monthlySrc = src.monthly && typeof src.monthly === 'object' ? src.monthly : {};
  const periods = getComparisonPeriods(fallbackDate || src.targetDate || dailySrc.date);
  const targetDate = periods.targetDate;

  const apiDailyReports = Array.isArray(dailySrc.reports)
    ? dailySrc.reports
        .map((item: any, idx: number) => mapRawItemToReport(item, idx))
        .filter((r: EvaluationReport | null): r is EvaluationReport => Boolean(r))
    : [];

  const mergedDailyReports = deduplicateDailyReports(
    mergeUniqueReports(apiDailyReports, derivedFallback?.daily?.reports || []),
    targetDate
  );

  const dailyScores = mergedDailyReports
    .map((r: any) => r.overallScore)
    .filter((s: any): s is number => typeof s === 'number' && Number.isFinite(s));

  const dailyAvg =
    dailyScores.length > 0
      ? dailyScores.reduce((a: number, b: number) => a + b, 0) / dailyScores.length
      : null;

  const rawWeeklyDepts = Array.isArray(weeklySrc.departments) ? weeklySrc.departments : [];
  const derivedWeeklyDepts = Array.isArray(derivedFallback?.weekly?.departments)
    ? derivedFallback.weekly.departments
    : [];

  const useDerivedWeekly =
    derivedWeeklyDepts.length > 0 &&
    (rawWeeklyDepts.length === 0 ||
      getComparisonActivityScore(derivedWeeklyDepts) >= getComparisonActivityScore(rawWeeklyDepts));

  const weeklyDepts = (useDerivedWeekly ? derivedWeeklyDepts : rawWeeklyDepts).map(enrichComparisonRow);

  const weeklyIssues =
    Array.isArray(weeklySrc.recurringIssues) && weeklySrc.recurringIssues.length > 0
      ? weeklySrc.recurringIssues
      : derivedFallback?.weekly?.recurringIssues || [];

  const rawMonthlyDepts = Array.isArray(monthlySrc.departments) ? monthlySrc.departments : [];
  const derivedMonthlyDepts = Array.isArray(derivedFallback?.monthly?.departments)
    ? derivedFallback.monthly.departments
    : [];

  const useDerivedMonthly =
    derivedMonthlyDepts.length > 0 &&
    (rawMonthlyDepts.length === 0 ||
      getComparisonActivityScore(derivedMonthlyDepts) >= getComparisonActivityScore(rawMonthlyDepts));

  const monthlyDepts = (useDerivedMonthly ? derivedMonthlyDepts : rawMonthlyDepts).map(enrichComparisonRow);

  const monthlyRecs =
    Array.isArray(monthlySrc.recommendations) && monthlySrc.recommendations.length > 0
      ? monthlySrc.recommendations
      : derivedFallback?.monthly?.recommendations || [];

  const apiSups = Array.isArray(src.supervisors) ? src.supervisors : [];
  const derivedSups: any[] = Array.isArray(derivedFallback?.supervisors)
    ? derivedFallback.supervisors
    : [];

  const supMergedMap = new Map<string, any>();
  for (const dSup of derivedSups) {
    const k =
      normalizeArabicToken(dSup.supervisorName || dSup.displayName || '') ||
      String(dSup.supervisorId);
    supMergedMap.set(k, { ...dSup });
  }
  for (const aSup of apiSups) {
    const name = aSup.supervisorName || aSup.displayName || '';
    const k = normalizeArabicToken(name) || String(aSup.supervisorId || aSup.id);
    const prev = supMergedMap.get(k);
    if (prev) {
      supMergedMap.set(k, {
        ...prev,
        ...aSup,
        supervisorName: name || prev.supervisorName,
        assignedDepartmentNames:
          Array.isArray(aSup.assignedDepartmentNames) && aSup.assignedDepartmentNames.length > 0
            ? aSup.assignedDepartmentNames
            : prev.assignedDepartmentNames,
        evaluationsSubmittedCount:
          Number(aSup.evaluationsSubmittedCount) > 0
            ? aSup.evaluationsSubmittedCount
            : prev.evaluationsSubmittedCount,
        activeMonitoringDaysCount:
          Number(aSup.activeMonitoringDaysCount) > 0
            ? aSup.activeMonitoringDaysCount
            : prev.activeMonitoringDaysCount,
        approvedReportsCount:
          Number(aSup.approvedReportsCount) > 0
            ? aSup.approvedReportsCount
            : prev.approvedReportsCount,
        departmentsAverageScore:
          aSup.departmentsAverageScore !== null && aSup.departmentsAverageScore !== undefined
            ? aSup.departmentsAverageScore
            : prev.departmentsAverageScore,
        departmentsAveragePercentage:
          aSup.departmentsAveragePercentage !== null &&
          aSup.departmentsAveragePercentage !== undefined
            ? aSup.departmentsAveragePercentage
            : prev.departmentsAveragePercentage,
        lastSubmissionDate: aSup.lastSubmissionDate || prev.lastSubmissionDate,
      });
    } else {
      supMergedMap.set(k, {
        ...aSup,
        supervisorName: name,
        evaluationsSubmittedCount: Number(aSup.evaluationsSubmittedCount) || 0,
        activeMonitoringDaysCount: Number(aSup.activeMonitoringDaysCount) || 0,
        approvedReportsCount: Number(aSup.approvedReportsCount) || 0,
      });
    }
  }

  return {
    targetDate,
    daily: {
      date: targetDate,
      averageScore: dailyAvg,
      reports: mergedDailyReports,
    },
    weekly: {
      startDate: useDerivedWeekly
        ? derivedFallback?.weekly?.startDate || periods.weekly.currentStart
        : weeklySrc.startDate || periods.weekly.currentStart,
      endDate: targetDate,
      previousStartDate: useDerivedWeekly
        ? derivedFallback?.weekly?.previousStartDate || periods.weekly.previousStart
        : weeklySrc.previousStartDate || periods.weekly.previousStart,
      previousEndDate: useDerivedWeekly
        ? derivedFallback?.weekly?.previousEndDate || periods.weekly.previousEnd
        : weeklySrc.previousEndDate || periods.weekly.previousEnd,
      totalEvaluations: useDerivedWeekly
        ? derivedFallback?.weekly?.totalEvaluations || 0
        : typeof weeklySrc.totalEvaluations === 'number'
          ? weeklySrc.totalEvaluations
          : derivedFallback?.weekly?.totalEvaluations || 0,
      previousTotalEvaluations: useDerivedWeekly
        ? derivedFallback?.weekly?.previousTotalEvaluations || 0
        : typeof weeklySrc.previousTotalEvaluations === 'number'
          ? weeklySrc.previousTotalEvaluations
          : derivedFallback?.weekly?.previousTotalEvaluations || 0,
      departments: weeklyDepts,
      recurringIssues: weeklyIssues,
    },
    monthly: {
      startDate: useDerivedMonthly
        ? derivedFallback?.monthly?.startDate || periods.monthly.currentStart
        : monthlySrc.startDate || periods.monthly.currentStart,
      endDate: targetDate,
      previousStartDate: useDerivedMonthly
        ? derivedFallback?.monthly?.previousStartDate || periods.monthly.previousStart
        : monthlySrc.previousStartDate || periods.monthly.previousStart,
      previousEndDate: useDerivedMonthly
        ? derivedFallback?.monthly?.previousEndDate || periods.monthly.previousEnd
        : monthlySrc.previousEndDate || periods.monthly.previousEnd,
      totalEvaluations: useDerivedMonthly
        ? derivedFallback?.monthly?.totalEvaluations || 0
        : typeof monthlySrc.totalEvaluations === 'number'
          ? monthlySrc.totalEvaluations
          : derivedFallback?.monthly?.totalEvaluations || 0,
      approvedTotalEvaluations: useDerivedMonthly
        ? derivedFallback?.monthly?.approvedTotalEvaluations || 0
        : typeof monthlySrc.approvedTotalEvaluations === 'number'
          ? monthlySrc.approvedTotalEvaluations
          : derivedFallback?.monthly?.approvedTotalEvaluations || 0,
      previousTotalEvaluations: useDerivedMonthly
        ? derivedFallback?.monthly?.previousTotalEvaluations || 0
        : typeof monthlySrc.previousTotalEvaluations === 'number'
          ? monthlySrc.previousTotalEvaluations
          : derivedFallback?.monthly?.previousTotalEvaluations || 0,
      departments: monthlyDepts,
      recommendations: monthlyRecs,
    },
    supervisors: Array.from(supMergedMap.values()),
  };
}

export const ReportsAnalyticsView: React.FC<ReportsAnalyticsViewProps> = ({
  user,
  onEditReport,
  onCreateCorrectiveActionFromReport,
}) => {
  const isAdmin = user.role === 'admin' || user.role === 'production_manager';

  const [activeTab, setActiveTab] = useState<AnalyticsTab>('list');
  const [apiReports, setApiReports] = useState<EvaluationReport[]>([]);
  const [unfilteredApiReports, setUnfilteredApiReports] = useState<EvaluationReport[]>([]);
  const [cloudReports, setCloudReports] = useState<EvaluationReport[]>(() => readLocalStoredReports());
  const [cloudDocIdByReportNumber, setCloudDocIdByReportNumber] = useState<Record<string, string>>(
    {}
  );
  const [departments, setDepartments] = useState<Department[]>([]);
  const [supervisors, setSupervisors] = useState<SupervisorSummary[]>([]);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [rawAnalytics, setRawAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [supervisorId, setSupervisorId] = useState('');
  const [status, setStatus] = useState('');
  const [ratingLabel, setRatingLabel] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [analyticsDate, setAnalyticsDate] = useState(() => toLocalDateStr(new Date()));

  const [selectedReport, setSelectedReport] = useState<EvaluationReport | null>(null);
  const [printReport, setPrintReport] = useState<EvaluationReport | null>(null);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [actionReasonInput, setActionReasonInput] = useState('');

  const [approvalLogs, setApprovalLogs] = useState<ApprovalLogEntry[]>([]);
  const [approvalMethodFilter, setApprovalMethodFilter] = useState('');
  const [approvalStatusFilter, setApprovalStatusFilter] = useState('');
  const [approvalSearch, setApprovalSearch] = useState('');
  const [approvalLogsLoading, setApprovalLogsLoading] = useState(false);

  const handleSelectReportForEdit = (report: EvaluationReport) => {
    try {
      (window as any).__PENDING_EDIT_REPORT__ = report;
    } catch {
      // ignore
    }
    onEditReport(report.id);
  };

  useEffect(() => {
    if (!isAdmin) {
      setSelectedReport(null);
      setPrintReport(null);
    }
  }, [isAdmin]);

  useEffect(() => {
    const mod: any = evaluationSyncModule;
    let unsubscribe: (() => void) | undefined;

    const handleIncomingList = (incoming: any) => {
      if (!Array.isArray(incoming)) return;

      const docIdMap: Record<string, string> = {};
      incoming.forEach((rawItem: any, idx: number) => {
        const mappedItem = mapRawItemToReport(rawItem, idx);
        if (mappedItem?.reportNumber && rawItem?.id) {
          docIdMap[mappedItem.reportNumber] = String(rawItem.id);
        }
      });
      if (Object.keys(docIdMap).length > 0) {
        setCloudDocIdByReportNumber((prev) => ({ ...prev, ...docIdMap }));
      }

      const mapped = incoming
        .map((item, idx) => mapRawItemToReport(item, idx))
        .filter((r): r is EvaluationReport => Boolean(r));
      const localStored = readLocalStoredReports();
      setCloudReports(mergeUniqueReports(mapped, localStored));
    };

    try {
      if (typeof mod.subscribeToEvaluations === 'function') {
        const res = mod.subscribeToEvaluations(handleIncomingList);
        if (typeof res === 'function') unsubscribe = res;
      } else if (typeof mod.subscribeEvaluations === 'function') {
        const res = mod.subscribeEvaluations(handleIncomingList);
        if (typeof res === 'function') unsubscribe = res;
      }

      const fetcher =
        mod.getCloudEvaluations ||
        mod.fetchCloudEvaluations ||
        mod.getPublishedEvaluations ||
        mod.listCloudEvaluations;

      if (typeof fetcher === 'function') {
        Promise.resolve(fetcher()).then(handleIncomingList).catch(() => {});
      }
    } catch {
      // ignore optional sync hook errors
    }

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  const analyticsSourceReports = useMemo(
    () =>
      mergeUniqueReports(
        unfilteredApiReports.length > 0 ? unfilteredApiReports : apiReports,
        cloudReports
      ),
    [unfilteredApiReports, apiReports, cloudReports]
  );

  const combinedAllReports = useMemo(() => {
    const merged = mergeUniqueReports(apiReports, cloudReports);

    return merged.filter((r) => {
      if (departmentId) {
        const targetDept = departments.find((d) => String(d.id) === String(departmentId));
        const matchesId = targetDept && r.departmentId === targetDept.id;
        const matchesName =
          targetDept &&
          normalizeArabicToken(r.departmentName) === normalizeArabicToken(targetDept.name);
        if (!matchesId && !matchesName) return false;
      }
      if (status && r.status !== status) return false;
      if (ratingLabel && r.ratingLabel !== ratingLabel) return false;
      if (fromDate && r.evaluationDate < fromDate) return false;
      if (toDate && r.evaluationDate > toDate) return false;
      return true;
    });
  }, [apiReports, cloudReports, departmentId, status, ratingLabel, fromDate, toDate, departments]);

  const allowedDepartments = useMemo(() => {
    if (isAdmin) return departments;
    return departments.filter((d) => isDepartmentAllowed(user, d.name, d.id));
  }, [departments, user, isAdmin]);

  const scopedReports = useMemo(() => {
    const baseList = isAdmin
      ? combinedAllReports
      : combinedAllReports.filter((r) =>
          isDepartmentAllowed(user, r.departmentName, r.departmentId)
        );

    if (!search.trim()) return baseList;
    const q = search.trim().toLowerCase();
    return baseList.filter(
      (r) =>
        (r.reportNumber || '').toLowerCase().includes(q) ||
        (r.departmentName || '').toLowerCase().includes(q) ||
        (r.supervisorName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
    );
  }, [combinedAllReports, user, search, isAdmin]);

  const loadMetadata = async () => {
    try {
      const [deptRes, supRes, setRes] = await Promise.allSettled([
        apiRequest<{ departments?: Department[] }>('/api/departments'),
        apiRequest<{ supervisors?: SupervisorSummary[] }>('/api/supervisors'),
        apiRequest<{ settings?: SystemSettings | null }>('/api/settings'),
      ]);
      if (deptRes.status === 'fulfilled') {
        setDepartments(
          Array.isArray(deptRes.value?.departments) ? deptRes.value.departments : []
        );
      }
      if (supRes.status === 'fulfilled') {
        setSupervisors(
          Array.isArray(supRes.value?.supervisors) ? supRes.value.supervisors : []
        );
      }
      if (setRes.status === 'fulfilled') {
        setSettings(setRes.value?.settings ?? null);
      }
    } catch {
      // handled gracefully
    }
  };

  const loadReports = async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (departmentId) qs.set('departmentId', departmentId);
      if (isAdmin && supervisorId) qs.set('supervisorId', supervisorId);
      if (status) qs.set('status', status);
      if (ratingLabel) qs.set('ratingLabel', ratingLabel);
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', toDate);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiRequest<{ reports?: EvaluationReport[] }>(
        `/api/reports?${qs.toString()}`
      );
      setApiReports(Array.isArray(res?.reports) ? res.reports : []);
    } catch {
      setApiReports([]);
    } finally {
      setLoading(false);
    }
  };

  const loadAnalytics = async () => {
    try {
      const [summaryRes, allRepRes] = await Promise.allSettled([
        apiRequest<any>(`/api/analytics/summary?date=${analyticsDate}`),
        apiRequest<{ reports?: EvaluationReport[] }>('/api/reports'),
      ]);
      if (summaryRes.status === 'fulfilled') {
        setRawAnalytics(summaryRes.value);
      } else {
        setRawAnalytics(null);
      }
      if (allRepRes.status === 'fulfilled' && Array.isArray(allRepRes.value?.reports)) {
        setUnfilteredApiReports(allRepRes.value.reports);
      }
    } catch {
      setRawAnalytics(null);
    }
  };

  const loadApprovalLogs = async () => {
    setApprovalLogsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (approvalMethodFilter) qs.set('method', approvalMethodFilter);
      if (approvalStatusFilter) qs.set('status', approvalStatusFilter);
      if (approvalSearch.trim()) qs.set('search', approvalSearch.trim());
      const res = await apiRequest<{ logs?: ApprovalLogEntry[] }>(
        `/api/approval-logs?${qs.toString()}`
      );
      const rawLogs = Array.isArray(res?.logs) ? res.logs : [];
      setApprovalLogs(
        isAdmin
          ? rawLogs
          : rawLogs.filter((l) => isDepartmentAllowed(user, l.departmentName, l.departmentId))
      );
    } catch {
      setApprovalLogs([]);
    } finally {
      setApprovalLogsLoading(false);
    }
  };

  useEffect(() => {
    loadMetadata();
  }, []);

  useEffect(() => {
    if (!isAdmin && activeTab === 'supervisors') {
      setActiveTab('list');
    }
  }, [isAdmin, activeTab]);

  useEffect(() => {
    loadReports();
  }, [departmentId, supervisorId, status, ratingLabel, fromDate, toDate, isAdmin]);

  useEffect(() => {
    loadAnalytics();
  }, [analyticsDate]);

  useEffect(() => {
    if (activeTab === 'approvals') {
      loadApprovalLogs();
    }
  }, [activeTab, approvalMethodFilter, approvalStatusFilter]);

  const applyLocalStatusUpdate = (
    reportId: number,
    nextStatus: ReportStatus,
    reportNumber?: string,
    extraPatch?: Partial<EvaluationReport>
  ) => {
    const matchesTarget = (r: EvaluationReport) =>
      r.id === reportId || (Boolean(reportNumber) && r.reportNumber === reportNumber);

    setSelectedReport((prev) =>
      prev && matchesTarget(prev) ? { ...prev, status: nextStatus, ...extraPatch } : prev
    );

    setApiReports((prev) =>
      prev.map((r) => (matchesTarget(r) ? { ...r, status: nextStatus, ...extraPatch } : r))
    );

    setCloudReports((prev) =>
      prev.map((r) => (matchesTarget(r) ? { ...r, status: nextStatus, ...extraPatch } : r))
    );

    try {
      const raw = localStorage.getItem(LOCAL_CLOUD_REPORTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const nextLocal = parsed.map((item: any) =>
            item && (item.id === reportId || (reportNumber && item.reportNumber === reportNumber))
              ? { ...item, status: nextStatus, ...extraPatch }
              : item
          );
          localStorage.setItem(LOCAL_CLOUD_REPORTS_KEY, JSON.stringify(nextLocal));
        }
      }
    } catch {
      // ignore storage quota errors
    }
  };

  const openReportDetails = async (id: number, knownStatus?: ReportStatus) => {
    if (!isAdmin) return;
    const localMatch = combinedAllReports.find((r) => r.id === id) || null;
    const effectiveKnownStatus = knownStatus ?? selectedReport?.status;

    try {
      const res = await apiRequest<{ report?: EvaluationReport }>(`/api/reports/${id}`);
      const serverReport = res?.report;
      const baseTarget = serverReport || localMatch;

      if (baseTarget) {
        const mergedTarget: EvaluationReport = {
          ...localMatch,
          ...baseTarget,
          status:
            effectiveKnownStatus &&
            serverReport?.status &&
            serverReport.status !== effectiveKnownStatus &&
            effectiveKnownStatus === 'approved'
              ? effectiveKnownStatus
              : normalizeReportStatus(baseTarget.status || effectiveKnownStatus || 'submitted'),
        };
        setSelectedReport(mergedTarget);
      }
    } catch {
      if (localMatch) {
        setSelectedReport({
          ...localMatch,
          status: normalizeReportStatus(effectiveKnownStatus || localMatch.status),
        });
      } else {
        setError('تعذر فتح تفاصيل التقرير');
      }
    }
  };

  const handleStatusChange = async (reportId: number, nextStatus: ReportStatus) => {
    if (!isAdmin) return;
    setError(null);

    const currentReport =
      selectedReport && selectedReport.id === reportId
        ? selectedReport
        : combinedAllReports.find((r) => r.id === reportId);

    if (nextStatus === 'approved' && currentReport?.status === 'approved') {
      setError('لا يمكن اعتماد التقرير أكثر من مرة؛ التقرير معتمد بالفعل.');
      return;
    }

    const trimmedReason = actionReasonInput.trim();
    if (nextStatus === 'rejected' && !trimmedReason) {
      setError('يرجى إدخال سبب الرفض قبل رفض التقرير.');
      return;
    }

    setStatusUpdating(true);

    const isApiReport = apiReports.some((r) => r.id === reportId);
    const isCloudOnlyReport =
      Boolean(currentReport?.reportNumber?.startsWith('CLD-')) && !isApiReport;

    try {
      let updatedFromServer: EvaluationReport | null = null;
      if (!isCloudOnlyReport) {
        const res = await apiRequest<{ report?: EvaluationReport }>(
          `/api/reports/${reportId}/status`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              status: nextStatus,
              reviewReason: trimmedReason || undefined,
            }),
          }
        );
        updatedFromServer = res?.report ?? null;
      }

      const mod: any = evaluationSyncModule;
      const cloudDocId =
        currentReport?.reportNumber ? cloudDocIdByReportNumber[currentReport.reportNumber] : undefined;
      if (cloudDocId && typeof mod.updateEvaluationStatus === 'function') {
        await mod.updateEvaluationStatus(cloudDocId, nextStatus).catch(() => {});
      }

      const patchData: Partial<EvaluationReport> = updatedFromServer
        ? {
            approvalMethod: updatedFromServer.approvalMethod ?? null,
            approvedByName: updatedFromServer.approvedByName ?? null,
            approvedAt: updatedFromServer.approvedAt ?? null,
            reviewReason: updatedFromServer.reviewReason ?? null,
          }
        : nextStatus === 'approved'
          ? {
              approvalMethod: 'manual',
              approvedByName: user.fullName,
              approvedAt: new Date().toISOString(),
              reviewReason: null,
            }
          : {
              reviewReason: trimmedReason || currentReport?.reviewReason || null,
            };

      applyLocalStatusUpdate(reportId, nextStatus, currentReport?.reportNumber, patchData);
      setActionReasonInput('');

      if (!isCloudOnlyReport) {
        await openReportDetails(reportId, nextStatus);
        await Promise.allSettled([loadReports(), loadAnalytics(), loadApprovalLogs()]);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحديث حالة التقرير');
    } finally {
      setStatusUpdating(false);
    }
  };

  const canManageStatus = isAdmin;

  const canSupervisorEdit = (r: EvaluationReport) => {
    if (isAdmin) return true;
    if (!isDepartmentAllowed(user, r.departmentName, r.departmentId)) return false;
    const isAuthor =
      r.createdByUserId === user.id ||
      normalizeArabicToken(r.createdByName || '') === normalizeArabicToken(user.fullName || '') ||
      normalizeArabicToken(r.supervisorName || '') === normalizeArabicToken(user.fullName || '');
    if (isAuthor) {
      if (r.status === 'draft') return true;
      if (r.status === 'needs_corrective_action' && settings?.allowSupervisorEditReturned) {
        return true;
      }
      if (r.status === 'approved' && settings?.allowSupervisorEditApproved) return true;
    }
    return false;
  };

  const safeAnalytics = useMemo(() => {
    const derived = computeDerivedAnalytics(analyticsSourceReports, analyticsDate, departments);
    const norm = normalizeAnalytics(rawAnalytics, analyticsDate, derived);

    if (isAdmin) return norm;

    const dailyReports = norm.daily.reports.filter((r: EvaluationReport) =>
      isDepartmentAllowed(user, r.departmentName, r.departmentId)
    );
    const validDailyScores = dailyReports
      .map((r: EvaluationReport) => r.overallScore)
      .filter((s: any): s is number => typeof s === 'number');
    const dailyAvg =
      validDailyScores.length > 0
        ? validDailyScores.reduce((a: number, b: number) => a + b, 0) / validDailyScores.length
        : null;

    const weeklyDepts = norm.weekly.departments.filter((d: any) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const weeklyIssues = norm.weekly.recurringIssues.filter((issue: any) =>
      isDepartmentAllowed(user, issue.departmentName, issue.departmentId)
    );
    const weeklyTotalEvals = weeklyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.evaluationsCount) || 0),
      0
    );
    const weeklyPrevTotalEvals = weeklyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.previousEvaluationsCount) || 0),
      0
    );

    const monthlyDepts = norm.monthly.departments.filter((d: any) =>
      isDepartmentAllowed(user, d.departmentName, d.departmentId)
    );
    const monthlyRecs = norm.monthly.recommendations.filter((rec: any) =>
      isDepartmentAllowed(user, rec.departmentName, rec.departmentId)
    );
    const monthlyTotalEvals = monthlyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.evaluationsCount) || 0),
      0
    );
    const monthlyApprovedTotal = monthlyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.approvedCount) || 0),
      0
    );
    const monthlyPrevTotalEvals = monthlyDepts.reduce(
      (sum: number, d: any) => sum + (Number(d.previousEvaluationsCount) || 0),
      0
    );

    return {
      ...norm,
      daily: {
        ...norm.daily,
        reports: dailyReports,
        averageScore: dailyAvg,
      },
      weekly: {
        ...norm.weekly,
        departments: weeklyDepts,
        recurringIssues: weeklyIssues,
        totalEvaluations: weeklyTotalEvals,
        previousTotalEvaluations: weeklyPrevTotalEvals,
      },
      monthly: {
        ...norm.monthly,
        departments: monthlyDepts,
        recommendations: monthlyRecs,
        totalEvaluations: monthlyTotalEvals,
        approvedTotalEvaluations: monthlyApprovedTotal,
        previousTotalEvaluations: monthlyPrevTotalEvals,
      },
      supervisors: [],
    };
  }, [rawAnalytics, analyticsSourceReports, analyticsDate, departments, user, isAdmin]);

  const availableTabs: Array<{ id: AnalyticsTab; label: string }> = [
    { id: 'list', label: 'سجل التقارير التفصيلي' },
    { id: 'approvals', label: 'سجل الاعتماد' },
    { id: 'daily', label: 'التقرير اليومي' },
    { id: 'weekly', label: 'التقرير الأسبوعي' },
    { id: 'monthly', label: 'التقرير الشهري' },
  ];
  if (isAdmin) {
    availableTabs.push({ id: 'supervisors', label: 'تقرير أداء المشرفين' });
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            التقارير والتحليلات التشغيلية
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {isAdmin
              ? 'البحث والتصفية، اعتماد التقارير، التقارير الدورية، ومؤشر متابعة المشرفين'
              : 'استعراض التقارير والتحليلات الخاصة بالأقسام المسندة إلى حسابك فقط'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => exportReportsToExcel(scopedReports)}
            disabled={scopedReports.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] disabled:opacity-50 min-h-[40px] whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-[#C88A1E]" />
            <span>تصدير Excel</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3.5 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
            >
              <Printer className="w-4 h-4 text-[#6B4B3A]" />
              <span>طباعة / PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="no-print flex flex-wrap gap-1.5 p-1.5 bg-[#F2ECE0] rounded-xl border border-[#E6DCC8]">
        {availableTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition whitespace-nowrap ${
              activeTab === tab.id
                ? 'bg-white text-[#9E1B2B] shadow-sm border border-[#E6DCC8]'
                : 'text-[#6B4B3A] hover:text-[#3B1E10]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] px-4 py-3 text-xs font-semibold text-[#9E1B2B]">
          {error}
        </div>
      )}

      {/* TAB 1: Full Filterable Reports List */}
      {activeTab === 'list' && (
        <div className="space-y-4">
          <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
            <div className="flex items-center gap-2 text-xs font-bold text-[#4A200D]">
              <Filter className="w-4 h-4 text-[#9E1B2B]" />
              <span>تصفية التقارير والبحث</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadReports()}
                  placeholder="بحث برقم التقرير أو القسم أو الملاحظات..."
                  className="w-full rounded-lg border border-[#D8CBB3] pr-9 pl-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
                <Search className="w-4 h-4 text-[#8E6A52] absolute right-3 top-1/2 -translate-y-1/2" />
              </div>

              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">
                  {isAdmin ? 'جميع الأقسام' : 'أقسامي المخصصة'}
                </option>
                {allowedDepartments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>

              {isAdmin && (
                <select
                  value={supervisorId}
                  onChange={(e) => setSupervisorId(e.target.value)}
                  className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                >
                  <option value="">جميع المشرفين</option>
                  {supervisors.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.displayName}
                    </option>
                  ))}
                </select>
              )}

              <div className="rounded-lg border border-[#E6DCC8] bg-[#FAF7F0] px-3 py-2 text-xs font-semibold text-[#4A200D] flex items-center">
                الوردية: وردية واحدة
              </div>

              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الحالات</option>
                <option value="submitted">مرسل</option>
                <option value="under_review">يحتاج إلى مراجعة</option>
                <option value="approved">معتمد</option>
                <option value="rejected">مرفوض</option>
                <option value="needs_corrective_action">يحتاج إلى إجراء تصحيحي</option>
                <option value="draft">مسودة</option>
              </select>

              <select
                value={ratingLabel}
                onChange={(e) => setRatingLabel(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع مستويات الأداء</option>
                {(Array.isArray(settings?.ratingThresholds) ? settings.ratingThresholds : []).map(
                  (t) => (
                    <option key={t.id} value={t.label}>
                      {t.label}
                    </option>
                  )
                )}
              </select>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#6B4B3A] shrink-0">من:</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-2.5 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#6B4B3A] shrink-0">إلى:</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="w-full rounded-lg border border-[#D8CBB3] px-2.5 py-2 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setDepartmentId('');
                  setSupervisorId('');
                  setStatus('');
                  setRatingLabel('');
                  setFromDate('');
                  setToDate('');
                }}
                className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs text-[#6B4B3A] hover:bg-[#FAF7F0]"
              >
                إعادة ضبط الفلاتر
              </button>
              <button
                type="button"
                onClick={loadReports}
                className="rounded-lg bg-[#9E1B2B] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1422]"
              >
                تطبيق البحث
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {loading && scopedReports.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">جاري تحميل التقارير...</div>
            ) : scopedReports.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-semibold text-[#3B1E10]">لا توجد تقارير مطابقة للبحث</p>
                <p className="text-xs text-[#8E6A52]">
                  جرّب تعديل معايير التصفية أو إنشاء تقييم تشغيلي جديد
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-4 font-semibold">رقم التقرير</th>
                      <th className="py-3 px-4 font-semibold">التاريخ والوقت</th>
                      <th className="py-3 px-4 font-semibold">الوردية</th>
                      <th className="py-3 px-4 font-semibold">القسم</th>
                      <th className="py-3 px-4 font-semibold">المشرف</th>
                      <th className="py-3 px-4 font-semibold text-center">الأداء العام</th>
                      <th className="py-3 px-4 font-semibold">التصنيف</th>
                      <th className="py-3 px-4 font-semibold">الحالة</th>
                      <th className="no-print py-3 px-4 font-semibold text-center">إجراءات</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {scopedReports.map((r) => (
                      <tr
                        key={`${r.reportNumber}-${r.id}`}
                        className="hover:bg-[#FAF7F0]/70 transition-colors"
                      >
                        <td className="py-3 px-4 font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                          {r.reportNumber}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {r.evaluationDate} · {r.evaluationTime}
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                          {SHIFT_AR[r.shift] || r.shift}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                          {r.departmentName}
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                          {r.supervisorName}
                        </td>
                        <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                          {r.overallScore !== null && r.overallScore !== undefined
                            ? `${Number(r.overallScore).toFixed(2)} / 10 (${Number(
                                r.overallPercentage ?? 0
                              ).toFixed(0)}%)`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <RatingLabel label={r.ratingLabel} color={r.ratingColor} />
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <ReportStatusLabel status={r.status} />
                        </td>
                        <td className="no-print py-3 px-4 text-center whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => openReportDetails(r.id)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#D8CBB3] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>عرض</span>
                              </button>
                            )}
                            {canSupervisorEdit(r) && (
                              <button
                                type="button"
                                onClick={() => handleSelectReportForEdit(r)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#C88A1E]/50 bg-[#FDF6E7] px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#9E1B2B] hover:text-white transition"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>تعديل</span>
                              </button>
                            )}
                            {!isAdmin && !canSupervisorEdit(r) && (
                              <span className="text-[11px] text-[#8E6A52]">—</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: Independent Approval Logs */}
      {activeTab === 'approvals' && (
        <div className="space-y-4">
          <div className="no-print bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-3 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#3B1E10]">سجل الاعتماد المستقل للتقارير</h2>
                <p className="text-xs text-[#6B4B3A]">
                  تتبع كامل لجميع عمليات الاعتماد التلقائي واليدوي وقرارات المراجعة والرفض
                </p>
              </div>
              <button
                type="button"
                onClick={loadApprovalLogs}
                className="rounded-lg bg-[#9E1B2B] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#7F1422] self-start"
              >
                تحديث السجل
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <input
                  type="text"
                  value={approvalSearch}
                  onChange={(e) => setApprovalSearch(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadApprovalLogs()}
                  placeholder="بحث برقم التقرير أو القسم أو المشرف..."
                  className="w-full rounded-lg border border-[#D8CBB3] pr-9 pl-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
                />
                <Search className="w-4 h-4 text-[#8E6A52] absolute right-3 top-1/2 -translate-y-1/2" />
              </div>

              <select
                value={approvalMethodFilter}
                onChange={(e) => setApprovalMethodFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع طرق الاعتماد</option>
                <option value="auto">اعتماد تلقائي</option>
                <option value="manual">يدوي</option>
              </select>

              <select
                value={approvalStatusFilter}
                onChange={(e) => setApprovalStatusFilter(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs focus:border-[#9E1B2B] focus:outline-none"
              >
                <option value="">جميع الحالات</option>
                <option value="approved">معتمد</option>
                <option value="under_review">يحتاج إلى مراجعة</option>
                <option value="rejected">مرفوض</option>
                <option value="needs_corrective_action">يحتاج إلى إجراء تصحيحي</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {approvalLogsLoading && approvalLogs.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">جاري تحميل سجل الاعتماد...</div>
            ) : approvalLogs.length === 0 ? (
              <div className="p-10 text-center space-y-1.5">
                <p className="text-sm font-semibold text-[#3B1E10]">لا توجد سجلات اعتماد مسجلة بعد</p>
                <p className="text-xs text-[#8E6A52]">
                  عند إرسال أي تقرير تقييم سيُسجل تلقائياً هنا مع النتيجة وطريقة الاعتماد
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-right text-xs">
                  <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                    <tr>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">رقم التقرير</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">اسم القسم</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">اسم المشرف</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">تاريخ ووقت الإرسال</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">تاريخ ووقت الاعتماد</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">طريقة الاعتماد</th>
                      <th className="py-3 px-4 font-semibold whitespace-nowrap">الحالة</th>
                      <th className="py-3 px-4 font-semibold min-w-[220px]">
                        سبب التحويل للمراجعة / الرفض
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F2ECE0]">
                    {approvalLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-[#FAF7F0]/60">
                        <td className="py-3 px-4 font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                          {log.reportNumber}
                        </td>
                        <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                          {log.departmentName}
                        </td>
                        <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                          {log.supervisorName}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {log.submittedAt ? String(log.submittedAt).replace('T', ' ').slice(0, 16) : '—'}
                        </td>
                        <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                          {log.approvedAt ? String(log.approvedAt).replace('T', ' ').slice(0, 16) : '—'}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                              log.approvalMethod === 'auto'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-[#FDF6E7] text-[#4A200D] border-[#C88A1E]/40'
                            }`}
                          >
                            {log.approvalMethod === 'auto' ? 'تلقائي' : 'يدوي'}
                          </span>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <ReportStatusLabel status={log.decisionStatus} />
                        </td>
                        <td className="py-3 px-4 text-[#4A200D]">
                          {log.reviewReason || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Daily Report */}
      {activeTab === 'daily' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div>
              <h2 className="text-sm font-bold text-[#3B1E10]">التقرير اليومي للتشغيل</h2>
              <p className="text-xs text-[#6B4B3A]">
                متوسط اليوم:{' '}
                <strong className="font-mono-num text-[#9E1B2B]">
                  {safeAnalytics.daily.averageScore !== null
                    ? `${safeAnalytics.daily.averageScore.toFixed(2)} / 10`
                    : '—'}
                </strong>{' '}
                · عدد التقييمات:{' '}
                <strong className="font-mono-num text-[#3B1E10]">
                  {safeAnalytics.daily.reports.length}
                </strong>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="text-xs text-[#4A200D]">تاريخ التقرير:</label>
              <input
                type="date"
                value={analyticsDate}
                onChange={(e) => setAnalyticsDate(e.target.value)}
                className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-mono-num focus:border-[#9E1B2B] focus:outline-none"
              />
            </div>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
            {safeAnalytics.daily.reports.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6B4B3A]">
                لا توجد تقييمات مرسلة بتاريخ {safeAnalytics.daily.date}.
              </div>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.daily.reports.map((r: EvaluationReport) => (
                  <div
                    key={`${r.reportNumber}-${r.id}`}
                    className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num font-bold text-[#3B1E10]">
                          {r.reportNumber}
                        </span>
                        <span className="font-bold text-[#9E1B2B]">{r.departmentName}</span>
                        <span className="text-[#D8CBB3]">·</span>
                        <span className="text-[#6B4B3A]">
                          {r.supervisorName} ({SHIFT_AR[r.shift] || r.shift})
                        </span>
                      </div>
                      {r.notes && <p className="text-[#4A200D]">{r.notes}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-mono-num font-bold text-sm text-[#3B1E10] whitespace-nowrap">
                        {r.overallScore !== null && r.overallScore !== undefined
                          ? `${Number(r.overallScore).toFixed(2)} / 10 (${Number(
                              r.overallPercentage ?? 0
                            ).toFixed(0)}%)`
                          : '—'}
                      </span>
                      <RatingLabel label={r.ratingLabel} color={r.ratingColor} />
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => openReportDetails(r.id)}
                          className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline"
                        >
                          التفاصيل
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: Weekly Report */}
      {activeTab === 'weekly' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs">
            <h2 className="text-sm font-bold text-[#3B1E10]">
              التقرير الأسبوعي ({safeAnalytics.weekly.startDate} إلى {safeAnalytics.targetDate})
            </h2>
            <p className="text-xs text-[#6B4B3A] mt-0.5">
              مقارنة أداء الأقسام للتقييمات المعتمدة خلال الأسبوع الحالي ({safeAnalytics.weekly.totalEvaluations} تقييم معتمد) مقارنة بالأسبوع السابق (
              {safeAnalytics.weekly.previousStartDate} إلى {safeAnalytics.weekly.previousEndDate} ·{' '}
              {safeAnalytics.weekly.previousTotalEvaluations ?? 0} تقييم معتمد)
            </p>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">القسم</th>
                  <th className="py-3 px-4 font-semibold text-center">عدد التقييمات</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الأسبوع الحالي</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الأسبوع السابق</th>
                  <th className="py-3 px-4 font-semibold text-center">التغير (التحسن/التراجع)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.weekly.departments.map((d: any) => {
                  const hasCur = d.currentAverage !== null && d.currentAverage !== undefined;
                  const hasPrev = d.previousAverage !== null && d.previousAverage !== undefined;
                  const hasCmp = hasCur && hasPrev && d.delta !== null && d.delta !== undefined;
                  const deltaNum = hasCmp ? Number(d.delta) : 0;
                  const deltaPct = hasCmp
                    ? Number(
                        d.deltaPercentage !== null && d.deltaPercentage !== undefined
                          ? d.deltaPercentage
                          : round2(deltaNum * 10)
                      )
                    : 0;
                  return (
                    <tr key={d.departmentId || d.departmentName} className="hover:bg-[#FAF7F0]/60">
                      <td className="py-3 px-4 font-semibold text-[#2A150B]">{d.departmentName}</td>
                      <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                        {d.evaluationsCount}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                        {hasCur ? (
                          `${Number(d.currentAverage).toFixed(2)} / 10`
                        ) : (
                          <span className="text-[#8E6A52] font-normal">لا توجد تقييمات معتمدة</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num text-[#6B4B3A] whitespace-nowrap">
                        {hasPrev ? (
                          `${Number(d.previousAverage).toFixed(2)} / 10`
                        ) : (
                          <span className="text-[#8E6A52] font-normal">لا توجد بيانات مقارنة</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {hasCmp ? (
                          deltaNum > 0 ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold font-mono-num">
                              <span>تحسن</span>
                              <span>
                                +{deltaNum.toFixed(2)} / 10 (+{deltaPct.toFixed(1)}%)
                              </span>
                            </span>
                          ) : deltaNum < 0 ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#9E1B2B]/10 border border-[#9E1B2B]/25 text-[#9E1B2B] font-semibold font-mono-num">
                              <span>تراجع</span>
                              <span>
                                {deltaNum.toFixed(2)} / 10 ({deltaPct.toFixed(1)}%)
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FAF7F0] border border-[#E6DCC8] text-[#6B4B3A] font-semibold font-mono-num">
                              <span>ثابت</span>
                              <span>0.00 / 10 (0.0%)</span>
                            </span>
                          )
                        ) : (
                          <span className="text-[#8E6A52] font-normal">لا توجد بيانات مقارنة</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {safeAnalytics.weekly.recurringIssues.length > 0 && (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-2 shadow-xs">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                المشكلات والملاحظات المسجلة خلال الأسبوع
              </h3>
              <div className="divide-y divide-[#F2ECE0] text-xs">
                {safeAnalytics.weekly.recurringIssues.map((issue: any, idx: number) => (
                  <div
                    key={idx}
                    className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                  >
                    <div>
                      <strong className="text-[#3B1E10] ml-2">{issue.departmentName}:</strong>
                      <span className="text-[#4A200D]">{issue.note}</span>
                    </div>
                    <span className="font-mono-num text-[#8E6A52] shrink-0">
                      {issue.reportNumber} · {issue.date}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Monthly Report */}
      {activeTab === 'monthly' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs">
            <h2 className="text-sm font-bold text-[#3B1E10]">
              التقرير الشهري الشامل ({safeAnalytics.monthly.startDate} إلى{' '}
              {safeAnalytics.targetDate})
            </h2>
            <p className="text-xs text-[#6B4B3A] mt-0.5">
              إجمالي التقييمات خلال 30 يومًا:{' '}
              <strong className="font-mono-num text-[#3B1E10]">
                {safeAnalytics.monthly.totalEvaluations}
              </strong>{' '}
              (المعتمد:{' '}
              <strong className="font-mono-num text-emerald-700">
                {safeAnalytics.monthly.approvedTotalEvaluations ?? 0}
              </strong>
              ) · مقارنة بالشهر السابق ({safeAnalytics.monthly.previousStartDate} إلى{' '}
              {safeAnalytics.monthly.previousEndDate} ·{' '}
              <strong className="font-mono-num text-[#3B1E10]">
                {safeAnalytics.monthly.previousTotalEvaluations ?? 0}
              </strong>{' '}
              تقييم معتمد)
            </p>
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">القسم</th>
                  <th className="py-3 px-4 font-semibold text-center">إجمالي التقييمات</th>
                  <th className="py-3 px-4 font-semibold text-center">المعتمد</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الأداء العام</th>
                  <th className="py-3 px-4 font-semibold text-center">النسبة المئوية</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الشهر السابق</th>
                  <th className="py-3 px-4 font-semibold text-center">التغير (التحسن/التراجع)</th>
                  <th className="py-3 px-4 font-semibold text-center">متوسط الالتزام والانضباط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.monthly.departments.map((d: any) => {
                  const hasCur = d.averageScore !== null && d.averageScore !== undefined;
                  const hasPrev = d.previousAverage !== null && d.previousAverage !== undefined;
                  const hasCmp = hasCur && hasPrev && d.delta !== null && d.delta !== undefined;
                  const deltaNum = hasCmp ? Number(d.delta) : 0;
                  const deltaPct = hasCmp
                    ? Number(
                        d.deltaPercentage !== null && d.deltaPercentage !== undefined
                          ? d.deltaPercentage
                          : round2(deltaNum * 10)
                      )
                    : 0;
                  return (
                    <tr key={d.departmentId || d.departmentName} className="hover:bg-[#FAF7F0]/60">
                      <td className="py-3 px-4 font-semibold text-[#2A150B]">{d.departmentName}</td>
                      <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                        {d.evaluationsCount}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num text-emerald-700 font-semibold whitespace-nowrap">
                        {d.approvedCount}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                        {hasCur ? (
                          `${Number(d.averageScore).toFixed(2)} / 10`
                        ) : (
                          <span className="text-[#8E6A52] font-normal">لا توجد تقييمات معتمدة</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                        {d.averagePercentage !== null && d.averagePercentage !== undefined
                          ? `${Number(d.averagePercentage).toFixed(1)}%`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num text-[#6B4B3A] whitespace-nowrap">
                        {hasPrev ? (
                          `${Number(d.previousAverage).toFixed(2)} / 10`
                        ) : (
                          <span className="text-[#8E6A52] font-normal">لا توجد بيانات مقارنة</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        {hasCmp ? (
                          deltaNum > 0 ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 font-semibold font-mono-num">
                              <span>تحسن</span>
                              <span>
                                +{deltaNum.toFixed(2)} / 10 (+{deltaPct.toFixed(1)}%)
                              </span>
                            </span>
                          ) : deltaNum < 0 ? (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#9E1B2B]/10 border border-[#9E1B2B]/25 text-[#9E1B2B] font-semibold font-mono-num">
                              <span>تراجع</span>
                              <span>
                                {deltaNum.toFixed(2)} / 10 ({deltaPct.toFixed(1)}%)
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#FAF7F0] border border-[#E6DCC8] text-[#6B4B3A] font-semibold font-mono-num">
                              <span>ثابت</span>
                              <span>0.00 / 10 (0.0%)</span>
                            </span>
                          )
                        ) : (
                          <span className="text-[#8E6A52] font-normal">لا توجد بيانات مقارنة</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-center font-mono-num whitespace-nowrap">
                        {d.disciplineAverage !== null && d.disciplineAverage !== undefined
                          ? `${Number(d.disciplineAverage).toFixed(2)} / 10`
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {safeAnalytics.monthly.recommendations.length > 0 && (
            <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 space-y-2 shadow-xs">
              <h3 className="text-sm font-bold text-[#3B1E10]">
                التوصيات والمقترحات التطويرية الشهرية
              </h3>
              <div className="divide-y divide-[#F2ECE0] text-xs">
                {safeAnalytics.monthly.recommendations.map((rec: any, idx: number) => (
                  <div
                    key={idx}
                    className="py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1"
                  >
                    <div>
                      <strong className="text-[#3B1E10] ml-2">{rec.departmentName}:</strong>
                      <span className="text-[#4A200D]">{rec.suggestion}</span>
                    </div>
                    <span className="font-mono-num text-[#8E6A52] shrink-0">{rec.date}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: Supervisor Performance Report (Admin Only) */}
      {activeTab === 'supervisors' && isAdmin && (
        <div className="space-y-4">
          <div className="bg-[#FDF6E7] border border-[#C88A1E]/40 rounded-xl p-4 text-xs text-[#4A200D]">
            <strong className="text-[#9E1B2B]">ملاحظة منهجية:</strong> يُعرض عدد التقييمات المنفذة
            وأيام المتابعة كمؤشر التزام ومتُابعة مستقل للمشرف، ولا يُدمج مع متوسط نتائج جودة الأقسام
            التابعة له.
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-x-auto shadow-xs">
            <table className="w-full text-right text-xs">
              <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
                <tr>
                  <th className="py-3 px-4 font-semibold">اسم المشرف</th>
                  <th className="py-3 px-4 font-semibold">الأقسام المسندة</th>
                  <th className="py-3 px-4 font-semibold text-center">
                    مؤشر المتابعة (عدد التقييمات)
                  </th>
                  <th className="py-3 px-4 font-semibold text-center">
                    انتظام المتابعة (أيام نشطة)
                  </th>
                  <th className="py-3 px-4 font-semibold text-center">التقارير المعتمدة</th>
                  <th className="py-3 px-4 font-semibold text-center">
                    نتيجة جودة الأقسام التابعة
                  </th>
                  <th className="py-3 px-4 font-semibold">آخر إرسال</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F2ECE0]">
                {safeAnalytics.supervisors.map((s: any) => (
                  <tr key={s.supervisorId || s.id} className="hover:bg-[#FAF7F0]/60">
                    <td className="py-3 px-4 font-bold text-[#3B1E10] whitespace-nowrap">
                      {s.supervisorName || s.displayName}
                    </td>
                    <td className="py-3 px-4 text-[#6B4B3A] max-w-xs">
                      {(Array.isArray(s.assignedDepartmentNames)
                        ? s.assignedDepartmentNames
                        : []
                      ).join('، ') || '—'}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#9E1B2B] whitespace-nowrap">
                      {s.evaluationsSubmittedCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#4A200D] whitespace-nowrap">
                      {s.activeMonitoringDaysCount ?? 0} يوم
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-emerald-700 font-semibold whitespace-nowrap">
                      {s.approvedReportsCount ?? 0}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                      {s.departmentsAverageScore !== null &&
                      s.departmentsAverageScore !== undefined
                        ? `${Number(s.departmentsAverageScore).toFixed(2)} / 10 (${Number(
                            s.departmentsAveragePercentage ?? 0
                          ).toFixed(0)}%)`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                      {s.lastSubmissionDate || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Selected Report Detail Modal (Admin Only) */}
      {isAdmin && selectedReport && (
        <div className="no-print fixed inset-0 z-50 bg-[#2A150B]/65 backdrop-blur-sm overflow-y-auto p-3 sm:p-6">
          <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-[#E6DCC8] shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#FAF7F0] border-b border-[#E6DCC8] flex items-center justify-between gap-3">
              <div>
                <span className="font-mono-num text-xs font-bold text-[#9E1B2B]">
                  {selectedReport.reportNumber}
                </span>
                <h3 className="text-base font-bold font-display text-[#3B1E10]">
                  تفاصيل تقييم قسم {selectedReport.departmentName}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPrintReport(selectedReport)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-1.5 text-xs font-semibold text-[#4A200D] hover:bg-[#FDF6E7]"
                >
                  <Printer className="w-4 h-4 text-[#9E1B2B]" />
                  <span>طباعة / PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedReport(null)}
                  className="rounded-lg border border-[#D8CBB3] px-3 py-1.5 text-xs font-semibold text-[#6B4B3A] hover:bg-white"
                >
                  إغلاق
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FAF7F0] border border-[#E6DCC8] rounded-xl p-4 text-xs">
                <div>
                  <span className="text-[#6B4B3A]">المشرف: </span>
                  <strong className="text-[#3B1E10]">{selectedReport.supervisorName}</strong>
                  <span className="mx-2 text-[#D8CBB3]">·</span>
                  <span dir="ltr" className="font-mono-num text-[#6B4B3A] inline-block">
                    {selectedReport.evaluationDate} {selectedReport.evaluationTime}
                  </span>
                </div>
                  <div className="flex items-center gap-2">
                    <ReportStatusLabel status={selectedReport.status} />
                    <RatingLabel
                      label={selectedReport.ratingLabel}
                      color={selectedReport.ratingColor}
                    />
                  </div>
                </div>

                {(selectedReport.approvedByName ||
                  selectedReport.approvalMethod ||
                  selectedReport.reviewReason) && (
                  <div className="space-y-2 text-xs">
                    {(selectedReport.approvedByName || selectedReport.approvalMethod) && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-emerald-900">
                        <div>
                          <strong>جهة الاعتماد:</strong>{' '}
                          {selectedReport.approvedByName || 'اعتماد النظام'}
                          {selectedReport.approvalMethod === 'auto'
                            ? ' (تلقائي)'
                            : selectedReport.approvalMethod === 'manual'
                              ? ' (يدوي)'
                              : ''}
                        </div>
                        {selectedReport.approvedAt && (
                          <span className="font-mono-num text-[11px]">
                            {String(selectedReport.approvedAt).replace('T', ' ').slice(0, 16)}
                          </span>
                        )}
                      </div>
                    )}
                    {selectedReport.reviewReason && (
                      <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-amber-900">
                        <strong>سبب المراجعة / الرفض:</strong> {selectedReport.reviewReason}
                      </div>
                    )}
                  </div>
                )}

              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="border border-[#E6DCC8] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B4B3A]">متوسط المعايير</div>
                  <div dir="ltr" className="font-mono-num text-lg font-bold text-[#3B1E10] whitespace-nowrap">
                    {selectedReport.criteriaAverage !== null &&
                    selectedReport.criteriaAverage !== undefined
                      ? `${Number(selectedReport.criteriaAverage).toFixed(2)} / 10`
                      : '—'}
                  </div>
                </div>
                <div className="border border-[#E6DCC8] rounded-xl p-3">
                  <div className="text-[11px] text-[#6B4B3A]">درجة الانضباط</div>
                  <div dir="ltr" className="font-mono-num text-lg font-bold text-[#3B1E10] whitespace-nowrap">
                    {selectedReport.disciplineScore !== null &&
                    selectedReport.disciplineScore !== undefined
                      ? `${Number(selectedReport.disciplineScore).toFixed(2)} / 10`
                      : '—'}
                  </div>
                </div>
                <div className="border border-[#C88A1E]/50 bg-[#FDF6E7] rounded-xl p-3">
                  <div className="text-[11px] text-[#4A200D]">الأداء العام</div>
                  <div dir="ltr" className="font-mono-num text-lg font-bold text-[#9E1B2B] whitespace-nowrap">
                    {selectedReport.overallScore !== null && selectedReport.overallScore !== undefined
                      ? `${Number(selectedReport.overallScore).toFixed(2)} (${Number(
                          selectedReport.overallPercentage ?? 0
                        ).toFixed(1)}%)`
                      : '—'}
                  </div>
                </div>
              </div>

              {Array.isArray(selectedReport.scores) && selectedReport.scores.length > 0 ? (
                <div className="divide-y divide-[#F2ECE0] border border-[#E6DCC8] rounded-xl overflow-hidden text-xs">
                  {selectedReport.scores.map((s, idx) => (
                    <div
                      key={s.snapshotCriterionId || idx}
                      className="px-4 py-2.5 flex items-start justify-between gap-4"
                    >
                      <div>
                        <div className="font-semibold text-[#2A150B]">
                          <span className="font-mono-num text-[#8E6A52] ml-1.5">{idx + 1}.</span>
                          {s.title}
                        </div>
                        {s.criterionNote && (
                          <div className="text-[11px] text-[#6B4B3A] mt-0.5">
                            ملاحظة: {s.criterionNote}
                          </div>
                        )}
                      </div>
                      <span dir="ltr" className="font-mono-num font-bold text-[#3B1E10] shrink-0 whitespace-nowrap">
                        {s.score !== null && s.score !== undefined ? `${s.score} / 10` : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-[#E6DCC8] bg-[#FAF7F0]/60 px-4 py-3 text-xs text-[#6B4B3A]">
                  تفاصيل بنود المعايير الفردية غير متوفرة في هذا السجل السحابي؛ الدرجة المعروضة هي الدرجة الإجمالية المسجلة للتقرير.
                </div>
              )}

              {(selectedReport.notes || selectedReport.improvementSuggestions) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="border border-[#E6DCC8] rounded-xl p-3 bg-[#FAF7F0]/50">
                    <span className="font-bold text-[#4A200D] block mb-1">
                      الملاحظات والمشكلات
                    </span>
                    <p className="text-[#2A150B]">{selectedReport.notes || '—'}</p>
                  </div>
                  <div className="border border-[#E6DCC8] rounded-xl p-3 bg-[#FAF7F0]/50">
                    <span className="font-bold text-[#4A200D] block mb-1">
                      المقترحات التطويرية
                    </span>
                    <p className="text-[#2A150B]">{selectedReport.improvementSuggestions || '—'}</p>
                  </div>
                </div>
              )}

              {Array.isArray(selectedReport.attachments) &&
                selectedReport.attachments.length > 0 && (
                  <div className="grid grid-cols-3 gap-2">
                    {selectedReport.attachments.map((att, idx) => (
                      <img
                        key={idx}
                        src={att.fileDataUrl}
                        alt={att.fileName}
                        className="w-full h-24 object-cover rounded-lg border border-[#E6DCC8]"
                      />
                    ))}
                  </div>
                )}

              {canManageStatus && selectedReport.status !== 'draft' && (
                <div className="pt-4 border-t border-[#E6DCC8] space-y-3">
                  {selectedReport.status === 'approved' ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-800">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                        <span>
                          هذا التقرير معتمد ({selectedReport.approvedByName || 'معتمد'}) ولا يمكن اعتماده مرة أخرى
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const target = selectedReport;
                          setSelectedReport(null);
                          onCreateCorrectiveActionFromReport(target);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                      >
                        <Wrench className="w-4 h-4 text-[#C88A1E]" />
                        <span>تسجيل إجراء تصحيحي</span>
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <label className="block text-[11px] font-semibold text-[#4A200D] mb-1">
                          سبب المراجعة أو الرفض (مطلوب عند رفض التقرير)
                        </label>
                        <input
                          type="text"
                          value={actionReasonInput}
                          onChange={(e) => setActionReasonInput(e.target.value)}
                          placeholder="اكتب السبب عند التحويل للمراجعة أو الرفض..."
                          className="w-full rounded-lg border border-[#D8CBB3] bg-[#FAF7F0] px-3 py-2 text-xs text-[#2A150B] focus:border-[#9E1B2B] focus:outline-none"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={statusUpdating}
                            onClick={() => handleStatusChange(selectedReport.id, 'under_review')}
                            className="rounded-lg border border-[#C88A1E]/50 bg-[#FDF6E7] px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#F9EBD0]"
                          >
                            تحويل للمراجعة
                          </button>
                          <button
                            type="button"
                            disabled={statusUpdating}
                            onClick={() => handleStatusChange(selectedReport.id, 'approved')}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
                          >
                            <CheckCircle2 className="w-4 h-4 text-[#E5A93B]" />
                            <span>اعتماد التقرير يدوياً</span>
                          </button>
                          <button
                            type="button"
                            disabled={statusUpdating}
                            onClick={() => handleStatusChange(selectedReport.id, 'rejected')}
                            className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
                          >
                            رفض التقرير
                          </button>
                          <button
                            type="button"
                            disabled={statusUpdating}
                            onClick={() =>
                              handleStatusChange(selectedReport.id, 'needs_corrective_action')
                            }
                            className="rounded-lg border border-[#9E1B2B]/40 bg-[#FDEEEF] px-3 py-2 text-xs font-semibold text-[#9E1B2B] hover:bg-[#FADADD]"
                          >
                            يحتاج إلى إجراء تصحيحي
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => {
                            const target = selectedReport;
                            setSelectedReport(null);
                            onCreateCorrectiveActionFromReport(target);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0]"
                        >
                          <Wrench className="w-4 h-4 text-[#C88A1E]" />
                          <span>تسجيل إجراء تصحيحي</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {isAdmin && printReport && (
        <PrintReportModal report={printReport} onClose={() => setPrintReport(null)} />
      )}
    </div>
  );
};
