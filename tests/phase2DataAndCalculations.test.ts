import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import {
  aggregateDepartmentPerformanceFromEmployees,
  aggregateFacilityPerformanceFromEmployees,
  aggregateSingleEmployeePerformance,
  calculateEmployeeEvaluationMetrics,
  isNonPresentAttendanceStatus,
  summarizeEmployeeAttendance,
} from '../shared/calculations.ts';
import type {
  EmployeeAttendanceAggregateInput,
  EmployeeEvaluationAggregateInput,
} from '../shared/types.ts';

describe('Phase 2: Data Layer & Shared Employee-to-Facility Calculations', () => {
  it('1. excludes absent, excused_absence, unexcused_absence, and on_leave from performance averages while exposing independent attendance stats', () => {
    const attendanceRecords: EmployeeAttendanceAggregateInput[] = [
      { employeeId: 1, departmentId: 10, workDate: '2026-12-10', attendanceStatus: 'present' },
      { employeeId: 1, departmentId: 10, workDate: '2026-12-11', attendanceStatus: 'absent' },
      { employeeId: 1, departmentId: 10, workDate: '2026-12-12', attendanceStatus: 'on_leave' },
      { employeeId: 1, departmentId: 10, workDate: '2026-12-13', attendanceStatus: 'excused_absence' },
      { employeeId: 1, departmentId: 10, workDate: '2026-12-14', attendanceStatus: 'unexcused_absence' },
      { employeeId: 1, departmentId: 10, workDate: '2026-12-15', attendanceStatus: 'present' },
    ];

    const day1 = calculateEmployeeEvaluationMetrics([true, true, true, true, true, true]); // 100%, 6 pts
    const day6 = calculateEmployeeEvaluationMetrics([true, true, true, true, false, false]); // 66.67%, 4 pts

    const evaluations: EmployeeEvaluationAggregateInput[] = [
      { employeeId: 1, departmentId: 10, workDate: '2026-12-10', percentage: day1.percentage, totalPoints: day1.totalPoints },
      // Hypothetical stale evaluation row on an absent day must still be excluded by attendance guard
      { employeeId: 1, departmentId: 10, workDate: '2026-12-11', percentage: 0, totalPoints: 0 },
      { employeeId: 1, departmentId: 10, workDate: '2026-12-15', percentage: day6.percentage, totalPoints: day6.totalPoints },
    ];

    const empMetrics = aggregateSingleEmployeePerformance({
      employeeId: 1,
      evaluations,
      attendanceRecords,
    });

    assert.equal(isNonPresentAttendanceStatus('present'), false);
    assert.equal(isNonPresentAttendanceStatus('absent'), true);
    assert.equal(isNonPresentAttendanceStatus('on_leave'), true);
    assert.equal(isNonPresentAttendanceStatus('excused_absence'), true);
    assert.equal(isNonPresentAttendanceStatus('unexcused_absence'), true);

    assert.equal(empMetrics.evaluatedDaysCount, 2);
    assert.equal(empMetrics.averagePercentage, 83.34);
    assert.equal(empMetrics.averagePoints, 5);
    assert.equal(empMetrics.ratingLabel, 'جيد جدًا');
    assert.equal(empMetrics.lastEvaluationDate, '2026-12-15');

    assert.equal(empMetrics.attendance.presentDaysCount, 2);
    assert.equal(empMetrics.attendance.absentDaysCount, 3);
    assert.equal(empMetrics.attendance.excusedAbsenceDaysCount, 1);
    assert.equal(empMetrics.attendance.unexcusedAbsenceDaysCount, 1);
    assert.equal(empMetrics.attendance.leaveDaysCount, 1);
    assert.equal(empMetrics.attendance.totalRecordedAttendanceDays, 6);
    assert.equal(empMetrics.attendance.attendanceRegularityPercentage, 33.33);
  });

  it('2. returns null (never 0) when there are zero evaluation days, even if absence or leave days exist', () => {
    const attendanceOnly: EmployeeAttendanceAggregateInput[] = [
      { employeeId: 2, departmentId: 5, departmentName: 'اللحوم', workDate: '2026-12-10', attendanceStatus: 'absent' },
      { employeeId: 3, departmentId: 5, departmentName: 'اللحوم', workDate: '2026-12-10', attendanceStatus: 'on_leave' },
    ];

    const empNoEvals = aggregateSingleEmployeePerformance({
      employeeId: 2,
      evaluations: [],
      attendanceRecords: attendanceOnly,
    });
    assert.equal(empNoEvals.evaluatedDaysCount, 0);
    assert.equal(empNoEvals.averagePercentage, null);
    assert.equal(empNoEvals.averagePoints, null);
    assert.equal(empNoEvals.ratingLabel, null);
    assert.equal(empNoEvals.ratingColor, null);
    assert.equal(empNoEvals.attendance.absentDaysCount, 1);
    assert.equal(empNoEvals.attendance.attendanceRegularityPercentage, 0);

    const deptNoEvals = aggregateDepartmentPerformanceFromEmployees({
      departmentId: 5,
      departmentName: 'اللحوم',
      evaluations: [],
      attendanceRecords: attendanceOnly,
    });
    assert.equal(deptNoEvals.evaluationsCount, 0);
    assert.equal(deptNoEvals.evaluatedEmployeesCount, 0);
    assert.equal(deptNoEvals.averagePercentage, null);
    assert.equal(deptNoEvals.averagePoints, null);
    assert.equal(deptNoEvals.ratingLabel, null);
    assert.equal(deptNoEvals.attendance.totalRecordedAttendanceDays, 2);

    const emptyAttendance = summarizeEmployeeAttendance([]);
    assert.equal(emptyAttendance.attendanceRegularityPercentage, null);

    const facilityNoEvals = aggregateFacilityPerformanceFromEmployees({
      departments: [{ departmentId: 5, departmentName: 'اللحوم' }],
      evaluations: [],
      attendanceRecords: attendanceOnly,
    });
    assert.equal(facilityNoEvals.evaluationsCount, 0);
    assert.equal(facilityNoEvals.evaluatedDepartmentsCount, 0);
    assert.equal(facilityNoEvals.facilityAveragePercentage, null);
    assert.equal(facilityNoEvals.facilityAveragePoints, null);
    assert.equal(facilityNoEvals.ratingLabel, null);
  });

  it('3. attributes historical evaluations to the department recorded at evaluation time after employee transfer and deduplicates facility employee count', () => {
    // Employee 10 worked in Dept 1 on Dec 14, then transferred to Dept 2 on Dec 15.
    // Employee 11 worked in Dept 2 across Dec 14-15 (present on both, on_leave Dec 16).
    const evaluations: EmployeeEvaluationAggregateInput[] = [
      {
        employeeId: 10,
        departmentId: 1,
        departmentName: 'المضغوط',
        workDate: '2026-12-14',
        percentage: 100,
        totalPoints: 6,
      },
      {
        employeeId: 10,
        departmentId: 2,
        departmentName: 'السفري',
        workDate: '2026-12-15',
        percentage: 50,
        totalPoints: 3,
      },
      {
        employeeId: 11,
        departmentId: 2,
        departmentName: 'السفري',
        workDate: '2026-12-14',
        percentage: 83.33,
        totalPoints: 5,
      },
    ];

    const attendanceRecords: EmployeeAttendanceAggregateInput[] = [
      { employeeId: 10, departmentId: 1, departmentName: 'المضغوط', workDate: '2026-12-14', attendanceStatus: 'present' },
      { employeeId: 10, departmentId: 2, departmentName: 'السفري', workDate: '2026-12-15', attendanceStatus: 'present' },
      { employeeId: 11, departmentId: 2, departmentName: 'السفري', workDate: '2026-12-14', attendanceStatus: 'present' },
      { employeeId: 11, departmentId: 2, departmentName: 'السفري', workDate: '2026-12-16', attendanceStatus: 'on_leave' },
    ];

    const dept1 = aggregateDepartmentPerformanceFromEmployees({
      departmentId: 1,
      departmentName: 'المضغوط',
      evaluations,
      attendanceRecords,
    });
    assert.equal(dept1.evaluationsCount, 1);
    assert.equal(dept1.evaluatedEmployeesCount, 1);
    assert.equal(dept1.averagePercentage, 100);
    assert.equal(dept1.averagePoints, 6);
    assert.equal(dept1.attendance.attendanceRegularityPercentage, 100);

    const dept2 = aggregateDepartmentPerformanceFromEmployees({
      departmentId: 2,
      departmentName: 'السفري',
      evaluations,
      attendanceRecords,
    });
    assert.equal(dept2.evaluationsCount, 2);
    assert.equal(dept2.evaluatedEmployeesCount, 2);
    assert.equal(dept2.averagePercentage, 66.66);
    assert.equal(dept2.averagePoints, 4);
    assert.equal(dept2.attendance.presentDaysCount, 2);
    assert.equal(dept2.attendance.leaveDaysCount, 1);
    assert.equal(dept2.attendance.attendanceRegularityPercentage, 66.67);

    const facility = aggregateFacilityPerformanceFromEmployees({
      departments: [
        { departmentId: 1, departmentName: 'المضغوط' },
        { departmentId: 2, departmentName: 'السفري' },
        { departmentId: 3, departmentName: 'الشوربة' },
      ],
      evaluations,
      attendanceRecords,
    });

    assert.equal(facility.totalDepartmentsCount, 3);
    assert.equal(facility.evaluatedDepartmentsCount, 2);
    // Employee 10 transferred between Dept 1 and Dept 2, must count once at facility level
    assert.equal(facility.evaluatedEmployeesCount, 2);
    assert.equal(facility.evaluationsCount, 3);
    // Mean of [100, 50, 83.33] = 77.78
    assert.equal(facility.facilityAveragePercentage, 77.78);
    assert.equal(facility.facilityAveragePoints, 4.67);
    assert.equal(facility.ratingLabel, 'جيد');
    assert.equal(facility.attendance.presentDaysCount, 3);
    assert.equal(facility.attendance.leaveDaysCount, 1);
    assert.equal(facility.attendance.attendanceRegularityPercentage, 75);

    const dept3Row = facility.departmentRows.find((d) => d.departmentId === 3);
    assert.ok(dept3Row);
    assert.equal(dept3Row.averagePercentage, null);
    assert.equal(dept3Row.evaluationsCount, 0);
  });

  it('4. rejects duplicate (employeeId, workDate) evaluations and out-of-range scores', () => {
    assert.throws(() => {
      aggregateSingleEmployeePerformance({
        employeeId: 9,
        evaluations: [
          { employeeId: 9, departmentId: 1, workDate: '2026-12-16', percentage: 100 },
          { employeeId: 9, departmentId: 2, workDate: '2026-12-16', percentage: 83.33 },
        ],
      });
    }, /تكرار غير مسموح/);

    assert.throws(() => {
      aggregateSingleEmployeePerformance({
        employeeId: 9,
        evaluations: [
          { employeeId: 9, departmentId: 1, workDate: '2026-12-16', percentage: 120 },
        ],
      });
    }, /نسبة التقييم غير صالحة/);
  });

  it('5. migrates corrective_actions safely in an isolated DB, preserves report_id rows, and creates all employee aggregation indexes idempotently', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'almathaq-phase2-db-'));
    const tempDbPath = path.join(tempDir, 'legacy_isolated.db');

    try {
      // Seed an isolated legacy SQLite database lacking employee_evaluation_id on corrective_actions
      const legacyDb = new DatabaseSync(tempDbPath);
      try {
        legacyDb.exec(`
          PRAGMA foreign_keys = ON;
          CREATE TABLE users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT NOT NULL UNIQUE,
            full_name TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('admin', 'production_manager', 'supervisor', 'hr')),
            password_hash TEXT NOT NULL DEFAULT '',
            password_salt TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE supervisors (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            phone TEXT NOT NULL DEFAULT '',
            notes TEXT NOT NULL DEFAULT '',
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
          );
          CREATE TABLE departments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            code TEXT NOT NULL UNIQUE,
            target_criteria_count INTEGER NOT NULL DEFAULT 9,
            is_active INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            report_number TEXT NOT NULL UNIQUE,
            submission_token TEXT UNIQUE,
            evaluation_date TEXT NOT NULL,
            evaluation_time TEXT NOT NULL,
            shift TEXT NOT NULL CHECK (shift IN ('morning', 'evening')),
            department_id INTEGER NOT NULL,
            department_name_snapshot TEXT NOT NULL,
            supervisor_id INTEGER,
            supervisor_name_snapshot TEXT NOT NULL DEFAULT '',
            created_by_user_id INTEGER NOT NULL,
            created_by_name TEXT NOT NULL,
            updated_by_user_id INTEGER NOT NULL,
            updated_by_name TEXT NOT NULL,
            criteria_average REAL,
            discipline_score REAL,
            overall_score REAL,
            overall_percentage REAL,
            rating_label TEXT,
            rating_color TEXT,
            notes TEXT NOT NULL DEFAULT '',
            improvement_suggestions TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'draft' CHECK (
              status IN ('draft', 'submitted', 'under_review', 'approved', 'needs_corrective_action', 'rejected')
            ),
            approved_by_user_id INTEGER,
            approved_by_name TEXT,
            approved_at TEXT,
            approval_method TEXT CHECK (approval_method IN ('auto', 'manual')),
            review_reason TEXT,
            submitted_at TEXT,
            has_critical_food_safety_violation INTEGER NOT NULL DEFAULT 0,
            requires_manager_review INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          CREATE TABLE corrective_actions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            action_code TEXT NOT NULL UNIQUE,
            report_id INTEGER,
            department_id INTEGER NOT NULL,
            problem_description TEXT NOT NULL,
            root_cause TEXT NOT NULL DEFAULT '',
            required_action TEXT NOT NULL,
            responsible_person TEXT NOT NULL,
            recorded_date TEXT NOT NULL,
            target_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'new' CHECK (
              status IN ('new', 'in_progress', 'completed', 'not_resolved', 'needs_followup')
            ),
            followup_notes TEXT NOT NULL DEFAULT '',
            verification_result TEXT NOT NULL DEFAULT '',
            created_by_user_id INTEGER NOT NULL,
            created_by_name TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now')),
            FOREIGN KEY (report_id) REFERENCES reports(id) ON DELETE SET NULL,
            FOREIGN KEY (department_id) REFERENCES departments(id),
            FOREIGN KEY (created_by_user_id) REFERENCES users(id)
          );
        `);

        legacyDb.prepare(
          `INSERT INTO users (id, username, full_name, role) VALUES (1, 'admin', 'مدير النظام', 'admin'), (2, 'hr', 'الموارد البشرية', 'hr')`
        ).run();
        legacyDb.prepare(`INSERT INTO departments (id, name, code) VALUES (1, 'قسم اختباري', 'TEST')`).run();
        legacyDb.prepare(
          `INSERT INTO reports (id, report_number, evaluation_date, evaluation_time, shift, department_id, department_name_snapshot, created_by_user_id, created_by_name, updated_by_user_id, updated_by_name, status)
           VALUES (1, 'RPT-2026-0001', '2026-12-16', '09:00', 'morning', 1, 'قسم اختباري', 1, 'مدير النظام', 1, 'مدير النظام', 'approved')`
        ).run();
        legacyDb.prepare(
          `INSERT INTO corrective_actions (id, action_code, report_id, department_id, problem_description, required_action, responsible_person, recorded_date, target_date, created_by_user_id, created_by_name)
           VALUES (1, 'CA-0001', 1, 1, 'مشكلة قديمة', 'معالجة فورية', 'المشرف', '2026-12-16', '2026-12-17', 1, 'مدير النظام')`
        ).run();
      } finally {
        legacyDb.close();
      }

      // Run server/db.ts initDatabase() twice (verifying migration + idempotency) on the isolated temp DB
      const tsxBin = path.resolve(process.cwd(), 'node_modules/.bin/tsx');
      execFileSync(
        tsxBin,
        [
          '-e',
          `import { initDatabase } from './server/db.ts'; initDatabase(); initDatabase();`,
        ],
        {
          cwd: process.cwd(),
          env: {
            ...process.env,
            ALMATHAQ_DB_PATH: tempDbPath,
          },
          stdio: 'pipe',
        }
      );

      const migratedDb = new DatabaseSync(tempDbPath);
      try {
        const cols = migratedDb.prepare(`PRAGMA table_info(corrective_actions)`).all() as Array<{
          name: string;
        }>;
        const colNames = new Set(cols.map((c) => c.name));
        assert.equal(colNames.has('report_id'), true);
        assert.equal(colNames.has('employee_evaluation_id'), true);

        // Existing legacy corrective action row & report_id preserved intact
        const legacyAction = migratedDb
          .prepare(`SELECT action_code, report_id, employee_evaluation_id FROM corrective_actions WHERE id = 1`)
          .get() as { action_code: string; report_id: number | null; employee_evaluation_id: number | null };
        assert.equal(legacyAction.action_code, 'CA-0001');
        assert.equal(legacyAction.report_id, 1);
        assert.equal(legacyAction.employee_evaluation_id, null);

        // New employee + employee_evaluation + corrective action linked via employee_evaluation_id
        migratedDb
          .prepare(
            `INSERT INTO employees (id, employee_code, full_name, department_id, start_date)
             VALUES (1, 'EMP-001', 'موظف اختباري', 1, '2026-12-01')`
          )
          .run();
        migratedDb
          .prepare(
            `INSERT INTO employee_evaluations (
               id, evaluation_number, employee_id, employee_code_snapshot, employee_name_snapshot,
               department_id, department_name_snapshot, work_date, total_points, max_points,
               correct_count, incorrect_count, percentage, rating_label, rating_color,
               evaluated_by_user_id, evaluated_by_name, updated_by_user_id, updated_by_name
             ) VALUES (
               1, 'EMP-2026-0001', 1, 'EMP-001', 'موظف اختباري',
               1, 'قسم اختباري', '2026-12-17', 3, 6,
               3, 3, 50, 'يحتاج إلى تحسين', 'amber',
               1, 'مدير النظام', 1, 'مدير النظام'
             )`
          )
          .run();
        migratedDb
          .prepare(
            `INSERT INTO corrective_actions (
               action_code, report_id, employee_evaluation_id, department_id,
               problem_description, required_action, responsible_person,
               recorded_date, target_date, created_by_user_id, created_by_name
             ) VALUES (
               'CA-0002', NULL, 1, 1,
               'ملاحظة أداء موظف', 'تدريب وتصحيح', 'مشرف القسم',
               '2026-12-17', '2026-12-18', 1, 'مدير النظام'
             )`
          )
          .run();

        const empLinkedAction = migratedDb
          .prepare(`SELECT action_code, report_id, employee_evaluation_id FROM corrective_actions WHERE action_code = 'CA-0002'`)
          .get() as { action_code: string; report_id: number | null; employee_evaluation_id: number | null };
        assert.equal(empLinkedAction.report_id, null);
        assert.equal(empLinkedAction.employee_evaluation_id, 1);

        // Verify all Phase 2 indexes exist
        const indexes = migratedDb
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
          .all() as Array<{ name: string }>;
        const indexNames = new Set(indexes.map((i) => i.name));
        for (const expectedIdx of [
          'idx_actions_emp_eval',
          'idx_emp_attendance_dept_date',
          'idx_emp_attendance_emp_date',
          'idx_emp_eval_dept_date',
          'idx_emp_eval_sup_date',
          'idx_emp_eval_scores_eval',
        ]) {
          assert.equal(indexNames.has(expectedIdx), true, `Missing index ${expectedIdx}`);
        }

        const integrity = migratedDb.prepare(`PRAGMA integrity_check`).get() as {
          integrity_check: string;
        };
        assert.equal(integrity.integrity_check, 'ok');

        const fkViolations = migratedDb.prepare(`PRAGMA foreign_key_check`).all();
        assert.equal(fkViolations.length, 0);
      } finally {
        migratedDb.close();
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
