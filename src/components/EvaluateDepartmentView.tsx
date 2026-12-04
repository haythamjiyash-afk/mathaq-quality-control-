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

  const rawCreatedMs =
    item.createdAtMs !== undefined && item.createdAtMs !== null && item.createdAtMs !== ''
      ? Number(item.createdAtMs)
      : NaN;
  const createdMs = Number.isFinite(rawCreatedMs) && rawCreatedMs > 0 ? rawCreatedMs : null;
  const createdDateObj = createdMs !== null ? new Date(createdMs) : null;
  const createdDateStr = createdDateObj ? toLocalDateStr(createdDateObj) : null;
  const createdTimeStr = createdDateObj
    ? `${String(createdDateObj.getHours()).padStart(2, '0')}:${String(
        createdDateObj.getMinutes()
      ).padStart(2, '0')}`
    : null;

  const evalDate =
    item.evaluationDate ||
    item.date ||
    createdDateStr ||
    inferDateFromText(
      notesText,
      item.createdAt ? String(item.createdAt).slice(0, 10) : toLocalDateStr(new Date())
    );

  const evalTime =
    item.evaluationTime ||
    item.time ||
    createdTimeStr ||
    (item.createdAt && String(item.createdAt).includes('T')
      ? String(item.createdAt).split('T')[1].slice(0, 5)
      : '00:00');

  const shiftValue =
    item.shift === 'morning' || item.shift === 'evening'
      ? item.shift
      : inferShiftFromText(`${notesText} ${item.shift || ''}`);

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
    attachments: Array.isArray(item.attachments) ? item.attachments : [],
    scores: Array.isArray(item.scores) ? item.scores : [],
  } as EvaluationReport;
}
