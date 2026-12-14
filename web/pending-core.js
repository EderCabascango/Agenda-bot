/**
 * pending-core.js
 * Lógica pura de los Pendientes (tareas sin hora fija): estados, prioridades, vencidas,
 * filtros, agrupación por estado o por fecha, vista del día y validación. Sin DOM ni almacenamiento.
 * Compatible con Node.js (CommonJS) y navegadores web (UMD / Global).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PendingCore = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {

  const STATUSES = ['pending', 'in_progress', 'done'];
  const STATUS_LABEL = { pending: 'Pendiente', in_progress: 'En curso', done: 'Hecho' };
  const PRIORITIES = ['high', 'medium', 'low'];
  const PRIORITY_LABEL = { high: 'Alta', medium: 'Media', low: 'Baja' };
  const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };
  const MAX_TITLE = 200;
  const MAX_DETAIL = 5000;
  const MAX_CATEGORY = 60;

  function fold(text) {
    return String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
  }

  function alive(list) {
    return (Array.isArray(list) ? list : []).filter(p => p && !p.deleted_at);
  }

  /** Vencido: fecha objetivo anterior a hoy y sin completar. `today` en AAAA-MM-DD. */
  function isOverdue(p, today) {
    return !!p && !!p.target_date && p.status !== 'done' && p.target_date < today;
  }

  /** Categorías existentes, sin repetir (sin distinguir mayúsculas), ordenadas. */
  function categories(list) {
    const seen = new Map();
    alive(list).forEach(p => {
      const c = String(p.category || '').trim();
      if (c && !seen.has(fold(c))) seen.set(fold(c), c);
    });
    return [...seen.values()].sort((a, b) => a.localeCompare(b, 'es'));
  }

  /** Filtra por estado ('' = todos), categoría ('' = todas) y texto. */
  function filterPending(list, { status = '', category = '', query = '' } = {}) {
    const q = fold(query);
    const cat = fold(category);
    return alive(list).filter(p =>
      (!status || p.status === status) &&
      (!cat || fold(p.category) === cat) &&
      (!q || fold(p.title).includes(q) || fold(p.detail).includes(q))
    );
  }

  /** Orden: fecha objetivo (sin fecha al final), prioridad alta primero y luego título. */
  function sortPending(list) {
    return alive(list).slice().sort((a, b) => {
      const da = a.target_date || '9999-99-99';
      const db = b.target_date || '9999-99-99';
      if (da !== db) return da < db ? -1 : 1;
      const pa = PRIORITY_RANK[a.priority] ?? 1;
      const pb = PRIORITY_RANK[b.priority] ?? 1;
      if (pa !== pb) return pa - pb;
      return String(a.title || '').localeCompare(String(b.title || ''), 'es');
    });
  }

  /** Grupos por estado en el orden Pendiente, En curso, Hecho (cada grupo puede estar vacío). */
  function groupByStatus(list) {
    const sorted = sortPending(list);
    return STATUSES.map(s => ({ key: s, label: STATUS_LABEL[s], items: sorted.filter(p => p.status === s) }));
  }

  /** Grupos por fecha objetivo: Vencidas, Hoy, Próximos, Sin fecha y, al final, Hechos. */
  function groupByDate(list, today) {
    const sorted = sortPending(list);
    const open = sorted.filter(p => p.status !== 'done');
    const groups = [
      { key: 'overdue', label: 'Vencidas', items: open.filter(p => isOverdue(p, today)) },
      { key: 'today', label: 'Hoy', items: open.filter(p => p.target_date === today) },
      { key: 'upcoming', label: 'Próximos', items: open.filter(p => p.target_date && p.target_date > today) },
      { key: 'nodate', label: 'Sin fecha', items: open.filter(p => !p.target_date) },
      { key: 'done', label: 'Hechos', items: sorted.filter(p => p.status === 'done') }
    ];
    return groups;
  }

  /** Pendientes con fecha objetivo en `date` (vista del día), los abiertos primero. */
  function forDate(list, date) {
    return sortPending(list).filter(p => p.target_date === date)
      .sort((a, b) => (a.status === 'done') - (b.status === 'done'));
  }

  /** Cambia Hecho <-> Pendiente; al completar fija completed_at (nowIso), al reabrir lo borra. */
  function toggleDone(p, nowIso) {
    if (p.status === 'done') return { ...p, status: 'pending', completed_at: '' };
    return { ...p, status: 'done', completed_at: nowIso };
  }

  /** Devuelve un mensaje de error para el formulario, o '' si los datos son válidos. */
  function validate(data) {
    if (!String(data.title || '').trim()) return 'El pendiente necesita un título.';
    if (String(data.title).trim().length > MAX_TITLE) return `El título admite como máximo ${MAX_TITLE} caracteres.`;
    if (String(data.detail || '').length > MAX_DETAIL) return `El detalle admite como máximo ${MAX_DETAIL} caracteres.`;
    if (String(data.category || '').trim().length > MAX_CATEGORY) return `La categoría admite como máximo ${MAX_CATEGORY} caracteres.`;
    if (data.target_date && !/^\d{4}-\d{2}-\d{2}$/.test(data.target_date)) return 'La fecha objetivo no es válida.';
    if (data.status && !STATUSES.includes(data.status)) return 'Estado no válido.';
    if (data.priority && !PRIORITIES.includes(data.priority)) return 'Prioridad no válida.';
    return '';
  }

  /** Resumen para la cabecera: cuántos abiertos, vencidos y hechos hay. */
  function summary(list, today) {
    const all = alive(list);
    return {
      open: all.filter(p => p.status !== 'done').length,
      overdue: all.filter(p => isOverdue(p, today)).length,
      done: all.filter(p => p.status === 'done').length
    };
  }

  return {
    STATUSES, STATUS_LABEL, PRIORITIES, PRIORITY_LABEL,
    fold, alive, isOverdue, categories, filterPending, sortPending,
    groupByStatus, groupByDate, forDate, toggleDone, validate, summary
  };
});
