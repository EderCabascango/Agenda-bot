/**
 * SyncCore: Funciones puras para la gestión de la cola de sincronización,
 * resolución de conflictos (rebase/adopt), aplicación de tombstones,
 * pull incremental, validación e importación segura de datos.
 */

const MAX_IMPORT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Adaptador de almacenamiento que gestiona excepciones de cuota (QuotaExceededError)
 * de forma limpia y transparente, preparando la base para futuras extensiones (IndexedDB).
 */
const StorageAdapter = {
  getItem(key, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    if (!storage) return null;
    try {
      return storage.getItem(key);
    } catch (e) {
      console.warn(`[StorageAdapter] Error leyendo clave '${key}':`, e);
      return null;
    }
  },
  setItem(key, value, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    if (!storage) return false;
    try {
      storage.setItem(key, value);
      return true;
    } catch (e) {
      if (e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014 || e.number === -2147024882)) {
        const err = new Error(`Almacenamiento local lleno (QuotaExceededError). Por favor exporta tu diario o limpia datos antiguos.`);
        err.name = 'QuotaExceededError';
        throw err;
      }
      throw e;
    }
  },
  removeItem(key, storage = (typeof localStorage !== 'undefined' ? localStorage : null)) {
    if (!storage) return;
    try {
      storage.removeItem(key);
    } catch (e) {
      console.warn(`[StorageAdapter] Error eliminando clave '${key}':`, e);
    }
  }
};

/**
 * Agrega o actualiza un cambio en la cola de sincronización de manera idempotente.
 * Si ya existe una modificación pendiente para el mismo ID, combina los campos conservando el base_version original.
 */
function enqueueChange(queue, change) {
  if (!change || !change.id) return [...(queue || [])];
  const q = [...(queue || [])];
  const idx = q.findIndex(item => item.id === change.id);

  if (idx !== -1) {
    const existing = q[idx];
    q[idx] = {
      ...existing,
      ...change,
      // Conservar el base_version inicial con el que se originó el cambio
      base_version: existing.base_version !== undefined ? existing.base_version : change.base_version
    };
  } else {
    q.push({ ...change });
  }
  return q;
}

/**
 * Remueve de la cola los cambios que fueron exitosamente confirmados por el servidor.
 * Si hubo fallo de red, la cola debe conservarse intacta.
 */
function dequeueCommitted(queue, committedChanges, conflicts = []) {
  if (!Array.isArray(queue) || !Array.isArray(committedChanges)) return queue || [];
  const conflictIds = new Set((conflicts || []).map(c => c.id));
  const committedIds = new Set(committedChanges.map(c => c.id));

  return queue.filter(item => !committedIds.has(item.id) || conflictIds.has(item.id));
}

/**
 * Limpia totalmente los IDs confirmados de la cola una vez procesados o movidos al almacén de conflictos.
 */
/**
 * Cola que queda tras una sincronización: quita solo los cambios que se enviaron y que siguen
 * idénticos. Lo encolado (o reeditado) mientras la petición estaba en curso se conserva.
 */
function remainingAfterSync(currentQueue, sentQueue) {
  if (!Array.isArray(currentQueue)) return [];
  const sent = new Map((Array.isArray(sentQueue) ? sentQueue : []).map(item => [item && item.id, JSON.stringify(item)]));
  return currentQueue.filter(item => !(item && sent.has(item.id) && sent.get(item.id) === JSON.stringify(item)));
}

function purgeCommittedAndConflicted(queue, committedChanges) {
  if (!Array.isArray(queue) || !Array.isArray(committedChanges)) return queue || [];
  const committedIds = new Set(committedChanges.map(c => c.id));
  return queue.filter(item => !committedIds.has(item.id));
}

/**
 * Registra conflictos en el almacén `conflictsStore` sin perder la edición local del usuario.
 */
function handleSyncConflicts(conflictsStore, queue, serverConflicts = []) {
  const store = { ...(conflictsStore || {}) };
  if (!Array.isArray(serverConflicts) || serverConflicts.length === 0) {
    return { conflictsStore: store, queue: queue || [] };
  }

  serverConflicts.forEach(conf => {
    if (!conf || !conf.id) return;
    const localChange = (queue || []).find(q => q.id === conf.id);
    store[conf.id] = {
      id: conf.id,
      localChange: localChange || null,
      serverVersion: conf.server_version,
      serverUpdatedAt: conf.server_updated_at,
      serverItem: conf.server_item || null,
      reason: conf.reason || 'conflict',
      detectedAt: new Date().toISOString()
    };
  });

  return { conflictsStore: store, queue: queue || [] };
}

/**
 * Re-aplica la edición local sobre la versión más reciente del servidor (Rebase).
 * Asigna la nueva base_version y re-encola el cambio.
 */
function rebaseConflictChange(conflictsStore, queue, activityId, newBaseVersion) {
  const store = { ...(conflictsStore || {}) };
  let q = [...(queue || [])];

  const conflict = store[activityId];
  if (conflict && conflict.localChange) {
    const rebasedChange = {
      ...conflict.localChange,
      base_version: newBaseVersion
    };
    q = enqueueChange(q, rebasedChange);
  }
  delete store[activityId];

  return { conflictsStore: store, queue: q };
}

/**
 * Descarta la edición local en conflicto y adopta la versión del servidor.
 * Para learning_notes: NO destruye el texto del usuario; lo preserva como una nota nueva
 * con conflict_of apuntando al ID de la nota original en conflicto.
 */
function discardConflictChange(conflictsStore, itemId, options = {}) {
  const store = { ...(conflictsStore || {}) };
  const conflict = store[itemId];
  let preservedNote = null;

  if (conflict && conflict.localChange) {
    const isLearningNote = conflict.localChange.collection === 'learning_notes' ||
      conflict.localChange.learned_text !== undefined;
    if (isLearningNote) {
      const genId = options.generateUUIDFn || (() => `${Date.now()}_conflict_${Math.random().toString(36).substring(2, 7)}`);
      preservedNote = {
        ...conflict.localChange,
        id: genId(),
        conflict_of: itemId,
        base_version: 1,
        version: 1,
        deleted_at: null,
        updated_at: new Date().toISOString()
      };
    }
  }

  delete store[itemId];
  return { conflictsStore: store, preservedNote };
}

/**
 * Mezcla cambios remotos recibidos del servidor con las actividades locales.
 * - Si resyncRequired es true: reemplaza la lista con las actividades activas del servidor,
 *   pero conserva y aplica cambios locales pendientes en `options.pendingQueue`.
 * - Si hay tombstones (deleted_at): remueve la actividad local.
 * - Si hay modificaciones: compara versiones y gana la versión remota >= local.
 */
function mergeRemoteChanges(localActivities, remoteChanges, options = {}) {
  const current = Array.isArray(localActivities) ? [...localActivities] : [];
  if (!Array.isArray(remoteChanges)) return { activities: current, modified: false };

  if (options.resyncRequired) {
    const serverActive = remoteChanges.filter(a => a && !a.deleted_at);
    let merged = [...serverActive];

    // Conservar cambios pendientes locales que aún no subieron
    if (Array.isArray(options.pendingQueue) && options.pendingQueue.length > 0) {
      options.pendingQueue.forEach(pending => {
        if (!pending || !pending.id) return;
        const idx = merged.findIndex(a => a.id === pending.id);
        if (pending.deleted_at) {
          if (idx !== -1) merged.splice(idx, 1);
        } else {
          if (idx !== -1) {
            merged[idx] = { ...merged[idx], ...pending };
          } else {
            merged.push({ ...pending });
          }
        }
      });
    }

    return { activities: merged, modified: true };
  }

  let modified = false;
  const result = [...current];

  remoteChanges.forEach(remote => {
    if (!remote || !remote.id) return;
    const idx = result.findIndex(a => a.id === remote.id);

    if (remote.deleted_at) {
      if (idx !== -1) {
        result.splice(idx, 1);
        modified = true;
      }
    } else {
      if (idx !== -1) {
        const localVer = result[idx].version || 1;
        const remoteVer = remote.version || 1;
        if (remoteVer >= localVer) {
          result[idx] = { ...result[idx], ...remote };
          modified = true;
        }
      } else {
        result.push({ ...remote });
        modified = true;
      }
    }
  });

  return { activities: result, modified };
}

/**
 * Escapes HTML entities securely for both text content and HTML attributes.
 */
function escHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Filtra únicamente las actividades activas (excluye tombstones).
 */
function filterActiveActivities(activities) {
  if (!Array.isArray(activities)) return [];
  return activities.filter(a => a && !a.deleted_at);
}

/**
 * Obtiene las actividades activas para una fecha dada (Dashboard y Línea de Tiempo).
 */
function getActiveDashboardActivities(activities, dateStr) {
  const active = filterActiveActivities(activities);
  if (!dateStr) return active;
  return active.filter(a => a.date === dateStr);
}

/**
 * Obtiene las actividades activas para una fecha en el Calendario.
 */
function getCalendarDayActivities(activities, dateStr) {
  return getActiveDashboardActivities(activities, dateStr);
}

/**
 * Busca actividades activas por texto en título, descripción o tags, excluyendo tombstones.
 */
function searchActivities(activities, query) {
  const active = filterActiveActivities(activities);
  const q = (query || '').toLowerCase().trim();
  if (!q) return [];
  return active.filter(a => {
    const titleMatch = (a.title || '').toLowerCase().includes(q);
    const descMatch = (a.description || '').toLowerCase().includes(q);
    const tagMatch = Array.isArray(a.tags) && a.tags.some(t => String(t).toLowerCase().includes(q));
    return titleMatch || descMatch || tagMatch;
  });
}

/**
 * Calcula estadísticas de desglose por prioridad excluyendo tombstones.
 */
function getPriorityStats(activities) {
  const active = filterActiveActivities(activities);
  const counts = { high: 0, medium: 0, low: 0 };
  active.forEach(a => {
    if (counts[a.priority] !== undefined) counts[a.priority]++;
  });
  return {
    ...counts,
    total: active.length
  };
}

/**
 * Obtiene las actividades candidatas para programación de alarmas web (activas, de hoy y no completadas).
 */
function getAlarmEligibleActivities(activities, todayStr) {
  const active = filterActiveActivities(activities);
  return active.filter(a => a.date === todayStr && !a.completed);
}

/**
 * Valida minuciosamente el payload de importación JSON.
 */
function validateImportPayload(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_IMPORT_SIZE_BYTES) {
      return { valid: false, error: 'El archivo excede el tamaño máximo permitido (5 MB).' };
    }
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { valid: false, error: 'El archivo no contiene un JSON válido.' };
    }
  }

  if (!Array.isArray(parsed)) {
    return { valid: false, error: 'La estructura debe ser un array de actividades JSON.' };
  }

  const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
  const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
  const sanitized = [];

  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object') {
      return { valid: false, error: `El elemento en la posición ${i} no es un objeto válido.` };
    }
    if (!item.title || typeof item.title !== 'string' || item.title.trim() === '') {
      return { valid: false, error: `El elemento en la posición ${i} requiere un título no vacío.` };
    }
    if (!item.date || typeof item.date !== 'string' || !dateRegex.test(item.date)) {
      return { valid: false, error: `El elemento '${item.title}' tiene una fecha inválida (formato requerido: YYYY-MM-DD).` };
    }

    const startTime = (typeof item.startTime === 'string' && timeRegex.test(item.startTime)) ? item.startTime : '';
    const endTime = (typeof item.endTime === 'string' && timeRegex.test(item.endTime)) ? item.endTime : '';
    const priority = ['high', 'medium', 'low'].includes(item.priority) ? item.priority : 'medium';
    const tags = Array.isArray(item.tags) ? item.tags.filter(t => typeof t === 'string').map(t => t.trim()).filter(Boolean) : [];
    const completed = Boolean(item.completed);
    const description = typeof item.description === 'string' ? item.description : '';

    sanitized.push({
      id: item.id && typeof item.id === 'string' ? item.id : undefined,
      title: item.title.trim(),
      date: item.date,
      startTime,
      endTime,
      priority,
      tags,
      completed,
      description,
      version: typeof item.version === 'number' ? item.version : 1,
      deleted_at: item.deleted_at || null
    });
  }

  return { valid: true, sanitized };
}

/**
 * Prepara actividades importadas de un backup para sincronización segura.
 * Reporta estadísticas de importación y evita resucitar elementos eliminados o degradar versiones.
 */
function prepareImportChanges(importedList, currentList, generateUUIDFn, options = {}) {
  if (!Array.isArray(importedList)) {
    return { mergedActivities: currentList || [], changesToEnqueue: [], stats: { imported: 0, skipped: 0, conflicted: 0 } };
  }
  const currentMap = new Map((currentList || []).map(a => [a.id, a]));
  const merged = [...(currentList || [])];
  const changes = [];
  let importedCount = 0;
  let skippedCount = 0;
  let conflictedCount = 0;

  importedList.forEach(item => {
    if (!item) return;
    const actId = item.id || (typeof generateUUIDFn === 'function' ? generateUUIDFn() : `${Date.now()}_${Math.random()}`);
    const existing = currentMap.get(actId);

    // Si ya existe como eliminado y no se especificó resucitar
    if (existing && existing.deleted_at && !options.resurrect) {
      skippedCount++;
      return;
    }

    // Si el registro existente tiene una versión superior a la que se intenta importar
    if (existing && (existing.version || 1) > (item.version || 1)) {
      conflictedCount++;
      // No degradar versión
      return;
    }

    const normalized = {
      ...item,
      id: actId,
      completed: Boolean(item.completed),
      tags: Array.isArray(item.tags) ? item.tags : [],
      version: existing ? (existing.version || 1) : 1,
      base_version: existing ? (existing.version || 1) : undefined,
    };

    if (existing) {
      const idx = merged.findIndex(a => a.id === actId);
      merged[idx] = normalized;
    } else {
      merged.push(normalized);
    }
    changes.push(normalized);
    importedCount++;
  });

  return {
    mergedActivities: merged,
    changesToEnqueue: changes,
    stats: {
      imported: importedCount,
      skipped: skippedCount,
      conflicted: conflictedCount
    }
  };
}

/**
 * Registra ítems rechazados por el servidor (ej. validación) en un almacén visible,
 * retirándolos de la cola de reintento activo sin perder los datos originales.
 */
function handleRejectedItems(rejectedStore, queue, serverRejected = []) {
  const store = { ...(rejectedStore || {}) };
  let remainingQueue = [...(queue || [])];

  if (!Array.isArray(serverRejected) || serverRejected.length === 0) {
    return { rejectedStore: store, queue: remainingQueue };
  }

  const rejectedIds = new Set();
  serverRejected.forEach(rej => {
    if (!rej || !rej.id) return;
    rejectedIds.add(rej.id);
    const localItem = remainingQueue.find(q => q.id === rej.id);
    store[rej.id] = {
      id: rej.id,
      collection: rej.collection || 'activities',
      reason: rej.reason || 'Rechazado por validación del servidor',
      localItem: localItem || null,
      rejectedAt: new Date().toISOString()
    };
  });

  remainingQueue = remainingQueue.filter(item => !rejectedIds.has(item.id));
  return { rejectedStore: store, queue: remainingQueue };
}

/**
 * Migra una cola de cambios de la versión anterior a la estructura estandarizada,
 * garantizando compatibilidad retroactiva sin perder ni duplicar modificaciones pendientes.
 */
function migrateLegacyQueue(legacyQueue, defaultCollection = 'activities') {
  if (!Array.isArray(legacyQueue)) return [];
  const map = new Map();

  legacyQueue.forEach(item => {
    if (!item || !item.id) return;
    const existing = map.get(item.id);
    if (existing) {
      map.set(item.id, {
        ...existing,
        ...item,
        collection: item.collection || existing.collection || defaultCollection,
        base_version: existing.base_version !== undefined ? existing.base_version : item.base_version
      });
    } else {
      map.set(item.id, {
        ...item,
        collection: item.collection || defaultCollection
      });
    }
  });

  return Array.from(map.values());
}

/**
 * Genera un backup JSON completo estructurado con las 5 colecciones bajo schema_version: 2.
 */
// Colecciones sincronizadas, en el orden en que se exportan e importan.
const SYNC_COLLECTIONS = ['activities', 'subjects', 'topics', 'focus_sessions', 'learning_notes', 'workout_routines', 'workouts', 'notes', 'pending_tasks'];

function pickCollections(source = {}) {
  const out = {};
  SYNC_COLLECTIONS.forEach(col => { out[col] = Array.isArray(source[col]) ? source[col] : []; });
  return out;
}

function exportAllCollections(data = {}) {
  return {
    schema_version: 2,
    exported_at: new Date().toISOString(),
    collections: pickCollections(data)
  };
}

/**
 * Valida minuciosamente un payload de importación multi-colección,
 * manteniendo compatibilidad transparente con backups legacy (array plano de actividades).
 */
function validateMultiCollectionImportPayload(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_IMPORT_SIZE_BYTES) {
      return { valid: false, error: 'El archivo excede el tamaño máximo permitido (5 MB).' };
    }
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return { valid: false, error: 'El archivo no contiene un JSON válido.' };
    }
  }

  // Compatibilidad hacia atrás: si es un array plano de actividades legacy
  if (Array.isArray(parsed)) {
    const actRes = validateImportPayload(parsed);
    if (!actRes.valid) return actRes;
    return {
      valid: true,
      schema_version: 1,
      sanitized: { ...pickCollections({}), activities: actRes.sanitized }
    };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, error: 'El payload de importación debe ser un objeto JSON o array.' };
  }

  const collections = parsed.collections || {};
  const actList = Array.isArray(collections.activities) ? collections.activities : (Array.isArray(parsed.activities) ? parsed.activities : []);
  const actRes = validateImportPayload(actList);
  if (!actRes.valid) return actRes;

  const sanitized = { ...pickCollections(collections), activities: actRes.sanitized };

  return { valid: true, schema_version: parsed.schema_version || 2, sanitized };
}

/**
 * Prepara cambios de importación para las 5 colecciones sin degradar versiones ni resucitar tombstones.
 */
function prepareMultiCollectionImportChanges(importedCollections = {}, currentCollections = {}, generateUUIDFn, options = {}) {
  const allMerged = {};
  const allChanges = [];
  const allStats = { imported: 0, skipped: 0, conflicted: 0 };

  SYNC_COLLECTIONS.forEach(col => {
    const impList = importedCollections[col] || [];
    const curList = currentCollections[col] || [];
    const res = prepareImportChanges(impList, curList, generateUUIDFn, options);
    allMerged[col] = res.mergedActivities;
    res.changesToEnqueue.forEach(c => allChanges.push({ ...c, collection: col }));
    allStats.imported += res.stats.imported;
    allStats.skipped += res.stats.skipped;
    allStats.conflicted += res.stats.conflicted;
  });

  return { mergedCollections: allMerged, changesToEnqueue: allChanges, stats: allStats };
}

/**
 * Helpers tolerantes a huérfanos: no se rompen ante referencias no existentes.
 */
function getSubjectForSession(subjects, subjectId) {
  if (!Array.isArray(subjects) || !subjectId) return null;
  return subjects.find(s => s && s.id === subjectId && !s.deleted_at) || null;
}

function getTopicsForSession(topics, topicIds) {
  if (!Array.isArray(topics) || !Array.isArray(topicIds)) return [];
  const set = new Set(topicIds);
  return topics.filter(t => t && set.has(t.id) && !t.deleted_at);
}

const mergeCollectionChanges = mergeRemoteChanges;

/**
 * Dos actividades son la misma si coinciden título, fecha, hora de inicio y hora de fin.
 * El servidor aplica la misma regla (db.activity_key).
 */
function activityKey(a) {
  return JSON.stringify([
    String(a.title || '').trim().toLowerCase(), a.date || '', a.startTime || '', a.endTime || ''
  ]);
}

function findDuplicateActivity(list, activity) {
  const key = activityKey(activity);
  return (list || []).find(a => a && !a.deleted_at && a.id !== activity.id && activityKey(a) === key) || null;
}

function timeToMinutes(time) {
  const [h, m] = String(time || '').split(':').map(Number);
  return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

/** Fin en minutos desde las 00:00 del día de la actividad; 23:00–00:00 termina en 1440. */
function activityEndMinutes(a) {
  const start = timeToMinutes(a.startTime);
  const end = timeToMinutes(a.endTime);
  if (end === null) return start;
  return start !== null && end <= start ? end + 1440 : end;
}

/**
 * Solo para la vista: une en un grupo los bloques seguidos del mismo título (el siguiente empieza
 * cuando termina el anterior, sin otra actividad en medio). Los datos no se modifican.
 */
function groupConsecutiveActivities(list) {
  const sorted = [...(list || [])].sort((a, b) =>
    (a.startTime || '').localeCompare(b.startTime || '') || (a.title || '').localeCompare(b.title || ''));
  const groups = [];
  sorted.forEach(a => {
    const title = String(a.title || '').trim().toLowerCase();
    const start = timeToMinutes(a.startTime);
    const end = a.endTime ? activityEndMinutes(a) : null;
    const prev = groups[groups.length - 1];
    if (prev && prev.key === title && start !== null && end !== null && prev.end !== null && start <= prev.end) {
      prev.items.push(a);
      if (end > prev.end) {
        prev.end = end;
        prev.endTime = a.endTime;
      }
      return;
    }
    groups.push({
      key: title, title: a.title, items: [a], end,
      start, startTime: a.startTime || '', endTime: a.endTime || ''
    });
  });
  return groups.map(g => ({
    ...g,
    minutes: g.start !== null && g.end !== null ? g.end - g.start : 0,
    completed: g.items.every(a => a.completed),
    doneCount: g.items.filter(a => a.completed).length
  }));
}

// Exportación compatible con Node.js y Navegadores
if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    StorageAdapter,
    escHTML,
    enqueueChange,
    dequeueCommitted,
    purgeCommittedAndConflicted,
    handleSyncConflicts,
    rebaseConflictChange,
    discardConflictChange,
    handleRejectedItems,
    migrateLegacyQueue,
    mergeRemoteChanges,
    mergeCollectionChanges,
    filterActiveActivities,
    getActiveDashboardActivities,
    getCalendarDayActivities,
    searchActivities,
    getPriorityStats,
    getAlarmEligibleActivities,
    validateImportPayload,
    prepareImportChanges,
    exportAllCollections,
    remainingAfterSync,
    SYNC_COLLECTIONS,
    validateMultiCollectionImportPayload,
    prepareMultiCollectionImportChanges,
    getSubjectForSession,
    getTopicsForSession,
    activityKey,
    findDuplicateActivity,
    activityEndMinutes,
    groupConsecutiveActivities
  };
}
if (typeof window !== 'undefined') {
  window.SyncCore = {
    StorageAdapter,
    escHTML,
    enqueueChange,
    dequeueCommitted,
    purgeCommittedAndConflicted,
    handleSyncConflicts,
    rebaseConflictChange,
    discardConflictChange,
    handleRejectedItems,
    migrateLegacyQueue,
    mergeRemoteChanges,
    mergeCollectionChanges,
    filterActiveActivities,
    getActiveDashboardActivities,
    getCalendarDayActivities,
    searchActivities,
    getPriorityStats,
    getAlarmEligibleActivities,
    validateImportPayload,
    prepareImportChanges,
    exportAllCollections,
    remainingAfterSync,
    SYNC_COLLECTIONS,
    validateMultiCollectionImportPayload,
    prepareMultiCollectionImportChanges,
    getSubjectForSession,
    getTopicsForSession,
    activityKey,
    findDuplicateActivity,
    activityEndMinutes,
    groupConsecutiveActivities
  };
}

