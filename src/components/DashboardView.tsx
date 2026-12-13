import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  FileSpreadsheet,
  PlusCircle,
  Printer,
  TrendingDown,
} from 'lucide-react';
import type {
  AuthUser,
  DashboardData,
  Department,
  EvaluationReport,
  ReportStatus,
} from '../../shared/types';
import { apiRequest } from '../lib/api';
import { exportDashboardToExcel } from '../lib/exportUtils';
import * as evaluationSyncModule from '../services/evaluationSync';
import { DepartmentBarChart, PerformanceTrendChart } from './Charts';
import { ActionStatusLabel, RatingLabel } from './ScoreBadge';

interface ScopedDashboardUser extends AuthUser {
  assignedSections?: string[];
}

interface DashboardViewProps {
  user: ScopedDashboardUser;
  onStartEvaluation: (departmentId?: number) => void;
  onOpenCorrectiveActions: () => void;
  onOpenReports: () => void;
}

const LOCAL_CLOUD_REPORTS_KEY = 'mathaq_cloud_evaluations_v1';

const VALID_STATUSES: ReportStatus[] = [
  'draft',
  'submitted',
  'under_review',
  'approved',
  'needs_corrective_action',
  'rejected',
];

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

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
  user: ScopedDashboardUser,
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
      // Discard synthetic 3-digit Firestore echoes previously written to localStorage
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

function normalizeDeptDedupeKey(deptName?: string, deptId?: number): string {
  let clean = normalizeArabicToken(deptName || '');
  if (clean.startsWith('قسم ') && clean !== 'قسم غير محدد') {
    clean = clean.slice(4).trim();
  }
  return clean || String(deptId || 'unknown');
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

function getRatingInfo(score: number | null): { label: string; color: string } {
  if (score === null || !Number.isFinite(score)) return { label: '—', color: 'gray' };
  if (score >= 9) return { label: 'ممتاز', color: 'emerald' };
  if (score >= 7.5) return { label: 'جيد جداً', color: 'blue' };
  if (score >= 6) return { label: 'جيد', color: 'amber' };
  return { label: 'يحتاج متابعة', color: 'red' };
}

function dedupeRankedDepartments<
  T extends { departmentId?: number; departmentName?: string; averageScore: number },
>(items: T[]): T[] {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const normName = normalizeArabicToken(item?.departmentName || '');
    const key = normName || `id:${item?.departmentId ?? ''}`;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

function buildDashboardFromReports(
  reports: EvaluationReport[],
  catalogDepartments: Department[],
  selectedScope: 'all_submitted' | 'approved_only',
  baseDashboard: DashboardData | null
): DashboardData {
  const nonDraft = reports.filter((r) => r.status !== 'draft');
  const filteredReports =
    selectedScope === 'approved_only'
      ? nonDraft.filter((r) => r.status === 'approved')
      : nonDraft;

  const todayStr = toLocalDateStr(new Date());
  const todayEndMs = new Date(`${todayStr}T23:59:59`).getTime();
  const startWeekDate = toLocalDateStr(new Date(todayEndMs - 6 * 24 * 60 * 60 * 1000));
  const startMonthDate = toLocalDateStr(new Date(todayEndMs - 29 * 24 * 60 * 60 * 1000));

  const trendAnchorDate =
    filteredReports.length > 0
      ? filteredReports.reduce(
          (max, r) => (r.evaluationDate && r.evaluationDate > max ? r.evaluationDate : max),
          filteredReports[0].evaluationDate || todayStr
        )
      : todayStr;
  const trendEndMs = new Date(`${trendAnchorDate}T23:59:59`).getTime();
  const startTrendDate = toLocalDateStr(new Date(trendEndMs - 13 * 24 * 60 * 60 * 1000));

  const dailyCount = filteredReports.filter((r) => r.evaluationDate === todayStr).length;
  const weeklyCount = filteredReports.filter(
    (r) => r.evaluationDate >= startWeekDate && r.evaluationDate <= todayStr
  ).length;
  const monthlyCount = filteredReports.filter(
    (r) => r.evaluationDate >= startMonthDate && r.evaluationDate <= todayStr
  ).length;

  const deptMap = new Map<
    string,
    {
      departmentId: number;
      departmentName: string;
      supervisorName: string;
      evaluationsCount: number;
      approvedCount: number;
      scores: number[];
      percentages: number[];
      lastEvaluationDate: string;
      topHighlightNote: string;
      openCorrectiveActions: number;
      overdueCorrectiveActions: number;
    }
  >();

  for (const dept of catalogDepartments) {
    if (!dept?.name) continue;
    const key = normalizeArabicToken(dept.name) || String(dept.id);
    if (!deptMap.has(key)) {
      deptMap.set(key, {
        departmentId: dept.id,
        departmentName: dept.name,
        supervisorName: '—',
        evaluationsCount: 0,
        approvedCount: 0,
        scores: [],
        percentages: [],
        lastEvaluationDate: '',
        topHighlightNote: '',
        openCorrectiveActions: 0,
        overdueCorrectiveActions: 0,
      });
    }
  }

  for (const baseRow of baseDashboard?.departmentRows || []) {
    const key = normalizeArabicToken(baseRow.departmentName || '') || String(baseRow.departmentId);
    const existing = deptMap.get(key);
    if (existing) {
      if (baseRow.supervisorName && existing.supervisorName === '—') {
        existing.supervisorName = baseRow.supervisorName;
      }
      existing.openCorrectiveActions =
        baseRow.openCorrectiveActions ?? existing.openCorrectiveActions;
      existing.overdueCorrectiveActions =
        baseRow.overdueCorrectiveActions ?? existing.overdueCorrectiveActions;
    } else if (baseRow.departmentName) {
      deptMap.set(key, {
        departmentId: baseRow.departmentId,
        departmentName: baseRow.departmentName,
        supervisorName: baseRow.supervisorName || '—',
        evaluationsCount: 0,
        approvedCount: 0,
        scores: [],
        percentages: [],
        lastEvaluationDate: baseRow.lastEvaluationDate || '',
        topHighlightNote: baseRow.topHighlightNote || '',
        openCorrectiveActions: baseRow.openCorrectiveActions || 0,
        overdueCorrectiveActions: baseRow.overdueCorrectiveActions || 0,
      });
    }
  }

  for (const r of filteredReports) {
    const key = normalizeArabicToken(r.departmentName || '') || String(r.departmentId);
    if (!deptMap.has(key)) {
      deptMap.set(key, {
        departmentId: r.departmentId || 0,
        departmentName: r.departmentName || 'قسم غير محدد',
        supervisorName: r.supervisorName || '—',
        evaluationsCount: 0,
        approvedCount: 0,
        scores: [],
        percentages: [],
        lastEvaluationDate: '',
        topHighlightNote: '',
        openCorrectiveActions: 0,
        overdueCorrectiveActions: 0,
      });
    }
    const entry = deptMap.get(key)!;
    entry.evaluationsCount += 1;
    if (r.status === 'approved') entry.approvedCount += 1;
    if (r.supervisorName) entry.supervisorName = r.supervisorName;
    if (typeof r.overallScore === 'number' && Number.isFinite(r.overallScore)) {
      entry.scores.push(r.overallScore);
    }
    if (typeof r.overallPercentage === 'number' && Number.isFinite(r.overallPercentage)) {
      entry.percentages.push(r.overallPercentage);
    } else if (typeof r.overallScore === 'number' && Number.isFinite(r.overallScore)) {
      entry.percentages.push(r.overallScore * 10);
    }
    if (
      r.evaluationDate &&
      (!entry.lastEvaluationDate || r.evaluationDate >= entry.lastEvaluationDate)
    ) {
      entry.lastEvaluationDate = r.evaluationDate;
      if (r.notes && r.notes.trim()) {
        entry.topHighlightNote = r.notes.trim();
      }
    } else if (!entry.topHighlightNote && r.notes && r.notes.trim()) {
      entry.topHighlightNote = r.notes.trim();
    }
  }

  const departmentRows = Array.from(deptMap.values()).map((d) => {
    const averageScore =
      d.scores.length > 0 ? d.scores.reduce((a, b) => a + b, 0) / d.scores.length : null;
    const averagePercentage =
      d.percentages.length > 0
        ? d.percentages.reduce((a, b) => a + b, 0) / d.percentages.length
        : averageScore !== null
          ? averageScore * 10
          : null;
    const rating = getRatingInfo(averageScore);

    return {
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      supervisorName: d.supervisorName,
      evaluationsCount: d.evaluationsCount,
      approvedCount: d.approvedCount,
      averageScore,
      averagePercentage,
      ratingLabel: rating.label,
      ratingColor: rating.color,
      lastEvaluationDate: d.lastEvaluationDate || null,
      topHighlightNote: d.topHighlightNote || null,
      openCorrectiveActions: d.openCorrectiveActions,
      overdueCorrectiveActions: d.overdueCorrectiveActions,
    };
  });

  const scoredDepts = dedupeRankedDepartments(
    departmentRows.filter(
      (d): d is typeof d & { averageScore: number; averagePercentage: number } =>
        typeof d.averageScore === 'number' && Number.isFinite(d.averageScore)
    )
  );

  const topDepartments = [...scoredDepts]
    .sort((a, b) => b.averageScore - a.averageScore)
    .slice(0, 5)
    .map((d) => ({
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      averageScore: d.averageScore,
      averagePercentage: d.averagePercentage,
      evaluationsCount: d.evaluationsCount,
    }));

  const needsImprovementDepartments = [...scoredDepts]
    .filter((d) => d.averageScore < 7.0)
    .sort((a, b) => a.averageScore - b.averageScore)
    .map((d) => ({
      departmentId: d.departmentId,
      departmentName: d.departmentName,
      averageScore: d.averageScore,
      averagePercentage: d.averagePercentage,
      evaluationsCount: d.evaluationsCount,
    }));

  const facilityAverageScore =
    scoredDepts.length > 0
      ? scoredDepts.reduce((acc, d) => acc + d.averageScore, 0) / scoredDepts.length
      : null;
  const facilityAveragePercentage =
    facilityAverageScore !== null ? facilityAverageScore * 10 : null;

  const approvedCount = nonDraft.filter((r) => r.status === 'approved').length;
  const autoApprovedReportsCount = nonDraft.filter(
    (r) => r.status === 'approved' && r.approvalMethod === 'auto'
  ).length;
  const underReviewReportsCount = nonDraft.filter((r) => r.status === 'under_review').length;
  const rejectedReportsCount = nonDraft.filter((r) => r.status === 'rejected').length;
  const recentApprovedReports = [...nonDraft]
    .filter((r) => r.status === 'approved')
    .sort((a, b) =>
      String(b.approvedAt || b.updatedAt || b.evaluationDate || '').localeCompare(
        String(a.approvedAt || a.updatedAt || a.evaluationDate || '')
      )
    )
    .slice(0, 8)
    .map((r) => ({
      id: r.id,
      reportNumber: r.reportNumber,
      departmentId: r.departmentId,
      departmentName: r.departmentName,
      supervisorName: r.supervisorName,
      overallScore: r.overallScore ?? null,
      overallPercentage: r.overallPercentage ?? null,
      ratingLabel: r.ratingLabel ?? null,
      approvalMethod: r.approvalMethod ?? null,
      approvedByName: r.approvedByName ?? null,
      approvedAt: r.approvedAt ?? null,
      evaluationDate: r.evaluationDate,
    }));

  const totalActiveDepartments =
    catalogDepartments.length > 0 ? catalogDepartments.length : departmentRows.length;

  const trendByDate = new Map<string, number[]>();
  for (const r of filteredReports) {
    if (
      !r.evaluationDate ||
      r.evaluationDate < startTrendDate ||
      r.evaluationDate > trendAnchorDate
    ) {
      continue;
    }
    if (typeof r.overallScore === 'number' && Number.isFinite(r.overallScore)) {
      if (!trendByDate.has(r.evaluationDate)) trendByDate.set(r.evaluationDate, []);
      trendByDate.get(r.evaluationDate)!.push(r.overallScore);
    }
  }

  const trendSeries = Array.from(trendByDate.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, vals]) => {
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      return {
        date,
        averageScore: Number(avg.toFixed(2)),
        reportsCount: vals.length,
      };
    });

  return {
    kpis: {
      facilityAverageScore,
      facilityAveragePercentage,
      totalActiveDepartments,
      submittedReportsCount: filteredReports.length,
      approvedReportsCount: approvedCount,
      autoApprovedReportsCount,
      underReviewReportsCount,
      rejectedReportsCount,
      dailyReportsCount: dailyCount,
      weeklyReportsCount: weeklyCount,
      monthlyReportsCount: monthlyCount,
      overdueActionsCount: baseDashboard?.kpis?.overdueActionsCount ?? 0,
      openActionsCount: baseDashboard?.kpis?.openActionsCount ?? 0,
    },
    topDepartments,
    needsImprovementDepartments,
    recentApprovedReports:
      recentApprovedReports.length > 0
        ? recentApprovedReports
        : baseDashboard?.recentApprovedReports || [],
    departmentRows,
    trendSeries: trendSeries.length > 0 ? trendSeries : baseDashboard?.trendSeries || [],
    overdueActions: baseDashboard?.overdueActions || [],
  };
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  onStartEvaluation,
  onOpenCorrectiveActions,
  onOpenReports,
}) => {
  const isSupervisor = user.role === 'supervisor';
  const [scope, setScope] = useState<'all_submitted' | 'approved_only'>('all_submitted');
  const [apiDashboard, setApiDashboard] = useState<DashboardData | null>(null);
  const [apiReports, setApiReports] = useState<EvaluationReport[]>([]);
  const [cloudReports, setCloudReports] = useState<EvaluationReport[]>(() => readLocalStoredReports());
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ departments?: Department[] }>('/api/departments')
      .then((res) => {
        if (Array.isArray(res?.departments)) {
          setDepartments(res.departments);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const mod: any = evaluationSyncModule;
    let unsubscribe: (() => void) | undefined;

    const handleIncomingList = (incoming: any) => {
      if (!Array.isArray(incoming)) return;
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

  const loadDashboard = async (selectedScope: 'all_submitted' | 'approved_only') => {
    setLoading(true);
    setError(null);
    try {
      const [dashRes, repRes] = await Promise.allSettled([
        apiRequest<DashboardData>(`/api/dashboard?scope=${selectedScope}`),
        apiRequest<{ reports?: EvaluationReport[] }>('/api/reports'),
      ]);

      if (dashRes.status === 'fulfilled' && dashRes.value) {
        setApiDashboard(dashRes.value);
      }
      if (repRes.status === 'fulfilled' && Array.isArray(repRes.value?.reports)) {
        setApiReports(repRes.value.reports);
      }
    } catch (err: any) {
      setError(err?.message || 'تعذر تحميل بيانات لوحة متابعة إنتاج المذاق');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard(scope);
  }, [scope]);

  const combinedReports = useMemo(
    () => mergeUniqueReports(apiReports, cloudReports),
    [apiReports, cloudReports]
  );

  const builtDashboard = useMemo(() => {
    const derived = buildDashboardFromReports(combinedReports, departments, scope, apiDashboard);
    const apiKpis = apiDashboard?.kpis;

    const hasApiReports = (apiKpis?.submittedReportsCount ?? 0) > 0;
    if (hasApiReports && derived.kpis.submittedReportsCount === 0) {
      return apiDashboard!;
    }

    return {
      ...derived,
      kpis: {
        ...derived.kpis,
        totalActiveDepartments:
          derived.kpis.totalActiveDepartments > 0
            ? derived.kpis.totalActiveDepartments
            : apiKpis?.totalActiveDepartments ?? 0,
      },
    };
  }, [combinedReports, departments, scope, apiDashboard]);

  const scopedData = useMemo(() => {
    if (!builtDashboard) return null;
    if (user.role === 'admin' || user.role === 'production_manager') return builtDashboard;

    const allowedReports = combinedReports.filter((r) =>
      isDepartmentAllowed(user, r.departmentName, r.departmentId)
    );
    const allowedDepts = departments.filter((d) => isDepartmentAllowed(user, d.name, d.id));
    const filteredForRole = buildDashboardFromReports(
      allowedReports,
      allowedDepts,
      scope,
      builtDashboard
    );

    const filteredOverdue = builtDashboard.overdueActions.filter((a) =>
      isDepartmentAllowed(user, a.departmentName)
    );

    return {
      ...filteredForRole,
      overdueActions: filteredOverdue,
      kpis: {
        ...filteredForRole.kpis,
        totalActiveDepartments: allowedDepts.length || filteredForRole.departmentRows.length,
      },
    };
  }, [builtDashboard, user, combinedReports, departments, scope]);

  if (loading && !scopedData) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-xl bg-[#E6DCC8]/50" />
          ))}
        </div>
        <div className="h-72 rounded-xl bg-[#E6DCC8]/50" />
      </div>
    );
  }

  if (error && !scopedData) {
    return (
      <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-6 text-center space-y-3">
        <p className="text-sm font-semibold text-[#9E1B2B]">{error}</p>
        <button
          type="button"
          onClick={() => loadDashboard(scope)}
          className="rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422]"
        >
          إعادة المحاولة
        </button>
      </div>
    );
  }

  if (!scopedData) return null;

  const {
    kpis,
    topDepartments,
    needsImprovementDepartments,
    recentApprovedReports = [],
    departmentRows,
    trendSeries,
    overdueActions,
  } = scopedData;

  const assignedListLabel =
    user.role !== 'admin' && Array.isArray(user.assignedSections) && user.assignedSections.length > 0
      ? user.assignedSections.join(' · ')
      : null;

  return (
    <div className="space-y-6">
      {/* Header Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold font-display text-[#3B1E10]">
            لوحة متابعة إنتاج المذاق · فريق الإنتاج
          </h1>
          <p className="text-xs sm:text-sm text-[#6B4B3A] mt-0.5">
            {user.role !== 'admin'
              ? `نطاق الصلاحية الخاص بحسابك (${user.fullName}): ${
                  assignedListLabel || 'لم يتم تحديد قسم بعد'
                }`
              : 'متابعة مؤشرات الأداء الفعلي لفريق الإنتاج في مطاعم المذاق اليمني عبر المضغوط، الشواية، تجميع الأرز، السفري، المطبخ المركزي، والفحم والمضبي'}
          </p>
        </div>

        <div className="no-print flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center p-1 bg-[#F2ECE0] rounded-lg border border-[#E6DCC8]">
            <button
              type="button"
              onClick={() => setScope('all_submitted')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition whitespace-nowrap ${
                scope === 'all_submitted'
                  ? 'bg-white text-[#3B1E10] shadow-sm font-semibold'
                  : 'text-[#6B4B3A] hover:text-[#3B1E10]'
              }`}
            >
              جميع التقارير المرسلة
            </button>
            <button
              type="button"
              onClick={() => setScope('approved_only')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition whitespace-nowrap ${
                scope === 'approved_only'
                  ? 'bg-white text-[#3B1E10] shadow-sm font-semibold'
                  : 'text-[#6B4B3A] hover:text-[#3B1E10]'
              }`}
            >
              المعتمدة فقط
            </button>
          </div>

          {!isSupervisor && (
            <>
              <button
                type="button"
                onClick={() => exportDashboardToExcel(departmentRows)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
              >
                <FileSpreadsheet className="w-4 h-4 text-[#C88A1E]" />
                <span>Excel</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#D8CBB3] bg-white px-3 py-2 text-xs font-semibold text-[#4A200D] hover:bg-[#FAF7F0] min-h-[40px] whitespace-nowrap"
              >
                <Printer className="w-4 h-4 text-[#6B4B3A]" />
                <span>طباعة</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => onStartEvaluation(departmentRows[0]?.departmentId)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#9E1B2B] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] shadow-sm min-h-[40px] whitespace-nowrap"
          >
            <PlusCircle className="w-4 h-4 text-[#E5A93B]" />
            <span>تقييم جديد</span>
          </button>
        </div>
      </div>

      {/* Overdue Corrective Actions Banner */}
      {overdueActions.length > 0 && (
        <div className="rounded-xl border border-[#9E1B2B]/30 bg-[#FDEEEF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#9E1B2B] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold text-[#7F1422]">
                تنبيه: توجد {overdueActions.length} إجراءات تصحيحية متأخرة عن الموعد المستهدف
              </h2>
              <p className="text-xs text-[#9E1B2B] mt-0.5">
                الأقسام المتأخرة:{' '}
                {Array.from(new Set(overdueActions.map((a) => a.departmentName))).join('، ')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenCorrectiveActions}
            className="no-print shrink-0 rounded-lg bg-[#9E1B2B] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#7F1422] min-h-[40px]"
          >
            متابعة الإجراءات المتأخرة
          </button>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">
            {user.role === 'admin' ? 'متوسط أداء إنتاج المذاق' : 'متوسط أداء القسم المخصص'}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#9E1B2B]">
              {kpis.facilityAverageScore !== null ? kpis.facilityAverageScore.toFixed(2) : '—'}
            </span>
            {kpis.facilityAverageScore !== null && (
              <span className="font-mono-num text-xs font-semibold text-[#6B4B3A] whitespace-nowrap">
                / 10 ({kpis.facilityAveragePercentage?.toFixed(1)}%)
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            {kpis.facilityAverageScore === null
              ? 'بانتظار إرسال تقييمات فعلية'
              : 'محسوب من التقارير الفعلية ضمن نطاق الصلاحيات'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">
            {user.role === 'admin' ? 'إجمالي الأقسام النشطة' : 'الأقسام المتاحة لحسابك'}
          </div>
          <div className="mt-2 font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
            {kpis.totalActiveDepartments}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            {user.role === 'admin' ? 'أقسام إنتاج وتشغيل فعالة' : 'مقيدة بصلاحية حسابك'}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">التقارير المرسلة / المعتمدة</div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono-num text-2xl sm:text-3xl font-bold text-[#3B1E10]">
              {kpis.submittedReportsCount}
            </span>
            {user.role === 'admin' && (
              <>
                <span className="text-xs text-[#8E6A52]">/</span>
                <span className="font-mono-num text-lg font-bold text-[#C88A1E] whitespace-nowrap">
                  {kpis.approvedReportsCount} معتمد
                </span>
              </>
            )}
          </div>
          <div className="mt-1 text-[11px] text-[#8E6A52]">
            تستثني المسودات غير المرسلة
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 sm:p-5 shadow-xs">
          <div className="text-xs font-medium text-[#6B4B3A]">التقارير حسب الفترة</div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.dailyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">يومي</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.weeklyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">أسبوعي</div>
            </div>
            <div className="rounded-lg bg-[#FAF7F0] border border-[#E6DCC8]/60 py-1.5 px-1">
              <div className="font-mono-num text-base font-bold text-[#3B1E10]">
                {kpis.monthlyReportsCount}
              </div>
              <div className="text-[10px] text-[#6B4B3A]">شهري</div>
            </div>
          </div>
        </div>
      </div>

      {/* Approval Breakdown Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-[#6B4B3A]">التقارير المعتمدة تلقائياً</div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-emerald-700">
              {kpis.autoApprovedReportsCount ?? 0}
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800">
            اعتماد تلقائي
          </span>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-[#6B4B3A]">تقارير تحتاج إلى مراجعة</div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-amber-700">
              {kpis.underReviewReportsCount ?? 0}
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
            يحتاج إلى مراجعة
          </span>
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-xs font-medium text-[#6B4B3A]">التقارير المرفوضة</div>
            <div className="mt-1 font-mono-num text-2xl font-bold text-[#9E1B2B]">
              {kpis.rejectedReportsCount ?? 0}
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-red-50 border border-red-200 text-[11px] font-bold text-red-800">
            مرفوض
          </span>
        </div>
      </div>

      {/* Top Performing & Needs Improvement (مخفية عن المشرفين) */}
      {!isSupervisor && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-[#C88A1E]" />
                <h3 className="text-sm font-bold text-[#3B1E10]">الأقسام الأعلى أداءً</h3>
              </div>
              <span className="text-xs text-[#8E6A52]">
                {user.role === 'admin' ? 'أعلى 5 أقسام مقيّمة' : 'ضمن نطاق قسمك'}
              </span>
            </div>
            {topDepartments.length === 0 ? (
              <p className="text-xs text-[#8E6A52] py-6 text-center">
                لا توجد أقسام مقيّمة بعد لعرض الترتيب.
              </p>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {topDepartments.map((d, idx) => (
                  <div
                    key={`${normalizeArabicToken(d.departmentName)}-${d.departmentId}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-num w-5 h-5 rounded-md bg-[#FDF6E7] border border-[#C88A1E]/40 text-[#4A200D] font-bold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-semibold text-[#2A150B]">{d.departmentName}</span>
                    </div>
                    <div className="font-mono-num font-bold text-emerald-700 whitespace-nowrap">
                      {d.averageScore.toFixed(2)} / 10 ({d.averagePercentage.toFixed(0)}%)
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <TrendingDown className="w-4 h-4 text-[#9E1B2B]" />
                <h3 className="text-sm font-bold text-[#3B1E10]">الأقسام التي تحتاج إلى تحسين</h3>
              </div>
              <span className="text-xs text-[#8E6A52]">متوسط أقل من 7.0</span>
            </div>
            {needsImprovementDepartments.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#6B4B3A] flex flex-col items-center gap-1.5">
                <CheckCircle2 className="w-5 h-5 text-[#C88A1E]" />
                <span>
                  {kpis.submittedReportsCount === 0
                    ? 'لا توجد تقييمات فعلية مسجلة بعد.'
                    : 'جميع الأقسام المقيّمة ضمن نطاقك حاليًا بمستوى جيد أو أعلى.'}
                </span>
              </div>
            ) : (
              <div className="divide-y divide-[#F2ECE0]">
                {needsImprovementDepartments.map((d, idx) => (
                  <div
                    key={`${normalizeArabicToken(d.departmentName)}-${d.departmentId}-${idx}`}
                    className="py-2.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-semibold text-[#2A150B]">{d.departmentName}</span>
                    <span className="font-mono-num font-bold text-[#9E1B2B] whitespace-nowrap">
                      {d.averageScore.toFixed(2)} / 10 ({d.averagePercentage.toFixed(0)}%)
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#3B1E10]">مقارنة أداء الأقسام</h3>
            <p className="text-xs text-[#6B4B3A]">متوسط الأداء العام لكل قسم ضمن نطاق صلاحيتك من 10</p>
          </div>
          <DepartmentBarChart items={departmentRows} />
        </div>

        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <div className="mb-4">
            <h3 className="text-sm font-bold text-[#3B1E10]">تطور الأداء عبر الزمن</h3>
            <p className="text-xs text-[#6B4B3A]">متوسط الأداء اليومي لآخر 14 يوم تقييم</p>
          </div>
          <PerformanceTrendChart points={trendSeries} />
        </div>
      </div>

      {/* Latest Approved Reports */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E6DCC8] flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#3B1E10]">آخر التقارير التي تم اعتمادها</h3>
            <p className="text-xs text-[#6B4B3A]">
              عرض أحدث التقارير المعتمدة تلقائياً بواسطة النظام أو يدوياً مع النتيجة والتاريخ
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenReports}
            className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline shrink-0"
          >
            سجل الاعتماد الكامل ←
          </button>
        </div>
        {recentApprovedReports.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#8E6A52]">
            لا توجد تقارير معتمدة حتى الآن.
          </div>
        ) : (
          <div className="divide-y divide-[#F2ECE0]">
            {recentApprovedReports.map((rep) => (
              <div
                key={`${rep.reportNumber}-${rep.id}`}
                className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-[#FAF7F0]/60"
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-bold text-[#3B1E10]">
                      {rep.reportNumber}
                    </span>
                    <span className="font-bold text-[#9E1B2B]">{rep.departmentName}</span>
                    <span className="text-[#D8CBB3]">·</span>
                    <span className="text-[#4A200D]">{rep.supervisorName}</span>
                    <span
                      className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${
                        rep.approvalMethod === 'auto'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-[#FDF6E7] text-[#4A200D] border-[#C88A1E]/40'
                      }`}
                    >
                      {rep.approvalMethod === 'auto' ? 'تلقائي' : 'يدوي'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#6B4B3A]">
                    {rep.approvedByName || 'اعتماد تلقائي بواسطة النظام'}
                    {rep.approvedAt
                      ? ` · ${String(rep.approvedAt).replace('T', ' ').slice(0, 16)}`
                      : ` · ${rep.evaluationDate}`}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span dir="ltr" className="font-mono-num font-bold text-[#3B1E10]">
                    {rep.overallScore !== null && rep.overallScore !== undefined
                      ? `${Number(rep.overallScore).toFixed(2)} / 10 (${Number(
                          rep.overallPercentage ?? 0
                        ).toFixed(0)}%)`
                      : '—'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Main 8-Column Department Table */}
      <div className="bg-white rounded-xl border border-[#E6DCC8] overflow-hidden shadow-xs">
        <div className="px-5 py-4 border-b border-[#E6DCC8] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-[#3B1E10]">ملخص أداء أقسام إنتاج المذاق</h3>
            <p className="text-xs text-[#6B4B3A]">
              {user.role === 'admin'
                ? 'الجدول الموحد لمتابعة التقييمات والمشرفين والملاحظات والإجراءات التصحيحية لفريق الإنتاج'
                : 'الجدول المخصص لقسمك فقط لمتابعة التقييمات والملاحظات والإجراءات التصحيحية'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenReports}
            className="no-print text-xs font-semibold text-[#9E1B2B] hover:underline self-start sm:self-auto"
          >
            استعراض سجل التقارير الكامل ←
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead className="bg-[#FAF7F0] text-[#4A200D] border-b border-[#E6DCC8]">
              <tr>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">1. اسم القسم</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">2. المشرف المسؤول</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">3. عدد التقييمات</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap text-center">4. متوسط الأداء</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">5. مستوى الأداء</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">6. آخر تاريخ تقييم</th>
                <th className="py-3 px-4 font-semibold min-w-[200px]">7. أبرز الملاحظات</th>
                <th className="py-3 px-4 font-semibold whitespace-nowrap">8. الإجراءات التصحيحية</th>
                <th className="no-print py-3 px-4 font-semibold whitespace-nowrap text-center">إجراء</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F2ECE0]">
              {departmentRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 px-4 text-center text-[#8E6A52]">
                    {user.role === 'admin'
                      ? 'لا توجد أقسام متاحة حالياً.'
                      : 'لم يتم إسناد أي قسم لهذا الحساب بعد، يرجى مراجعة مدير النظام.'}
                  </td>
                </tr>
              ) : (
                departmentRows.map((row) => (
                  <tr key={row.departmentId} className="hover:bg-[#FAF7F0]/70 transition-colors">
                    <td className="py-3 px-4 font-semibold text-[#2A150B] whitespace-nowrap">
                      {row.departmentName}
                    </td>
                    <td className="py-3 px-4 text-[#4A200D] whitespace-nowrap">
                      {row.supervisorName}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num text-[#3B1E10]">
                      {row.evaluationsCount}
                    </td>
                    <td className="py-3 px-4 text-center font-mono-num font-bold text-[#3B1E10] whitespace-nowrap">
                      {row.averageScore !== null
                        ? `${row.averageScore.toFixed(2)} / 10 (${row.averagePercentage?.toFixed(0)}%)`
                        : '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <RatingLabel label={row.ratingLabel} color={row.ratingColor} />
                    </td>
                    <td className="py-3 px-4 font-mono-num text-[#6B4B3A] whitespace-nowrap">
                      {row.lastEvaluationDate || '—'}
                    </td>
                    <td className="py-3 px-4 text-[#6B4B3A] max-w-xs truncate">
                      {row.topHighlightNote || '—'}
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      {row.overdueCorrectiveActions > 0 ? (
                        <ActionStatusLabel status="needs_followup" isOverdue />
                      ) : row.openCorrectiveActions > 0 ? (
                        <span className="text-xs font-medium text-[#C88A1E]">
                          {row.openCorrectiveActions} إجراء مفتوح
                        </span>
                      ) : (
                        <span className="text-xs text-[#8E6A52]">لا توجد متطلبات مفتوحة</span>
                      )}
                    </td>
                    <td className="no-print py-3 px-4 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onStartEvaluation(row.departmentId)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#C88A1E]/40 bg-[#FDF6E7] px-2.5 py-1.5 text-[11px] font-semibold text-[#4A200D] hover:bg-[#9E1B2B] hover:text-white hover:border-[#9E1B2B] transition"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5" />
                        <span>تقييم</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Overdue Actions List if present */}
      {overdueActions.length > 0 && (
        <div className="bg-white rounded-xl border border-[#E6DCC8] p-5 shadow-xs">
          <h3 className="text-sm font-bold text-[#3B1E10] mb-3">تفاصيل الإجراءات التصحيحية المتأخرة</h3>
          <div className="divide-y divide-[#F2ECE0]">
            {overdueActions.map((act) => (
              <div
                key={act.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <span className="font-mono-num font-bold text-[#9E1B2B] ml-2">{act.actionCode}</span>
                  <span className="font-semibold text-[#2A150B]">{act.departmentName}</span>
                  <span className="mx-2 text-[#D8CBB3]">·</span>
                  <span className="text-[#6B4B3A]">{act.problemDescription}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[#6B4B3A]">المسؤول: {act.responsiblePerson}</span>
                  <span className="font-mono-num text-[#9E1B2B] font-semibold">
                    الموعد: {act.targetDate}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
