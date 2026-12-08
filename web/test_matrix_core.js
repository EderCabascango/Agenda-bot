/**
 * test_matrix_core.js
 * Tests unitarios con node:test para web/matrix-core.js (vinculación automática de la matriz).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./matrix-core.js');

const ROWS = [
  { label: 'Inglés', keys: ['inglés', 'ingles'] },
  { label: 'Ejercicio', keys: ['calistenia', 'ejercicio', 'gym'] },
  { label: 'AI-300', keys: ['ai-300', 'ai300'] },
  { label: 'Leer', keys: ['leer'] },
  { label: 'Fuyu', keys: ['fuyu'] },
  { label: 'Proyectos', keys: ['proyecto', 'proyectos', 'estudio'] },
];
const localDate = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

test('MatrixCore - Vinculación de la matriz', async (t) => {

  await t.test('1. Fila de una materia: la elegida a mano manda; si no, coincide por nombre', () => {
    assert.equal(M.rowForSubject({ name: 'Python', matrix_row: 'Fuyu' }, ROWS).label, 'Fuyu');
    assert.equal(M.rowForSubject({ name: 'Inglés B2' }, ROWS).label, 'Inglés');
    assert.equal(M.rowForSubject({ name: 'Certificación AI-300' }, ROWS).label, 'AI-300');
    assert.equal(M.rowForSubject({ name: 'ingles' }, ROWS).label, 'Inglés', 'ignora tildes');
    assert.equal(M.rowForSubject({ name: 'Apache Spark' }, ROWS), null);
    assert.equal(M.rowForSubject({ name: 'Spark', matrix_row: 'Fila borrada' }, ROWS), null, 'fila inexistente y sin coincidencia');
  });

  await t.test('2. Entreno completo: todas las series objetivo de la rutina', () => {
    const routine = { exercises: [{ name: 'Flexiones', target_sets: 3 }, { name: 'Trote', measure: 'cardio', target_sets: 1 }] };
    const full = { exercises: [{ name: 'Flexiones', sets: [{}, {}, {}] }, { name: 'trote', sets: [{}] }] };
    const partial = { exercises: [{ name: 'Flexiones', sets: [{}, {}] }, { name: 'Trote', sets: [{}] }] };
    assert.equal(M.isWorkoutComplete(full, routine), true);
    assert.equal(M.isWorkoutComplete(partial, routine), false);
    assert.equal(M.isWorkoutComplete({ exercises: [] }, null), true, 'entreno libre cuenta');
  });

  await t.test('3. Minutos vinculados: sesiones terminadas y entrenos completos', () => {
    const subjects = [
      { id: 's1', name: 'Inglés' },
      { id: 's2', name: 'Python', kind: 'skill', matrix_row: 'Fuyu' },
      { id: 's3', name: 'Hábitos atómicos', kind: 'book', matrix_row: 'Leer' },
      { id: 's4', name: 'Spark' },
    ];
    const at = '2026-10-21T15:00:00';
    const day = localDate(new Date(at));
    const sessions = [
      { subject_id: 's1', status: 'completed', started_at: at, effective_seconds: 1500 },
      { subject_id: 's1', status: 'completed', started_at: at, effective_seconds: 1500 },
      { subject_id: 's2', status: 'completed', started_at: at, effective_seconds: 3600 },
      { subject_id: 's3', status: 'completed', started_at: at, effective_seconds: 900 },
      { subject_id: 's3', status: 'abandoned', started_at: at, effective_seconds: 900 },
      { subject_id: 's1', status: 'completed', started_at: at, effective_seconds: 30 },
      { subject_id: 's4', status: 'completed', started_at: at, effective_seconds: 3000 },
      { subject_id: 's1', status: 'completed', started_at: at, effective_seconds: 3000, deleted_at: 'x' },
    ];
    const routines = [{ id: 'r1', exercises: [{ name: 'Dominadas', target_sets: 2 }] }];
    const workouts = [
      { date: '2026-10-20', routine_id: 'r1', duration_minutes: 40, exercises: [{ name: 'Dominadas', sets: [{}, {}] }] },
      { date: '2026-10-19', routine_id: 'r1', duration_minutes: 40, exercises: [{ name: 'Dominadas', sets: [{}] }] },
      { date: '2026-10-18', duration_minutes: 25, exercises: [] },
    ];
    const out = M.linkedMinutes({ rows: ROWS, subjects, sessions, workouts, routines }, localDate);
    assert.deepEqual(out[day], { 'Inglés': 50, 'Fuyu': 60, 'Leer': 15 });
    assert.deepEqual(out['2026-10-20'], { 'Ejercicio': 40 });
    assert.equal(out['2026-10-19'], undefined, 'rutina a medias no marca');
    assert.deepEqual(out['2026-10-18'], { 'Ejercicio': 25 });
  });
});

test('cellState: no realizada solo si vencieron todos los bloques', () => {
  const core = require('./matrix-core.js');
  const acts = [
    { title: 'Inglés', date: '2026-12-08', past: true },
    { title: 'Ingles', date: '2026-12-08', past: false },
    { title: 'Ingles', date: '2026-12-08', deleted_at: 'x' },
  ];
  const matching = core.rowActivities(acts, '2026-12-08', ['inglés']);
  assert.strictEqual(matching.length, 2);
  assert.strictEqual(core.cellState(matching, a => a.past), 'pending');
  assert.strictEqual(core.cellState(matching, () => true), 'missed');
  assert.strictEqual(core.cellState([{ completed: true }], () => true), 'done');
  assert.strictEqual(core.cellState([], () => true), 'empty');
});

test('cellState con varios bloques: parcial hasta completarlos todos', () => {
  const two = [{ completed: true }, { completed: false }];
  assert.strictEqual(M.cellState(two, () => true), 'partial');
  assert.strictEqual(M.cellState([{ completed: true }, { completed: true }], () => true), 'done');
  assert.strictEqual(M.cellState([{}, {}], () => false, 30), 'partial', 'sesión suelta con dos bloques');
  assert.strictEqual(M.cellState([{}], () => true, 30), 'done', 'sesión con un solo bloque');
  assert.strictEqual(M.cellState([], () => true, 30), 'done');
});

test('Cumplimiento del día', () => {
  assert.strictEqual(M.cellScore('partial', [{ completed: true }, {}]), 0.5);
  assert.strictEqual(M.dayCompliance([1, 0, null]), 0.5);
  assert.strictEqual(M.dayCompliance([null]), null);
  assert.deepEqual([0, 0.2, 0.5, 1].map(M.complianceLevel), [0, 1, 2, 3]);
});

test('Periodos: semana de lunes a domingo, mes y año calendario', () => {
  const anchor = new Date(2026, 11, 8);
  const week = M.periodDates('week', anchor).map(localDate);
  assert.deepEqual([week.length, week[0], week[6]], [7, '2026-12-07', '2026-12-13']);
  assert.strictEqual(M.periodDates('month', anchor).length, 31);
  assert.strictEqual(M.periodDates('year', anchor).length, 365);
  assert.strictEqual(localDate(M.shiftAnchor('month', new Date(2027, 0, 31), 1)), '2027-02-01');
  assert.strictEqual(localDate(M.shiftAnchor('week', anchor, -1)), '2026-12-01');
});

test('Primer día visible', () => {
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  const on = d => x => x === d;
  assert.strictEqual(M.firstVisibleIndex(days, on('2026-12-02'), '2026-12-03'), 1);
  assert.strictEqual(M.firstVisibleIndex(days, on('2026-12-04'), '2026-12-03'), 2, 'un registro futuro no oculta hoy');
  assert.strictEqual(M.firstVisibleIndex(days, () => false, '2026-11-30'), 0, 'periodo futuro entero');
  assert.strictEqual(M.firstVisibleIndex(days, () => false, '2027-01-01'), -1, 'pasado sin registros');
});
