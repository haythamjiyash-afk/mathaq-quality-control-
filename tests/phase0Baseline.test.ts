import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  calculateEmployeeEvaluationMetrics,
  classifyEmployeePercentage,
  computeEmployeePercentageComparison,
  DEFAULT_EMPLOYEE_RATING_THRESHOLDS,
  round2,
} from '../shared/calculations.ts';

type AttendanceStatus =
  | 'present'
  | 'absent'
  | 'on_leave'
  | 'excused_absence'
  | 'unexcused_absence';

interface IsolatedEvalRow {
  employeeId: number;
  departmentIdAtEval: number;
  workDate: string;
  percentage: number;
}

interface IsolatedAttendanceRow {
  employeeId: number;
  departmentIdAtRecord: number;
  workDate: string;
  attendanceStatus: AttendanceStatus;
}

/**
 * Pure reference aggregator used as the Phase 0 mathematical baseline.
 * Production files are untouched; this verifies the exact target invariants.
 */
function aggregateDepartmentPerformance(params: {
  departmentId: number;
  startDate: string;
  endDate: string;
  attendance: IsolatedAttendanceRow[];
  evaluations: IsolatedEvalRow[];
}) {
  const { departmentId, startDate, endDate, attendance, evaluations } = params;

  // Guard against any duplicate (employeeId, workDate) entries in memory
  const seenEvalKeys = new Set<string>();
  const deptEvals: IsolatedEvalRow[] = [];
  for (const ev of evaluations) {
    if (ev.workDate < startDate || ev.workDate > endDate) continue;
    const key = `${ev.employeeId}:${ev.workDate}`;
    if (seenEvalKeys.has(key)) {
      throw new Error(`Duplicate evaluation detected for ${key}`);
    }
    seenEvalKeys.add(key);
    if (ev.departmentIdAtEval === departmentId) {
      deptEvals.push(ev);
    }
  }

  const seenAttKeys = new Set<string>();
  const deptAtt: IsolatedAttendanceRow[] = [];
  for (const att of attendance) {
    if (att.workDate < startDate || att.workDate > endDate) continue;
    const key = `${att.employeeId}:${att.workDate}`;
    if (seenAttKeys.has(key)) continue;
    seenAttKeys.add(key);
    if (att.departmentIdAtRecord === departmentId) {
      deptAtt.push(att);
    }
  }

  const presentCount = deptAtt.filter((a) => a.attendanceStatus === 'present').length;
  const nonPresentCount = deptAtt.filter((a) => a.attendanceStatus !== 'present').length;
  const uniqueEvaluatedEmployees = new Set(deptEvals.map((e) => e.employeeId)).size;

  // Denominator includes ONLY actual evaluations (excludes absent / on_leave days)
  const averagePercentage =
    deptEvals.length > 0
      ? round2(deptEvals.reduce((sum, e) => sum + e.percentage, 0) / deptEvals.length)
      : null;

  const rating =
    averagePercentage !== null
      ? classifyEmployeePercentage(averagePercentage, DEFAULT_EMPLOYEE_RATING_THRESHOLDS)
      : null;

  return {
    departmentId,
    evaluatedRecordsCount: deptEvals.length,
    uniqueEvaluatedEmployees,
    presentCount,
    nonPresentCount,
    averagePercentage,
    ratingLabel: rating?.label ?? null,
  };
}

function createIsolatedTestDb(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_code TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      department_id INTEGER NOT NULL,
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );
    CREATE TABLE employee_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      work_date TEXT NOT NULL,
      attendance_status TEXT NOT NULL CHECK (
        attendance_status IN ('present', 'absent', 'on_leave', 'excused_absence', 'unexcused_absence')
      ),
      UNIQUE(employee_id, work_date),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );
    CREATE TABLE employee_evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      work_date TEXT NOT NULL,
      total_points INTEGER NOT NULL,
      percentage REAL NOT NULL,
      UNIQUE(employee_id, work_date),
      FOREIGN KEY (employee_id) REFERENCES employees(id),
      FOREIGN KEY (department_id) REFERENCES departments(id)
    );
  `);
  return db;
}

describe('Phase 0 Isolated Baseline: Individual & Derived Department Evaluation Rules', () => {
  it('1. calculates employee daily evaluation scores and multi-day averages accurately', () => {
    const day1 = calculateEmployeeEvaluationMetrics([true, true, true, true, true, true]);
    assert.equal(day1.totalPoints, 6);
    assert.equal(day1.percentage, 100);
    assert.equal(day1.ratingLabel, 'متميز');

    const day2 = calculateEmployeeEvaluationMetrics([true, true, true, true, false, false]);
    assert.equal(day2.totalPoints, 4);
    assert.equal(day2.percentage, 66.67);
    assert.equal(day2.ratingLabel, 'جيد');

    const comparison = computeEmployeePercentageComparison(
      [day1.percentage, day2.percentage],
      [50]
    );
    assert.equal(comparison.currentAverage, 83.34);
    assert.equal(comparison.previousAverage, 50);
    assert.equal(comparison.deltaPercentage, 33.34);
    assert.equal(comparison.trendStatus, 'improved');
  });

  it('2. derives department performance average strictly from its employees evaluations', () => {
    const empA = calculateEmployeeEvaluationMetrics([true, true, true, true, true, true]); // 100%
    const empB = calculateEmployeeEvaluationMetrics([true, true, true, true, false, false]); // 66.67%
    const empC = calculateEmployeeEvaluationMetrics([true, true, true, false, false, false]); // 50%

    const summary = aggregateDepartmentPerformance({
      departmentId: 10,
      startDate: '2026-12-10',
      endDate: '2026-12-10',
      attendance: [
        { employeeId: 1, departmentIdAtRecord: 10, workDate: '2026-12-10', attendanceStatus: 'present' },
        { employeeId: 2, departmentIdAtRecord: 10, workDate: '2026-12-10', attendanceStatus: 'present' },
        { employeeId: 3, departmentIdAtRecord: 10, workDate: '2026-12-10', attendanceStatus: 'present' },
      ],
      evaluations: [
        { employeeId: 1, departmentIdAtEval: 10, workDate: '2026-12-10', percentage: empA.percentage },
        { employeeId: 2, departmentIdAtEval: 10, workDate: '2026-12-10', percentage: empB.percentage },
        { employeeId: 3, departmentIdAtEval: 10, workDate: '2026-12-10', percentage: empC.percentage },
      ],
    });

    assert.equal(summary.evaluatedRecordsCount, 3);
    assert.equal(summary.uniqueEvaluatedEmployees, 3);
    assert.equal(summary.averagePercentage, 72.22);
    assert.equal(summary.ratingLabel, 'جيد');
  });

  it('3. prevents duplicate evaluation for the same employee on the same day (SQLite UNIQUE invariant)', () => {
    const db = createIsolatedTestDb();
    try {
      db.prepare(`INSERT INTO departments (id, name) VALUES (1, 'اللحوم'), (2, 'المضغوط والشواية')`).run();
      db.prepare(`INSERT INTO employees (id, employee_code, full_name, department_id) VALUES (101, 'E-101', 'موظف تجريبي', 1)`).run();

      db.prepare(
        `INSERT INTO employee_evaluations (employee_id, department_id, work_date, total_points, percentage)
         VALUES (101, 1, '2026-12-16', 5, 83.33)`
      ).run();

      // Even if transferred to department 2 on the same day, a second evaluation on 2026-12-16 must fail
      assert.throws(() => {
        db.prepare(
          `INSERT INTO employee_evaluations (employee_id, department_id, work_date, total_points, percentage)
           VALUES (101, 2, '2026-12-16', 6, 100)`
        ).run();
      }, /UNIQUE constraint failed/);
    } finally {
      db.close();
    }
  });

  it('4. attributes employee evaluation to the department recorded at evaluation time after transfer', () => {
    const db = createIsolatedTestDb();
    try {
      db.prepare(`INSERT INTO departments (id, name) VALUES (1, 'اللحوم'), (2, 'السفري')`).run();
      db.prepare(`INSERT INTO employees (id, employee_code, full_name, department_id) VALUES (201, 'E-201', 'أحمد', 1)`).run();

      // Evaluated in Dept 1 on Dec 14
      db.prepare(
        `INSERT INTO employee_evaluations (employee_id, department_id, work_date, total_points, percentage)
         VALUES (201, 1, '2026-12-14', 6, 100)`
      ).run();

      // Transferred to Dept 2 on Dec 15
      db.prepare(`UPDATE employees SET department_id = 2 WHERE id = 201`).run();

      // Evaluated in Dept 2 on Dec 15
      db.prepare(
        `INSERT INTO employee_evaluations (employee_id, department_id, work_date, total_points, percentage)
         VALUES (201, 2, '2026-12-15', 3, 50)`
      ).run();

      const dept1Stats = db
        .prepare(
          `SELECT COUNT(*) as cnt, ROUND(AVG(percentage), 2) as avgPct
           FROM employee_evaluations
           WHERE department_id = 1 AND work_date BETWEEN '2026-12-14' AND '2026-12-15'`
        )
        .get() as { cnt: number; avgPct: number };

      const dept2Stats = db
        .prepare(
          `SELECT COUNT(*) as cnt, ROUND(AVG(percentage), 2) as avgPct
           FROM employee_evaluations
           WHERE department_id = 2 AND work_date BETWEEN '2026-12-14' AND '2026-12-15'`
        )
        .get() as { cnt: number; avgPct: number };

      // Historical evaluation stays with Dept 1; post-transfer evaluation stays with Dept 2
      assert.equal(dept1Stats.cnt, 1);
      assert.equal(dept1Stats.avgPct, 100);
      assert.equal(dept2Stats.cnt, 1);
      assert.equal(dept2Stats.avgPct, 50);
    } finally {
      db.close();
    }
  });

  it('5. excludes absent and leave days from the score denominator while tracking attendance counts', () => {
    const summary = aggregateDepartmentPerformance({
      departmentId: 5,
      startDate: '2026-12-10',
      endDate: '2026-12-14',
      attendance: [
        { employeeId: 1, departmentIdAtRecord: 5, workDate: '2026-12-10', attendanceStatus: 'present' },
        { employeeId: 2, departmentIdAtRecord: 5, workDate: '2026-12-10', attendanceStatus: 'absent' },
        { employeeId: 3, departmentIdAtRecord: 5, workDate: '2026-12-10', attendanceStatus: 'on_leave' },
        { employeeId: 4, departmentIdAtRecord: 5, workDate: '2026-12-10', attendanceStatus: 'excused_absence' },
        { employeeId: 5, departmentIdAtRecord: 5, workDate: '2026-12-10', attendanceStatus: 'unexcused_absence' },
      ],
      evaluations: [
        // Only employee 1 (present) has an evaluation; absent/leave employees have NO 0-score row
        { employeeId: 1, departmentIdAtEval: 5, workDate: '2026-12-10', percentage: 100 },
      ],
    });

    assert.equal(summary.presentCount, 1);
    assert.equal(summary.nonPresentCount, 4);
    assert.equal(summary.evaluatedRecordsCount, 1);
    assert.equal(summary.averagePercentage, 100);
  });

  it('6. verifies an employee is never counted twice in the same report or period', () => {
    // Part A: Duplicate record for same (employeeId, workDate) is rejected by guard
    assert.throws(() => {
      aggregateDepartmentPerformance({
        departmentId: 3,
        startDate: '2026-12-16',
        endDate: '2026-12-16',
        attendance: [],
        evaluations: [
          { employeeId: 77, departmentIdAtEval: 3, workDate: '2026-12-16', percentage: 100 },
          { employeeId: 77, departmentIdAtEval: 3, workDate: '2026-12-16', percentage: 83.33 },
        ],
      });
    }, /Duplicate evaluation detected/);

    // Part B: Multi-day weekly report where employee transferred mid-week counts employee once per distinct day & unique employee count = 1
    const db = createIsolatedTestDb();
    try {
      db.prepare(`INSERT INTO departments (id, name) VALUES (1, 'قسم أ'), (2, 'قسم ب')`).run();
      db.prepare(`INSERT INTO employees (id, employee_code, full_name, department_id) VALUES (301, 'E-301', 'سعيد', 2)`).run();

      db.prepare(
        `INSERT INTO employee_evaluations (employee_id, department_id, work_date, total_points, percentage)
         VALUES (301, 1, '2026-12-14', 6, 100), (301, 2, '2026-12-15', 4, 66.67)`
      ).run();

      // Joining by ee.employee_id without filtering by ee.department_id counts employee once overall
      const overallEmployeeRollup = db
        .prepare(
          `SELECT e.id as employee_id, COUNT(ee.id) as eval_days, ROUND(AVG(ee.percentage), 2) as avg_pct
           FROM employees e
           LEFT JOIN employee_evaluations ee
             ON ee.employee_id = e.id AND ee.work_date BETWEEN '2026-12-14' AND '2026-12-15'
           GROUP BY e.id`
        )
        .all() as Array<{ employee_id: number; eval_days: number; avg_pct: number }>;

      assert.equal(overallEmployeeRollup.length, 1);
      assert.equal(overallEmployeeRollup[0].eval_days, 2);
      assert.equal(overallEmployeeRollup[0].avg_pct, 83.34);
    } finally {
      db.close();
    }
  });
});
