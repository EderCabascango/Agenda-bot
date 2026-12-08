/**
 * matrix-core.js
 * Vinculación automática de la matriz de hábitos con lo que se hace en la app:
 * - Sesiones de enfoque terminadas (estudio, Capital Laboral, lectura) marcan la fila vinculada
 *   a su materia/habilidad/libro (o la que coincida por nombre).
 * - Entrenos: solo cuentan los completos (todas las series de la rutina; un entreno libre cuenta al guardarse).
 * Lógica pura, probada en Node. Compatible con Node.js (CommonJS) y navegadores web (UMD / Global).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.MatrixCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {

  const MIN_SESSION_SECONDS = 60;

  function normalize(s) {
    return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  }

  function findRowByLabel(rows, label) {
    const n = normalize(label);
    return n ? (rows || []).find(r => normalize(r.label) === n) || null : null;
  }

  /**
   * Fila de la matriz para una materia/habilidad/libro: la elegida a mano (matrix_row) si existe;
   * si no, la primera fila cuyo nombre o palabra clave aparezca en el nombre de la materia.
   */
  function rowForSubject(subject, rows) {
    if (!subject) return null;
    if (subject.matrix_row) {
      const chosen = findRowByLabel(rows, subject.matrix_row);
      if (chosen) return chosen;
    }
    const name = normalize(subject.name);
    if (!name) return null;
    return (rows || []).find(r =>
      normalize(r.label) === name || (r.keys || []).some(k => normalize(k).length >= 3 && name.includes(normalize(k)))
    ) || null;
  }

  /** Fila de ejercicio: la que tenga "ejercicio" como etiqueta o palabra clave. */
  function exerciseRow(rows) {
    return (rows || []).find(r => normalize(r.label) === 'ejercicio' || (r.keys || []).some(k => normalize(k) === 'ejercicio')) || null;
  }

  /**
   * Un entreno está completo si cubre todas las series objetivo de su rutina.
   * Sin rutina (entreno libre) o con la rutina borrada, cuenta al guardarse.
   */
  function isWorkoutComplete(workout, routine) {
    if (!workout) return false;
    if (!routine || !Array.isArray(routine.exercises) || !routine.exercises.length) return true;
    const done = {};
    (workout.exercises || []).forEach(ex => {
      const key = normalize(ex.name);
      done[key] = (done[key] || 0) + (Array.isArray(ex.sets) ? ex.sets.length : 0);
    });
    return routine.exercises.every(ex => {
      const target = ex.measure === 'cardio' ? 1 : Math.max(1, Number(ex.target_sets) || 1);
      return (done[normalize(ex.name)] || 0) >= target;
    });
  }

  /**
   * Minutos por día y fila que aportan las sesiones de enfoque y los entrenos.
   * `toDateStr(Date)` convierte a la fecha local "YYYY-MM-DD".
   * Devuelve { "YYYY-MM-DD": { "Etiqueta de fila": minutos } }.
   */
  function linkedMinutes({ rows = [], subjects = [], sessions = [], workouts = [], routines = [] } = {}, toDateStr) {
    const out = {};
    const add = (date, label, minutes) => {
      if (!date || !label) return;
      if (!out[date]) out[date] = {};
      out[date][label] = (out[date][label] || 0) + minutes;
    };

    const subjectById = {};
    subjects.forEach(s => { if (s && !s.deleted_at) subjectById[s.id] = s; });
    sessions.forEach(f => {
      if (!f || f.deleted_at || f.status !== 'completed' || !f.subject_id || !f.started_at) return;
      const secs = Number(f.effective_seconds) || 0;
      if (secs < MIN_SESSION_SECONDS) return;
      const row = rowForSubject(subjectById[f.subject_id], rows);
      if (row) add(toDateStr(new Date(f.started_at)), row.label, Math.round(secs / 60));
    });

    const exRow = exerciseRow(rows);
    if (exRow) {
      const routineById = {};
      routines.forEach(r => { if (r && !r.deleted_at) routineById[r.id] = r; });
      workouts.forEach(w => {
        if (!w || w.deleted_at || !w.date) return;
        if (!isWorkoutComplete(w, w.routine_id ? routineById[w.routine_id] : null)) return;
        add(w.date, exRow.label, Number(w.duration_minutes) || 30);
      });
    }
    return out;
  }

  /** Actividades de un día que pertenecen a una fila (sin distinguir tildes ni mayúsculas). */
  function rowActivities(activities, dateStr, keys) {
    const wanted = (keys || []).map(normalize).filter(Boolean);
    return (activities || []).filter(a =>
      a && !a.deleted_at && a.date === dateStr && wanted.some(k => normalize(a.title).includes(k)));
  }

  /**
   * Estado de una celda. Con varios bloques el mismo día: realizada si se hicieron todos y parcial
   * si solo algunos. Lo hecho en la app (sesión o entreno) completa un día de un bloque o sin
   * bloques; con varios bloques cuenta como parcial. No realizada solo si vencieron todos.
   */
  function cellState(matching, isMissed, extraMinutes = 0) {
    const done = matching.filter(a => a.completed).length;
    if (matching.length && done === matching.length) return 'done';
    if (extraMinutes > 0 && matching.length <= 1) return 'done';
    if (done > 0 || extraMinutes > 0) return 'partial';
    if (!matching.length) return 'empty';
    return matching.every(isMissed) ? 'missed' : 'pending';
  }

  /** Cumplimiento de una celda (0 a 1), o null si ese día no había nada. */
  function cellScore(state, matching) {
    if (state === 'empty') return null;
    if (state === 'done') return 1;
    if (state !== 'partial') return 0;
    const done = matching.filter(a => a.completed).length;
    return done ? done / matching.length : 0.5;
  }

  /** Cumplimiento del día a partir de las celdas con actividad; null si no hubo ninguna. */
  function dayCompliance(scores) {
    const real = scores.filter(s => s !== null);
    return real.length ? real.reduce((a, b) => a + b, 0) / real.length : null;
  }

  /** Nivel de color de la vista anual: 0 (0 %), 1 (1-49 %), 2 (50-99 %), 3 (100 %). */
  function complianceLevel(ratio) {
    if (ratio >= 1) return 3;
    if (ratio >= 0.5) return 2;
    return ratio > 0 ? 1 : 0;
  }

  /** Días del periodo que contiene `anchor`: semana (lunes a domingo), mes o año calendario. */
  function periodDates(view, anchor) {
    const y = anchor.getFullYear(), m = anchor.getMonth(), d = anchor.getDate();
    let start, end;
    if (view === 'week') {
      start = new Date(y, m, d - (anchor.getDay() + 6) % 7);
      end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6);
    } else if (view === 'year') {
      start = new Date(y, 0, 1);
      end = new Date(y, 11, 31);
    } else {
      start = new Date(y, m, 1);
      end = new Date(y, m + 1, 0);
    }
    const dates = [];
    for (let x = start; x <= end; x = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1)) dates.push(x);
    return dates;
  }

  function shiftAnchor(view, anchor, dir) {
    const y = anchor.getFullYear(), m = anchor.getMonth(), d = anchor.getDate();
    if (view === 'week') return new Date(y, m, d + 7 * dir);
    if (view === 'year') return new Date(y + dir, 0, 1);
    return new Date(y, m + dir, 1);
  }

  /**
   * Índice del primer día que se dibuja: el primero con registro (o hoy, si aún no hay ninguno).
   * Un periodo futuro se muestra entero; uno pasado sin registros devuelve -1.
   */
  function firstVisibleIndex(dateStrs, hasRecord, today) {
    const first = dateStrs.findIndex(d => d <= today && hasRecord(d));
    if (first >= 0) return first;
    const now = dateStrs.indexOf(today);
    if (now >= 0) return now;
    return dateStrs[0] > today ? 0 : -1;
  }

  return { normalize, findRowByLabel, rowForSubject, exerciseRow, isWorkoutComplete, linkedMinutes, rowActivities, cellState, cellScore, dayCompliance, complianceLevel, periodDates, shiftAnchor, firstVisibleIndex };
});
