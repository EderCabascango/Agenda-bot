/* ============================================================
   Mi Diario – Complete Application Logic
   Activity CRUD, Calendar, Statistics, Search, LocalStorage
   Excel Routine Import & Groq/n8n AI Agent Integration
   ============================================================ */

(function () {
  'use strict';

  // ── Utility Helpers ──
  const $ = (sel, ctx = document) => ctx.querySelector(sel);
  const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];
  const generateUUID = () => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return crypto.randomUUID();
    }
    return '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c =>
      (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> (+c / 4))).toString(16)
    );
  };
  const uid = () => generateUUID();

  const MONTHS_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  const DAYS_ES = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
  const DAYS_SHORT = ['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];

  function formatDate(d) {
    const date = new Date(d);
    return `${DAYS_ES[date.getDay()]}, ${date.getDate()} de ${MONTHS_ES[date.getMonth()]} ${date.getFullYear()}`;
  }
  function toDateStr(d) {
    const dt = new Date(d);
    return `${dt.getFullYear()}-${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
  }
  function todayStr() { return toDateStr(new Date()); }
  function getGreeting() {
    const h = new Date().getHours();
    if (h < 12) return 'Buenos días';
    if (h < 18) return 'Buenas tardes';
    return 'Buenas noches';
  }

  // ── Data Layer (StorageAdapter, Sync Queue & Conflicts) ──
  const STORAGE_KEY = 'diary_activities';
  const SETTINGS_KEY = 'diary_settings';
  const SYNC_QUEUE_KEY = 'diary_sync_queue';
  const LAST_SYNC_KEY = 'diary_last_sync';
  const CONFLICTS_KEY = 'diary_conflicts';
  const REJECTED_KEY = 'diary_rejected_items';

  const SUBJECTS_KEY = 'diary_subjects';
  const TOPICS_KEY = 'diary_topics';
  const FOCUS_SESSIONS_KEY = 'diary_focus_sessions';
  const LEARNING_NOTES_KEY = 'diary_learning_notes';
  const WORKOUT_ROUTINES_KEY = 'diary_workout_routines';
  const WORKOUTS_KEY = 'diary_workouts';
  const WORKOUT_DRAFT_KEY = 'diary_workout_draft';
  const NOTES_KEY = 'diary_notes';
  const ACTIVE_FOCUS_SESSION_KEY = 'diary_focus_active';
  const TAB_ID = 'tab_' + Math.random().toString(36).substring(2, 9);

  function safeStorageGet(key, defaultVal = null) {
    try {
      const adapter = (typeof SyncCore !== 'undefined' && SyncCore.StorageAdapter) ? SyncCore.StorageAdapter : {
        getItem: (k) => localStorage.getItem(k)
      };
      const raw = adapter.getItem(key);
      if (raw === null || raw === undefined) return defaultVal;
      return JSON.parse(raw);
    } catch {
      return defaultVal;
    }
  }

  function safeStorageSet(key, value) {
    try {
      const adapter = (typeof SyncCore !== 'undefined' && SyncCore.StorageAdapter) ? SyncCore.StorageAdapter : {
        setItem: (k, v) => localStorage.setItem(k, v)
      };
      const str = typeof value === 'string' ? value : JSON.stringify(value);
      adapter.setItem(key, str);
      return true;
    } catch (e) {
      if (e && e.name === 'QuotaExceededError') {
        showToast('Almacenamiento local lleno (QuotaExceededError). Por favor exporta tu diario o limpia datos.', 'warning', 'var(--accent-coral, #e74c3c)');
      }
      return false;
    }
  }

  function loadActivities() {
    return safeStorageGet(STORAGE_KEY, []);
  }
  function saveActivities(list) {
    activities = list;
    safeStorageSet(STORAGE_KEY, list);
  }
  function loadSubjects() {
    return safeStorageGet(SUBJECTS_KEY, []);
  }
  function saveSubjects(list) {
    subjects = list;
    safeStorageSet(SUBJECTS_KEY, list);
  }
  function migrateLegacyTopicStatuses(list) {
    if (!Array.isArray(list)) return [];
    let changed = false;
    const migrated = list.map(t => {
      if (!t || typeof t !== 'object') return t;
      let newStatus = t.status;
      if (t.status === 'not_started') newStatus = 'pending';
      else if (t.status === 'completed' || t.status === 'review_needed') newStatus = 'mastered';
      else if (!['pending', 'in_progress', 'mastered'].includes(t.status)) newStatus = 'pending';

      if (newStatus !== t.status) {
        changed = true;
        return { ...t, status: newStatus };
      }
      return t;
    });
    if (changed) {
      safeStorageSet(TOPICS_KEY, migrated);
    }
    return migrated;
  }

  function loadTopics() {
    const raw = safeStorageGet(TOPICS_KEY, []);
    return migrateLegacyTopicStatuses(raw);
  }
  function saveTopics(list) {
    topics = list;
    safeStorageSet(TOPICS_KEY, list);
  }
  function loadFocusSessions() {
    return safeStorageGet(FOCUS_SESSIONS_KEY, []);
  }
  function saveFocusSessions(list) {
    focusSessions = list;
    safeStorageSet(FOCUS_SESSIONS_KEY, list);
  }
  function loadLearningNotes() {
    return safeStorageGet(LEARNING_NOTES_KEY, []);
  }
  function saveLearningNotes(list) {
    learningNotes = list;
    safeStorageSet(LEARNING_NOTES_KEY, list);
  }
  function loadWorkoutRoutines() {
    return safeStorageGet(WORKOUT_ROUTINES_KEY, []);
  }
  function saveWorkoutRoutines(list) {
    safeStorageSet(WORKOUT_ROUTINES_KEY, list);
  }
  function loadWorkouts() {
    return safeStorageGet(WORKOUTS_KEY, []);
  }
  function saveWorkouts(list) {
    safeStorageSet(WORKOUTS_KEY, list);
  }
  function loadNotes() {
    return safeStorageGet(NOTES_KEY, []);
  }
  function saveNotes(list) {
    safeStorageSet(NOTES_KEY, list);
  }

  function loadSettings() {
    return safeStorageGet(SETTINGS_KEY, {});
  }
  function saveSettings(s) {
    safeStorageSet(SETTINGS_KEY, s);
  }

  // ── Sesión (login con correo y contraseña + JWT del backend) ──
  // Se guarda en el dispositivo para que la app siga funcionando offline mientras no caduque.
  const SESSION_KEY = 'diary_session';
  function loadSession() {
    return safeStorageGet(SESSION_KEY, null);
  }
  function saveSession(session) {
    safeStorageSet(SESSION_KEY, session);
  }
  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) { /* almacenamiento no disponible */ }
  }
  function hasValidSession() {
    const s = loadSession();
    if (!s || !s.token || !s.expires_at) return false;
    return new Date(s.expires_at).getTime() > Date.now();
  }
  function getProfile() {
    const s = loadSession();
    return (s && s.profile) || {};
  }
  function setProfile(profile) {
    const s = loadSession();
    if (!s) return;
    s.profile = profile || {};
    saveSession(s);
  }
  // Tono fijo de la paleta Taskly para cada materia (ámbar, tinta o gris), estable según su id.
  const SUBJECT_TONES = ['amber', 'ink', 'gray'];
  function subjectTone(sub) {
    const key = String((sub && (sub.id || sub.subject_id || sub.name)) || '');
    let hash = 0;
    for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    return SUBJECT_TONES[hash % SUBJECT_TONES.length];
  }

  function profileInitials(p) {
    const first = (p.first_name || '').trim();
    const last = (p.last_name || '').trim();
    const initials = (first.charAt(0) + last.charAt(0)).toUpperCase();
    return initials || (p.email || '?').charAt(0).toUpperCase();
  }

  function getSyncQueue() {
    return safeStorageGet(SYNC_QUEUE_KEY, []);
  }
  function saveSyncQueue(q) {
    safeStorageSet(SYNC_QUEUE_KEY, q);
  }
  function getLastSync() {
    try {
      const adapter = (typeof SyncCore !== 'undefined' && SyncCore.StorageAdapter) ? SyncCore.StorageAdapter : {
        getItem: (k) => localStorage.getItem(k)
      };
      return adapter.getItem(LAST_SYNC_KEY) || null;
    } catch {
      return null;
    }
  }
  function setLastSync(ts) {
    if (!ts) return;
    try {
      const adapter = (typeof SyncCore !== 'undefined' && SyncCore.StorageAdapter) ? SyncCore.StorageAdapter : {
        setItem: (k, v) => localStorage.setItem(k, v)
      };
      adapter.setItem(LAST_SYNC_KEY, ts);
    } catch (e) {
      if (e && e.name === 'QuotaExceededError') {
        showToast('Almacenamiento local lleno (QuotaExceededError).', 'warning', 'var(--accent-coral, #e74c3c)');
      }
    }
  }
  function getConflictsStore() {
    return safeStorageGet(CONFLICTS_KEY, {});
  }
  function saveConflictsStore(store) {
    safeStorageSet(CONFLICTS_KEY, store);
    updateConflictsBadge();
  }
  function getRejectedStore() {
    return safeStorageGet(REJECTED_KEY, {});
  }
  function saveRejectedStore(store) {
    safeStorageSet(REJECTED_KEY, store);
  }

  function enqueueChange(change) {
    const q = getSyncQueue();
    const updatedQ = (typeof SyncCore !== 'undefined' && SyncCore.enqueueChange)
      ? SyncCore.enqueueChange(q, change)
      : (() => {
          const idx = q.findIndex(item => item.id === change.id);
          if (idx !== -1) {
            q[idx] = { ...q[idx], ...change };
          } else {
            q.push(change);
          }
          return q;
        })();
    saveSyncQueue(updatedQ);
    scheduleSoonSync();
  }

  // Sube los cambios poco después de hacerlos (agrupa ráfagas) para que PC y teléfono vayan a la par.
  let soonSyncTimer = null;
  function scheduleSoonSync() {
    if (typeof syncWithBackend !== 'function') return;
    clearTimeout(soonSyncTimer);
    soonSyncTimer = setTimeout(() => {
      if (hasBackend() && loadSession() && navigator.onLine !== false) syncWithBackend();
    }, 1500);
  }

  let activities = loadActivities();
  let subjects = loadSubjects();
  let topics = loadTopics();
  let focusSessions = loadFocusSessions();
  let learningNotes = loadLearningNotes();
  let settings = loadSettings();
  let currentFilter = 'all';
  let calMonth = new Date().getMonth();
  let calYear = new Date().getFullYear();
  let calSelectedDate = todayStr();
  let activitiesSelectedDate = todayStr();

  let editingId = null;
  let deletingId = null;

  // ── Confirmación de acciones críticas ──
  // Devuelve una promesa que resuelve true solo si el usuario confirma. Con requireText,
  // el botón se activa cuando escribe exactamente esa palabra (para lo irreversible).
  function confirmAction({ title = 'Confirmar', message = '', confirmLabel = 'Confirmar', requireText = '' } = {}) {
    const overlay = $('#confirm-action-overlay');
    if (!overlay) return Promise.resolve(false);
    const okBtn = $('#confirm-action-ok');
    const typedWrap = $('#confirm-action-typed-wrap');
    const typedInput = $('#confirm-action-typed');

    $('#confirm-action-title').textContent = title;
    $('#confirm-action-message').textContent = message;
    okBtn.textContent = confirmLabel;
    typedWrap.hidden = !requireText;
    typedInput.value = '';
    $('#confirm-action-typed-label').textContent = requireText ? `Escribe ${requireText} para confirmar` : '';
    okBtn.disabled = !!requireText;

    return new Promise(resolve => {
      const onTyped = () => { okBtn.disabled = typedInput.value.trim() !== requireText; };
      const finish = (result) => {
        overlay.classList.remove('open');
        okBtn.removeEventListener('click', onOk);
        ['#confirm-action-cancel', '#confirm-action-close'].forEach(id => $(id).removeEventListener('click', onCancel));
        overlay.removeEventListener('click', onBackdrop);
        typedInput.removeEventListener('input', onTyped);
        document.removeEventListener('keydown', onKey);
        resolve(result);
      };
      const onOk = () => { if (!okBtn.disabled) finish(true); };
      const onCancel = () => finish(false);
      const onBackdrop = (e) => { if (e.target === overlay) finish(false); };
      const onKey = (e) => { if (e.key === 'Escape') finish(false); };

      okBtn.addEventListener('click', onOk);
      ['#confirm-action-cancel', '#confirm-action-close'].forEach(id => $(id).addEventListener('click', onCancel));
      overlay.addEventListener('click', onBackdrop);
      typedInput.addEventListener('input', onTyped);
      document.addEventListener('keydown', onKey);
      overlay.classList.add('open');
      (requireText ? typedInput : $('#confirm-action-cancel')).focus();
    });
  }

  // ── Toast ──
  function showToast(msg, icon = 'check_circle', color = 'var(--accent-teal)') {
    const toast = $('#toast');
    if (!toast) return;
    $('#toast-msg').textContent = msg;
    const ic = $('#toast-icon');
    ic.textContent = icon;
    ic.style.color = color;
    toast.classList.add('show');
    setTimeout(() => toast.classList.remove('show'), 2800);
  }

  // ── Navigation ──
  // Estudio, Capital Laboral y Lectura comparten pantalla: cambia el tipo de "materia" que se muestra.
  const STUDY_KIND_BY_VIEW = { study: 'study', skills: 'skill', reading: 'book' };
  const STUDY_KIND_META = {
    study: {
      title: 'Estudio y Rendimiento', desc: 'Gestiona tus materias, hábitos de enfoque y métricas de estudio',
      icon: 'school', countLabel: 'materias activas', hoursLabel: 'horas estudiadas', add: 'Nueva Materia',
      edit: 'Editar Materia', archived: 'Mostrar materias archivadas', timeLabel: 'Tiempo estudiado',
      topics: 'Temas', placeholder: 'Ej: Inglés Avanzado', defaultIcon: 'school', defaultRow: '',
      empty: 'No tienes materias', emptyHint: 'Crea tu primera materia o usa las sugerencias preconfiguradas para empezar a organizar tu estudio.',
    },
    skill: {
      title: 'Capital Laboral', desc: 'Habilidades que estás explotando o mejorando, con su tiempo de práctica',
      icon: 'work', countLabel: 'habilidades', hoursLabel: 'horas de práctica', add: 'Nueva habilidad',
      edit: 'Editar habilidad', archived: 'Mostrar habilidades archivadas', timeLabel: 'Tiempo practicado',
      topics: 'Sub-habilidades', placeholder: 'Ej: Python, Ventas, Fuyu', defaultIcon: 'work', defaultRow: 'Proyectos',
      empty: 'Aún no tienes habilidades', emptyHint: 'Crea una habilidad (por ejemplo "Python" o "Fuyu"), elige qué fila de la matriz marca y practícala con el temporizador.',
    },
    book: {
      title: 'Lectura', desc: 'Tus libros y el tiempo que les dedicas; cada sesión marca "Leer" en la matriz',
      icon: 'menu_book', countLabel: 'libros', hoursLabel: 'horas de lectura', add: 'Nuevo libro',
      edit: 'Editar libro', archived: 'Mostrar libros terminados/archivados', timeLabel: 'Tiempo leído',
      topics: 'Capítulos', placeholder: 'Ej: Hábitos atómicos', defaultIcon: 'menu_book', defaultRow: 'Leer',
      empty: 'Aún no tienes libros', emptyHint: 'Añade el libro que estás leyendo (en Kindle o en papel) y registra tu lectura con el temporizador.',
    },
  };
  let studyKind = 'study';
  const subjectKind = s => (s && STUDY_KIND_META[s.kind]) ? s.kind : 'study';
  const kindMeta = () => STUDY_KIND_META[studyKind];

  function applyStudyKindChrome() {
    const m = kindMeta();
    const set = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
    set('#study-title', m.title);
    set('#study-desc', m.desc);
    set('#study-chip-icon', m.icon);
    set('#study-chip-count-label', m.countLabel);
    set('#study-chip-hours-label', m.hoursLabel);
    set('#btn-add-subject-label', m.add);
    set('#study-archived-label', m.archived);
    // Las estadísticas y notas son de estudio: en las otras secciones solo se ve la lista.
    const tabs = $('#study-subtabs');
    if (tabs) tabs.style.display = studyKind === 'study' ? 'flex' : 'none';
    const seed = $('#btn-seed-subjects');
    if (seed) seed.style.display = studyKind === 'study' ? '' : 'none';
  }

  function switchView(name) {
    if (STUDY_KIND_BY_VIEW[name]) {
      studyKind = STUDY_KIND_BY_VIEW[name];
    }
    const sectionName = STUDY_KIND_BY_VIEW[name] ? 'study' : name;
    $$('.view').forEach(v => v.classList.remove('active'));
    const target = $(`#view-${sectionName}`);
    if (target) target.classList.add('active');
    $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.view === name));
    $$('.bnav-item').forEach(n => n.classList.toggle('active', n.dataset.view === name));
    if (name === 'dashboard') renderDashboard();
    if (name === 'activities') renderActivityList();
    if (name === 'calendar') renderCalendar();
    if (name === 'schedule') renderScheduleSheetView();
    if (name === 'stats') renderStats();
    if (STUDY_KIND_BY_VIEW[name]) {
      applyStudyKindChrome();
      switchStudySubtab(studyKind === 'study' ? activeStudySubtab : 'subjects');
    }
    if (name === 'workout') renderWorkoutView();
    if (name === 'notes') renderNotesView();
    if (name === 'meditate') renderMeditation();
  }

  function refreshActiveView() {
    const activeNav = $('.nav-item.active');
    if (!activeNav) return;
    const viewName = activeNav.dataset.view;
    if (viewName === 'dashboard') {
      renderDashboard();
    } else if (viewName === 'activities') {
      renderActivityList();
    } else if (STUDY_KIND_BY_VIEW[viewName]) {
      renderStudyView();
    }
  }

  // ── Dashboard Rendering ──
  // ── Theme Management ──
  function initTheme() {
    const saved = localStorage.getItem('diary_theme') || 'light';
    setTheme(saved);
  }
  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    document.body.classList.toggle('dark-mode', t === 'dark');
    localStorage.setItem('diary_theme', t);
    const icon = $('#theme-toggle-icon');
    if (icon) icon.textContent = t === 'dark' ? 'light_mode' : 'dark_mode';
  }
  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'light';
    setTheme(current === 'dark' ? 'light' : 'dark');
  }

  // ── Dashboard Rendering (Taskly Editorial) ──
  function renderDashboard() {
    renderPendingWidget();
    const today = todayStr();
    const todayActs = (typeof SyncCore !== 'undefined' && SyncCore.getActiveDashboardActivities)
      ? SyncCore.getActiveDashboardActivities(activities, today)
      : activities.filter(a => a && !a.deleted_at && a.date === today);

    const completed = todayActs.filter(a => a.completed).length;
    const pending   = todayActs.filter(a => !a.completed).length;
    const high      = todayActs.filter(a => a.priority === 'high' && !a.completed).length;

    let totalMinutes = 0;
    todayActs.forEach(a => {
      if (a.startTime && a.endTime) {
        const [sh, sm] = a.startTime.split(':').map(Number);
        const [eh, em] = a.endTime.split(':').map(Number);
        totalMinutes += (eh * 60 + em) - (sh * 60 + sm);
      }
    });
    const hours = totalMinutes > 0 ? (totalMinutes / 60).toFixed(1) + 'h' : '0h';

    const el = id => document.getElementById(id);
    if (el('stat-completed')) el('stat-completed').textContent = completed;
    if (el('stat-pending'))   el('stat-pending').textContent   = pending;
    if (el('stat-high'))      el('stat-high').textContent      = high;
    if (el('stat-hours'))     el('stat-hours').textContent     = hours;

    // Los bloques seguidos del mismo título se muestran como una sola tarjeta (los datos no cambian).
    const todayGroups = SyncCore.groupConsecutiveActivities(todayActs);
    const pendingGroups = todayGroups.filter(g => !g.completed).length;
    // Un mismo título repartido en varias tarjetas muestra además su tiempo total del día.
    const titleTotals = {};
    todayGroups.forEach(g => {
      const t = titleTotals[g.key] || (titleTotals[g.key] = { cards: 0, minutes: 0 });
      t.cards++;
      t.minutes += g.minutes;
    });
    const groupTimeInfo = g => {
      const parts = [];
      if (g.items.length > 1) parts.push(formatMinutes(g.minutes));
      const total = titleTotals[g.key];
      if (total.cards > 1 && total.minutes > 0) parts.push(`${formatMinutes(total.minutes)} hoy`);
      if (g.doneCount > 0 && !g.completed) parts.push(`${g.doneCount}/${g.items.length} bloques`);
      return parts.join(' · ');
    };

    // ── Greeting Header (perfil + resumen del día; las materias viven en Estudio) ──
    renderProfileUI();
    const subtextEl = $('#greeting-subtext');
    if (subtextEl) {
      subtextEl.textContent = todayActs.length === 0
        ? 'No tienes actividades programadas para hoy'
        : pendingGroups === 0
          ? `Completaste las ${todayGroups.length} actividades de hoy`
          : `Tienes ${pendingGroups} de ${todayGroups.length} actividades pendientes hoy`;
    }

    // ── Agenda de Hoy Side Panel ──
    const dateSubtitle = $('#db-agenda-date');
    if (dateSubtitle) dateSubtitle.textContent = formatDate(new Date());
    renderAgendaNotesLink();

    // Mini 7-day strip
    const weekStrip = $('#mini-week-strip');
    if (weekStrip) {
      const now = new Date();
      const currentDayIdx = now.getDay() === 0 ? 6 : now.getDay() - 1; // 0=Mon..6=Sun
      const monday = new Date(now);
      monday.setDate(now.getDate() - currentDayIdx);

      const daysShort = ['LUN', 'MAR', 'MIÉ', 'JUE', 'VIE', 'SÁB', 'DOM'];
      let stripHTML = '';

      for (let i = 0; i < 7; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        const isActive = d.toDateString() === now.toDateString();
        stripHTML += `
          <div class="mini-week-day ${isActive ? 'active' : ''}">
            <span class="day-label">${daysShort[i]}</span>
            <span class="day-num">${d.getDate()}</span>
          </div>
        `;
      }
      weekStrip.innerHTML = stripHTML;
    }

    // Today's schedule timeline items
    const timeline = $('#db-agenda-timeline');
    if (timeline) {
      if (todayActs.length === 0) {
        timeline.innerHTML = `
          <p style="font-size:0.85rem; color:var(--text-muted); text-align:center; padding:16px 0;">No hay actividades programadas para hoy.</p>
        `;
      } else {
        const now = new Date();
        const nowMinutes = now.getHours() * 60 + now.getMinutes();

        // Categorize activities: overdue vs active/upcoming/completed
        const overdueActs = [];
        const mainStreamActs = [];

        todayGroups.forEach(g => {
          const isOverdue = !g.completed && g.end !== null && nowMinutes > g.end;
          (isOverdue ? overdueActs : mainStreamActs).push(g);
        });

        // Helper renderer for a single agenda item
        const renderItemHTML = (g, isOverdue = false) => {
          // Los botones de enfoque y entreno actúan sobre el primer bloque sin hacer.
          const a = g.items.find(x => !x.completed) || g.items[0];
          const timeSlot = g.startTime ? (g.endTime ? `${g.startTime} - ${g.endTime}` : g.startTime) : 'Horario no definido';
          const tag = (a.tags && a.tags[0]) ? a.tags[0] : 'General';
          const isDone = g.completed;
          const extra = groupTimeInfo(g);

          // Check if focus is allowed for this activity
          const settings = loadSettings();
          const isFocusAllowed = (typeof a.allow_focus === 'boolean')
            ? a.allow_focus
            : ((typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault) ? FocusCore.shouldAllowFocusDefault(a, settings) : false);

          let inProgress = false;
          if (g.start !== null && g.endTime && !isDone && !isOverdue) {
            if (nowMinutes >= g.start && nowMinutes <= g.end) inProgress = true;
          }

          let statusLabel = 'Programado';
          let statusClass = '';

          if (isDone) {
            statusLabel = 'Completado';
            statusClass = 'agenda-item--completed';
          } else if (inProgress) {
            statusLabel = 'En curso';
            statusClass = 'agenda-item--active';
          } else if (isOverdue) {
            statusLabel = 'Vencida';
            statusClass = 'agenda-item--overdue';
          }

          return `
            <div class="agenda-time-block">
              <p class="agenda-time-slot">${escHTML(timeSlot)}</p>
              <div class="agenda-item ${statusClass}">
                <button class="agenda-check-btn" data-agenda-toggle="${g.items.map(x => x.id).join(',')}" title="Marcar/Desmarcar">
                  <span class="material-icons-round">${isDone ? 'check_circle' : 'radio_button_unchecked'}</span>
                </button>
                <div style="flex:1; min-width:0; margin:0 8px;">
                  <p class="agenda-item-title ${isDone ? 'done-text' : ''}">${escHTML(a.title)}</p>
                  <p class="agenda-item-sub">${escHTML(tag)} • <span class="status-text">${statusLabel}</span>${extra ? ` • ${extra}` : ''}</p>
                </div>
                ${!isDone && isFocusAllowed ? `
                  <button class="btn-agenda-focus" data-agenda-focus="${a.id}" title="Iniciar Enfoque de Estudio">
                    <span class="material-icons-round">play_arrow</span>
                  </button>
                ` : ''}
                ${!isDone && typeof WorkoutCore !== 'undefined' && WorkoutCore.isExerciseActivity(a) ? `
                  <button class="btn-agenda-focus btn-agenda-workout" data-agenda-workout="${a.id}" title="Registrar entreno">
                    <span class="material-icons-round">fitness_center</span>
                  </button>
                ` : ''}
              </div>
            </div>
          `;
        };

        let html = '';

        // Render Collapsible Overdue Banner if overdue tasks exist
        if (overdueActs.length > 0) {
          html += `
            <div class="overdue-banner" id="btn-toggle-overdue">
              <div style="display:flex; align-items:center; gap:6px; flex:1; min-width:0;">
                <span class="material-icons-round overdue-banner-icon" style="font-size:18px;">history_toggle_off</span>
                <span style="font-size:0.78rem; font-weight:700; color:var(--text-primary);">
                  ${overdueActs.length} pasadas sin registrar
                </span>
              </div>
              <button class="btn-text" id="btn-reschedule-overdue" style="font-size:0.75rem; font-weight:700; color:var(--accent-amber); padding:4px 8px; border-radius:var(--radius-pill); background:var(--accent-amber-soft);">
                Mover a mañana
              </button>
              <span class="material-icons-round overdue-chevron" id="overdue-chevron" style="font-size:18px; color:var(--text-muted); cursor:pointer; margin-left:4px;">expand_more</span>
            </div>
            <div class="overdue-list-container" id="overdue-list-container" style="display:none; margin-bottom:16px;">
              ${overdueActs.map(g => renderItemHTML(g, true)).join('')}
            </div>
          `;
        }

        // Render Main Stream (Current, Upcoming, Completed)
        const sortedMain = mainStreamActs;
        if (sortedMain.length === 0 && overdueActs.length > 0) {
          html += `<p style="font-size:0.82rem; color:var(--text-muted); text-align:center; padding:12px 0;">No quedan tareas pendientes para el resto del día.</p>`;
        } else {
          html += sortedMain.map(g => renderItemHTML(g, false)).join('');
        }

        timeline.innerHTML = html;

        // Overdue toggle listener
        const overdueToggleBtn = $('#btn-toggle-overdue');
        const overdueList = $('#overdue-list-container');
        const overdueChevron = $('#overdue-chevron');
        if (overdueToggleBtn && overdueList) {
          overdueToggleBtn.addEventListener('click', (e) => {
            if (e.target.id === 'btn-reschedule-overdue') return;
            const isHidden = overdueList.style.display === 'none';
            overdueList.style.display = isHidden ? 'block' : 'none';
            if (overdueChevron) overdueChevron.textContent = isHidden ? 'expand_less' : 'expand_more';
          });
        }

        // 1-Click "Mover a mañana" handler
        const rescheduleBtn = $('#btn-reschedule-overdue');
        if (rescheduleBtn) {
          rescheduleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            const tomorrowStr = toDateStr(tomorrow);

            let moved = 0;
            let alreadyThere = 0;
            overdueActs.flatMap(g => g.items).filter(a => !a.completed).forEach(a => {
              // Si mañana ya tiene ese bloque (p. ej. del horario semanal), moverlo lo duplicaría.
              if (SyncCore.findDuplicateActivity(activities, { ...a, date: tomorrowStr })) {
                alreadyThere++;
                return;
              }
              a.date = tomorrowStr;
              a.updated_at = new Date().toISOString();
              a.base_version = a.version || 1;
              a.version = (a.version || 1) + 1;
              enqueueChange(a);
              moved++;
            });
            saveActivities(activities);
            renderDashboard();
            const note = alreadyThere ? ` · ${alreadyThere} ya estaban mañana` : '';
            showToast(`${moved} tareas movidas a mañana${note}`, 'schedule', 'var(--accent-amber)');
          });
        }

        // Attach interactive check & focus listeners
        timeline.querySelectorAll('[data-agenda-toggle]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleActivityGroup(btn.dataset.agendaToggle.split(','));
          });
        });

        timeline.querySelectorAll('[data-agenda-workout]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openWorkoutModal({ activityId: btn.dataset.agendaWorkout });
          });
        });
        timeline.querySelectorAll('[data-agenda-focus]').forEach(btn => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const actId = btn.dataset.agendaFocus;
            const act = activities.find(a => a.id === actId);
            if (act) openFocusModal(act);
          });
        });
      }
    }

    // ── Habits checklist (today's activities as interactive habit items) ──
    const habitsList = $('#db-habits-list');
    if (habitsList) {
      if (todayGroups.length === 0) {
        habitsList.innerHTML = `<p style="font-size:0.82rem;color:var(--text-muted);padding:8px 0;">No hay actividades para hoy.</p>`;
      } else {
        habitsList.innerHTML = todayGroups.map(g => {
          const tags = g.items[0].tags;
          const tagColor = tags && tags[0] ? getCategoryColor(tags[0]) : '#9CA3AF';
          const range = g.startTime ? (g.endTime ? `${g.startTime} – ${g.endTime}` : g.startTime) : '';
          const timeStr = [range, groupTimeInfo(g)].filter(Boolean).join(' · ');
          return `<div class="db-habit-item ${g.completed ? 'done' : ''}" data-habit-toggle="${g.items.map(x => x.id).join(',')}">
            <div class="db-habit-check"></div>
            <span class="db-habit-dot" style="background:${tagColor}"></span>
            <span class="db-habit-label">${escHTML(g.title)}</span>
            ${timeStr ? `<span class="db-habit-time">${timeStr}</span>` : ''}
          </div>`;
        }).join('');
        habitsList.querySelectorAll('[data-habit-toggle]').forEach(item => {
          item.addEventListener('click', () => toggleActivityGroup(item.dataset.habitToggle.split(',')));
        });
      }
      const habitsSubEl = $('#db-habits-sub');
      if (habitsSubEl) habitsSubEl.textContent = todayGroups.length > 0 ? `${todayGroups.length - pendingGroups}/${todayGroups.length}` : '';
    }

    // ── Diario Grid Render ──
    renderDiarioGrid();
  }

  function formatMinutes(minutes) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
  }

  // Helper: return a colour for a known category tag
  function getCategoryColor(tag) {
    // Paleta Taskly: estudio/proyectos en ámbar, salud y trabajo en tinta, el resto en gris.
    const AMBER = '#F5B82E', INK = '#3F3F46', GRAY = '#A1A1AA';
    const map = {
      'estudio': AMBER, 'proyectos': AMBER, 'inglés': AMBER, 'ingles': AMBER,
      'ai-300': AMBER, 'mlops': AMBER, 'desarrollo': AMBER,
      'calistenia': INK, 'ejercicio': INK, 'correr': INK, 'fuyu': INK,
      'personal': GRAY,
    };
    return map[tag.toLowerCase()] || GRAY;
  }


  // ── Matriz de hábitos: vista (semana / mes / año) y periodo que se está mirando ──
  const MATRIX_VIEW_KEY = 'diary_matrix_view';
  let diarioView = localStorage.getItem(MATRIX_VIEW_KEY)
    || (window.matchMedia('(max-width: 768px)').matches ? 'week' : 'month');
  let diarioAnchor = new Date();

  const TRACKED_ROWS_KEY = 'diary_tracked_rows';
  const DEFAULT_ROWS = [
    { label: 'Dormir 6-8 h', keys: ['dormir'] },
    { label: 'Inglés',        keys: ['inglés','ingles'] },
    { label: 'Ejercicio',     keys: ['calistenia','correr','ejercicio','gym','cardio','pesas','yoga'] },
    { label: 'AI-300',        keys: ['ai-300','ai300'] },
    { label: 'MLOps',         keys: ['mlops'] },
    { label: 'Leer',          keys: ['leer'] },
    { label: 'Meditar',       keys: ['meditar'] },
    { label: 'Fuyu',          keys: ['fuyu'] },
    { label: 'Proyectos',     keys: ['proyecto','proyectos','estudio'] },
    { label: 'Manifestar',    keys: ['manifestar','planificación'] },
    { label: 'Crema',         keys: ['crema'] },
    { label: 'Pastilla',      keys: ['pastilla'] },
  ];

  function normalizeLabel(s) {
    if (typeof s !== 'string') return '';
    return s.toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .replace(/\s+/g, ' ')
            .trim();
  }

  function loadTrackedRows() {
    try {
      const stored = localStorage.getItem(TRACKED_ROWS_KEY);
      if (!stored) return DEFAULT_ROWS;
      let parsed = JSON.parse(stored);
      
      // Remove duplicates by normalized label name and filter out empty labels
      const seen = new Set();
      parsed = parsed.filter(r => {
        if (!r.label || r.label.trim() === '') return false;
        const norm = normalizeLabel(r.label);
        if (seen.has(norm)) return false;
        seen.add(norm);
        return true;
      });
      
      // Remove colorful legacy colors from stored rows
      parsed.forEach(r => { delete r.color; });
      
      // Migration: if keys for 'Leer' include 'libro'
      const needsMigration = parsed.some(r => 
        (r.label === 'Leer' && r.keys.includes('libro'))
      );

      if (needsMigration) {
        localStorage.setItem(TRACKED_ROWS_KEY, JSON.stringify(DEFAULT_ROWS));
        return DEFAULT_ROWS;
      }
      
      // Save cleaned array back
      localStorage.setItem(TRACKED_ROWS_KEY, JSON.stringify(parsed));
      return parsed;
    } catch {
      return DEFAULT_ROWS;
    }
  }

  function saveTrackedRows(rows) {
    localStorage.setItem(TRACKED_ROWS_KEY, JSON.stringify(rows));
  }

  let diarioRows = loadTrackedRows();

  // ── Matriz de hábitos ──
  let diarioScrollKey = null; // vista + periodo ya centrados en hoy
  const MATRIX_STATE_TEXT = { done: 'realizada', partial: 'parcial', missed: 'no realizada', pending: 'pendiente', empty: 'sin actividad' };

  function renderDiarioGrid() {
    const table = $('#diario-table');
    if (!table) return;
    const wrap = table.parentElement;
    const today = todayStr();
    const isYear = diarioView === 'year';
    const dates = MatrixCore.periodDates(diarioView, diarioAnchor);
    const dateStrs = dates.map(toDateStr);
    const monthShort = d => MONTHS_ES[d.getMonth()].substring(0, 3).toLowerCase();

    const first = dates[0], last = dates[dates.length - 1];
    $('#diario-month-label').textContent = isYear ? `${first.getFullYear()}`
      : diarioView === 'month' ? `${MONTHS_ES[first.getMonth()]} ${first.getFullYear()}`
      : `${first.getDate()} ${monthShort(first)} – ${last.getDate()} ${monthShort(last)} ${last.getFullYear()}`;
    $('#diario-today').hidden = dateStrs.includes(today);
    document.querySelectorAll('[data-matrix-view]').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.matrixView === diarioView));
    });

    // Lo que se hace en la app marca la matriz sola: sesiones de enfoque terminadas (estudio,
    // Capital Laboral, lectura) en la fila de su materia, y entrenos completos en "Ejercicio".
    const linked = MatrixCore.linkedMinutes({
      rows: diarioRows,
      subjects: loadSubjects(),
      sessions: loadFocusSessions(),
      workouts: loadWorkouts(),
      routines: loadWorkoutRoutines(),
    }, toDateStr);
    const byDate = {};
    activities.forEach(a => { if (a && !a.deleted_at) (byDate[a.date] = byDate[a.date] || []).push(a); });

    const cellData = (row, dateStr) => {
      const matching = MatrixCore.rowActivities(byDate[dateStr], dateStr, row.keys);
      const extra = (linked[dateStr] && linked[dateStr][row.label]) || 0;
      return { matching, state: MatrixCore.cellState(matching, isActivityMissed, extra) };
    };
    const hasRecord = dateStr => diarioRows.some(r => cellData(r, dateStr).state !== 'empty');

    // La semana siempre enseña sus 7 días; mes y año empiezan en el primer día con registro.
    const start = diarioView === 'week' ? 0 : MatrixCore.firstVisibleIndex(dateStrs, hasRecord, today);
    const empty = start < 0;
    wrap.hidden = empty;
    wrap.dataset.view = diarioView;
    $('#diario-empty').hidden = !empty;
    $('#diario-legend').hidden = isYear;
    $('#diario-legend-year').hidden = !isYear;
    if (empty) { table.innerHTML = ''; return; }

    const shown = dates.slice(start);
    const keepScroll = wrap.scrollLeft;
    table.innerHTML = isYear
      ? buildYearHTML(shown, cellData, today, monthShort)
      : buildDaysHTML(shown, cellData, today, monthShort);
    layoutDiario(keepScroll);
  }

  // Semana y mes: una fila por actividad y una columna por día.
  function buildDaysHTML(dates, cellData, today, monthShort) {
    let html = '<thead><tr><th class="act-label"></th>';
    dates.forEach(date => {
      const dateStr = toDateStr(date);
      const cls = `day-head${dateStr === today ? ' is-today' : ''}`;
      html += `<th class="${cls}" data-date="${dateStr}"><span>${'DLMXJVS'[date.getDay()]}</span><b>${date.getDate()}</b></th>`;
    });
    html += '</tr></thead><tbody>';

    diarioRows.forEach(row => {
      html += `<tr><td class="act-label" title="${escHTML(row.label)}">${escHTML(row.label)}</td>`;
      dates.forEach(date => {
        const dateStr = toDateStr(date);
        const isFuture = dateStr > today;
        const { matching, state } = cellData(row, dateStr);
        // Los días futuros se ven como pendientes aunque todavía no tengan nada programado.
        const shownState = isFuture && state === 'empty' ? 'pending' : state;
        let text = MATRIX_STATE_TEXT[shownState];
        if (matching.length > 1) text += ` (${matching.filter(a => a.completed).length} de ${matching.length} bloques)`;
        let cls = `act-cell ${shownState}`;
        if (isFuture) cls += state === 'empty' ? ' is-future unplanned' : ' is-future';
        if (dateStr === today) { cls += ' is-today-col'; text += ', hoy'; }
        const label = `${row.label}, ${date.getDate()} ${monthShort(date)}: ${text}`;
        html += `<td class="${cls}" data-date="${dateStr}" data-row="${escHTML(row.label)}" title="${escHTML(label)}" aria-label="${escHTML(label)}" role="gridcell" tabindex="${isFuture ? '-1' : '0'}"></td>`;
      });
      html += '</tr>';
    });
    return html + '</tbody>';
  }

  // Año: una columna por semana y una celda por día, coloreada según el cumplimiento.
  function buildYearHTML(dates, cellData, today, monthShort) {
    const weeks = [];
    dates.forEach((date, i) => {
      const weekday = (date.getDay() + 6) % 7;
      if (i === 0 || weekday === 0) weeks.push(Array(7).fill(null));
      weeks[weeks.length - 1][weekday] = date;
    });

    let html = '<thead><tr><th class="act-label"></th>';
    let lastMonth = -1;
    weeks.forEach(week => {
      const date = week.find(Boolean);
      const isNewMonth = date.getMonth() !== lastMonth;
      lastMonth = date.getMonth();
      const isToday = week.some(d => d && toDateStr(d) === today);
      html += `<th class="week-head${isToday ? ' is-today' : ''}">${isNewMonth ? `<b>${monthShort(date)}</b>` : ''}</th>`;
    });
    html += '</tr></thead><tbody>';

    for (let weekday = 0; weekday < 7; weekday++) {
      html += `<tr><td class="act-label">${'LMXJVSD'[weekday]}</td>`;
      weeks.forEach(week => {
        const date = week[weekday];
        if (!date) { html += '<td></td>'; return; }
        const dateStr = toDateStr(date);
        const cells = diarioRows.map(row => cellData(row, dateStr));
        const ratio = MatrixCore.dayCompliance(cells.map(c => MatrixCore.cellScore(c.state, c.matching)));
        const isFuture = dateStr > today;
        let cls, text;
        if (isFuture) { cls = 'year-future'; text = 'por venir'; }
        else if (ratio === null) { cls = 'year-empty'; text = 'sin actividad'; }
        else {
          cls = `year-${MatrixCore.complianceLevel(ratio)}`;
          text = `${Math.round(ratio * 100)} % cumplido`;
        }
        if (dateStr === today) { cls += ' is-today-col'; text += ', hoy'; }
        const label = `${date.getDate()} ${monthShort(date)}: ${text}`;
        html += `<td class="year-cell ${cls}" data-date="${dateStr}" title="${label}" aria-label="${label}" role="gridcell" tabindex="${isFuture ? '-1' : '0'}"></td>`;
      });
      html += '</tr>';
    }
    return html + '</tbody>';
  }

  // Ajusta el ancho de las columnas para que siempre quepa un número entero de ellas (nada queda
  // cortado a la derecha) y deja hoy centrado al abrir la vista o cambiar de periodo.
  function layoutDiario(keepScroll) {
    const table = $('#diario-table');
    const wrap = table?.parentElement;
    if (!wrap || !wrap.clientWidth) { diarioScrollKey = null; return; } // vista oculta
    const heads = [...table.querySelectorAll('thead th:not(.act-label)')];
    if (!heads.length) return;

    const isYear = diarioView === 'year';
    const gap = 2;
    const min = isYear ? 13 : 28;
    const max = isYear ? 18 : 72;
    let labelWidth = isYear ? 22 : Math.round(Math.min(120, Math.max(84, wrap.clientWidth * 0.27)));
    // En teléfonos estrechos se recortan los nombres para que la semana muestre sus 7 días.
    if (diarioView === 'week') labelWidth = Math.max(60, Math.min(labelWidth, wrap.clientWidth - gap * 2 - 7 * (min + gap)));
    const room = wrap.clientWidth - labelWidth - gap * 2;
    const visible = Math.max(1, Math.min(heads.length, Math.floor(room / (min + gap))));
    const width = Math.min(max, room / visible - gap);
    table.style.setProperty('--mx-label', `${labelWidth}px`);
    table.style.setProperty('--mx-col', `${width}px`);
    table.style.width = `${labelWidth + gap * 2 + heads.length * (width + gap)}px`;
    wrap.style.scrollPaddingLeft = `${labelWidth + gap * 2}px`;

    const key = `${diarioView}:${toDateStr(MatrixCore.periodDates(diarioView, diarioAnchor)[0])}:${wrap.clientWidth}`;
    if (diarioScrollKey === key) {
      if (keepScroll !== undefined) wrap.scrollLeft = keepScroll;
      return;
    }
    diarioScrollKey = key;
    const todayIndex = heads.findIndex(th => th.classList.contains('is-today'));
    const firstShown = Math.max(0, Math.min(heads.length - visible, todayIndex - Math.floor((visible - 1) / 2)));
    wrap.scrollLeft = todayIndex < 0 ? 0 : firstShown * (width + gap);
  }

  function setDiarioView(view, anchor) {
    diarioView = view;
    diarioAnchor = anchor;
    diarioScrollKey = null;
    localStorage.setItem(MATRIX_VIEW_KEY, view);
    renderDiarioGrid();
  }

  // Clic en una celda: marca o desmarca todos los bloques de ese día; si no hay ninguno, lo registra.
  // En la vista anual abre la semana de ese día.
  function activateDiarioCell(cell) {
    if (cell.classList.contains('year-cell')) {
      setDiarioView('week', new Date(`${cell.dataset.date}T12:00:00`));
      return;
    }
    const dateStr = cell.dataset.date;
    const rowDef = diarioRows.find(r => r.label === cell.dataset.row);
    if (!rowDef) return;

    const matching = MatrixCore.rowActivities(activities, dateStr, rowDef.keys);
    if (matching.length) {
      toggleActivityGroup(matching.map(a => a.id));
      return;
    }
    const newAct = {
      id: uid(),
      title: rowDef.label,
      date: dateStr,
      startTime: '08:00',
      endTime: '09:00',
      description: 'Registrado desde la matriz de hábitos',
      priority: 'medium',
      tags: ['diario'],
      completed: true,
      updated_at: new Date().toISOString(),
      version: 1
    };
    activities.push(newAct);
    saveActivities(activities);
    enqueueChange({ ...newAct, collection: 'activities' });
    renderDashboard();
    renderActivityList();
    showToast(newAct.title, 'check_circle', 'var(--accent-amber)');
  }

  function initDiarioControls() {
    const table = $('#diario-table');
    if (!table) return;
    const wrap = table.parentElement;
    document.querySelectorAll('[data-matrix-view]').forEach(btn => {
      btn.addEventListener('click', () => setDiarioView(btn.dataset.matrixView, new Date()));
    });
    const step = dir => setDiarioView(diarioView, MatrixCore.shiftAnchor(diarioView, diarioAnchor, dir));
    $('#diario-prev')?.addEventListener('click', () => step(-1));
    $('#diario-next')?.addEventListener('click', () => step(1));
    $('#diario-today')?.addEventListener('click', () => setDiarioView(diarioView, new Date()));

    // Sin barra de desplazamiento: en el teléfono se desliza y con ratón se arrastra.
    let drag = null;
    let dragged = false;
    wrap.addEventListener('pointerdown', e => {
      dragged = false;
      if (e.pointerType === 'mouse' && e.button === 0) drag = { x: e.clientX, left: wrap.scrollLeft };
    });
    window.addEventListener('pointermove', e => {
      if (!drag || (!dragged && Math.abs(e.clientX - drag.x) < 6)) return;
      dragged = true;
      wrap.classList.add('is-dragging');
      wrap.scrollLeft = drag.left - (e.clientX - drag.x);
    });
    window.addEventListener('pointerup', () => {
      drag = null;
      wrap.classList.remove('is-dragging');
    });

    const cellFrom = e => e.target.closest('.act-cell:not(.is-future), .year-cell:not(.year-future)');
    table.addEventListener('click', e => {
      const cell = cellFrom(e);
      if (cell && !dragged) activateDiarioCell(cell);
    });
    table.addEventListener('keydown', e => {
      const cell = cellFrom(e);
      if (cell && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        activateDiarioCell(cell);
      }
    });

    // Al mostrarse el panel o girar el teléfono cambia el ancho: se recalculan las columnas.
    if (window.ResizeObserver) new ResizeObserver(() => layoutDiario()).observe(wrap);
  }

  // Lightweight stats-only refresh (no full re-render loop)
  function renderDashboard_stats() {
    const today = todayStr();
    const todayActs = (typeof SyncCore !== 'undefined' && SyncCore.getActiveDashboardActivities)
      ? SyncCore.getActiveDashboardActivities(activities, today)
      : activities.filter(a => a && !a.deleted_at && a.date === today);
    const completed = todayActs.filter(a => a.completed).length;
    const pending   = todayActs.filter(a => !a.completed).length;
    const high      = todayActs.filter(a => a.priority === 'high' && !a.completed).length;
    let totalMin    = 0;
    todayActs.forEach(a => {
      if (a.startTime && a.endTime) {
        const [sh,sm] = a.startTime.split(':').map(Number);
        const [eh,em] = a.endTime.split(':').map(Number);
        totalMin += (eh*60+em) - (sh*60+sm);
      }
    });
    $('#stat-completed').textContent = completed;
    $('#stat-pending').textContent   = pending;
    $('#stat-high').textContent      = high;
    $('#stat-hours').textContent     = totalMin > 0 ? (totalMin/60).toFixed(1)+'h' : '0h';
  }

  function createEmptyState() {
    const div = document.createElement('div');
    div.className = 'empty-state';
    div.innerHTML = `
      <span class="material-icons-round">event_note</span>
      <p>No hay actividades para hoy</p>
      <button class="btn-primary" id="btn-add-first">Añadir actividad</button>
    `;
    div.querySelector('#btn-add-first')?.addEventListener('click', () => openModal());
    return div;
  }

  function isActivityMissed(a) {
    if (a.completed) return false;
    const today = todayStr();
    if (a.date < today) return true;
    if (a.date === today) {
      if (!a.endTime && !a.startTime) return false;
      const now = new Date();
      return now.getHours() * 60 + now.getMinutes() > SyncCore.activityEndMinutes(a);
    }
    return false;
  }

  function createTimelineItem(a) {
    const timeStr = a.startTime ? (a.endTime ? `${a.startTime} – ${a.endTime}` : a.startTime) : '';
    const tags = (a.tags || []).map(t => `<span class="tl-tag">${escHTML(t)}</span>`).join('');
    const missed = isActivityMissed(a);
    const cbClass = a.completed ? 'checked' : (missed ? 'missed' : '');
    const settings = loadSettings();
    const isFocusAllowed = (typeof a.allow_focus === 'boolean')
      ? a.allow_focus
      : ((typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault) ? FocusCore.shouldAllowFocusDefault(a, settings) : false);
    const showFocusBtn = !a.completed && isFocusAllowed;

    return `
      <div class="timeline-item ${a.completed ? 'completed' : ''} ${missed ? 'missed' : ''}" data-priority="${a.priority}" data-id="${a.id}">
        <div class="tl-checkbox ${cbClass}" data-toggle="${a.id}"></div>
        <div class="tl-content">
          <div class="tl-title">${escHTML(a.title)}</div>
          ${a.description ? `<div class="tl-desc">${escHTML(a.description)}</div>` : ''}
          <div class="tl-meta">
            ${timeStr ? `<span class="tl-time"><span class="material-icons-round">schedule</span>${timeStr}</span>` : ''}
            ${tags}
          </div>
        </div>
        <div class="tl-actions">
          ${showFocusBtn ? `
            <button class="tl-action-btn" data-focus="${a.id}" title="Estudiar / Iniciar Enfoque">
              <span class="material-icons-round" style="color:var(--accent-teal);">timer</span>
            </button>
          ` : ''}
          <button class="tl-action-btn" data-edit="${a.id}" title="Editar">
            <span class="material-icons-round">edit</span>
          </button>
          <button class="tl-action-btn" data-delete="${a.id}" title="Eliminar">
            <span class="material-icons-round">delete_outline</span>
          </button>
        </div>
      </div>`;
  }

  function attachTimelineEvents(container) {
    container.querySelectorAll('[data-toggle]').forEach(el => {
      el.addEventListener('click', () => {
        const id = el.dataset.toggle;
        toggleActivity(id);
      });
    });
    container.querySelectorAll('[data-focus]').forEach(el => {
      el.addEventListener('click', () => {
        const act = activities.find(a => a.id === el.dataset.focus);
        if (act) {
          let matchedSubId = null;
          if (subjects && subjects.length > 0) {
            const titleLower = (act.title || '').toLowerCase();
            const matchedSub = subjects.find(s => !s.deleted_at && !s.archived && titleLower.includes((s.name || '').toLowerCase()));
            if (matchedSub) matchedSubId = matchedSub.id;
          }
          openFocusModal({
            activity_id: act.id,
            subject_id: matchedSubId,
            goal: act.title
          });
        }
      });
    });
    container.querySelectorAll('[data-edit]').forEach(el => {
      el.addEventListener('click', () => openModal(el.dataset.edit));
    });
    container.querySelectorAll('[data-delete]').forEach(el => {
      el.addEventListener('click', () => confirmDelete(el.dataset.delete));
    });
  }

  function setActivitiesCompleted(ids, completed) {
    const wanted = new Set(ids);
    const nowIso = new Date().toISOString();
    activities.filter(a => wanted.has(a.id) && !!a.completed !== completed).forEach(act => {
      act.completed = completed;
      act.updated_at = nowIso;
      act.base_version = act.version || 1;
      act.version = (act.version || 1) + 1;
      enqueueChange(act);
    });
    saveActivities(activities);
    renderDashboard();
    renderActivityList();
    renderDiarioGrid();
    showToast(completed ? 'Actividad completada ✓' : 'Actividad pendiente');
  }

  function toggleActivity(id) {
    const act = activities.find(a => a.id === id);
    if (act) setActivitiesCompleted([id], !act.completed);
  }

  // Si falta algún bloque se completan todos; si ya estaban todos, se desmarcan.
  function toggleActivityGroup(ids) {
    const items = activities.filter(a => ids.includes(a.id));
    if (items.length) setActivitiesCompleted(ids, !items.every(a => a.completed));
  }


  // ── Activity List Rendering ──
  function renderActivityList() {
    const list = $('#activity-list');
    if (!list) return;

    // Update daily header label
    const label = $('#label-day-current');
    if (label) {
      const d = new Date(activitiesSelectedDate + 'T12:00:00');
      const formatted = formatDate(d);
      const parts = formatted.split(',');
      label.textContent = activitiesSelectedDate === todayStr() 
        ? `Hoy, ${parts[1] ? parts[1].trim() : formatted}` 
        : formatted;
    }

    // Filter to selected date (excluding tombstones)
    let filtered = (typeof SyncCore !== 'undefined' && SyncCore.getActiveDashboardActivities)
      ? SyncCore.getActiveDashboardActivities(activities, activitiesSelectedDate)
      : activities.filter(a => a && !a.deleted_at && a.date === activitiesSelectedDate);
    if (currentFilter === 'pending') filtered = filtered.filter(a => !a.completed);
    if (currentFilter === 'completed') filtered = filtered.filter(a => a.completed);

    // Sort: Active pending first (chronological), completed/missed at the bottom (chronological)
    filtered.sort((a, b) => {
      const aInactive = a.completed || isActivityMissed(a);
      const bInactive = b.completed || isActivityMissed(b);
      if (aInactive !== bInactive) {
        return aInactive ? 1 : -1;
      }
      return (a.startTime || '').localeCompare(b.startTime || '');
    });

    if (filtered.length === 0) {
      list.innerHTML = `<div class="empty-state">
        <span class="material-icons-round">checklist</span>
        <p>No hay actividades ${currentFilter === 'pending' ? 'pendientes' : currentFilter === 'completed' ? 'completadas' : ''} para este día</p>
      </div>`;
      return;
    }

    let html = '';
    filtered.forEach(a => {
      html += createTimelineItem(a);
    });
    list.innerHTML = html;
    attachTimelineEvents(list);
  }

  // ── Calendar ──
  function renderCalendar() {
    const calLabel = $('#cal-month-label');
    if (!calLabel) return;
    calLabel.textContent = `${MONTHS_ES[calMonth]} ${calYear}`;
    const body = $('#cal-body');
    const firstDay = new Date(calYear, calMonth, 1);
    let startDay = firstDay.getDay() - 1;
    if (startDay < 0) startDay = 6;
    const daysInMonth = new Date(calYear, calMonth+1, 0).getDate();
    const prevMonthDays = new Date(calYear, calMonth, 0).getDate();

    const today = todayStr();
    let html = '';

    for (let i = startDay - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      html += `<div class="cal-day other-month">${d}</div>`;
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${calYear}-${String(calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      const isToday = dateStr === today;
      const isSelected = dateStr === calSelectedDate;
      const hasActs = (typeof SyncCore !== 'undefined' && SyncCore.getCalendarDayActivities)
        ? SyncCore.getCalendarDayActivities(activities, dateStr).length > 0
        : activities.some(a => a && !a.deleted_at && a.date === dateStr);
      html += `<div class="cal-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}" data-date="${dateStr}">
        ${d}
        ${hasActs ? '<span class="cal-dot"></span>' : ''}
      </div>`;
    }
    const totalCells = startDay + daysInMonth;
    const remaining = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
    for (let i = 1; i <= remaining; i++) {
      html += `<div class="cal-day other-month">${i}</div>`;
    }
    body.innerHTML = html;

    body.querySelectorAll('.cal-day:not(.other-month)').forEach(el => {
      el.addEventListener('click', () => {
        calSelectedDate = el.dataset.date;
        renderCalendar();
        renderCalDayDetail();
      });
    });
    renderCalDayDetail();
  }

  function renderCalDayDetail() {
    const detailTitle = $('#cal-detail-title');
    if (!detailTitle) return;
    const d = new Date(calSelectedDate + 'T12:00:00');
    detailTitle.textContent = formatDate(d);
    renderCalDayNotes();
    const dayActs = (typeof SyncCore !== 'undefined' && SyncCore.getCalendarDayActivities)
      ? SyncCore.getCalendarDayActivities(activities, calSelectedDate)
      : activities.filter(a => a && !a.deleted_at && a.date === calSelectedDate);
    const list = $('#cal-detail-list');
    if (!list) return;
    if (dayActs.length === 0) {
      list.innerHTML = '<p style="color:var(--text-muted);font-size:0.85rem;margin-top:8px;">Sin actividades</p>';
      return;
    }
    const sorted = [...dayActs].sort((a, b) => {
      const aInactive = a.completed || isActivityMissed(a);
      const bInactive = b.completed || isActivityMissed(b);
      if (aInactive !== bInactive) return aInactive ? 1 : -1;
      return (a.startTime || '').localeCompare(b.startTime || '');
    });
    list.innerHTML = sorted.map(a => createTimelineItem(a)).join('');
    attachTimelineEvents(list);
  }

  // ── Statistics ──
  function renderStats() {
    renderWeekBars();
    renderPriorityBreakdown();
    renderProductivityChart();
  }

  // (rest of code omitted for size/clarity, full code is outputted in write_to_file)
  function renderWeekBars() {
    const container = $('#week-bars');
    if (!container) return;
    const today = new Date();
    const bars = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateStr = toDateStr(d);
      const dayActs = activities.filter(a => a.date === dateStr);
      const completed = dayActs.filter(a => a.completed).length;
      bars.push({ label: DAYS_SHORT[(d.getDay()+6)%7], count: completed, total: dayActs.length });
    }
    const maxCount = Math.max(...bars.map(b => b.total), 1);
    container.innerHTML = bars.map(b => {
      const h = (b.total / maxCount) * 120;
      return `<div class="week-bar">
        <div class="week-bar-value">${b.count}/${b.total}</div>
        <div class="week-bar-fill" style="height:${Math.max(h,4)}px"></div>
        <div class="week-bar-label">${b.label}</div>
      </div>`;
    }).join('');
  }

  function renderPriorityBreakdown() {
    const container = $('#priority-breakdown');
    if (!container) return;
    const priorityStats = (typeof SyncCore !== 'undefined' && SyncCore.getPriorityStats)
      ? SyncCore.getPriorityStats(activities)
      : (() => {
          const c = { high: 0, medium: 0, low: 0 };
          (activities || []).filter(a => a && !a.deleted_at).forEach(a => { if (c[a.priority] !== undefined) c[a.priority]++; });
          return { ...c, total: (activities || []).filter(a => a && !a.deleted_at).length };
        })();
    const total = Math.max(priorityStats.total, 1);
    const data = [
      { key: 'high', label: 'Alta', color: 'var(--priority-high)', count: priorityStats.high },
      { key: 'medium', label: 'Media', color: 'var(--priority-medium)', count: priorityStats.medium },
      { key: 'low', label: 'Baja', color: 'var(--priority-low)', count: priorityStats.low },
    ];
    container.innerHTML = data.map(d => `
      <div class="priority-row">
        <span class="priority-dot" style="background:${d.color}"></span>
        <span class="priority-label">${d.label}</span>
        <div class="priority-bar-bg">
          <div class="priority-bar-fill" style="width:${(d.count/total)*100}%;background:${d.color}"></div>
        </div>
        <span class="priority-count">${d.count}</span>
      </div>
    `).join('');
  }

  function renderProductivityChart() {
    const container = $('#productivity-chart');
    if (!container) return;
    const today = new Date();
    const bars = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateStr = toDateStr(d);
      const dayActs = activities.filter(a => a.date === dateStr);
      const completed = dayActs.filter(a => a.completed).length;
      const pending = dayActs.filter(a => !a.completed).length;
      bars.push({ label: `${d.getDate()}/${d.getMonth()+1}`, completed, pending });
    }
    const maxVal = Math.max(...bars.map(b => b.completed + b.pending), 1);
    container.innerHTML = bars.map(b => {
      const ch = (b.completed / maxVal) * 130;
      const ph = (b.pending / maxVal) * 130;
      return `<div class="prod-bar">
        <div class="prod-bar-stack">
          <div class="prod-segment" style="height:${Math.max(ph,0)}px;background:var(--accent-amber);opacity:0.5"></div>
          <div class="prod-segment" style="height:${Math.max(ch,0)}px;background:var(--accent-teal)"></div>
        </div>
        <div class="prod-bar-label">${b.label}</div>
      </div>`;
    }).join('');
  }

  // ── Modal (Add/Edit Activity) ──
  function openModal(id = null) {
    editingId = id;
    const form = $('#activity-form');
    form.reset();
    if (id) {
      const a = activities.find(x => x.id === id);
      if (!a) return;
      $('#modal-title').textContent = 'Editar Actividad';
      $('#form-id').value = a.id;
      $('#form-title').value = a.title;
      $('#form-date').value = a.date;
      $('#form-start').value = a.startTime || '';
      $('#form-end').value = a.endTime || '';
      $('#form-desc').value = a.description || '';
      $('#form-priority').value = a.priority;
      $('#form-tags').value = (a.tags || []).join(', ');
      const settings = loadSettings();
      const isAllowed = (typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault)
        ? FocusCore.shouldAllowFocusDefault(a, settings)
        : (a.allow_focus !== false);
      if ($('#form-allow-focus')) $('#form-allow-focus').checked = isAllowed;
    } else {
      $('#modal-title').textContent = 'Nueva Actividad';
      $('#form-date').value = calSelectedDate || todayStr();
      const settings = loadSettings();
      const tags = $('#form-tags')?.value ? $('#form-tags').value.split(',').map(t => t.trim()).filter(Boolean) : [];
      const isAllowed = (typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault)
        ? FocusCore.shouldAllowFocusDefault({ tags }, settings)
        : false;
      if ($('#form-allow-focus')) $('#form-allow-focus').checked = isAllowed;
    }
    $('#modal-overlay').classList.add('open');
    setTimeout(() => $('#form-title').focus(), 100);
  }

  function closeModal() {
    $('#modal-overlay').classList.remove('open');
    editingId = null;
  }

  function handleSubmit(e) {
    e.preventDefault();
    const title = $('#form-title').value.trim();
    if (!title) return;

    const parsedTags = $('#form-tags').value.split(',').map(t => t.trim()).filter(Boolean);
    const settings = loadSettings();
    const defaultFocus = (typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault)
      ? FocusCore.shouldAllowFocusDefault({ tags: parsedTags }, settings)
      : false;

    const nowIso = new Date().toISOString();
    const data = {
      id: editingId || uid(),
      title,
      date: $('#form-date').value || todayStr(),
      startTime: $('#form-start').value || '',
      endTime: $('#form-end').value || '',
      description: $('#form-desc').value.trim(),
      priority: $('#form-priority').value,
      tags: parsedTags,
      allow_focus: $('#form-allow-focus') ? $('#form-allow-focus').checked : defaultFocus,
      completed: false,
      updated_at: nowIso,
      version: 1
    };

    if (editingId) {
      const idx = activities.findIndex(a => a.id === editingId);
      if (idx !== -1) {
        data.completed = activities[idx].completed;
        data.base_version = activities[idx].version || 1;
        data.version = (activities[idx].version || 1) + 1;
        activities[idx] = data;
      }
      enqueueChange(data);
      showToast('Actividad actualizada');
    } else {
      if (SyncCore.findDuplicateActivity(activities, data)) {
        showToast('Ya existe una actividad igual en esa fecha y hora', 'info', 'var(--accent-amber)');
        return;
      }
      activities.push(data);
      enqueueChange(data);
      showToast('Actividad creada');
    }

    saveActivities(activities);
    closeModal();
    renderDashboard();
    renderActivityList();
    renderCalendar();
    scheduleWebAlarms();
  }

  // ── Delete ──
  function confirmDelete(id) {
    deletingId = id;
    $('#delete-overlay').classList.add('open');
  }
  function closeDeleteModal() {
    $('#delete-overlay').classList.remove('open');
    deletingId = null;
  }
  function executeDelete() {
    if (!deletingId) return;
    const target = activities.find(a => a.id === deletingId);
    if (target) {
      const tombstone = {
        ...target,
        deleted_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        base_version: target.version || 1,
        version: (target.version || 1) + 1
      };
      enqueueChange(tombstone);
    }
    activities = activities.filter(a => a.id !== deletingId);
    saveActivities(activities);
    closeDeleteModal();
    renderDashboard();
    renderActivityList();
    renderCalendar();
    scheduleWebAlarms();
    showToast('Actividad eliminada', 'delete', 'var(--accent-red)');
  }


  // ── Search ──
  function openSearch() {
    $('#search-overlay').classList.add('open');
    setTimeout(() => $('#search-input').focus(), 100);
  }
  function closeSearch() {
    $('#search-overlay').classList.remove('open');
    $('#search-input').value = '';
    $('#search-results').innerHTML = '';
  }
  function handleSearch(query) {
    const q = query.toLowerCase().trim();
    if (!q) { $('#search-results').innerHTML = ''; return; }
    const results = (typeof SyncCore !== 'undefined' && SyncCore.searchActivities)
      ? SyncCore.searchActivities(activities, q)
      : activities.filter(a =>
          a && !a.deleted_at && (
            a.title.toLowerCase().includes(q) ||
            (a.description || '').toLowerCase().includes(q) ||
            (a.tags || []).some(t => t.toLowerCase().includes(q))
          )
        );
    const container = $('#search-results');
    if (results.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:20px;">Sin resultados</p>';
      return;
    }
    container.innerHTML = results.slice(0, 20).map(a => `
      <div class="search-result-item" data-goto="${a.id}">
        <span class="material-icons-round" style="color:var(--priority-${a.priority})">${a.completed ? 'task_alt' : 'radio_button_unchecked'}</span>
        <div>
          <div style="font-weight:600;font-size:0.9rem">${escHTML(a.title)}</div>
          <div style="font-size:0.78rem;color:var(--text-muted)">${a.date} ${a.startTime||''}</div>
        </div>
      </div>
    `).join('');
    container.querySelectorAll('[data-goto]').forEach(el => {
      el.addEventListener('click', () => {
        closeSearch();
        openModal(el.dataset.goto);
      });
    });
  }

  // ── Web & Native Notification System ──
  let scheduledAlarms = [];

  // Notificaciones: en el APK la API web `Notification` no existe dentro del WebView, así que se usa
  // el plugin nativo LocalNotifications, que además las programa en Android y suenan con la app cerrada.
  const NOTIF_ID_FOCUS = 1;
  const NOTIF_ID_MEDITATION = 2;
  const NOTIF_REMINDER_BASE = 100000;
  const NOTIF_SUMMARY_BASE = 100000; // 100000..100006 reservados para resumen diario; actividades desde +100
  const NOTIF_REMINDER_DAYS = 7;

  const CHANNEL_REMINDERS = 'agenda_reminders';
  const CHANNEL_SUMMARY = 'agenda_summary';
  const CHANNEL_TIMERS = 'agenda_timers';

  function nativeNotifs() {
    const plugins = window.Capacitor && window.Capacitor.Plugins;
    return (isNativeApp() && plugins && plugins.LocalNotifications) || null;
  }

  let nativeChannelsPromise = null;
  function ensureNativeChannels() {
    const ln = nativeNotifs();
    if (!ln || typeof ln.createChannel !== 'function') return Promise.resolve();
    if (nativeChannelsPromise) return nativeChannelsPromise;
    nativeChannelsPromise = Promise.all([
      ln.createChannel({
        id: CHANNEL_REMINDERS,
        name: 'Recordatorios de Actividades',
        description: 'Avisos previos y hora exacta de inicio de tus actividades',
        importance: 5,
        visibility: 1,
        vibration: true
      }).catch(() => {}),
      ln.createChannel({
        id: CHANNEL_SUMMARY,
        name: 'Resumen Diario',
        description: 'Resumen matutino con las actividades pendientes del día',
        importance: 4,
        visibility: 1,
        vibration: true
      }).catch(() => {}),
      ln.createChannel({
        id: CHANNEL_TIMERS,
        name: 'Enfoque y Meditación',
        description: 'Fin de sesiones de enfoque, descansos y meditación',
        importance: 5,
        visibility: 1,
        vibration: true
      }).catch(() => {})
    ]);
    return nativeChannelsPromise;
  }

  function notifyNow(title, body, tag, channelId = CHANNEL_REMINDERS) {
    const ln = nativeNotifs();
    if (ln) {
      ensureNativeChannels()
        .then(() => ln.schedule({
          notifications: [{
            id: Math.floor(Math.random() * 90000) + 10,
            title,
            body,
            channelId,
            schedule: { at: new Date(Date.now() + 500), allowWhileIdle: true }
          }]
        }))
        .catch(() => {});
      return;
    }
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try { new Notification(title, tag ? { body, tag } : { body }); } catch (e) { /* no disponible */ }
    }
  }

  // Solo nativo: programa (o reprograma) una notificación con id fijo para una hora concreta.
  function scheduleNativeNotif(id, title, body, at, channelId = CHANNEL_TIMERS) {
    const ln = nativeNotifs();
    if (!ln) return;
    ln.cancel({ notifications: [{ id }] }).catch(() => {})
      .then(() => ensureNativeChannels())
      .then(() => ln.checkPermissions())
      // Android 13+: el primer aviso pide permiso aunque no se hayan activado los recordatorios.
      .then(p => (p && p.display === 'granted') ? p : ln.requestPermissions())
      .then(p => {
        if (p && p.display === 'granted' && at > Date.now()) {
          return ln.schedule({ notifications: [{ id, title, body, channelId, schedule: { at: new Date(at), allowWhileIdle: true } }] });
        }
      })
      .catch(() => {});
  }

  function cancelNativeNotif(id) {
    const ln = nativeNotifs();
    if (ln) ln.cancel({ notifications: [{ id }] }).catch(() => {});
  }

  // id estable por actividad, día y tipo ('pre' o 'start'), dentro del rango de enteros de Android.
  function reminderNotifId(actId, dateStr, kind = 'pre') {
    let h = 0;
    for (const ch of `${actId}|${dateStr}|${kind}`) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return NOTIF_REMINDER_BASE + 100 + (Math.abs(h) % 1000000000);
  }

  // Programa en Android los recordatorios de los próximos días (funcionan aunque la app esté cerrada).
  async function scheduleNativeReminders() {
    const ln = nativeNotifs();
    if (!ln) return;
    try {
      const pending = await ln.getPending();
      const old = (pending.notifications || []).filter(n => Number(n.id) >= NOTIF_REMINDER_BASE).map(n => ({ id: Number(n.id) }));
      if (old.length) await ln.cancel({ notifications: old });
      if (!settings.notifications) return;

      await ensureNativeChannels();
      const perm = await ln.checkPermissions().catch(() => null);
      if (!perm || perm.display !== 'granted') return;

      const advance = parseInt(settings.alarmAdvance || '5', 10);
      const sendStartAlert = settings.alarmStartAlert !== false;
      const sendDailySummary = settings.dailySummary !== false;
      const summaryTimeStr = settings.dailySummaryTime || '07:30';
      const [sumH, sumM] = summaryTimeStr.split(':').map(Number);

      const now = Date.now();
      const list = [];
      for (let d = 0; d < NOTIF_REMINDER_DAYS; d++) {
        const day = new Date();
        day.setDate(day.getDate() + d);
        const dateStr = toDateStr(day);
        const acts = (typeof SyncCore !== 'undefined' && SyncCore.getAlarmEligibleActivities)
          ? SyncCore.getAlarmEligibleActivities(activities, dateStr)
          : activities.filter(a => a && !a.deleted_at && a.date === dateStr && !a.completed);

        const timedActs = acts.filter(a => a.startTime && a.alarm !== false);
        timedActs.forEach(act => {
          const [h, m] = act.startTime.split(':').map(Number);
          const startMs = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m).getTime();
          const preMs = startMs - advance * 60000;
          const timeSpan = `${act.startTime}${act.endTime ? ' – ' + act.endTime : ''}`;
          const descSnippet = act.description ? ` · ${String(act.description).trim().slice(0, 70)}` : '';

          if (advance > 0 && preMs > now) {
            list.push({
              id: reminderNotifId(act.id, dateStr, 'pre'),
              title: `⏰ En ${advance} min: ${act.title}`,
              body: `Empieza a las ${timeSpan}${descSnippet}`,
              channelId: CHANNEL_REMINDERS,
              schedule: { at: new Date(preMs), allowWhileIdle: true },
            });
          }

          if ((advance === 0 || sendStartAlert) && startMs > now) {
            list.push({
              id: reminderNotifId(act.id, dateStr, 'start'),
              title: `🚀 ¡Hora de empezar: ${act.title}!`,
              body: `${timeSpan}${descSnippet}`,
              channelId: CHANNEL_REMINDERS,
              schedule: { at: new Date(startMs), allowWhileIdle: true },
            });
          }
        });

        if (sendDailySummary && Number.isFinite(sumH) && Number.isFinite(sumM)) {
          const summaryAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), sumH, sumM).getTime();
          const summaryActs = acts
            .filter(a => !String(a.title || '').toLowerCase().includes('dormir'))
            .sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99'));
          if (summaryAt > now && summaryActs.length > 0) {
            const preview = summaryActs.slice(0, 4).map(a => `${a.startTime ? a.startTime + ' ' : ''}${a.title}`).join(' · ');
            const extra = summaryActs.length > 4 ? ` (+${summaryActs.length - 4} más)` : '';
            list.push({
              id: NOTIF_SUMMARY_BASE + d,
              title: `📅 Agenda de hoy (${summaryActs.length} ${summaryActs.length === 1 ? 'actividad' : 'actividades'})`,
              body: `${preview}${extra}`,
              channelId: CHANNEL_SUMMARY,
              schedule: { at: new Date(summaryAt), allowWhileIdle: true },
            });
          }
        }
      }
      if (list.length) await ln.schedule({ notifications: list });
    } catch (e) {
      console.warn('No se pudieron programar los recordatorios nativos', e);
    }
  }

  // ── Modo no molestar y sonido ambiental durante el enfoque (Fase F) ──
  let dndQueue = [];
  const ambientPlayer = (typeof AmbientCore !== 'undefined') ? AmbientCore.createAmbientPlayer() : null;

  function isFocusInProgress() {
    const focusRunning = !!activeFocusTimer && ['running', 'paused', 'break', 'waiting'].includes(activeFocusTimer.status);
    return focusRunning || (typeof isGuidedWorkoutActive === 'function' && isGuidedWorkoutActive());
  }
  function isDndActive() {
    return loadSettings().focusDnd !== false && isFocusInProgress();
  }

  // Se llama en cada tick y en cada cambio del temporizador: arranca/para el sonido y,
  // al terminar el enfoque, entrega los avisos que se guardaron en silencio.
  function syncFocusSideEffects() {
    const s = loadSettings();
    if (ambientPlayer) {
      const wanted = (activeFocusTimer && activeFocusTimer.status === 'running') ? (s.ambientSound || 'none') : 'none';
      if (wanted === 'none') ambientPlayer.stop(); else ambientPlayer.play(wanted);
    }
    const badge = $('#focus-dnd-badge');
    if (badge) badge.hidden = !isDndActive();
    if (!isDndActive() && dndQueue.length) flushDndQueue();
  }

  function flushDndQueue() {
    const pending = dndQueue;
    dndQueue = [];
    pending.forEach(({ act, minuteLabel }) => addNotifToPanel(act, minuteLabel));
    const titles = pending.map(p => p.act.title).join(', ');
    notifyNow('Mi Diario – Avisos durante tu enfoque', titles, 'dnd-summary');
    playAlarmSound();
    // Después del toast de cierre de la sesión, para que no lo pise.
    setTimeout(() => showToast(`Mientras te enfocabas: ${pending.length} aviso(s) — ${titles}`, 'notifications', 'var(--accent-amber)'), 2500);
  }

  function initAmbientControls() {
    const select = $('#focus-ambient-select');
    const volume = $('#focus-ambient-volume');
    if (!select || !volume || typeof AmbientCore === 'undefined') return;
    const s = loadSettings();
    select.innerHTML = AmbientCore.SOUNDS.map(o => `<option value="${o.id}">${escHTML(o.label)}</option>`).join('');
    select.value = AmbientCore.SOUND_IDS.includes(s.ambientSound) ? s.ambientSound : 'none';
    volume.value = Math.round((typeof s.ambientVolume === 'number' ? s.ambientVolume : 0.4) * 100);
    if (ambientPlayer) ambientPlayer.setVolume(volume.value / 100);
    select.addEventListener('change', () => {
      settings = loadSettings();
      settings.ambientSound = select.value;
      saveSettings(settings);
      syncFocusSideEffects();
    });
    document.addEventListener('pointerdown', () => ambientPlayer && ambientPlayer.unlock());
    volume.addEventListener('input', () => {
      settings = loadSettings();
      settings.ambientVolume = volume.value / 100;
      saveSettings(settings);
      if (ambientPlayer) ambientPlayer.setVolume(settings.ambientVolume);
    });
  }

  function requestNotifPermission() {
    const ln = nativeNotifs();
    if (ln) {
      return ln.requestPermissions()
        .then(r => (r && r.display === 'granted') ? 'granted' : 'denied')
        .catch(() => 'denied');
    }
    if (!('Notification' in window)) {
      showToast('Tu navegador no soporta notificaciones', 'warning', 'var(--accent-amber)');
      return Promise.resolve('denied');
    }
    if (Notification.permission === 'granted') return Promise.resolve('granted');
    return Notification.requestPermission();
  }

  function playAlarmSound() {
    if (!settings.alarmSound) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [880, 1047].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.3, ctx.currentTime + i * 0.15);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.15 + 0.4);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + i * 0.15);
        osc.stop(ctx.currentTime + i * 0.15 + 0.4);
      });
    } catch (e) { /* Audio not available */ }
  }

  let nativeReminderTimer = null;
  function scheduleWebAlarms() {
    scheduledAlarms.forEach(id => clearTimeout(id));
    scheduledAlarms = [];
    if (nativeNotifs()) {
      // Se llama tras cada cambio: agrupa las reprogramaciones seguidas en una sola.
      clearTimeout(nativeReminderTimer);
      nativeReminderTimer = setTimeout(scheduleNativeReminders, 800);
    }

    if (!settings.notifications) return;

    const advance = parseInt(settings.alarmAdvance || '5', 10);
    const sendStartAlert = settings.alarmStartAlert !== false;
    const now = new Date();
    const todayActivities = (typeof SyncCore !== 'undefined' && SyncCore.getAlarmEligibleActivities)
      ? SyncCore.getAlarmEligibleActivities(activities, todayStr()).filter(a => a.startTime && a.alarm !== false)
      : activities.filter(a => a && !a.deleted_at && a.date === todayStr() && !a.completed && a.startTime && a.alarm !== false);

    const queueWebTrigger = (act, delay, minuteLabel, titlePrefix, tagSuffix) => {
      if (delay <= 0) return;
      const timerId = setTimeout(() => {
        if (isDndActive()) {
          dndQueue.push({ act, minuteLabel });
          return;
        }
        const body = `"${act.title}" comienza ${minuteLabel} (${act.startTime}${act.endTime ? ' – ' + act.endTime : ''})`;

        // En el APK la notificación ya la programó Android (scheduleNativeReminders).
        if (!nativeNotifs() && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(titlePrefix, {
            body,
            tag: `${act.id}-${tagSuffix}`,
            requireInteraction: true,
          });
        }

        playAlarmSound();
        addNotifToPanel(act, minuteLabel);
        showToast(`⏰ ${act.title} ${minuteLabel}`, 'alarm', 'var(--accent-amber)');
      }, delay);
      scheduledAlarms.push(timerId);
    };

    todayActivities.forEach(act => {
      const [h, m] = act.startTime.split(':').map(Number);
      const actTime = new Date();
      actTime.setHours(h, m, 0, 0);

      const alertTime = new Date(actTime.getTime() - advance * 60000);
      if (advance > 0) {
        queueWebTrigger(act, alertTime.getTime() - now.getTime(), `en ${advance} min`, 'Mi Diario – Recordatorio', 'pre');
      }
      if (advance === 0 || sendStartAlert) {
        queueWebTrigger(act, actTime.getTime() - now.getTime(), 'ahora', 'Mi Diario – ¡Hora de empezar!', 'start');
      }
    });
  }

  function addNotifToPanel(act, timeLabel) {
    const list = $('#notif-list');
    if (!list) return;
    const empty = list.querySelector('.notif-empty');
    if (empty) empty.remove();

    const dot = $('#notif-dot');
    if (dot) dot.style.display = 'block';

    const item = document.createElement('div');
    item.className = 'notif-item';
    item.style.cssText = 'display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--border-subtle);';
    item.innerHTML = `
      <span class="material-icons-round" style="color:var(--accent-amber);font-size:20px;margin-top:2px;">alarm</span>
      <div>
        <div style="font-weight:600;font-size:0.85rem;">${escHTML(act.title)}</div>
        <div style="font-size:0.75rem;color:var(--text-muted);">Comienza ${timeLabel} · ${act.startTime}</div>
      </div>
    `;
    list.prepend(item);
  }

  // ── Settings ──
  function initSettings() {
    initProfileSettings();

    const notifToggle = $('#setting-notifications');
    if (notifToggle) {
      notifToggle.checked = settings.notifications || false;
      notifToggle.addEventListener('change', (e) => {
        if (e.target.checked) {
          requestNotifPermission().then(perm => {
            if (perm === 'granted' || perm === 'default') {
              settings.notifications = true;
              saveSettings(settings);
              scheduleWebAlarms();
              showToast('Notificaciones activadas ✓');
            } else {
              e.target.checked = false;
              showToast('Permiso de notificaciones denegado', 'block', 'var(--accent-red)');
            }
          });
        } else {
          settings.notifications = false;
          saveSettings(settings);
          scheduleWebAlarms();
          showToast('Notificaciones desactivadas');
        }
      });
    }

    const soundToggle = $('#setting-alarm-sound');
    if (soundToggle) {
      soundToggle.checked = settings.alarmSound !== false;
      soundToggle.addEventListener('change', (e) => {
        settings.alarmSound = e.target.checked;
        saveSettings(settings);
        showToast(e.target.checked ? 'Sonido activado' : 'Sonido desactivado');
      });
    }

    const bindToggle = (selector, key, onMsg, offMsg) => {
      const el = $(selector);
      if (!el) return;
      el.checked = settings[key] !== false;
      el.addEventListener('change', (e) => {
        settings = loadSettings();
        settings[key] = e.target.checked;
        saveSettings(settings);
        showToast(e.target.checked ? onMsg : offMsg);
        syncFocusSideEffects();
      });
    };
    bindToggle('#setting-focus-dnd', 'focusDnd', 'Modo no molestar activado', 'Modo no molestar desactivado');
    bindToggle('#setting-spaced-review', 'spacedReview', 'Repaso espaciado activado', 'Repaso espaciado desactivado');

    const advanceSelect = $('#setting-alarm-advance');
    if (advanceSelect) {
      advanceSelect.value = settings.alarmAdvance || '5';
      advanceSelect.addEventListener('change', (e) => {
        settings.alarmAdvance = e.target.value;
        saveSettings(settings);
        scheduleWebAlarms();
        showToast(`Anticipación: ${e.target.value} minutos`);
      });
    }

    const alarmStartToggle = $('#setting-alarm-start');
    if (alarmStartToggle) {
      alarmStartToggle.checked = settings.alarmStartAlert !== false;
      alarmStartToggle.addEventListener('change', (e) => {
        settings = loadSettings();
        settings.alarmStartAlert = e.target.checked;
        saveSettings(settings);
        scheduleWebAlarms();
        showToast(e.target.checked ? 'Aviso al empezar activado ✓' : 'Aviso al empezar desactivado');
      });
    }

    const dailySummaryToggle = $('#setting-daily-summary');
    const dailySummaryTime = $('#setting-daily-summary-time');
    if (dailySummaryToggle) {
      dailySummaryToggle.checked = settings.dailySummary !== false;
      dailySummaryToggle.addEventListener('change', (e) => {
        settings = loadSettings();
        settings.dailySummary = e.target.checked;
        saveSettings(settings);
        scheduleWebAlarms();
        showToast(e.target.checked ? 'Resumen matutino activado ✓' : 'Resumen matutino desactivado');
      });
    }
    if (dailySummaryTime) {
      dailySummaryTime.value = settings.dailySummaryTime || '07:30';
      dailySummaryTime.addEventListener('change', (e) => {
        settings = loadSettings();
        settings.dailySummaryTime = e.target.value || '07:30';
        saveSettings(settings);
        scheduleWebAlarms();
        showToast(`Resumen diario a las ${settings.dailySummaryTime}`);
      });
    }

    const btnTestNotif = $('#btn-test-notification');
    if (btnTestNotif) {
      btnTestNotif.addEventListener('click', async () => {
        const perm = await requestNotifPermission();
        if (perm !== 'granted' && perm !== 'default') {
          showToast('Permiso de notificaciones denegado en el sistema', 'block', 'var(--accent-red)');
          return;
        }
        notifyNow(
          '🔔 Mi Diario – Prueba de alerta',
          'Las notificaciones y el canal de recordatorios funcionan correctamente.',
          'test-notif',
          CHANNEL_REMINDERS
        );
        playAlarmSound();
        showToast('Notificación de prueba enviada ✓', 'notifications_active', 'var(--accent-teal)');
      });
    }

    const groqKeyInput = $('#setting-groq-key');
    if (groqKeyInput) {
      groqKeyInput.value = settings.groqKey || '';
      groqKeyInput.addEventListener('input', () => {
        $('#settings-save-status') && ($('#settings-save-status').textContent = 'Sin guardar — haz clic en Guardar');
        $('#settings-save-status') && ($('#settings-save-status').style.color = 'var(--accent-amber)');
      });
    }

    const bkUrl = $('#setting-backend-url');
    if (bkUrl) bkUrl.value = settings.backendUrl || '';

    const n8nUrlInput = $('#setting-n8n-url');
    if (n8nUrlInput) {
      n8nUrlInput.value = settings.n8nUrl || '';
      n8nUrlInput.addEventListener('input', () => {
        $('#settings-save-status') && ($('#settings-save-status').textContent = 'Sin guardar — haz clic en Guardar');
        $('#settings-save-status') && ($('#settings-save-status').style.color = 'var(--accent-amber)');
      });
    }

    // Update status badge on load based on whether key exists
    const statusEl = $('#settings-save-status');
    if (statusEl) {
      if (settings.groqKey) {
        statusEl.textContent = 'Configuración guardada correctamente';
        statusEl.style.color = 'var(--accent-teal)';
      } else {
        statusEl.textContent = 'Ingresa tu API Key y guarda';
        statusEl.style.color = 'var(--text-muted)';
      }
    }

    // Save button for IA settings
    const btnSaveAI = $('#btn-save-ai-settings');
    if (btnSaveAI) {
      btnSaveAI.addEventListener('click', () => {
        if (groqKeyInput) {
          settings.groqKey = groqKeyInput.value.trim();
        }
        if (n8nUrlInput) {
          settings.n8nUrl = n8nUrlInput.value.trim();
        }
        const bu = $('#setting-backend-url');
        if (bu) settings.backendUrl = bu.value.trim();
        saveSettings(settings);
        const st = $('#settings-save-status');
        if (st) {
          if (settings.groqKey) {
            st.textContent = 'Configuración guardada correctamente';
            st.style.color = 'var(--accent-teal)';
          } else {
            st.textContent = 'API Key vacía — el agente no funcionará';
            st.style.color = 'var(--accent-amber)';
          }
        }
        showToast('Configuración guardada ✓', 'check_circle', 'var(--accent-teal)');
      });
    }

    const btnExport = $('#btn-export');
    if (btnExport) {
      btnExport.addEventListener('click', () => {
        downloadBackup('mi-diario-backup');
        showToast('Datos exportados');
      });
    }

    const btnImport = $('#btn-import');
    if (btnImport) {
      btnImport.addEventListener('click', () => $('#import-file').click());
    }
    function savePreImportSnapshot(currentStores) {
      try {
        const keys = Object.keys(localStorage).filter(k => k.startsWith('diary_backup_pre_import_')).sort();
        while (keys.length >= 2) {
          const oldest = keys.shift();
          localStorage.removeItem(oldest);
        }
        const jsonPayload = JSON.stringify(currentStores, null, 2);
        try {
          localStorage.setItem('diary_backup_pre_import_' + Date.now(), jsonPayload);
        } catch (setErr) {
          if (setErr.name === 'QuotaExceededError' || setErr.code === 22) {
            // Si hay un snapshot anterior, purgarlo para garantizar espacio al nuevo
            if (keys.length > 0) {
              localStorage.removeItem(keys.shift());
              localStorage.setItem('diary_backup_pre_import_' + Date.now(), jsonPayload);
            } else {
              showToast('Almacenamiento local lleno: no se pudo guardar el snapshot pre-importación', 'warning', 'var(--accent-amber)');
            }
          } else {
            throw setErr;
          }
        }
      } catch (err) {
        if (err.name === 'QuotaExceededError' || err.code === 22) {
          showToast('Almacenamiento local lleno: no se pudo guardar el snapshot pre-importación', 'warning', 'var(--accent-amber)');
        } else {
          console.warn('Error guardando snapshot pre-import:', err);
        }
      }
    }

    const importFile = $('#import-file');
    if (importFile) {
      importFile.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (ev) => {
          try {
            // 1. Validar minuciosamente estructura, tipos y campos
            let val;
            if (typeof SyncCore !== 'undefined' && SyncCore.validateMultiCollectionImportPayload) {
              val = SyncCore.validateMultiCollectionImportPayload(ev.target.result);
            } else if (typeof SyncCore !== 'undefined' && SyncCore.validateImportPayload) {
              const actRes = SyncCore.validateImportPayload(ev.target.result);
              val = actRes.valid ? {
                valid: true,
                schema_version: 1,
                sanitized: { activities: actRes.sanitized, subjects: [], topics: [], focus_sessions: [], learning_notes: [] }
              } : actRes;
            } else {
              const parsed = JSON.parse(ev.target.result);
              val = { valid: true, sanitized: Array.isArray(parsed) ? { activities: parsed, subjects: [], topics: [], focus_sessions: [], learning_notes: [] } : parsed };
            }

            if (!val.valid) {
              showToast(val.error || 'Archivo inválido', 'error', 'var(--accent-red)');
              return;
            }

            const totalItems = Object.values(val.sanitized).reduce((sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0), 0);
            const proceed = await confirmAction({
              title: 'Restaurar respaldo',
              message: `Se restaurarán ${totalItems} elementos. Antes se guarda un respaldo automático de tu agenda actual.`,
              confirmLabel: 'Restaurar'
            });
            if (!proceed) {
              importFile.value = '';
              return;
            }

            // 2. Respaldo automático conservando máx 2 snapshots
            savePreImportSnapshot({ activities, subjects, topics, focusSessions, learningNotes });

            // 3. Preparar cambios no destructivos con SyncCore
            if (typeof SyncCore !== 'undefined' && SyncCore.prepareMultiCollectionImportChanges) {
              const currentStores = {
                activities,
                subjects,
                topics,
                focus_sessions: focusSessions,
                learning_notes: learningNotes,
                workout_routines: loadWorkoutRoutines(),
                workouts: loadWorkouts(),
                notes: loadNotes()
              };
              const { mergedCollections, changesToEnqueue, stats } = SyncCore.prepareMultiCollectionImportChanges(
                val.sanitized,
                currentStores,
                generateUUID
              );

              if (mergedCollections.activities) saveActivities(mergedCollections.activities);
              if (mergedCollections.subjects) saveSubjects(mergedCollections.subjects);
              if (mergedCollections.topics) saveTopics(mergedCollections.topics);
              if (mergedCollections.focus_sessions) saveFocusSessions(mergedCollections.focus_sessions);
              if (mergedCollections.learning_notes) saveLearningNotes(mergedCollections.learning_notes);
              if (mergedCollections.workout_routines) saveWorkoutRoutines(mergedCollections.workout_routines);
              if (mergedCollections.workouts) saveWorkouts(mergedCollections.workouts);
              if (mergedCollections.notes) saveNotes(mergedCollections.notes);

              changesToEnqueue.forEach(ch => enqueueChange(ch));

              renderDashboard();
              renderActivityList();
              renderCalendar();
              renderDiarioGrid();
              scheduleWebAlarms();

              const msg = `Importación: ${stats.imported} importados${stats.skipped ? `, ${stats.skipped} omitidos` : ''}${stats.conflicted ? `, ${stats.conflicted} no degradados` : ''} ✓`;
              showToast(msg);
            } else {
              if (val.sanitized.activities) {
                activities = val.sanitized.activities;
                saveActivities(activities);
                activities.forEach(ch => enqueueChange(ch));
              }
              renderDashboard();
              renderActivityList();
              renderCalendar();
              renderDiarioGrid();
              scheduleWebAlarms();
              showToast(`${totalItems} elementos importados ✓`);
            }

            // 4. Sincronizar en segundo plano
            syncWithBackend();
          } catch (err) {
            console.error('Error al importar:', err);
            showToast('Error al procesar archivo JSON', 'error', 'var(--accent-red)');
          } finally {
            importFile.value = '';
          }
        };
        reader.readAsText(file);
      });
    }

    const btnClear = $('#btn-clear-data');
    if (btnClear) {
      btnClear.addEventListener('click', async () => {
        const total = activities.filter(a => a && !a.deleted_at).length;
        const ok = await confirmAction({
          title: 'Borrar todas las actividades',
          message: `Se borrarán tus ${total} actividades en este dispositivo, en el servidor y en tus otros dispositivos. Antes se descargará un respaldo JSON para que puedas recuperarlas.`,
          confirmLabel: 'Borrar todo',
          requireText: 'BORRAR'
        });
        if (!ok) return;
        downloadBackup('mi-diario-respaldo-antes-de-borrar');
        deleteAllActivitiesEverywhere();
        showToast('Actividades borradas en todos tus dispositivos', 'delete_forever', 'var(--accent-red)');
      });
    }

    const btnRestoreRoutine = $('#btn-restore-routine');
    if (btnRestoreRoutine) {
      btnRestoreRoutine.addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'Cargar rutina base',
          message: 'Se reemplazarán las actividades de esta semana por tu rutina base, en todos tus dispositivos. Las demás semanas no cambian.',
          confirmLabel: 'Cargar rutina'
        });
        if (!ok) return;
        loadBaseRoutine();
        renderActivityList();
        renderCalendar();
        showToast('Rutina base cargada ✓', 'restart_alt', 'var(--accent-teal)');
      });
    }
  }

  // Descarga un respaldo JSON de todas las colecciones (también se usa antes de borrar todo).
  function downloadBackup(prefix) {
    let exportObj;
    if (typeof SyncCore !== 'undefined' && SyncCore.exportAllCollections) {
      exportObj = SyncCore.exportAllCollections({
        activities,
        subjects,
        topics,
        focus_sessions: focusSessions,
        learning_notes: learningNotes,
        workout_routines: loadWorkoutRoutines(),
        workouts: loadWorkouts(),
        notes: loadNotes()
      });
    } else {
      exportObj = activities;
    }
    const data = JSON.stringify(exportObj, null, 2);
    const blob = new Blob([data], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${prefix}-${todayStr()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Borra todas las actividades aquí, en el servidor y en los demás dispositivos (viajan como tombstones).
  function deleteAllActivitiesEverywhere() {
    const nowIso = new Date().toISOString();
    activities.filter(a => a && !a.deleted_at).forEach(a => {
      enqueueChange({ ...a, collection: 'activities', deleted_at: nowIso, updated_at: nowIso, base_version: a.version || 1, version: (a.version || 1) + 1 });
    });
    activities = [];
    saveActivities(activities);
    renderDashboard();
    renderActivityList();
    renderCalendar();
    if (loadSession()) syncWithBackend();
  }

  // ── HTML Escaping (XSS Prevention) ──
  function escHTML(str) {
    if (typeof window !== 'undefined' && window.SyncCore && typeof window.SyncCore.escHTML === 'function') {
      return window.SyncCore.escHTML(str);
    }
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ── Study View Logic (Materias, Temas y Métricas - Fase B & D) ──
  let showArchivedSubjects = false;
  let selectedSubjectIdForDetail = null;
  let activeStudySubtab = 'subjects'; // 'subjects' | 'stats' | 'notes'

  function switchStudySubtab(tab) {
    activeStudySubtab = tab;
    const btnSubjects = $('#subtab-btn-subjects');
    const btnStats = $('#subtab-btn-stats');
    const btnNotes = $('#subtab-btn-notes');
    const panelSubjects = $('#study-subjects-panel');
    const panelStats = $('#study-stats-panel');
    const panelNotes = $('#study-notes-panel');

    btnSubjects?.classList.remove('active');
    btnStats?.classList.remove('active');
    btnNotes?.classList.remove('active');
    if (panelSubjects) panelSubjects.style.display = 'none';
    if (panelStats) panelStats.style.display = 'none';
    if (panelNotes) panelNotes.style.display = 'none';

    if (tab === 'notes') {
      btnNotes?.classList.add('active');
      if (panelNotes) panelNotes.style.display = 'block';
      renderLearningNotesView();
    } else if (tab === 'stats') {
      btnStats?.classList.add('active');
      if (panelStats) panelStats.style.display = 'block';
      renderStudyStatsView();
    } else {
      btnSubjects?.classList.add('active');
      if (panelSubjects) panelSubjects.style.display = 'block';
      renderStudySubjectsView();
    }
  }

  function renderSafeMarkdown(text) {
    if (!text) return '';
    const escaped = escHTML(text);
    return escaped
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/`(.*?)`/g, '<code style="background:var(--bg-primary); padding:2px 6px; border-radius:4px; font-size:0.85em;">$1</code>')
      .replace(/^- (.*)$/gm, '• $1')
      .replace(/\n/g, '<br/>');
  }

  function renderLearningNotesView() {
    const grid = $('#learning-notes-grid');
    if (!grid) return;

    learningNotes = loadLearningNotes();
    subjects = loadSubjects();

    // Populate subject filter
    const subFilter = $('#notes-subject-filter');
    if (subFilter) {
      const activeSubs = subjects.filter(s => s && !s.deleted_at && !s.archived);
      const currentVal = subFilter.value;
      subFilter.innerHTML = '<option value="">Todas las materias</option>' +
        activeSubs.map(s => `<option value="${escHTML(s.id)}" ${s.id === currentVal ? 'selected' : ''}>${escHTML(s.name)}</option>`).join('');
    }

    const searchQuery = ($('#notes-search-input')?.value || '').toLowerCase().trim();
    const selectedSubId = subFilter?.value || '';

    const activeNotes = learningNotes.filter(n => {
      if (!n || n.deleted_at) return false;
      if (selectedSubId && n.subject_id !== selectedSubId) return false;

      if (searchQuery) {
        const txt = ((n.learned_text || '') + ' ' + (n.questions_text || '') + ' ' + (n.next_step_text || '')).toLowerCase();
        const subName = (subjects.find(s => s.id === n.subject_id)?.name || '').toLowerCase();
        return txt.includes(searchQuery) || subName.includes(searchQuery);
      }
      return true;
    });

    if (activeNotes.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; padding: 40px 20px; text-align: center;">
          <span class="material-icons-round" style="font-size: 48px; color: var(--text-muted); opacity: 0.5;">description</span>
          <p style="margin-top: 8px; color: var(--text-secondary); font-size: 0.95rem;">No se encontraron notas de aprendizaje.</p>
          <p style="font-size: 0.82rem; color: var(--text-muted);">Completa una sesión de enfoque o haz clic en "+ Nueva Nota" para registrar tus avances.</p>
        </div>
      `;
      return;
    }

    // Sort newest first
    activeNotes.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

    grid.innerHTML = activeNotes.map(n => {
      const sub = subjects.find(s => s.id === n.subject_id);
      const subName = sub ? sub.name : 'Sin Materia';
      const dateStr = (n.created_at || '').substring(0, 10) || 'Hoy';

      const compStars = '★'.repeat(n.comprehension_level || 4) + '☆'.repeat(5 - (n.comprehension_level || 4));
      const focusLight = ''.repeat(n.focus_level || 4);

      return `
        <div class="card-taskly" data-note-id="${escHTML(n.id)}" style="display:flex; flex-direction:column; justify-content:space-between; gap:12px;">
          <div>
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:8px;">
              <span class="chip-pill" style="background:var(--amarillo-suave); color:#9A6A00;">${escHTML(subName)}</span>
              <span style="font-size:0.75rem; color:var(--text-muted); font-weight:600;">${escHTML(dateStr)}</span>
            </div>

            <div style="display:flex; gap:12px; font-size:0.78rem; margin-bottom:10px; color:var(--text-secondary);">
              <span title="Nivel de comprensión: ${n.comprehension_level || 4}/5"><b style="color:var(--accent-amber);">${compStars}</b></span>
              <span title="Nivel de concentración: ${n.focus_level || 4}/5"><b>${focusLight}</b></span>
            </div>

            <div style="font-size:0.88rem; color:var(--text-primary); line-height:1.5; margin-bottom:8px;">
              <strong>Aprendizaje clave:</strong>
              <div style="margin-top:4px; background:var(--bg-primary); padding:10px; border-radius:var(--radius-sm); border:1px solid var(--border-subtle);">
                ${renderSafeMarkdown(n.learned_text || 'Sin notas registradas.')}
              </div>
            </div>

            ${n.questions_text ? `
              <div style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:6px;">
                <strong style="color:var(--accent-red);">Dudas:</strong> ${escHTML(n.questions_text)}
              </div>
            ` : ''}

            ${n.next_step_text ? `
              <div style="font-size:0.82rem; color:var(--text-secondary);">
                <strong>Próximo paso:</strong> ${escHTML(n.next_step_text)}
              </div>
            ` : ''}
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; padding-top:10px; border-top:1px solid var(--border-subtle); gap:6px; flex-wrap:wrap;">
            <div style="display:flex; gap:4px;">
              <button class="btn-outline btn-touch-target" data-action="export-note-md" data-id="${escHTML(n.id)}" title="Exportar a Markdown" style="height:34px; padding:0 8px; font-size:0.75rem;">
                <span class="material-icons-round" style="font-size:16px;">download</span> .md
              </button>
              <button class="btn-outline btn-touch-target" data-action="create-review-task" data-id="${escHTML(n.id)}" title="Crear tarea de repaso" style="height:34px; padding:0 8px; font-size:0.75rem; color:var(--accent-amber); border-color:var(--accent-amber);">
                <span class="material-icons-round" style="font-size:16px;">event_repeat</span> Repaso
              </button>
            </div>

            <div style="display:flex; gap:4px;">
              <button class="topbar-btn btn-touch-target" data-action="edit-note" data-id="${escHTML(n.id)}" title="Editar nota" style="width:34px; height:34px;">
                <span class="material-icons-round" style="font-size:18px;">edit</span>
              </button>
              <button class="topbar-btn btn-touch-target" data-action="delete-note" data-id="${escHTML(n.id)}" title="Eliminar nota" style="width:34px; height:34px; color:var(--accent-red);">
                <span class="material-icons-round" style="font-size:18px;">delete_outline</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // Attach listeners
    grid.querySelectorAll('[data-action="export-note-md"]').forEach(btn => {
      btn.addEventListener('click', () => handleExportNoteMarkdown(btn.dataset.id));
    });
    grid.querySelectorAll('[data-action="create-review-task"]').forEach(btn => {
      btn.addEventListener('click', () => handleCreateReviewTaskFromNote(btn.dataset.id));
    });
    grid.querySelectorAll('[data-action="edit-note"]').forEach(btn => {
      btn.addEventListener('click', () => openNoteModal(btn.dataset.id));
    });
    grid.querySelectorAll('[data-action="delete-note"]').forEach(btn => {
      btn.addEventListener('click', () => handleDeleteNote(btn.dataset.id));
    });
  }

  function openNoteModal(noteId = null) {
    const overlay = $('#modal-note-overlay');
    if (!overlay) return;

    subjects = loadSubjects();
    learningNotes = loadLearningNotes();

    const titleEl = $('#modal-note-title');
    const idInput = $('#note-id-input');
    const subSelect = $('#note-subject-select');
    const learnedInput = $('#note-learned-text');
    const questionsInput = $('#note-questions-text');
    const resourcesInput = $('#note-resources-text');
    const nextStepInput = $('#note-next-step-text');
    const compSelect = $('#note-comprehension-select');
    const focusSelect = $('#note-focus-select');
    const errorsDiv = $('#note-form-errors');

    if (errorsDiv) errorsDiv.style.display = 'none';

    if (subSelect) {
      const activeSubs = subjects.filter(s => s && !s.deleted_at && !s.archived);
      subSelect.innerHTML = '<option value="">-- Seleccionar Materia --</option>' +
        activeSubs.map(s => `<option value="${escHTML(s.id)}">${escHTML(s.name)}</option>`).join('');
    }

    if (noteId) {
      const note = learningNotes.find(n => n.id === noteId);
      if (note) {
        if (titleEl) titleEl.textContent = 'Editar Nota de Aprendizaje';
        if (idInput) idInput.value = note.id;
        if (subSelect) subSelect.value = note.subject_id || '';
        if (learnedInput) learnedInput.value = note.learned_text || '';
        if (questionsInput) questionsInput.value = note.questions_text || '';
        if (resourcesInput) resourcesInput.value = note.resources_text || '';
        if (nextStepInput) nextStepInput.value = note.next_step_text || '';
        if (compSelect) compSelect.value = String(note.comprehension_level || 4);
        if (focusSelect) focusSelect.value = String(note.focus_level || 4);
      }
    } else {
      if (titleEl) titleEl.textContent = 'Nueva Nota de Aprendizaje';
      if (idInput) idInput.value = '';
      if (subSelect) subSelect.value = selectedSubjectIdForDetail || '';
      if (learnedInput) learnedInput.value = '';
      if (questionsInput) questionsInput.value = '';
      if (resourcesInput) resourcesInput.value = '';
      if (nextStepInput) nextStepInput.value = '';
      if (compSelect) compSelect.value = '4';
      if (focusSelect) focusSelect.value = '4';
    }

    overlay.classList.add('open');
  }

  function closeNoteModal() {
    const overlay = $('#modal-note-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function handleSaveNote() {
    const idInput = $('#note-id-input');
    const subSelect = $('#note-subject-select');
    const learnedInput = $('#note-learned-text');
    const questionsInput = $('#note-questions-text');
    const resourcesInput = $('#note-resources-text');
    const nextStepInput = $('#note-next-step-text');
    const compSelect = $('#note-comprehension-select');
    const focusSelect = $('#note-focus-select');
    const errorsDiv = $('#note-form-errors');

    const noteId = idInput?.value || null;
    const subjectId = subSelect?.value || null;
    const learnedText = learnedInput?.value.trim() || '';

    if (!subjectId) {
      if (errorsDiv) {
        errorsDiv.textContent = 'Selecciona una materia para la nota.';
        errorsDiv.style.display = 'block';
      }
      return;
    }

    if (!learnedText) {
      if (errorsDiv) {
        errorsDiv.textContent = 'El campo "¿Qué aprendiste?" es obligatorio.';
        errorsDiv.style.display = 'block';
      }
      return;
    }

    learningNotes = loadLearningNotes();
    const now = new Date().toISOString();

    if (noteId) {
      const idx = learningNotes.findIndex(n => n.id === noteId);
      if (idx !== -1) {
        const existing = learningNotes[idx];
        const updated = {
          ...existing,
          subject_id: subjectId,
          learned_text: learnedText,
          questions_text: questionsInput?.value.trim() || '',
          resources_text: resourcesInput?.value.trim() || '',
          next_step_text: nextStepInput?.value.trim() || '',
          comprehension_level: Number(compSelect?.value || 4),
          focus_level: Number(focusSelect?.value || 4),
          updated_at: now,
          version: (existing.version || 1) + 1,
          base_version: existing.version || 1
        };
        learningNotes[idx] = updated;
        saveLearningNotes(learningNotes);
        enqueueChange({ ...updated, collection: 'learning_notes' });
        showToast('Nota de aprendizaje actualizada ✓');
      }
    } else {
      const newNote = {
        id: uid(),
        session_id: null,
        activity_id: null,
        subject_id: subjectId,
        topic_ids: [],
        learned_text: learnedText,
        questions_text: questionsInput?.value.trim() || '',
        resources_text: resourcesInput?.value.trim() || '',
        next_step_text: nextStepInput?.value.trim() || '',
        comprehension_level: Number(compSelect?.value || 4),
        focus_level: Number(focusSelect?.value || 4),
        version: 1,
        created_at: now,
        updated_at: now,
        deleted_at: null
      };
      learningNotes.push(newNote);
      saveLearningNotes(learningNotes);
      enqueueChange({ ...newNote, collection: 'learning_notes' });
      const reviews = scheduleSpacedReviewsForNote(newNote);
      showToast(reviews ? `Nota creada ✓ · ${reviews} repasos programados (1, 3, 7 y 21 días)` : 'Nota de aprendizaje creada ✓');
    }

    closeNoteModal();
    renderLearningNotesView();
    syncWithBackend();
  }

  async function handleDeleteNote(noteId) {
    learningNotes = loadLearningNotes();
    if (!learningNotes.some(n => n.id === noteId)) return;
    if (!await confirmAction({ title: 'Eliminar nota', message: 'La nota de aprendizaje se eliminará en todos tus dispositivos.', confirmLabel: 'Eliminar' })) return;
    learningNotes = loadLearningNotes();
    const idx = learningNotes.findIndex(n => n.id === noteId);
    if (idx === -1) return;

    const existing = learningNotes[idx];
    const now = new Date().toISOString();
    const tombstone = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      base_version: existing.version || 1
    };
    learningNotes[idx] = tombstone;
    saveLearningNotes(learningNotes);
    enqueueChange({ ...tombstone, collection: 'learning_notes' });
    showToast('Nota eliminada ✓');

    renderLearningNotesView();
    syncWithBackend();
  }

  function escapeMarkdownHtml(text) {
    if (!text) return '';
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function stripHtmlTags(text) {
    if (!text) return '';
    return String(text).replace(/<[^>]*>?/gm, '').trim();
  }

  function handleExportNoteMarkdown(noteId) {
    learningNotes = loadLearningNotes();
    subjects = loadSubjects();
    topics = loadTopics();
    const note = learningNotes.find(n => n.id === noteId);
    if (!note) return;

    const sub = subjects.find(s => s.id === note.subject_id);
    const subName = sub ? sub.name : 'Materia';
    const dateStr = (note.created_at || '').substring(0, 10);

    const learnedEscaped = escapeMarkdownHtml(note.learned_text || 'Sin registro');
    const questionsEscaped = escapeMarkdownHtml(note.questions_text || '');
    const resourcesEscaped = escapeMarkdownHtml(note.resources_text || '');
    const nextStepEscaped = escapeMarkdownHtml(note.next_step_text || '');

    const mdContent = `# Nota de Aprendizaje: ${escapeMarkdownHtml(subName)}
**Fecha:** ${dateStr}
**Comprensión:** ${note.comprehension_level || 4}/5 ★
**Concentración:** ${note.focus_level || 4}/5 

---

## Qué aprendí / avances
${learnedEscaped}

${questionsEscaped ? `## Dudas / Preguntas pendientes\n${questionsEscaped}\n` : ''}
${resourcesEscaped ? `## Recursos y referencias\n${resourcesEscaped}\n` : ''}
${nextStepEscaped ? `## Próximo paso\n${nextStepEscaped}\n` : ''}
`;

    const blob = new Blob([mdContent], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nota_${subName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${dateStr}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast('Nota descargada como Markdown (.md) ✓', 'download', 'var(--accent-teal)');
  }

  // "Materia - temas" (o la fecha de la nota si no tiene temas) para titular sus repasos.
  function noteReviewLabel(note) {
    subjects = loadSubjects();
    topics = loadTopics();
    const sub = subjects.find(s => s.id === note.subject_id);
    const subName = sub ? sub.name : 'Sin materia';
    let subtopicOrDate = (note.created_at || new Date().toISOString()).substring(0, 10);
    if (note.topic_ids && note.topic_ids.length > 0) {
      const matched = topics.filter(t => note.topic_ids.includes(t.id));
      if (matched.length > 0) subtopicOrDate = matched.map(t => t.name).join(', ');
    }
    return `${subName} - ${subtopicOrDate}`;
  }

  function buildReviewActivity(note, title, dateStr) {
    const cleanLearned = stripHtmlTags(note.learned_text || '');
    const cleanQuestions = stripHtmlTags(note.questions_text || 'Ninguna');
    return {
      id: uid(),
      title,
      date: dateStr,
      startTime: '09:00',
      endTime: '10:00',
      description: `Repaso de nota de aprendizaje.\n\nPuntos a revisar:\n${cleanLearned}\n\nDudas pendientes:\n${cleanQuestions}`,
      priority: 'high',
      tags: ['repaso', 'estudio'],
      completed: false,
      updated_at: new Date().toISOString(),
      version: 1
    };
  }

  // Repaso espaciado automático (1, 3, 7 y 21 días). Se desactiva en Ajustes → "Repaso espaciado".
  function scheduleSpacedReviewsForNote(note) {
    settings = loadSettings();
    if (settings.spacedReview === false || typeof FocusCore === 'undefined' || !FocusCore.planSpacedReviews) return 0;
    const plan = FocusCore.planSpacedReviews(todayStr(), noteReviewLabel(note));
    if (!plan.length) return 0;
    activities = loadActivities();
    plan.forEach(r => {
      const act = buildReviewActivity(note, r.title, r.date);
      activities.push(act);
      enqueueChange({ ...act, collection: 'activities' });
    });
    saveActivities(activities);
    renderActivityList();
    return plan.length;
  }

  function handleCreateReviewTaskFromNote(noteId) {
    learningNotes = loadLearningNotes();
    const note = learningNotes.find(n => n.id === noteId || n.activity_id === noteId);
    if (!note) return;

    // Fecha programada: mañana
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dateStr = toDateStr(tomorrow);

    activities = loadActivities();
    const newAct = buildReviewActivity(note, `Repaso: ${noteReviewLabel(note)}`, dateStr);

    activities.push(newAct);
    saveActivities(activities);
    enqueueChange({ ...newAct, collection: 'activities' });
    showToast(`Tarea de repaso programada para ${dateStr}`);
    renderActivityList();
    syncWithBackend();
  }

  function renderStudyStatsView() {
    const container = $('#study-stats-container');
    if (!container) return;

    focusSessions = loadFocusSessions();
    subjects = loadSubjects();
    topics = loadTopics();

    if (typeof StatsCore === 'undefined' || !StatsCore.generateFullStatsReport) {
      container.innerHTML = `<p class="empty-state">StatsCore no disponible.</p>`;
      return;
    }

    const settings = loadSettings();
    const dailyGoalMins = Number(settings.dailyStudyGoalMinutes) || 60;
    const streakThresholdMins = Number(settings.streakThresholdMinutes) || 15;

    const report = StatsCore.generateFullStatsReport(focusSessions, subjects, topics, {
      dailyGoalMinutes: dailyGoalMins,
      minStreakMinutes: streakThresholdMins
    });

    const deltaClass = report.comparison.status || 'neutral';
    const deltaText = report.comparison.formatted_text || '';

    // SVG Heatmap generator (Matriz Semanal 7 días x 24 horas)
    const daysLabels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
    const heatmap = report.heatmap;
    let maxCellSec = 1;
    for (let d = 0; d < 7; d++) {
      for (let h = 0; h < 24; h++) {
        if (heatmap[d][h] > maxCellSec) maxCellSec = heatmap[d][h];
      }
    }

    let heatmapCellsSvg = '';
    const cellSize = 16;
    const cellGap = 3;
    const labelWidth = 34;
    const topHeaderHeight = 20;

    // Header hours (0..23)
    let hoursHeaderSvg = '';
    for (let h = 0; h < 24; h += 3) {
      const x = labelWidth + h * (cellSize + cellGap);
      hoursHeaderSvg += `<text x="${x}" y="14" font-size="10" fill="var(--text-muted)" font-family="sans-serif">${String(h).padStart(2, '0')}h</text>`;
    }

    for (let d = 0; d < 7; d++) {
      const y = topHeaderHeight + d * (cellSize + cellGap);
      heatmapCellsSvg += `<text x="0" y="${y + 12}" font-size="11" fill="var(--text-secondary)" font-family="sans-serif">${daysLabels[d]}</text>`;
      for (let h = 0; h < 24; h++) {
        const x = labelWidth + h * (cellSize + cellGap);
        const sec = heatmap[d][h];
        const mins = Math.round(sec / 60);
        const ratio = sec > 0 ? Math.min(1, Math.max(0.2, sec / maxCellSec)) : 0;
        const fill = sec === 0 ? 'var(--bg-primary)' : `rgba(245, 184, 46, ${ratio.toFixed(2)})`;
        const border = sec === 0 ? 'var(--border-color)' : 'transparent';
        heatmapCellsSvg += `
          <rect x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="3" fill="${fill}" stroke="${border}" stroke-width="1">
            <title>${daysLabels[d]} ${h}:00 - ${mins} min de enfoque</title>
          </rect>
        `;
      }
    }

    const svgWidth = labelWidth + 24 * (cellSize + cellGap);
    const svgHeight = topHeaderHeight + 7 * (cellSize + cellGap);

    // Ciclo 15->14 Calendar Heatmap
    const cycleHeat = report.cycle_heatmap;
    const cycleDaysHtml = (cycleHeat && cycleHeat.days) ? cycleHeat.days.map(d => {
      const levelColors = [
        'var(--bg-primary)',
        'rgba(245, 184, 46, 0.35)',
        'rgba(245, 184, 46, 0.65)',
        'rgba(245, 184, 46, 0.85)',
        'var(--accent-teal)'
      ];
      const fill = levelColors[d.level] || levelColors[0];
      const isTodayBorder = d.is_today ? 'border: 2px solid var(--accent-primary);' : 'border: 1px solid var(--border-color);';
      return `
        <div class="cycle-heat-cell" style="background:${fill}; ${isTodayBorder}" title="${d.date}: ${d.minutes} min (${(d.minutes/60).toFixed(1)}h)">
          <span class="cycle-heat-day-num">${d.day_of_month}</span>
        </div>
      `;
    }).join('') : '';

    // Barras de 7 y 30 días
    const bars7d = report.daily_bars_7d;
    const maxBarMins = Math.max(60, (bars7d && bars7d.max_minutes) || 60);
    const bars7dHtml = (bars7d && bars7d.series) ? bars7d.series.map(b => {
      const heightPct = Math.min(100, Math.round((b.minutes / maxBarMins) * 100));
      return `
        <div class="daily-bar-col" title="${b.label}: ${b.minutes} min (${b.hours}h)">
          <div class="daily-bar-track">
            <div class="daily-bar-fill" style="height: ${heightPct}%; background: ${b.is_today ? 'var(--accent-teal)' : 'var(--accent-primary)'};"></div>
          </div>
          <span class="daily-bar-label ${b.is_today ? 'is-today' : ''}">${escHTML(b.day_name)}<br/><b>${b.day_number}</b></span>
        </div>
      `;
    }).join('') : '';

    const bars30d = report.daily_bars_30d;
    const maxBarMins30 = Math.max(60, (bars30d && bars30d.max_minutes) || 60);
    const bars30dHtml = (bars30d && bars30d.series) ? bars30d.series.map(b => {
      const heightPct = Math.min(100, Math.round((b.minutes / maxBarMins30) * 100));
      return `
        <div class="daily-bar-col" style="min-width: 14px;" title="${b.label}: ${b.minutes} min (${b.hours}h)">
          <div class="daily-bar-track" style="max-width: 12px;">
            <div class="daily-bar-fill" style="height: ${heightPct}%; background: ${b.is_today ? 'var(--accent-teal)' : 'var(--accent-primary)'};"></div>
          </div>
          <span class="daily-bar-label ${b.is_today ? 'is-today' : ''}" style="font-size:0.6rem;"><b>${b.day_number}</b></span>
        </div>
      `;
    }).join('') : '';

    container.innerHTML = `
      <!-- KPI CARDS -->
      <div class="stats-kpi-grid">
        <div class="stats-kpi-card">
          <div class="stats-kpi-header">
            <span>Hoy</span>
            <span class="material-icons-round" style="color:var(--accent-teal);">today</span>
          </div>
          <div class="stats-kpi-val" id="stats-val-today">${report.periods.today_hours}h</div>
          <div class="stats-kpi-sub" style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;">
            <span>${report.periods.today_minutes} minutos</span>
            ${deltaText ? `<span class="stats-kpi-delta ${deltaClass}" id="stats-delta-comparison">${escHTML(deltaText)}</span>` : ''}
          </div>
        </div>

        <div class="stats-kpi-card">
          <div class="stats-kpi-header">
            <span>Esta Semana (L-D)</span>
            <span class="material-icons-round" style="color:var(--accent-primary);">calendar_view_week</span>
          </div>
          <div class="stats-kpi-val" id="stats-val-week">${report.periods.week_hours}h</div>
          <div class="stats-kpi-sub">${report.periods.week_minutes} minutos acumulados</div>
        </div>

        <div class="stats-kpi-card">
          <div class="stats-kpi-header">
            <span>Ciclo 15 al 14</span>
            <span class="material-icons-round" style="color:var(--accent-purple);">event_repeat</span>
          </div>
          <div class="stats-kpi-val" id="stats-val-cycle">${report.periods.cycle_hours}h</div>
          <div class="stats-kpi-sub">${report.periods.cycle_start} al ${report.periods.cycle_end}</div>
        </div>

        <div class="stats-kpi-card">
          <div class="stats-kpi-header">
            <span>Racha de Estudio</span>
            <span class="material-icons-round" style="color:var(--accent-amber);">local_fire_department</span>
          </div>
          <div class="stats-kpi-val" id="stats-val-streak">${report.streak.current_streak} días</div>
          <div class="stats-kpi-sub">
            Récord: ${report.streak.best_streak}d | ${report.streak.today_qualifies ? '✓ Hoy calificado' : 'Pendiente hoy'}
          </div>
        </div>
      </div>

      <!-- ROW 1: Meta Diaria y Medias Diarias -->
      <div class="stats-section-row">
        <div class="stats-panel-card">
          <h3>
            <span class="material-icons-round" style="color:var(--accent-teal);">flag</span>
            <span>Meta Diaria de Enfoque</span>
          </h3>
          <div style="display:flex; align-items:center; gap:20px; flex-wrap:wrap;">
            <div style="width:100px; height:100px; position:relative; display:flex; align-items:center; justify-content:center;">
              <svg width="100" height="100" viewBox="0 0 36 36" style="transform: rotate(-90deg);">
                <path d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="var(--bg-primary)" stroke-width="3.5" />
                <path d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831" fill="none" stroke="var(--accent-teal)" stroke-width="3.5" stroke-dasharray="${report.daily_goal.progress_percent}, 100" stroke-linecap="round" />
              </svg>
              <div style="position:absolute; font-weight:800; font-size:1.1rem; color:var(--text-primary);">
                ${report.daily_goal.progress_percent}%
              </div>
            </div>
            <div>
              <div style="font-size:1.2rem; font-weight:700; color:var(--text-primary); margin-bottom:4px;">
                ${report.daily_goal.current_minutes} / ${report.daily_goal.goal_minutes} min
              </div>
              <p style="font-size:0.82rem; color:var(--text-secondary); margin:0;">
                ${report.daily_goal.is_completed ? '¡Meta diaria alcanzada!' : `Faltan ${Math.max(0, report.daily_goal.goal_minutes - report.daily_goal.current_minutes)} min para completar tu objetivo.`}
              </p>
            </div>
          </div>
        </div>

        <div class="stats-panel-card">
          <h3>
            <span class="material-icons-round" style="color:var(--accent-primary);">trending_up</span>
            <span>Medias Diarias de Estudio</span>
          </h3>
          <table class="stats-table">
            <thead>
              <tr>
                <th>Periodo</th>
                <th class="num">Todos los días</th>
                <th class="num">Días con estudio</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>Últimos 7 días</strong></td>
                <td class="num">${report.averages.last_7_days.avg_all_days_minutes} min/d</td>
                <td class="num" style="color:var(--accent-teal);">${report.averages.last_7_days.avg_active_days_minutes} min/d</td>
              </tr>
              <tr>
                <td><strong>Últimos 30 días</strong></td>
                <td class="num">${report.averages.last_30_days.avg_all_days_minutes} min/d</td>
                <td class="num" style="color:var(--accent-teal);">${report.averages.last_30_days.avg_active_days_minutes} min/d</td>
              </tr>
              <tr>
                <td><strong>Histórico Global</strong></td>
                <td class="num">${report.averages.global.avg_all_days_minutes} min/d</td>
                <td class="num" style="color:var(--accent-teal);">${report.averages.global.avg_active_days_minutes} min/d</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- ROW 2: Barras Diarias (7d) y Calendario Ciclo (15->14) -->
      <div class="stats-section-row">
        <div class="stats-panel-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
            <h3 style="margin-bottom:0;">
              <span class="material-icons-round" style="color:var(--accent-teal);">bar_chart</span>
              <span>Actividad Diaria</span>
            </h3>
            <div class="stats-bars-toggle" style="display:flex; gap:4px; background:var(--bg-primary); padding:3px; border-radius:var(--radius-sm); border:1px solid var(--border-color);">
              <button type="button" class="btn-subtab active" id="btn-bars-7d" onclick="document.getElementById('bars-7d-wrap').style.display='flex'; document.getElementById('bars-30d-wrap').style.display='none'; this.classList.add('active'); document.getElementById('btn-bars-30d').classList.remove('active');" style="padding:3px 8px; font-size:0.75rem;">7 Días</button>
              <button type="button" class="btn-subtab" id="btn-bars-30d" onclick="document.getElementById('bars-7d-wrap').style.display='none'; document.getElementById('bars-30d-wrap').style.display='flex'; this.classList.add('active'); document.getElementById('btn-bars-7d').classList.remove('active');" style="padding:3px 8px; font-size:0.75rem;">30 Días</button>
            </div>
          </div>
          <div class="daily-bars-wrap" id="bars-7d-wrap">
            ${bars7dHtml}
          </div>
          <div class="daily-bars-wrap" id="bars-30d-wrap" style="display:none; gap:4px;">
            ${bars30dHtml}
          </div>
          <table class="sr-only">
            <caption>Actividad de estudio diaria de los últimos 7 días</caption>
            <thead><tr><th>Fecha</th><th>Minutos</th><th>Horas</th></tr></thead>
            <tbody>
              ${(bars7d && bars7d.series) ? bars7d.series.map(b => `<tr><td>${b.date}</td><td>${b.minutes}</td><td>${b.hours}</td></tr>`).join('') : ''}
            </tbody>
          </table>
          <table class="sr-only">
            <caption>Actividad de estudio diaria de los últimos 30 días</caption>
            <thead><tr><th>Fecha</th><th>Minutos</th><th>Horas</th></tr></thead>
            <tbody>
              ${(bars30d && bars30d.series) ? bars30d.series.map(b => `<tr><td>${b.date}</td><td>${b.minutes}</td><td>${b.hours}</td></tr>`).join('') : ''}
            </tbody>
          </table>
        </div>

        <div class="stats-panel-card">
          <h3>
            <span class="material-icons-round" style="color:var(--accent-purple);">calendar_month</span>
            <span>Mapa del Ciclo (${report.periods.cycle_start} al ${report.periods.cycle_end})</span>
          </h3>
          <div class="cycle-heat-grid">
            ${cycleDaysHtml}
          </div>
          <div class="cycle-heat-legend">
            <span>0m</span>
            <span style="display:inline-block; width:12px; height:12px; background:var(--bg-primary); border:1px solid var(--border-color); border-radius:2px;" title="0 min"></span>
            <span style="display:inline-block; width:12px; height:12px; background:rgba(245, 184, 46, 0.35); border-radius:2px;" title="1-30 min"></span>
            <span style="display:inline-block; width:12px; height:12px; background:rgba(245, 184, 46, 0.65); border-radius:2px;" title="31-60 min"></span>
            <span style="display:inline-block; width:12px; height:12px; background:rgba(245, 184, 46, 0.85); border-radius:2px;" title="61-120 min"></span>
            <span style="display:inline-block; width:12px; height:12px; background:var(--accent-teal); border-radius:2px;" title=">120 min"></span>
            <span>>2h</span>
          </div>
          <table class="sr-only">
            <caption>Mapa de calor del ciclo de estudio (${report.periods.cycle_start} al ${report.periods.cycle_end})</caption>
            <thead><tr><th>Fecha</th><th>Minutos</th></tr></thead>
            <tbody>
              ${(cycleHeat && cycleHeat.days) ? cycleHeat.days.map(d => `<tr><td>${d.date}</td><td>${d.minutes}</td></tr>`).join('') : ''}
            </tbody>
          </table>
        </div>
      </div>

      <!-- ROW 3: Heatmap 7x24 y Franja Pico -->
      <div class="stats-section-row">
        <div class="stats-panel-card" style="grid-column: 1 / -1;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:12px;">
            <h3 style="margin-bottom:0;">
              <span class="material-icons-round" style="color:var(--accent-teal);">grid_view</span>
              <span>Matriz Semanal de Enfoque (7 días × 24 horas)</span>
            </h3>
            <div class="best-slot-badge" style="font-size:0.82rem; color:var(--text-secondary); background:var(--bg-primary); padding:6px 12px; border-radius:var(--radius-sm); border:1px solid var(--border-color);">
              <span style="color:var(--accent-teal); font-weight:700;">★ Franja más productiva:</span>
              <span style="margin-left:4px;">${report.best_time_slots.best_2h_slot} (${Math.round(report.best_time_slots.best_2h_seconds / 60)} min)</span>
            </div>
          </div>
          <div class="heatmap-scroll-wrap" tabindex="0" role="region" aria-label="Matriz de concentración horaria por día">
            <svg class="heatmap-svg" viewBox="0 0 ${svgWidth} ${svgHeight}">
              ${hoursHeaderSvg}
              ${heatmapCellsSvg}
            </svg>
          </div>
        </div>
      </div>

      <!-- ROW 4: Distribución por Materias y Estado de Sesiones -->
      <div class="stats-section-row">
        <div class="stats-panel-card">
          <h3>
            <span class="material-icons-round" style="color:var(--accent-purple);">pie_chart</span>
            <span>Distribución por Materia</span>
          </h3>
          ${report.subjects_distribution.subjects.length === 0 ? '<p class="empty-state">No hay sesiones de estudio registradas.</p>' : `
            <div>
              ${report.subjects_distribution.subjects.map(sub => `
                <div class="subject-dist-item">
                  <div class="subject-dist-header">
                    <span class="subject-dist-name">
                      <span class="tone-dot tone-${subjectTone(sub)}"></span>
                      <span>${escHTML(sub.name)}</span>
                    </span>
                    <span class="subject-dist-pct">${sub.hours}h (${sub.percentage}%)</span>
                  </div>
                  <div class="subject-dist-bar-track">
                    <div class="subject-dist-bar-fill tone-${subjectTone(sub)}" style="width:${sub.percentage}%;"></div>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <div class="stats-panel-card">
          <h3>
            <span class="material-icons-round" style="color:var(--accent-teal);">done_all</span>
            <span>Tasa de Finalización</span>
          </h3>
          <div style="display:flex; flex-direction:column; gap:16px;">
            <div>
              <div style="display:flex; justify-content:space-between; font-size:0.85rem; margin-bottom:6px;">
                <span style="color:var(--text-primary); font-weight:700;">✓ Completadas: ${report.session_status.completed_percent}%</span>
                <span style="color:var(--text-muted); font-weight:700;">✕ Abandonadas: ${report.session_status.abandoned_percent}%</span>
              </div>
              <div style="height:12px; display:flex; border-radius:6px; overflow:hidden; background:var(--bg-primary);">
                <div style="width:${report.session_status.completed_percent}%; background:var(--accent-amber); transition:width 0.3s ease;"></div>
                <div style="width:${report.session_status.abandoned_percent}%; background:var(--text-muted); transition:width 0.3s ease;"></div>
              </div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; text-align:center;">
              <div style="background:var(--bg-primary); padding:10px; border-radius:var(--radius-sm); border:1px solid var(--border-color);">
                <div style="font-size:1.3rem; font-weight:800; color:var(--text-primary);">${report.session_status.completed_count}</div>
                <div style="font-size:0.75rem; color:var(--text-muted);">Completadas</div>
              </div>
              <div style="background:var(--bg-primary); padding:10px; border-radius:var(--radius-sm); border:1px solid var(--border-color);">
                <div style="font-size:1.3rem; font-weight:800; color:var(--text-muted);">${report.session_status.abandoned_count}</div>
                <div style="font-size:0.75rem; color:var(--text-muted);">Abandonadas</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderStudyView() {
    if (activeStudySubtab === 'stats') {
      renderStudyStatsView();
      return;
    }
    renderStudySubjectsView();
  }

  function renderStudySubjectsView() {
    subjects = loadSubjects();
    topics = loadTopics();
    focusSessions = loadFocusSessions();
    learningNotes = loadLearningNotes();

    const meta = kindMeta();
    const activeSubjects = subjects.filter(s => s && !s.deleted_at && subjectKind(s) === studyKind);
    const visibleSubjects = activeSubjects.filter(s => showArchivedSubjects ? true : !s.archived);
    // Sesiones de esta sección (las de estudio incluyen las que no tienen materia).
    const kindIds = new Set(activeSubjects.map(s => s.id));
    const allSubjectIds = new Set(subjects.filter(s => s && !s.deleted_at).map(s => s.id));
    const kindSessions = focusSessions.filter(f => f && (kindIds.has(f.subject_id) ||
      (studyKind === 'study' && (!f.subject_id || !allSubjectIds.has(f.subject_id)))));

    // Stats calculations
    const activeNonArchivedCount = activeSubjects.filter(s => !s.archived).length;
    let totalStudySeconds = 0;
    kindSessions.forEach(f => {
      if (f && !f.deleted_at) {
        totalStudySeconds += Number(f.effective_seconds) || 0;
      }
    });
    const totalHours = (totalStudySeconds / 3600).toFixed(1) + 'h';

    let todayStudySeconds = 0;
    if (typeof StatsCore !== 'undefined' && StatsCore.aggregateDailyTotals) {
      const dMap = StatsCore.aggregateDailyTotals(kindSessions);
      const todayStr = new Date().toISOString().slice(0, 10);
      todayStudySeconds = (dMap[todayStr] && dMap[todayStr].effective_seconds) || 0;
    }
    const todayMinutes = Math.round(todayStudySeconds / 60);

    let totalWeeklyGoalMinutes = 0;
    activeSubjects.filter(s => !s.archived).forEach(s => {
      totalWeeklyGoalMinutes += Number(s.weekly_goal_minutes) || 0;
    });
    const totalGoalHours = (totalWeeklyGoalMinutes / 60).toFixed(1) + 'h';

    const statCountEl = $('#study-stat-active-count');
    if (statCountEl) statCountEl.textContent = activeNonArchivedCount;
    const statTodayMinsEl = $('#study-stat-today-minutes');
    if (statTodayMinsEl) statTodayMinsEl.textContent = `${todayMinutes} min`;
    const statHoursEl = $('#study-stat-total-hours');
    if (statHoursEl) statHoursEl.textContent = totalHours;
    const statGoalEl = $('#study-stat-weekly-goal');
    if (statGoalEl) statGoalEl.textContent = totalGoalHours;

    const grid = $('#subjects-grid');
    if (!grid) return;


    if (visibleSubjects.length === 0) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 40px 20px; background: var(--bg-card); border-radius: var(--radius-md); border: 1px dashed var(--border-medium);">
          <span class="material-icons-round" style="font-size: 48px; color: var(--text-muted); margin-bottom: 12px;">${meta.icon}</span>
          <h3 style="font-size: 1.1rem; color: var(--text-primary); margin-bottom: 6px;">${escHTML(meta.empty)}${studyKind === 'study' && !showArchivedSubjects ? ' activas' : ''}</h3>
          <p style="font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 20px; max-width: 400px; margin-left: auto; margin-right: auto;">
            ${escHTML(meta.emptyHint)}
          </p>
          <div style="display: flex; gap: 10px; justify-content: center; flex-wrap: wrap;">
            ${studyKind === 'study' ? `<button class="btn-outline btn-touch-target" id="btn-empty-seed" style="gap: 6px; padding: 0 14px;">
              <span class="material-icons-round">auto_awesome</span>
              <span>Cargar sugeridas</span>
            </button>` : ''}
            <button class="btn-primary btn-touch-target" id="btn-empty-add" style="gap: 6px; padding: 0 16px;">
              <span class="material-icons-round">add</span>
              <span>${escHTML(meta.add)}</span>
            </button>
          </div>
        </div>
      `;
      $('#btn-empty-seed')?.addEventListener('click', handleSeedSubjects);
      $('#btn-empty-add')?.addEventListener('click', () => openSubjectModal());
      return;
    }

    grid.innerHTML = visibleSubjects.map(sub => {
      const summary = (typeof FocusCore !== 'undefined' && FocusCore.summarizeSubject)
        ? FocusCore.summarizeSubject(sub, topics, focusSessions, { todayStr: new Date().toISOString().slice(0, 10) })
        : {
            total_hours: 0,
            week_hours: 0,
            weekly_goal_minutes: sub.weekly_goal_minutes || 0,
            goal_progress_percent: 0,
            session_count: 0,
            topic_count: topics.filter(t => t.subject_id === sub.id && !t.deleted_at).length
          };

      const tone = subjectTone(sub);
      const isArchived = !!sub.archived;
      const weeklyGoalHours = ((sub.weekly_goal_minutes || 0) / 60).toFixed(1);

      return `
        <div class="subject-card subject-card--tone-${tone} ${isArchived ? 'is-archived' : ''}" data-id="${escHTML(sub.id)}">
          <div class="subject-card-header">
            <div class="subject-card-title-wrap">
              <div class="subject-card-icon tone-${tone}">
                <span class="material-icons-round">${escHTML(sub.icon || 'school')}</span>
              </div>
              <div>
                <h4 class="subject-card-title">${escHTML(sub.name || 'Sin título')}</h4>
                ${isArchived ? '<span style="font-size: 0.7rem; color: var(--accent-amber); font-weight: 600;">(Archivada)</span>' : ''}
                ${(() => { const r = typeof MatrixCore !== 'undefined' ? MatrixCore.rowForSubject(sub, diarioRows) : null; return r ? `<span class="subject-matrix-tag" title="Marca esta fila de la matriz al terminar una sesión"><span class="material-icons-round">grid_on</span>${escHTML(r.label)}</span>` : ''; })()}
              </div>
            </div>
          </div>

          <div class="subject-card-metrics">
            <div>
              <div class="subject-metric-label">${escHTML(meta.timeLabel)}</div>
              <div class="subject-metric-value">${summary.total_hours}h</div>
            </div>
            <div>
              <div class="subject-metric-label">${escHTML(meta.topics)} / Sesiones</div>
              <div class="subject-metric-value">${summary.topic_count} / ${summary.session_count}</div>
            </div>
          </div>

          ${sub.weekly_goal_minutes > 0 ? `
            <div class="subject-progress-wrap">
              <div class="subject-progress-header">
                <span>Meta semanal (${weeklyGoalHours}h)</span>
                <span>${summary.week_hours}h esta semana / ${weeklyGoalHours}h</span>
              </div>
              <div class="subject-progress-bar">
                <div class="subject-progress-fill tone-${tone}" style="width: ${Math.min(100, summary.goal_progress_percent)}%;"></div>
              </div>
            </div>
          ` : ''}

          <div class="subject-card-actions">
            <button class="btn-outline btn-touch-target" data-action="detail" data-id="${escHTML(sub.id)}" style="gap: 4px; padding: 0 12px; font-size: 0.85rem;">
              <span class="material-icons-round" style="font-size: 18px;">list_alt</span>
              <span>${escHTML(meta.topics)}</span>
            </button>
            <div style="display: flex; gap: 4px;">
              <button class="topbar-btn btn-touch-target" data-action="edit" data-id="${escHTML(sub.id)}" title="Editar materia">
                <span class="material-icons-round" style="font-size: 18px;">edit</span>
              </button>
              <button class="topbar-btn btn-touch-target" data-action="delete" data-id="${escHTML(sub.id)}" title="${isArchived ? 'Desarchivar o eliminar' : 'Archivar o eliminar'}" style="color: var(--accent-red);">
                <span class="material-icons-round" style="font-size: 18px;">${isArchived ? 'unarchive' : 'delete'}</span>
              </button>
            </div>
          </div>
        </div>
      `;
    }).join('');

    // Attach card event listeners
    grid.querySelectorAll('[data-action="detail"]').forEach(btn => {
      btn.addEventListener('click', () => openSubjectDetailModal(btn.dataset.id));
    });
    grid.querySelectorAll('[data-action="edit"]').forEach(btn => {
      btn.addEventListener('click', () => openSubjectModal(btn.dataset.id));
    });
    grid.querySelectorAll('[data-action="delete"]').forEach(btn => {
      btn.addEventListener('click', () => handleDeleteOrArchiveSubject(btn.dataset.id));
    });
  }

  function handleSeedSubjects() {
    subjects = loadSubjects();
    topics = loadTopics();

    const plan = (typeof FocusCore !== 'undefined' && FocusCore.planSeedCreation)
      ? FocusCore.planSeedCreation(subjects, topics)
      : { subjects: [], topics: [] };

    plan.subjects.forEach(seedSub => {
      const existsIdx = subjects.findIndex(s => s.id === seedSub.id);
      if (existsIdx === -1) {
        subjects.push(seedSub);
      }
      enqueueChange({ ...seedSub, collection: 'subjects' });
    });

    plan.topics.forEach(seedTopic => {
      const existsIdx = topics.findIndex(t => t.id === seedTopic.id);
      if (existsIdx === -1) {
        topics.push(seedTopic);
      }
      enqueueChange({ ...seedTopic, collection: 'topics' });
    });

    saveSubjects(subjects);
    saveTopics(topics);
    renderStudyView();
    showToast('Materias sugeridas creadas con éxito', 'check_circle', 'var(--accent-teal)');
    syncWithBackend();
  }

  function openSubjectModal(subjectId = null) {
    const overlay = $('#subject-modal-overlay');
    if (!overlay) return;
    const titleEl = $('#modal-subject-title');
    const idInput = $('#subject-id-input');
    const nameInput = $('#subject-name-input');
    const iconInput = $('#subject-icon-input');
    const goalInput = $('#subject-goal-input');
    const errorsDiv = $('#subject-form-errors');
    const rowInput = $('#subject-matrix-row-input');
    const meta = kindMeta();
    if (errorsDiv) {
      errorsDiv.textContent = '';
      errorsDiv.style.display = 'none';
    }
    if (nameInput) nameInput.placeholder = meta.placeholder;
    if (rowInput) {
      rowInput.innerHTML = '<option value="">Automático (por nombre)</option>' +
        diarioRows.map(r => `<option value="${escHTML(r.label)}">${escHTML(r.label)}</option>`).join('');
      const existing = subjectId ? subjects.find(s => s.id === subjectId) : null;
      const wanted = existing ? (existing.matrix_row || '') : meta.defaultRow;
      const match = wanted && typeof MatrixCore !== 'undefined' ? MatrixCore.findRowByLabel(diarioRows, wanted) : null;
      rowInput.value = match ? match.label : '';
    }
    if (subjectId) {
      const sub = subjects.find(s => s.id === subjectId);
      if (sub) {
        if (titleEl) titleEl.textContent = STUDY_KIND_META[subjectKind(sub)].edit;
        if (idInput) idInput.value = sub.id;
        if (nameInput) nameInput.value = sub.name || '';
        if (iconInput) iconInput.value = sub.icon || 'school';
        if (goalInput) goalInput.value = sub.weekly_goal_minutes !== undefined ? sub.weekly_goal_minutes : 180;
      }
    } else {
      if (titleEl) titleEl.textContent = meta.add;
      if (idInput) idInput.value = '';
      if (nameInput) nameInput.value = '';
      if (iconInput) iconInput.value = meta.defaultIcon;
      if (goalInput) goalInput.value = '180';
    }

    overlay.classList.add('open');
  }

  function closeSubjectModal() {
    const overlay = $('#subject-modal-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function handleSaveSubject() {
    const idInput = $('#subject-id-input');
    const nameInput = $('#subject-name-input');
    const iconInput = $('#subject-icon-input');
    const goalInput = $('#subject-goal-input');
    const errorsDiv = $('#subject-form-errors');

    const subjectId = idInput?.value ? idInput.value : null;
    const name = nameInput ? nameInput.value.trim() : '';
    // El color ya no se elige (paleta fija); se conserva el guardado para no reescribir datos.
    const previous = subjectId ? loadSubjects().find(s => s.id === subjectId) : null;
    const color = (previous && previous.color) || '#F5B82E';
    const icon = iconInput ? iconInput.value : 'school';
    const weeklyGoal = goalInput ? parseInt(goalInput.value, 10) : 0;
    const matrixRow = $('#subject-matrix-row-input')?.value || '';
    const data = {
      name,
      color,
      icon,
      weekly_goal_minutes: isNaN(weeklyGoal) ? 0 : weeklyGoal
    };

    subjects = loadSubjects();

    if (typeof FocusCore !== 'undefined' && FocusCore.validateSubjectForm) {
      const validation = FocusCore.validateSubjectForm(data, subjects, subjectId);
      if (!validation.valid) {
        if (errorsDiv) {
          errorsDiv.innerHTML = validation.errors.map(e => `<div>• ${escHTML(e)}</div>`).join('');
          errorsDiv.style.display = 'block';
        }
        return;
      }
    }

    const now = new Date().toISOString();

    if (subjectId) {
      const idx = subjects.findIndex(s => s.id === subjectId);
      if (idx !== -1) {
        const existing = subjects[idx];
        const updated = {
          ...existing,
          name: data.name,
          color: data.color,
          icon: data.icon,
          weekly_goal_minutes: data.weekly_goal_minutes,
          kind: subjectKind(existing),
          matrix_row: matrixRow,
          updated_at: now,
          base_version: existing.version || 1
        };
        subjects[idx] = updated;
        saveSubjects(subjects);
        enqueueChange({ ...updated, collection: 'subjects' });
        showToast('Cambios guardados ✓');
      }
    } else {
      const newSub = {
        id: uid(),
        name: data.name,
        color: data.color,
        icon: data.icon,
        weekly_goal_minutes: data.weekly_goal_minutes,
        kind: studyKind,
        matrix_row: matrixRow,
        archived: 0,
        version: 1,
        created_at: now,
        updated_at: now,
        deleted_at: null
      };
      subjects.push(newSub);
      saveSubjects(subjects);
      enqueueChange({ ...newSub, collection: 'subjects' });
      showToast(`"${data.name}" creado ✓`);
    }

    closeSubjectModal();
    renderStudyView();
    if (selectedSubjectIdForDetail) {
      renderSubjectDetailContent(selectedSubjectIdForDetail);
    }
    syncWithBackend();
  }

  function openSubjectDetailModal(subjectId) {
    selectedSubjectIdForDetail = subjectId;
    const overlay = $('#subject-detail-overlay');
    if (!overlay) return;
    renderSubjectDetailContent(subjectId);
    overlay.classList.add('open');
  }

  function closeSubjectDetailModal() {
    const overlay = $('#subject-detail-overlay');
    if (overlay) overlay.classList.remove('open');
    selectedSubjectIdForDetail = null;
  }

  function renderSubjectDetailContent(subjectId) {
    subjects = loadSubjects();
    topics = loadTopics();
    focusSessions = loadFocusSessions();
    learningNotes = loadLearningNotes();

    const sub = subjects.find(s => s.id === subjectId && !s.deleted_at);
    if (!sub) {
      closeSubjectDetailModal();
      return;
    }

    const titleEl = $('#detail-subject-title');
    const badgeEl = $('#detail-subject-badge');
    const iconEl = $('#detail-subject-icon');
    const iconBoxEl = $('#detail-subject-icon-box');

    if (titleEl) titleEl.textContent = sub.name;
    if (badgeEl) badgeEl.textContent = sub.archived ? 'Archivada' : 'Activa';
    if (iconEl) iconEl.textContent = sub.icon || 'school';
    if (iconBoxEl) {
      iconBoxEl.style.background = '';
      iconBoxEl.classList.remove(...SUBJECT_TONES.map(t => `tone-${t}`));
      iconBoxEl.classList.add(`tone-${subjectTone(sub)}`);
    }

    const summary = (typeof FocusCore !== 'undefined' && FocusCore.summarizeSubject)
      ? FocusCore.summarizeSubject(sub, topics, focusSessions)
      : { total_hours: 0, session_count: 0, topic_stats: {} };

    const today = todayStr();
    const todaySec = (focusSessions || [])
      .filter(s => s && s.subject_id === subjectId && !s.deleted_at && (s.started_at || '').startsWith(today))
      .reduce((acc, s) => acc + (Number(s.effective_seconds) || 0), 0);
    const todayMin = Math.round(todaySec / 60);

    const statHours = $('#detail-stat-hours');
    if (statHours) statHours.textContent = summary.total_hours + 'h';
    const statToday = $('#detail-stat-today');
    if (statToday) statToday.textContent = todayMin + 'm';
    const statGoal = $('#detail-stat-goal');
    if (statGoal) statGoal.textContent = ((sub.weekly_goal_minutes || 0) / 60).toFixed(1) + 'h';
    const statSessions = $('#detail-stat-sessions');
    if (statSessions) statSessions.textContent = summary.session_count;

    const childTopics = topics.filter(t => t.subject_id === subjectId && !t.deleted_at);
    const topicsList = $('#detail-topics-list');
    if (topicsList) {
      if (childTopics.length === 0) {
        topicsList.innerHTML = '<p style="font-size:0.85rem; color:var(--text-muted); text-align:center; padding:16px;">No hay temas agregados en esta materia.</p>';
      } else {
        const STATUS_LABELS = {
          pending: 'Pendiente',
          in_progress: 'En progreso',
          mastered: 'Dominado'
        };

        topicsList.innerHTML = childTopics.map(t => {
          const tStat = summary.topic_stats[t.id] || { hours: 0 };
          const status = t.status || 'pending';
          return `
            <div class="topic-item" data-id="${escHTML(t.id)}">
              <div>
                <div style="font-weight:600; font-size:0.9rem; color:var(--text-primary);">${escHTML(t.name)}</div>
                <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                  <span>${tStat.hours}h dedicadas</span>
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                <span class="topic-status-badge ${escHTML(status)}">${STATUS_LABELS[status] || status}</span>
                <button class="topbar-btn btn-touch-target" data-action="edit-topic" data-id="${escHTML(t.id)}" title="Editar tema">
                  <span class="material-icons-round" style="font-size:18px;">edit</span>
                </button>
                <button class="topbar-btn btn-touch-target" data-action="delete-topic" data-id="${escHTML(t.id)}" title="Eliminar tema" style="color:var(--accent-red);">
                  <span class="material-icons-round" style="font-size:18px;">delete</span>
                </button>
              </div>
            </div>
          `;
        }).join('');

        topicsList.querySelectorAll('[data-action="edit-topic"]').forEach(btn => {
          btn.addEventListener('click', () => openTopicModal(subjectId, btn.dataset.id));
        });
        topicsList.querySelectorAll('[data-action="delete-topic"]').forEach(btn => {
          btn.addEventListener('click', () => handleDeleteTopic(btn.dataset.id));
        });
      }
    }

    // Renderizado de las últimas 10 sesiones de la materia
    const sessionsList = $('#detail-recent-sessions-list');
    if (sessionsList) {
      const subSessions = (focusSessions || [])
        .filter(s => s && s.subject_id === subjectId && !s.deleted_at)
        .sort((a, b) => new Date(b.started_at || 0) - new Date(a.started_at || 0))
        .slice(0, 10);

      if (subSessions.length === 0) {
        sessionsList.innerHTML = '<p style="font-size:0.85rem; color:var(--text-muted); text-align:center; padding:12px;">No hay sesiones registradas.</p>';
      } else {
        sessionsList.innerHTML = subSessions.map(s => {
          const sMin = Math.round((Number(s.effective_seconds) || 0) / 60);
          const sDate = (s.started_at || '').substring(0, 10);
          const isManual = s.source === 'manual';
          const methodLabel = isManual ? 'Manual' : (s.method || 'pomodoro');
          return `
            <div class="topic-item" data-session-id="${escHTML(s.id)}" style="padding:8px 12px;">
              <div>
                <div style="font-weight:600; font-size:0.85rem; color:var(--text-primary);">
                  ${escHTML(s.goal || (isManual ? 'Tiempo manual' : 'Sesión de enfoque'))}
                </div>
                <div style="font-size:0.75rem; color:var(--text-secondary); margin-top:2px;">
                  <span>${escHTML(sDate)} • ${sMin} min (${escHTML(methodLabel)})</span>
                </div>
              </div>
              <div style="display:flex; align-items:center; gap:8px;">
                <button class="topbar-btn btn-touch-target" data-action="edit-session" data-id="${escHTML(s.id)}" title="Editar sesión" style="color:var(--text-secondary);">
                  <span class="material-icons-round" style="font-size:18px;">edit</span>
                </button>
                <button class="topbar-btn btn-touch-target" data-action="delete-session" data-id="${escHTML(s.id)}" title="Eliminar sesión" style="color:var(--accent-red);">
                  <span class="material-icons-round" style="font-size:18px;">delete_outline</span>
                </button>
              </div>
            </div>
          `;
        }).join('');

        sessionsList.querySelectorAll('[data-action="edit-session"]').forEach(btn => {
          btn.addEventListener('click', () => handleOpenEditFocusSession(btn.dataset.id));
        });
        sessionsList.querySelectorAll('[data-action="delete-session"]').forEach(btn => {
          btn.addEventListener('click', () => handleDeleteFocusSession(btn.dataset.id));
        });
      }
    }
  }

  function handleOpenEditFocusSession(sessionId) {
    focusSessions = loadFocusSessions();
    const session = focusSessions.find(s => s.id === sessionId);
    if (!session) return;

    const overlay = $('#session-edit-overlay');
    if (!overlay) return;

    const idInput = $('#edit-session-id-input');
    const subSelect = $('#edit-session-subject-select');
    const dateInput = $('#edit-session-date-input');
    const durInput = $('#edit-session-duration-minutes');
    const goalInput = $('#edit-session-goal-input');
    const errorsDiv = $('#edit-session-errors');

    if (errorsDiv) {
      errorsDiv.textContent = '';
      errorsDiv.style.display = 'none';
    }

    if (idInput) idInput.value = session.id;
    if (subSelect) {
      subjects = loadSubjects();
      const activeSubs = subjects.filter(s => !s.deleted_at && !s.archived);
      subSelect.innerHTML = '<option value="">-- Sin Materia --</option>' +
        activeSubs.map(s => `<option value="${escHTML(s.id)}" ${s.id === session.subject_id ? 'selected' : ''}>${escHTML(s.name)}</option>`).join('');
    }

    if (dateInput) {
      const dStr = (session.started_at || session.completed_at || session.created_at || '').substring(0, 10);
      dateInput.value = dStr || todayStr();
    }

    if (durInput) {
      durInput.value = Math.max(1, Math.round((Number(session.effective_seconds) || 0) / 60));
    }

    if (goalInput) {
      goalInput.value = session.goal || '';
    }

    overlay.classList.add('open');
  }

  function closeSessionEditModal() {
    const overlay = $('#session-edit-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function handleSaveEditFocusSession() {
    const idInput = $('#edit-session-id-input');
    const subSelect = $('#edit-session-subject-select');
    const dateInput = $('#edit-session-date-input');
    const durInput = $('#edit-session-duration-minutes');
    const goalInput = $('#edit-session-goal-input');
    const errorsDiv = $('#edit-session-errors');

    const sessionId = idInput ? idInput.value : null;
    if (!sessionId) return;

    const mins = parseInt(durInput ? durInput.value : '0', 10);
    if (isNaN(mins) || mins <= 0) {
      if (errorsDiv) {
        errorsDiv.textContent = 'La duración debe ser mayor a 0 minutos.';
        errorsDiv.style.display = 'block';
      }
      return;
    }

    focusSessions = loadFocusSessions();
    const idx = focusSessions.findIndex(s => s.id === sessionId);
    if (idx === -1) return;

    const existing = focusSessions[idx];
    const now = new Date().toISOString();
    const selectedDate = dateInput && dateInput.value ? dateInput.value : todayStr();
    const newSubId = subSelect && subSelect.value ? subSelect.value : null;
    const newGoal = goalInput ? goalInput.value.trim() : '';

    let newStartedAt = existing.started_at;
    if (newStartedAt && newStartedAt.length >= 10) {
      newStartedAt = `${selectedDate}T${newStartedAt.substring(11)}`;
    } else {
      newStartedAt = `${selectedDate}T12:00:00.000Z`;
    }

    let newCompletedAt = existing.completed_at;
    if (newCompletedAt && newCompletedAt.length >= 10) {
      newCompletedAt = `${selectedDate}T${newCompletedAt.substring(11)}`;
    } else {
      newCompletedAt = newStartedAt;
    }

    const updated = {
      ...existing,
      subject_id: newSubId,
      goal: newGoal || null,
      effective_seconds: mins * 60,
      total_duration_seconds: Math.max(mins * 60, existing.total_duration_seconds || mins * 60),
      started_at: newStartedAt,
      completed_at: newCompletedAt,
      updated_at: now,
      version: (existing.version || 1) + 1,
      base_version: existing.version || 1
    };

    focusSessions[idx] = updated;
    saveFocusSessions(focusSessions);
    enqueueChange({ ...updated, collection: 'focus_sessions' });
    showToast('Sesión actualizada ✓');
    closeSessionEditModal();

    if (existing.subject_id) {
      renderSubjectDetailContent(existing.subject_id);
    } else if (newSubId) {
      renderSubjectDetailContent(newSubId);
    }
    renderStudyView();
    syncWithBackend();
  }

  async function handleDeleteFocusSession(sessionId) {
    focusSessions = loadFocusSessions();
    if (!focusSessions.some(s => s.id === sessionId)) return;
    if (!await confirmAction({ title: 'Eliminar sesión', message: 'La sesión de estudio y su tiempo se eliminarán de tus estadísticas en todos tus dispositivos.', confirmLabel: 'Eliminar' })) return;
    focusSessions = loadFocusSessions();
    const idx = focusSessions.findIndex(s => s.id === sessionId);
    if (idx === -1) return;

    const existing = focusSessions[idx];
    const now = new Date().toISOString();
    const tombstone = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      base_version: existing.version || 1
    };
    focusSessions[idx] = tombstone;
    saveFocusSessions(focusSessions);
    enqueueChange({ ...tombstone, collection: 'focus_sessions' });
    showToast('Sesión eliminada ✓');

    if (existing.subject_id) {
      renderSubjectDetailContent(existing.subject_id);
    }
    renderStudyView();
    syncWithBackend();
  }

  function openTopicModal(subjectId, topicId = null) {
    const overlay = $('#topic-modal-overlay');
    if (!overlay) return;
    const titleEl = $('#modal-topic-title');
    const idInput = $('#topic-id-input');
    const subIdInput = $('#topic-subject-id-input');
    const nameInput = $('#topic-name-input');
    const statusInput = $('#topic-status-input');
    const errorsDiv = $('#topic-form-errors');

    if (errorsDiv) {
      errorsDiv.textContent = '';
      errorsDiv.style.display = 'none';
    }

    if (subIdInput) subIdInput.value = subjectId;

    if (topicId) {
      const top = topics.find(t => t.id === topicId);
      if (top) {
        if (titleEl) titleEl.textContent = 'Editar Tema';
        if (idInput) idInput.value = top.id;
        if (nameInput) nameInput.value = top.name || '';
        if (statusInput) statusInput.value = top.status || 'pending';
      }
    } else {
      if (titleEl) titleEl.textContent = 'Nuevo Tema';
      if (idInput) idInput.value = '';
      if (nameInput) nameInput.value = '';
      if (statusInput) statusInput.value = 'pending';
    }

    overlay.classList.add('open');
  }

  function closeTopicModal() {
    const overlay = $('#topic-modal-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function handleSaveTopic() {
    const idInput = $('#topic-id-input');
    const subIdInput = $('#topic-subject-id-input');
    const nameInput = $('#topic-name-input');
    const statusInput = $('#topic-status-input');
    const errorsDiv = $('#topic-form-errors');

    const topicId = idInput?.value ? idInput.value : null;
    const subjectId = subIdInput?.value || selectedSubjectIdForDetail;
    const name = nameInput ? nameInput.value.trim() : '';
    const status = statusInput ? statusInput.value : 'pending';

    const data = {
      subject_id: subjectId,
      name,
      status
    };

    topics = loadTopics();

    if (typeof FocusCore !== 'undefined' && FocusCore.validateTopicForm) {
      const validation = FocusCore.validateTopicForm(data, topics, topicId);
      if (!validation.valid) {
        if (errorsDiv) {
          errorsDiv.innerHTML = validation.errors.map(e => `<div>• ${escHTML(e)}</div>`).join('');
          errorsDiv.style.display = 'block';
        }
        return;
      }
    }

    const now = new Date().toISOString();

    if (topicId) {
      const idx = topics.findIndex(t => t.id === topicId);
      if (idx !== -1) {
        const existing = topics[idx];
        const updated = {
          ...existing,
          name: data.name,
          status: data.status,
          updated_at: now,
          base_version: existing.version || 1
        };
        topics[idx] = updated;
        saveTopics(topics);
        enqueueChange({ ...updated, collection: 'topics' });
        showToast('Tema actualizado ✓');
      }
    } else {
      const newTopic = {
        id: uid(),
        subject_id: subjectId,
        name: data.name,
        status: data.status,
        version: 1,
        created_at: now,
        updated_at: now,
        deleted_at: null
      };
      topics.push(newTopic);
      saveTopics(topics);
      enqueueChange({ ...newTopic, collection: 'topics' });
      showToast('Tema agregado ✓');
    }

    closeTopicModal();
    if (subjectId) {
      renderSubjectDetailContent(subjectId);
    }
    renderStudyView();
    syncWithBackend();
  }

  async function handleDeleteTopic(topicId) {
    topics = loadTopics();
    const target = topics.find(t => t.id === topicId);
    if (!target) return;
    if (!await confirmAction({ title: 'Eliminar tema', message: `Se eliminará el tema "${target.name || ''}" en todos tus dispositivos.`, confirmLabel: 'Eliminar' })) return;
    topics = loadTopics();
    const idx = topics.findIndex(t => t.id === topicId);
    if (idx === -1) return;

    const existing = topics[idx];
    const now = new Date().toISOString();
    const tombstone = {
      ...existing,
      deleted_at: now,
      updated_at: now,
      base_version: existing.version || 1
    };
    topics[idx] = tombstone;
    saveTopics(topics);
    enqueueChange({ ...tombstone, collection: 'topics' });
    showToast('Tema eliminado ✓');

    if (existing.subject_id) {
      renderSubjectDetailContent(existing.subject_id);
    }
    renderStudyView();
    syncWithBackend();
  }

  async function handleDeleteOrArchiveSubject(subjectId) {
    subjects = loadSubjects();
    topics = loadTopics();
    focusSessions = loadFocusSessions();
    learningNotes = loadLearningNotes();

    const sub = subjects.find(s => s.id === subjectId);
    if (!sub) return;

    const childTopics = topics.filter(t => t.subject_id === subjectId && !t.deleted_at);

    if (sub.archived) {
      // Si ya está archivada, desarchivar
      const unarchived = {
        ...sub,
        archived: 0,
        updated_at: new Date().toISOString(),
        base_version: sub.version || 1
      };
      const idx = subjects.findIndex(s => s.id === subjectId);
      if (idx !== -1) subjects[idx] = unarchived;
      saveSubjects(subjects);
      enqueueChange({ ...unarchived, collection: 'subjects' });
      showToast('Materia desarchivada ✓');
      closeSubjectDetailModal();
      renderStudyView();
      syncWithBackend();
      return;
    }

    const decision = (typeof FocusCore !== 'undefined' && FocusCore.decideSubjectRemoval)
      ? FocusCore.decideSubjectRemoval(sub, focusSessions, learningNotes, childTopics)
      : { action: 'delete' };

    const ok = await confirmAction(decision.action === 'archive'
      ? { title: 'Archivar materia', message: `"${sub.name}" tiene historial de estudio, así que se archivará (no se pierden sus sesiones ni notas).`, confirmLabel: 'Archivar' }
      : { title: 'Eliminar materia', message: `Se eliminará "${sub.name}" y sus ${childTopics.length} tema(s) en todos tus dispositivos.`, confirmLabel: 'Eliminar' });
    if (!ok) return;

    const idx = subjects.findIndex(s => s.id === subjectId);
    if (idx === -1) return;

    if (decision.action === 'archive') {
      const updated = {
        ...sub,
        archived: 1,
        updated_at: decision.subjectPatch.updated_at,
        base_version: sub.version || 1
      };
      subjects[idx] = updated;
      saveSubjects(subjects);
      enqueueChange({ ...updated, collection: 'subjects' });
      showToast('Materia archivada (conserva su historial) ✓');
    } else {
      const updated = {
        ...sub,
        deleted_at: decision.subjectPatch.deleted_at,
        updated_at: decision.subjectPatch.updated_at,
        base_version: sub.version || 1
      };
      subjects[idx] = updated;
      saveSubjects(subjects);
      enqueueChange({ ...updated, collection: 'subjects' });

      // Cascading tombstones to child topics
      if (Array.isArray(decision.topicTombstones)) {
        decision.topicTombstones.forEach(tt => {
          const tIdx = topics.findIndex(t => t.id === tt.id);
          if (tIdx !== -1) {
            topics[tIdx] = { ...topics[tIdx], ...tt };
            enqueueChange({ ...topics[tIdx], collection: 'topics' });
          }
        });
        saveTopics(topics);
      }
      showToast('Materia eliminada ✓');
    }

    closeSubjectDetailModal();
    renderStudyView();
    syncWithBackend();
  }

  // ============================================================================
  // ── TEMPORIZADOR DE ENFOQUE Y SESIONES DE ESTUDIO (Fase C2) ──
  // ============================================================================

  let activeFocusTimer = null;
  let focusIntervalHandle = null;
  let wakeLockSentinel = null;
  let pendingFocusNotification = null;

  async function requestWakeLock() {
    if ('wakeLock' in navigator && activeFocusTimer && (activeFocusTimer.status === 'running' || activeFocusTimer.status === 'break')) {
      try {
        wakeLockSentinel = await navigator.wakeLock.request('screen');
        wakeLockSentinel.addEventListener('release', () => {
          wakeLockSentinel = null;
        });
      } catch (err) {}
    }
  }

  function releaseWakeLock() {
    if (wakeLockSentinel) {
      try { wakeLockSentinel.release(); } catch (e) {}
      wakeLockSentinel = null;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (activeFocusTimer && (activeFocusTimer.status === 'running' || activeFocusTimer.status === 'break')) {
        requestWakeLock();
      }
      if (pendingFocusNotification) {
        const { title, body } = pendingFocusNotification;
        pendingFocusNotification = null;
        sendFocusNotification(title, body);
      }
    }
  });

  function playTimerChime() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.3);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.8);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.8);
    } catch (e) {}
  }

  function sendFocusNotification(title, body) {
    if (document.hidden) {
      pendingFocusNotification = { title, body };
    }
    playTimerChime();
    if (nativeNotifs()) {
      // En el APK el aviso de fin de fase ya está programado en Android (syncFocusNativeNotif).
    } else if (typeof Notification !== 'undefined') {
      if (Notification.permission === 'granted') {
        try { new Notification(title, { body }); } catch (e) {}
      } else if (Notification.permission !== 'denied') {
        try { Notification.requestPermission(); } catch (e) {}
      }
    }
    showToast(`${title}: ${body}`, 'timer', 'var(--accent-teal)');
  }

  function loadActiveFocusSession() {
    return safeStorageGet(ACTIVE_FOCUS_SESSION_KEY, null);
  }

  function saveActiveFocusSession(timer) {
    if (!timer) {
      clearActiveFocusSession();
      return;
    }
    timer.tabId = TAB_ID;
    timer.last_heartbeat = Date.now();
    activeFocusTimer = timer;
    safeStorageSet(ACTIVE_FOCUS_SESSION_KEY, timer);
    updateFocusUIBadges();
  }

  function clearActiveFocusSession() {
    releaseWakeLock();
    try {
      const adapter = (typeof SyncCore !== 'undefined' && SyncCore.StorageAdapter) ? SyncCore.StorageAdapter : {
        removeItem: (k) => localStorage.removeItem(k)
      };
      adapter.removeItem(ACTIVE_FOCUS_SESSION_KEY);
    } catch (e) {}
    activeFocusTimer = null;
    updateFocusUIBadges();
  }

  function checkMultiTabLock() {
    const stored = safeStorageGet(ACTIVE_FOCUS_SESSION_KEY, null);
    const warningEl = $('#focus-multitab-warning');
    if (!warningEl) return false;

    if (stored && stored.tabId && stored.tabId !== TAB_ID && (stored.status === 'running' || stored.status === 'break')) {
      const isRecent = (Date.now() - (stored.last_heartbeat || 0)) < 15000;
      if (isRecent) {
        warningEl.style.display = 'flex';
        warningEl.innerHTML = `
          <span>Hay una sesión activa en otra pestaña.</span>
          <div style="display:flex; gap:8px; margin-top:4px;">
            <button id="btn-focus-takeover" class="btn-primary" style="padding:4px 8px; font-size:0.75rem;">Retomar aquí</button>
            <button id="btn-focus-readonly" class="btn-secondary" style="padding:4px 8px; font-size:0.75rem;">Ver solo lectura</button>
          </div>
        `;
        $('#btn-focus-takeover')?.addEventListener('click', () => {
          stored.tabId = TAB_ID;
          stored.last_heartbeat = Date.now();
          activeFocusTimer = stored;
          saveActiveFocusSession(activeFocusTimer);
          warningEl.style.display = 'none';
          renderFocusTimerUI();
          requestWakeLock();
          showToast('Sesión tomada en esta pestaña ✓');
        });
        $('#btn-focus-readonly')?.addEventListener('click', () => {
          warningEl.style.display = 'none';
        });
        return true;
      }
    }
    warningEl.style.display = 'none';
    return false;
  }

  function formatTimeDisplay(totalSeconds) {
    const s = Math.max(0, Math.floor(totalSeconds));
    const mins = Math.floor(s / 60);
    const secs = s % 60;
    if (mins >= 60) {
      const hrs = Math.floor(mins / 60);
      const remMins = mins % 60;
      return `${String(hrs).padStart(2, '0')}:${String(remMins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
    }
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function updateFocusUIBadges() {
    syncFocusSideEffects();
    const topBadge = $('#topbar-focus-badge');
    const fab = $('#btn-focus-fab');
    const fabLabel = $('#focus-fab-label');

    const topWidget = $('#btn-focus-timer');
    if (!activeFocusTimer || activeFocusTimer.status === 'idle' || activeFocusTimer.status === 'completed' || activeFocusTimer.status === 'abandoned') {
      if (topWidget) topWidget.classList.add('is-idle');
      if (topBadge) {
        topBadge.textContent = 'Iniciar enfoque';
        topBadge.style.display = 'inline-block';
      }
      if (fab) {
        fab.classList.remove('active-session');
        if (fabLabel) fabLabel.textContent = 'Enfoque';
      }
      return;
    }

    const metrics = (typeof TimerCore !== 'undefined' && TimerCore.getElapsedAndRemaining)
      ? TimerCore.getElapsedAndRemaining(activeFocusTimer)
      : { remainingSeconds: 0, currentPhaseElapsedSeconds: 0 };

    const dispSec = activeFocusTimer.config.isCountdown ? metrics.remainingSeconds : metrics.currentPhaseElapsedSeconds;
    const timeText = formatTimeDisplay(dispSec);

    if (topWidget) topWidget.classList.remove('is-idle');
    if (topBadge) {
      topBadge.textContent = timeText;
      topBadge.style.display = 'inline-block';
    }
    if (fab) {
      fab.classList.add('active-session');
      if (fabLabel) fabLabel.textContent = timeText;
    }
  }

  function renderFocusTimerUI() {
    const overlay = $('#focus-timer-overlay');
    if (!overlay || !overlay.classList.contains('open')) return;

    checkMultiTabLock();

    const setupView = $('#focus-setup-view');
    const activeView = $('#focus-active-view');
    const summaryView = $('#focus-summary-view');
    // Durante la sesión el modal pasa a modo inmersivo: más grande y con el reloj protagonista.
    const immersive = !!activeFocusTimer && !['idle', 'completed'].includes(activeFocusTimer.status);
    $('#modal-focus-timer')?.classList.toggle('focus-immersive', immersive);

    if (!activeFocusTimer || activeFocusTimer.status === 'idle') {
      if (setupView) setupView.style.display = 'block';
      if (activeView) activeView.style.display = 'none';
      if (summaryView) summaryView.style.display = 'none';
      return;
    }

    if (activeFocusTimer.status === 'completed') {
      if (setupView) setupView.style.display = 'none';
      if (activeView) activeView.style.display = 'none';
      if (summaryView) summaryView.style.display = 'block';

      const sumEff = $('#summary-effective-time');
      const sumBrk = $('#summary-break-time');
      const sumDis = $('#summary-distractions');
      if (sumEff) sumEff.textContent = `${Math.round(activeFocusTimer.effective_seconds / 60)}m (${activeFocusTimer.effective_seconds}s)`;
      if (sumBrk) sumBrk.textContent = `${Math.round(activeFocusTimer.break_seconds / 60)}m`;
      if (sumDis) sumDis.textContent = activeFocusTimer.distractions ? activeFocusTimer.distractions.length : 0;
      return;
    }

    if (setupView) setupView.style.display = 'none';
    if (activeView) activeView.style.display = 'block';
    if (summaryView) summaryView.style.display = 'none';

    const metrics = (typeof TimerCore !== 'undefined' && TimerCore.getElapsedAndRemaining)
      ? TimerCore.getElapsedAndRemaining(activeFocusTimer)
      : { remainingSeconds: 0, currentPhaseElapsedSeconds: 0, progressPercent: 0 };

    const dispSec = activeFocusTimer.config.isCountdown ? metrics.remainingSeconds : metrics.currentPhaseElapsedSeconds;
    const dispEl = $('#focus-timer-display');
    if (dispEl) dispEl.textContent = formatTimeDisplay(dispSec);

    const methodBadge = $('#focus-method-badge');
    if (methodBadge) {
      methodBadge.textContent = activeFocusTimer.config && activeFocusTimer.config.name
        ? activeFocusTimer.config.name
        : (activeFocusTimer.method === 'deep_work' ? 'Deep Work' :
           activeFocusTimer.method === 'flowtime' ? 'Flowtime' :
           activeFocusTimer.method === 'stopwatch' ? 'Cronómetro' :
           activeFocusTimer.method === 'custom' ? 'Personalizado' :
           activeFocusTimer.method === '50_10' ? '50/10' :
           activeFocusTimer.method === '52_17' ? '52/17' :
           activeFocusTimer.method === 'ultradian' ? 'Ritmo Ultradiano' : 'Pomodoro Clásico');
    }

    const cycleBadge = $('#focus-cycle-badge');
    if (cycleBadge) {
      if (activeFocusTimer.method === 'stopwatch' || (activeFocusTimer.config && !activeFocusTimer.config.longBreakInterval)) {
        cycleBadge.style.display = 'none';
      } else {
        cycleBadge.style.display = 'inline-block';
        const currCycle = (activeFocusTimer.cycles_completed || 0) + 1;
        const totalCycles = (activeFocusTimer.config && activeFocusTimer.config.longBreakInterval) ? activeFocusTimer.config.longBreakInterval : 4;
        cycleBadge.textContent = `Ciclo ${currCycle}/${totalCycles}`;
      }
    }

    const progFill = $('#focus-timer-progress-fill');
    if (progFill) progFill.style.width = `${metrics.progressPercent}%`;

    const phaseBadge = $('#focus-phase-badge');
    if (phaseBadge) {
      if (activeFocusTimer.phase === 'focus') {
        phaseBadge.textContent = activeFocusTimer.status === 'paused' ? 'PAUSADO (ENFOQUE)' : 'ENFOQUE';
        phaseBadge.className = activeFocusTimer.status === 'paused' ? 'topic-status-badge pending' : 'topic-status-badge in_progress';
      } else {
        phaseBadge.textContent = activeFocusTimer.phase === 'long_break' ? 'DESCANSO LARGO' : 'DESCANSO';
        phaseBadge.className = 'topic-status-badge mastered';
      }
    }

    const subTag = $('#focus-active-subject-tag');
    if (subTag) {
      subjects = loadSubjects();
      const sub = subjects.find(s => s.id === activeFocusTimer.subject_id);
      if (sub) {
        subTag.textContent = sub.name;
        subTag.style.display = 'inline-block';
        subTag.style.backgroundColor = 'var(--accent-amber-soft)';
        subTag.style.color = 'var(--text-primary)';
      } else {
        subTag.style.display = 'none';
      }
    }

    const goalText = $('#focus-active-goal-text');
    if (goalText) goalText.textContent = activeFocusTimer.goal || '';

    const distCount = $('#focus-distractions-count');
    if (distCount) distCount.textContent = `${activeFocusTimer.distractions ? activeFocusTimer.distractions.length : 0} registradas`;

    const playPauseBtn = $('#btn-pause-resume-focus');
    const playPauseIcon = $('#focus-play-pause-icon');
    const playPauseLabel = $('#focus-play-pause-label');

    // Deep Work no permite pausar: ocultar botón de pausa
    if (playPauseBtn) {
      if (activeFocusTimer.method === 'deep_work' || (activeFocusTimer.config && activeFocusTimer.config.allowPause === false)) {
        playPauseBtn.style.display = 'none';
      } else {
        playPauseBtn.style.display = 'inline-flex';
      }
    }

    if (playPauseIcon && playPauseLabel) {
      if (activeFocusTimer.status === 'running') {
        playPauseIcon.textContent = 'pause';
        playPauseLabel.textContent = 'Pausar';
      } else {
        playPauseIcon.textContent = 'play_arrow';
        playPauseLabel.textContent = 'Reanudar';
      }
    }

    const breakLabel = $('#focus-break-btn-label');
    if (breakLabel) {
      breakLabel.textContent = activeFocusTimer.phase === 'focus' ? 'Descanso' : 'Volver a Enfoque';
    }
  }

  let currentFocusPresetData = null;

  function openFocusModal(presetData = {}) {
    const overlay = $('#focus-timer-overlay');
    if (!overlay) return;

    currentFocusPresetData = presetData;
    subjects = loadSubjects();
    topics = loadTopics();

    // Restaurar si ya existe sesión activa de esta misma pestaña
    const stored = loadActiveFocusSession();
    if (stored && (!stored.tabId || stored.tabId === TAB_ID) && (stored.status === 'running' || stored.status === 'paused' || stored.status === 'break')) {
      stored.tabId = TAB_ID;
      activeFocusTimer = stored;
    }

    // Poblar selector de materias
    const subSelect = $('#focus-subject-select');
    if (subSelect) {
      const activeSubs = subjects.filter(s => s && !s.deleted_at && !s.archived);
      const groups = [['study', 'Estudio'], ['skill', 'Capital Laboral'], ['book', 'Lectura']];
      subSelect.innerHTML = '<option value="">-- Sin materia asignada --</option>' +
        groups.map(([k, label]) => {
          const list = activeSubs.filter(s => subjectKind(s) === k);
          return list.length ? `<optgroup label="${label}">${list.map(s => `<option value="${escHTML(s.id)}">${escHTML(s.name)}</option>`).join('')}</optgroup>` : '';
        }).join('');
      if (presetData.subject_id) {
        subSelect.value = presetData.subject_id;
      }
      renderFocusTopicsChecklist(subSelect.value);
    }

    if (presetData.goal || presetData.title) {
      const goalInput = $('#focus-goal-input');
      if (goalInput) goalInput.value = presetData.goal || presetData.title || '';
    }

    overlay.classList.add('open');
    renderFocusTimerUI();
  }

  function closeFocusModal() {
    const overlay = $('#focus-timer-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function renderFocusTopicsChecklist(subjectId) {
    const group = $('#focus-topics-group');
    const list = $('#focus-topics-checklist');
    if (!group || !list) return;

    if (!subjectId) {
      group.style.display = 'none';
      list.innerHTML = '';
      return;
    }

    topics = loadTopics();
    const childTopics = topics.filter(t => t && t.subject_id === subjectId && !t.deleted_at);
    if (childTopics.length === 0) {
      group.style.display = 'none';
      list.innerHTML = '';
      return;
    }

    group.style.display = 'block';
    list.innerHTML = childTopics.map(t => `
      <label style="display:flex; align-items:center; gap:8px; font-size:0.85rem; color:var(--text-primary); cursor:pointer;">
        <input type="checkbox" name="focus-topic-checkbox" value="${escHTML(t.id)}" />
        <span>${escHTML(t.name)}</span>
      </label>
    `).join('');
  }

  function startFocusSessionFromSetup() {
    if (checkMultiTabLock()) {
      showToast('Hay una sesión activa en otra pestaña. Toma el control o ciérrala.', 'warning', 'var(--accent-red)');
      return;
    }

    const methodSelect = $('#focus-method-select');
    const customMinsInput = $('#focus-custom-mins-input');
    const subSelect = $('#focus-subject-select');
    const goalInput = $('#focus-goal-input');

    const method = methodSelect ? methodSelect.value : 'pomodoro';
    const customMinutes = (method === 'custom' && customMinsInput) ? Number(customMinsInput.value) : undefined;
    const subjectId = subSelect?.value || (currentFocusPresetData ? currentFocusPresetData.subject_id : null) || null;
    const goal = (goalInput ? goalInput.value.trim() : '') || (currentFocusPresetData ? currentFocusPresetData.title : '');

    const topicCheckboxes = document.querySelectorAll('input[name="focus-topic-checkbox"]:checked');
    let topicIds = Array.from(topicCheckboxes).map(cb => cb.value);
    if (topicIds.length === 0 && currentFocusPresetData && currentFocusPresetData.topic_ids) {
      topicIds = currentFocusPresetData.topic_ids;
    }

    const activityId = currentFocusPresetData ? (currentFocusPresetData.id || currentFocusPresetData.activity_id || null) : null;

    if (typeof TimerCore !== 'undefined' && TimerCore.createTimer) {
      let timer = TimerCore.createTimer({
        method,
        customFocusMinutes: customMinutes,
        subject_id: subjectId,
        topic_ids: topicIds,
        activity_id: activityId,
        goal
      });
      timer = TimerCore.start(timer);
      activeFocusTimer = timer;
      saveActiveFocusSession(timer);
      renderFocusTimerUI();
      showToast('Sesión de enfoque iniciada ✓', 'play_arrow', 'var(--accent-teal)');
    }
  }

  function handleSaveSessionWithNotes(saveNotes = true) {
    if (!activeFocusTimer) return;

    const record = (typeof TimerCore !== 'undefined' && TimerCore.buildSessionRecord)
      ? TimerCore.buildSessionRecord(activeFocusTimer, { status: 'completed' })
      : null;

    if (!record) return;

    activities = loadActivities();
    const resolvedSubjectId = record.subject_id || (activeFocusTimer ? activeFocusTimer.subject_id : null) || (record.activity_id ? (activities.find(a => a.id === record.activity_id)?.subject_id || null) : null) || null;
    const resolvedTopicIds = (record.topic_ids && record.topic_ids.length > 0) ? record.topic_ids : ((activeFocusTimer && activeFocusTimer.topic_ids) ? activeFocusTimer.topic_ids : (record.activity_id ? (activities.find(a => a.id === record.activity_id)?.topic_ids || []) : []));

    record.subject_id = resolvedSubjectId;
    record.topic_ids = resolvedTopicIds;

    focusSessions = loadFocusSessions();
    focusSessions.push(record);
    saveFocusSessions(focusSessions);
    enqueueChange({ ...record, collection: 'focus_sessions' });

    if (saveNotes) {
      const learnedText = $('#summary-learned-text')?.value?.trim() || '';
      const questionsText = $('#summary-questions-text')?.value?.trim() || '';
      const resourcesText = $('#summary-resources-text')?.value?.trim() || '';
      const nextStep = $('#summary-next-step')?.value?.trim() || '';
      const comprehensionLevel = Number($('#summary-comprehension-level')?.value) || 3;
      const focusLevel = Number($('#summary-focus-level')?.value) || 3;

      if (learnedText || questionsText || resourcesText || nextStep) {
        learningNotes = loadLearningNotes();
        const noteRecord = {
          id: uid(),
          session_id: record.id,
          activity_id: record.activity_id || null,
          subject_id: resolvedSubjectId,
          topic_ids: resolvedTopicIds,
          learned_text: learnedText,
          questions_text: questionsText,
          resources_text: resourcesText,
          next_step_text: nextStep,
          comprehension_level: comprehensionLevel,
          focus_level: focusLevel,
          version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          deleted_at: null
        };
        learningNotes.push(noteRecord);
        saveLearningNotes(learningNotes);
        enqueueChange({ ...noteRecord, collection: 'learning_notes' });
        scheduleSpacedReviewsForNote(noteRecord);
      }
    }

    clearActiveFocusSession();
    closeFocusModal();
    renderStudyView();
    showToast('Sesión guardada exitosamente ✓');
    syncWithBackend();
  }

  // ── Manual Time Modal ──
  function openManualTimeModal(presetSubjectId = null) {
    const overlay = $('#manual-time-overlay');
    if (!overlay) return;

    subjects = loadSubjects();
    const select = $('#manual-subject-select');
    if (select) {
      const activeSubs = subjects.filter(s => s && !s.deleted_at && !s.archived);
      select.innerHTML = '<option value="">-- Seleccionar Materia --</option>' +
        activeSubs.map(s => `<option value="${escHTML(s.id)}">${escHTML(s.name)}</option>`).join('');

      if (presetSubjectId) {
        select.value = presetSubjectId;
      }
      renderManualTopicsChecklist(select.value);
    }

    const dateInput = $('#manual-date-input');
    if (dateInput) dateInput.value = todayStr();

    const errorsDiv = $('#manual-time-errors');
    if (errorsDiv) errorsDiv.style.display = 'none';

    overlay.classList.add('open');
  }

  function closeManualTimeModal() {
    const overlay = $('#manual-time-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function renderManualTopicsChecklist(subjectId) {
    const group = $('#manual-topics-group');
    const list = $('#manual-topics-checklist');
    if (!group || !list) return;

    if (!subjectId) {
      group.style.display = 'none';
      list.innerHTML = '';
      return;
    }

    topics = loadTopics();
    const childTopics = topics.filter(t => t && t.subject_id === subjectId && !t.deleted_at);
    if (childTopics.length === 0) {
      group.style.display = 'none';
      list.innerHTML = '';
      return;
    }

    group.style.display = 'block';
    list.innerHTML = childTopics.map(t => `
      <label style="display:flex; align-items:center; gap:8px; font-size:0.85rem; color:var(--text-primary); cursor:pointer;">
        <input type="checkbox" name="manual-topic-checkbox" value="${escHTML(t.id)}" />
        <span>${escHTML(t.name)}</span>
      </label>
    `).join('');
  }

  function handleSaveManualTime() {
    const select = $('#manual-subject-select');
    const dateInput = $('#manual-date-input');
    const durInput = $('#manual-duration-minutes');
    const goalInput = $('#manual-goal-input');
    const errorsDiv = $('#manual-time-errors');

    const subjectId = select ? select.value : '';
    const dateVal = dateInput ? dateInput.value : todayStr();
    const durationMinutes = durInput ? Number(durInput.value) : 0;
    const goal = goalInput ? goalInput.value.trim() : '';

    if (!subjectId) {
      if (errorsDiv) {
        errorsDiv.textContent = 'Debes seleccionar una materia';
        errorsDiv.style.display = 'block';
      }
      return;
    }

    if (isNaN(durationMinutes) || durationMinutes <= 0) {
      if (errorsDiv) {
        errorsDiv.textContent = 'La duración en minutos debe ser mayor a 0';
        errorsDiv.style.display = 'block';
      }
      return;
    }

    const topicCheckboxes = document.querySelectorAll('input[name="manual-topic-checkbox"]:checked');
    const topicIds = Array.from(topicCheckboxes).map(cb => cb.value);

    const nowIso = new Date().toISOString();
    const startIso = `${dateVal}T10:00:00.000000Z`;
    const endIso = `${dateVal}T11:00:00.000000Z`;

    const sessionRecord = {
      id: uid(),
      subject_id: subjectId,
      activity_id: null,
      topic_ids: topicIds,
      method: 'custom',
      goal: goal,
      started_at: startIso,
      ended_at: endIso,
      focus_intervals: [[startIso, endIso]],
      effective_seconds: Math.round(durationMinutes * 60),
      break_seconds: 0,
      cycles_completed: 1,
      distractions_count: 0,
      status: 'completed',
      source: 'manual',
      iana_timezone: 'UTC',
      version: 1,
      op: 'create_if_absent',
      created_at: nowIso,
      updated_at: nowIso,
      deleted_at: null
    };

    focusSessions = loadFocusSessions();
    focusSessions.push(sessionRecord);
    saveFocusSessions(focusSessions);
    enqueueChange({ ...sessionRecord, collection: 'focus_sessions' });

    closeManualTimeModal();
    if (selectedSubjectIdForDetail) {
      renderSubjectDetailContent(selectedSubjectIdForDetail);
    }
    renderStudyView();
    showToast('Tiempo manual registrado ✓');
    syncWithBackend();
  }

  // ── Meditación ──
  const MEDITATION_ACTIVE_KEY = 'diary_meditation_active';
  const MEDITATION_LOG_KEY = 'diary_meditation_log';
  const meditationPlayer = (typeof AmbientCore !== 'undefined') ? AmbientCore.createAmbientPlayer() : null;
  let meditation = null;
  let meditationTicker = null;
  let meditationWakeLock = null;

  function meditationMinutesSetting() {
    const m = Number(loadSettings().meditationMinutes);
    return MeditationCore.DURATIONS.includes(m) ? m : 10;
  }

  function saveMeditation() {
    safeStorageSet(MEDITATION_ACTIVE_KEY, meditation && meditation.status !== 'done' ? meditation : null);
  }

  function initMeditation() {
    if (typeof MeditationCore === 'undefined') return;
    const s = loadSettings();
    const select = $('#meditate-sound');
    const volume = $('#meditate-volume');
    if (select && typeof AmbientCore !== 'undefined') {
      select.innerHTML = AmbientCore.SOUNDS.map(o => `<option value="${o.id}">${escHTML(o.label)}</option>`).join('');
      select.value = AmbientCore.SOUND_IDS.includes(s.meditationSound) ? s.meditationSound : 'ocean';
      select.addEventListener('change', () => {
        settings = loadSettings();
        settings.meditationSound = select.value;
        saveSettings(settings);
        updateMeditationSound();
      });
    }
    if (volume) {
      volume.value = Math.round((typeof s.meditationVolume === 'number' ? s.meditationVolume : 0.5) * 100);
      if (meditationPlayer) meditationPlayer.setVolume(volume.value / 100);
      volume.addEventListener('input', () => {
        settings = loadSettings();
        settings.meditationVolume = volume.value / 100;
        saveSettings(settings);
        if (meditationPlayer) meditationPlayer.setVolume(settings.meditationVolume);
      });
    }
    const bells = $('#meditate-bells');
    if (bells) {
      bells.checked = s.meditationBells !== false;
      bells.addEventListener('change', () => {
        settings = loadSettings();
        settings.meditationBells = bells.checked;
        saveSettings(settings);
      });
    }
    $$('#meditate-durations .meditate-chip').forEach(btn => btn.addEventListener('click', () => {
      if (meditation) return; // no se cambia a mitad de sesión
      settings = loadSettings();
      settings.meditationMinutes = Number(btn.dataset.minutes);
      saveSettings(settings);
      renderMeditation();
    }));
    $('#meditate-start')?.addEventListener('click', startMeditation);
    $('#meditate-pause')?.addEventListener('click', toggleMeditationPause);
    $('#meditate-stop')?.addEventListener('click', () => finishMeditation(false));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && meditation) {
        tickMeditation();
        if (meditation && meditation.status === 'running') acquireMeditationWakeLock();
      }
    });

    // Retoma una sesión que quedó abierta (recarga, app cerrada por el sistema…).
    const stored = safeStorageGet(MEDITATION_ACTIVE_KEY, null);
    if (stored && stored.durationMs) {
      meditation = stored;
      startMeditationTicker();
      tickMeditation();
    }
    renderMeditation();
  }

  function meditationBell() {
    if (meditationPlayer && loadSettings().meditationBells !== false) meditationPlayer.bell();
  }

  function updateMeditationSound() {
    if (!meditationPlayer) return;
    const sound = loadSettings().meditationSound || 'ocean';
    if (meditation && meditation.status === 'running' && sound !== 'none') meditationPlayer.play(sound);
    else meditationPlayer.stop();
  }

  async function acquireMeditationWakeLock() {
    if (!('wakeLock' in navigator) || meditationWakeLock) return;
    try {
      meditationWakeLock = await navigator.wakeLock.request('screen');
      meditationWakeLock.addEventListener('release', () => { meditationWakeLock = null; });
    } catch (e) { /* el sistema no lo permite ahora */ }
  }

  function releaseMeditationWakeLock() {
    if (meditationWakeLock) {
      try { meditationWakeLock.release(); } catch (e) { /* ya liberado */ }
      meditationWakeLock = null;
    }
  }

  function scheduleMeditationNotif() {
    const at = meditation ? MeditationCore.endsAt(meditation) : null;
    if (at) scheduleNativeNotif(NOTIF_ID_MEDITATION, 'Meditación completada', 'Buen trabajo. Vuelve con calma a tu día.', at);
    else cancelNativeNotif(NOTIF_ID_MEDITATION);
  }

  function startMeditationTicker() {
    clearInterval(meditationTicker);
    meditationTicker = setInterval(tickMeditation, 250);
  }

  function startMeditation() {
    if (meditation || typeof MeditationCore === 'undefined') return;
    meditation = MeditationCore.create(meditationMinutesSetting());
    saveMeditation();
    meditationBell();
    updateMeditationSound();
    acquireMeditationWakeLock();
    scheduleMeditationNotif();
    startMeditationTicker();
    renderMeditation();
  }

  function toggleMeditationPause() {
    if (!meditation) return;
    meditation = meditation.status === 'paused' ? MeditationCore.resume(meditation) : MeditationCore.pause(meditation);
    saveMeditation();
    updateMeditationSound();
    if (meditation.status === 'running') acquireMeditationWakeLock(); else releaseMeditationWakeLock();
    scheduleMeditationNotif();
    renderMeditation();
  }

  function tickMeditation() {
    if (!meditation) return;
    const res = MeditationCore.tick(meditation);
    meditation = res.state;
    if (res.finished) { finishMeditation(true); return; }
    renderMeditationClock();
  }

  // Meditación completa → la fila "Meditar" de la matriz queda hecha (como actividad, para que se sincronice).
  function markMeditationInMatrix(startMs, endMs) {
    const row = diarioRows.find(r => r.keys.some(k => k.includes('medit'))) || MatrixCore.findRowByLabel(diarioRows, 'Meditar');
    if (!row) return;
    const hhmm = ms => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
    const today = todayStr();
    const nowIso = new Date().toISOString();
    activities = loadActivities();
    const planned = activities.find(a => a && !a.deleted_at && a.date === today && !a.completed &&
      row.keys.some(k => (a.title || '').toLowerCase().includes(k)));
    if (planned) {
      Object.assign(planned, { completed: true, updated_at: nowIso, base_version: planned.version || 1, version: (planned.version || 1) + 1 });
      saveActivities(activities);
      enqueueChange({ ...planned, collection: 'activities' });
    } else {
      const act = {
        id: uid(), title: row.label, date: today, startTime: hhmm(startMs), endTime: hhmm(endMs),
        description: 'Registrado al completar una meditación', priority: 'medium', tags: ['meditacion'],
        completed: true, updated_at: nowIso, version: 1,
      };
      activities.push(act);
      saveActivities(activities);
      enqueueChange({ ...act, collection: 'activities' });
    }
    renderDiarioGrid();
    syncWithBackend();
  }

  // completed = se agotó el tiempo; si no, el usuario la terminó antes (cuenta lo meditado).
  function finishMeditation(completed) {
    if (!meditation) return;
    const minutes = MeditationCore.elapsedMs(meditation) / 60000;
    if (completed) markMeditationInMatrix(Date.now() - meditation.durationMs, Date.now());
    meditation = null;
    saveMeditation();
    clearInterval(meditationTicker);
    meditationTicker = null;
    updateMeditationSound();
    releaseMeditationWakeLock();
    cancelNativeNotif(NOTIF_ID_MEDITATION);
    safeStorageSet(MEDITATION_LOG_KEY, MeditationCore.addToLog(safeStorageGet(MEDITATION_LOG_KEY, []), todayStr(), minutes));
    if (completed) {
      meditationBell();
      if (!nativeNotifs() && document.hidden) notifyNow('Meditación completada', 'Buen trabajo. Vuelve con calma a tu día.');
      showToast('Meditación completada 🧘', 'self_improvement', 'var(--accent-teal)');
    } else if (minutes >= 1) {
      showToast(`Meditaste ${Math.round(minutes)} min`, 'self_improvement', 'var(--accent-teal)');
    }
    renderMeditation();
  }

  function renderMeditationClock() {
    const clock = $('#meditate-clock');
    const breath = $('#meditate-breath');
    const circle = $('#meditate-circle');
    if (!clock) return;
    if (!meditation) {
      clock.textContent = MeditationCore.formatClock(meditationMinutesSetting() * 60000);
      if (breath) breath.textContent = 'Elige una duración y pulsa Empezar';
      if (circle) { circle.style.transform = 'scale(0.82)'; circle.classList.remove('is-active'); }
      return;
    }
    clock.textContent = MeditationCore.formatClock(MeditationCore.remainingMs(meditation));
    if (meditation.status === 'paused') {
      if (breath) breath.textContent = 'En pausa';
      if (circle) circle.classList.remove('is-active');
      return;
    }
    const { phase, progress } = MeditationCore.breathPhase(MeditationCore.elapsedMs(meditation));
    // Inhalar: el círculo crece; exhalar: se encoge. Curva suave para que se sienta natural.
    const eased = (1 - Math.cos(Math.PI * progress)) / 2;
    const scale = phase === 'inhale' ? 0.7 + 0.3 * eased : 1 - 0.3 * eased;
    if (breath) breath.textContent = phase === 'inhale' ? 'Inhala…' : 'Exhala…';
    if (circle) { circle.style.transform = `scale(${scale.toFixed(3)})`; circle.classList.add('is-active'); }
  }

  function renderMeditation() {
    if (typeof MeditationCore === 'undefined') return;
    const selected = meditation ? Math.round(meditation.durationMs / 60000) : meditationMinutesSetting();
    $$('#meditate-durations .meditate-chip').forEach(btn => {
      const on = Number(btn.dataset.minutes) === selected;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      btn.disabled = !!meditation && !on;
    });
    const start = $('#meditate-start');
    const pause = $('#meditate-pause');
    const stop = $('#meditate-stop');
    if (start) start.hidden = !!meditation;
    if (pause) pause.hidden = !meditation;
    if (stop) stop.hidden = !meditation;
    const paused = meditation && meditation.status === 'paused';
    const pIcon = $('#meditate-pause-icon');
    const pLabel = $('#meditate-pause-label');
    if (pIcon) pIcon.textContent = paused ? 'play_arrow' : 'pause';
    if (pLabel) pLabel.textContent = paused ? 'Seguir' : 'Pausar';

    const sum = MeditationCore.summarize(safeStorageGet(MEDITATION_LOG_KEY, []), todayStr());
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('#meditate-today', sum.todayMinutes);
    set('#meditate-streak', sum.streak);
    set('#meditate-sessions', sum.sessions);
    renderMeditationClock();
  }

  // En el APK, el aviso de fin de fase se programa en Android para que llegue aunque la app
  // esté en segundo plano (ahí el WebView congela los temporizadores de JavaScript).
  let focusNotifState = { status: '', at: 0 };
  function syncFocusNativeNotif() {
    if (!nativeNotifs()) return;
    const t = activeFocusTimer;
    let at = 0;
    if (t && (t.status === 'running' || t.status === 'break') && typeof TimerCore !== 'undefined') {
      const { remainingSeconds } = TimerCore.getElapsedAndRemaining(t);
      if (remainingSeconds > 0) at = Date.now() + remainingSeconds * 1000;
    }
    const status = at ? t.status : '';
    if (status === focusNotifState.status && Math.abs(at - focusNotifState.at) < 5000) return;
    focusNotifState = { status, at };
    if (!at) { cancelNativeNotif(NOTIF_ID_FOCUS); return; }
    if (status === 'break') {
      scheduleNativeNotif(NOTIF_ID_FOCUS, '¡Descanso Finalizado!', 'Listo para el siguiente ciclo de enfoque.', at);
    } else {
      scheduleNativeNotif(NOTIF_ID_FOCUS, '¡Tiempo de Enfoque Completado!', 'Toma un merecido descanso.', at);
    }
  }

  // ── Tick Loop del Temporizador ──
  function startFocusTimerTickLoop() {
    if (focusIntervalHandle) clearInterval(focusIntervalHandle);

    focusIntervalHandle = setInterval(() => {
      if (!activeFocusTimer) {
        const stored = loadActiveFocusSession();
        if (stored && (!stored.tabId || stored.tabId === TAB_ID) && (stored.status === 'running' || stored.status === 'paused' || stored.status === 'break')) {
          stored.tabId = TAB_ID;
          activeFocusTimer = stored;
        }
      }

      syncFocusNativeNotif();
      if (!activeFocusTimer || activeFocusTimer.status === 'idle' || activeFocusTimer.status === 'completed' || activeFocusTimer.status === 'abandoned') {
        updateFocusUIBadges();
        return;
      }

      if (activeFocusTimer.status === 'running' || activeFocusTimer.status === 'break') {
        if (typeof TimerCore !== 'undefined') {
          const tickRes = TimerCore.tick(activeFocusTimer);
          activeFocusTimer = (tickRes && tickRes.state) ? tickRes.state : activeFocusTimer;

          if (activeFocusTimer.status === 'waiting') {
            const gapMsg = $('#focus-gap-message');
            if (gapMsg) {
              const gapMins = Math.round((activeFocusTimer.gap_detected_ms || 0) / 60000);
              gapMsg.textContent = `Se detectó una ausencia de aproximadamente ${gapMins} minutos. ¿Continuaste estudiando durante este tiempo?`;
            }
            $('#focus-gap-overlay')?.classList.add('open');
          }

          if (tickRes && Array.isArray(tickRes.events)) {
            tickRes.events.forEach(evt => {
              if (evt.type === 'phase_completed') {
                sendFocusNotification('¡Tiempo de Enfoque Completado! ', 'Toma un merecido descanso.');
              } else if (evt.type === 'break_completed') {
                sendFocusNotification('¡Descanso Finalizado! ', 'Listo para el siguiente ciclo de enfoque.');
              }
            });
          }
        }

        saveActiveFocusSession(activeFocusTimer);
      }

      renderFocusTimerUI();
      updateFocusUIBadges();
    }, 1000);
  }

  // ── Excel Routine Template Downloader ──
  function downloadRoutineTemplate() {
    const headers = ['Hora', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'];
    
    const rows = [
      ['06:30 - 07:30', 'Calistenia', 'Correr', 'Calistenia', 'Correr', 'Calistenia', 'Correr', 'Dormir'],
      ['07:30 - 08:00', 'Desayunar', 'Desayunar', 'Desayunar', 'Desayunar', 'Desayunar', 'Desayunar', 'Desayunar'],
      ['08:00 - 09:00', 'Ingles', 'Ingles', 'Ingles', 'Ingles', 'Ingles', '', 'AI-300'],
      ['09:00 - 12:30', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', 'MLOPS', 'Estudio'],
      ['12:30 - 14:00', 'Almuerzo', 'Almuerzo', 'Almuerzo', 'Almuerzo', 'Almuerzo', 'Almuerzo', 'Almuerzo'],
      ['14:00 - 15:30', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', 'Libro'],
      ['15:30 - 16:40', 'Benja', 'Benja', 'Benja', 'Benja', 'Benja', 'Fuyu', 'Entretenimiento'],
      ['16:40 - 17:50', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', 'Fuyu', '', 'Entretenimiento'],
      ['18:20 - 19:00', 'Benja', 'Benja', 'Benja', 'Benja', 'Benja', 'Fuyu', 'Entretenimiento'],
      ['19:00 - 21:00', 'AI-300', 'MLOPS', 'AI-300', 'MLOPS', 'AI-300', 'Entretenimiento', 'Entretenimiento'],
      ['21:00 - 22:00', 'Entretenimiento', 'Entretenimiento', 'Entretenimiento', 'Entretenimiento', 'Entretenimiento', 'Entretenimiento', 'Entretenimiento'],
      ['22:00 - 23:00', 'Libro/Meditart', 'Libro/Meditart', 'Libro/Meditart', 'Libro/Meditart', 'Libro/Meditart', 'Entretenimiento', 'Planificación'],
      ['23:00 - 06:30', 'Dormir', 'Dormir', 'Dormir', 'Dormir', 'Dormir', 'Dormir', 'Dormir']
    ];

    try {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet([headers, ...rows]);
      XLSX.utils.book_append_sheet(wb, ws, "Rutina Semanal");
      XLSX.writeFile(wb, "plantilla_rutina_semanal.xlsx");
      showToast('Plantilla Excel descargada', 'download', 'var(--accent-teal)');
    } catch (err) {
      console.error(err);
      alert('Error al generar la plantilla de Excel.');
    }
  }

  function parseTimeRange(timeStr) {
    if (typeof timeStr !== 'string') return { start: '', end: '' };
    const parts = timeStr.split('-').map(p => p.trim());
    if (parts.length < 2) return { start: '', end: '' };
    
    const padTime = (t) => {
      const partsT = t.split(':');
      if (partsT.length < 2) return '';
      const h = partsT[0].trim();
      const m = partsT[1].trim();
      return `${h.padStart(2, '0')}:${m.padStart(2, '0')}`;
    };

    return {
      start: padTime(parts[0]),
      end: padTime(parts[1])
    };
  }

  // ── Excel Routine File Handler ──
  async function handleRoutineFile(file) {
    const startDateVal = $('#routine-start-date').value;
    const endDateVal = $('#routine-end-date').value;
    if (!startDateVal || !endDateVal) {
      alert('Por favor, selecciona las fechas de inicio y fin.');
      return;
    }

    const start = new Date(startDateVal + 'T00:00:00');
    const end = new Date(endDateVal + 'T23:59:59');

    if (end < start) {
      alert('La fecha de fin debe ser posterior a la fecha de inicio.');
      return;
    }

    if ($('#routine-clear-existing')?.checked) {
      const ok = await confirmAction({
        title: 'Importar y reemplazar',
        message: `Se borrarán las actividades existentes entre ${startDateVal} y ${endDateVal} antes de importar la rutina.`,
        confirmLabel: 'Reemplazar'
      });
      if (!ok) return;
    }

    const reader = new FileReader();
    reader.onload = function (e) {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        
        const firstSheetName = workbook.SheetNames[0];
        const sheet = workbook.Sheets[firstSheetName];
        
        const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        if (rawRows.length === 0) {
          alert('El archivo Excel está vacío.');
          return;
        }

        const headers = rawRows[0].map(h => String(h).trim().toLowerCase());
        
        const hasHora = headers.includes('hora');
        const dayNames = {
          0: ['domingo'],
          1: ['lunes'],
          2: ['martes'],
          3: ['miercoles', 'miércoles'],
          4: ['jueves'],
          5: ['viernes'],
          6: ['sabado', 'sábado']
        };

        const dayColIdxMap = {};
        let isMatrixFormat = hasHora;
        
        if (isMatrixFormat) {
          let matchedDays = 0;
          for (let d = 0; d <= 6; d++) {
            const possibleNames = dayNames[d];
            const idx = headers.findIndex(h => possibleNames.includes(h));
            if (idx !== -1) {
              dayColIdxMap[d] = idx;
              matchedDays++;
            }
          }
          if (matchedDays === 0) {
            isMatrixFormat = false;
          }
        }

        const clearExisting = $('#routine-clear-existing').checked;

        // Collect all dates in range
        const datesToPopulate = [];
        let curr = new Date(start);
        while (curr <= end) {
          datesToPopulate.push(toDateStr(curr));
          curr.setDate(curr.getDate() + 1);
        }

        // Clean if requested
        if (clearExisting) {
          // El borrado debe viajar al servidor; si no, lo viejo vuelve junto a lo importado.
          const deletedAt = new Date().toISOString();
          activities.filter(a => !a.deleted_at && datesToPopulate.includes(a.date)).forEach(a => {
            enqueueChange({ ...a, collection: 'activities', deleted_at: deletedAt, updated_at: deletedAt, base_version: a.version || 1, version: (a.version || 1) + 1 });
          });
          activities = activities.filter(a => !datesToPopulate.includes(a.date));
        }

        let addedCount = 0;

        if (isMatrixFormat) {
          const horaColIdx = headers.indexOf('hora');
          for (let i = 1; i < rawRows.length; i++) {
            const timeCell = rawRows[i][horaColIdx];
            if (!timeCell) continue;

            const { start: startTime, end: endTime } = parseTimeRange(String(timeCell));
            if (!startTime) continue;

            datesToPopulate.forEach(dateStr => {
              const dateObj = new Date(dateStr + 'T12:00:00');
              const dayNum = dateObj.getDay();
              const colIdx = dayColIdxMap[dayNum];
              if (colIdx === undefined) return;

              const taskTitle = rawRows[i][colIdx];
              if (!taskTitle || String(taskTitle).trim() === '') return;

              const newAct = {
                id: uid(),
                title: String(taskTitle).trim(),
                date: dateStr,
                startTime,
                endTime,
                description: '',
                priority: 'medium',
                tags: [],
                completed: false,
                version: 1,
                updated_at: new Date().toISOString()
              };
              if (SyncCore.findDuplicateActivity(activities, newAct)) return;
              activities.push(newAct);
              enqueueChange({ ...newAct, collection: 'activities' });
              addedCount++;
            });
          }
        } else {
          // Fallback to old structure
          const sheetSemana = workbook.Sheets['Semana'] || sheet;
          const sheetFinSemana = workbook.Sheets['Fin_de_Semana'] || sheet;

          const dataSemana = XLSX.utils.sheet_to_json(sheetSemana);
          const dataFinSemana = XLSX.utils.sheet_to_json(sheetFinSemana);

          datesToPopulate.forEach(dateStr => {
            const dateObj = new Date(dateStr + 'T12:00:00');
            const day = dateObj.getDay();
            const isWeekend = (day === 0 || day === 6);
            const routineSource = isWeekend ? dataFinSemana : dataSemana;

            routineSource.forEach(row => {
              const title = row['Título'] || row['Titulo'] || row['title'];
              if (!title) return;

              const startTime = row['Hora inicio'] || row['Hora Inicio'] || row['startTime'] || '';
              const endTime = row['Hora fin'] || row['Hora Fin'] || row['endTime'] || '';
              const priority = (row['Prioridad'] || row['priority'] || 'medium').toLowerCase();
              const tagsRaw = row['Etiqueta'] || row['Etiquetas'] || row['tags'] || '';
              const description = row['Descripción'] || row['Descripcion'] || row['description'] || '';

              const tags = typeof tagsRaw === 'string' 
                ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean)
                : [String(tagsRaw)].filter(Boolean);

              const settings = loadSettings();
              const allowFocus = (typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault)
                ? FocusCore.shouldAllowFocusDefault({ tags, title }, settings)
                : false;

              const newAct = {
                id: uid(),
                title,
                date: dateStr,
                startTime,
                endTime,
                description,
                priority: ['low', 'medium', 'high'].includes(priority) ? priority : 'medium',
                tags,
                allow_focus: allowFocus,
                completed: false,
                version: 1,
                updated_at: new Date().toISOString()
              };

              if (SyncCore.findDuplicateActivity(activities, newAct)) return;
              activities.push(newAct);
              enqueueChange({ ...newAct, collection: 'activities' });
              addedCount++;
            });
          });
        }

        saveActivities(activities);
        renderDashboard();
        renderActivityList();
        renderCalendar();
        scheduleWebAlarms();

        // Close modal
        $('#routine-overlay').classList.remove('open');
        showToast(`Rutina importada: ${addedCount} actividades`, 'table_chart', 'var(--accent-teal)');
      } catch (err) {
        console.error(err);
        alert('Error al leer el archivo Excel. Asegúrate de usar la plantilla correcta.');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  // ── AI Agent Chat Helper UI Methods ──
  function formatMarkdown(text) {
    if (!text) return '';
    let html = escHTML(text);
    // Tablas básicas en Markdown
    const lines = html.split('\n');
    let inTable = false;
    let tableHtml = '';
    const outputLines = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('|') && line.endsWith('|')) {
        const cells = line.split('|').slice(1, -1).map(c => c.trim());
        if (cells.every(c => /^:?-+:?$/.test(c))) {
          // Separador de tabla, saltar
          continue;
        }
        if (!inTable) {
          inTable = true;
          tableHtml = '<div style="overflow-x:auto; margin:6px 0;"><table style="width:100%; border-collapse:collapse; font-size:0.8rem; border:1px solid var(--border-medium);">';
          tableHtml += '<tr style="background:rgba(0,0,0,0.04); font-weight:600;">' + cells.map(c => `<th style="padding:4px 8px; border:1px solid var(--border-subtle); text-align:left;">${c}</th>`).join('') + '</tr>';
        } else {
          tableHtml += '<tr>' + cells.map(c => `<td style="padding:4px 8px; border:1px solid var(--border-subtle);">${c}</td>`).join('') + '</tr>';
        }
      } else {
        if (inTable) {
          tableHtml += '</table></div>';
          outputLines.push(tableHtml);
          inTable = false;
          tableHtml = '';
        }
        outputLines.push(lines[i]);
      }
    }
    if (inTable) {
      tableHtml += '</table></div>';
      outputLines.push(tableHtml);
    }

    html = outputLines.join('\n');
    // Negrita **texto**
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    // Cursiva *texto*
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    // Código en línea `codigo`
    html = html.replace(/`(.*?)`/g, '<code style="background:rgba(0,0,0,0.06); padding:2px 4px; border-radius:4px; font-family:monospace; font-size:0.82rem;">$1</code>');
    // Listas viñetas
    html = html.replace(/^[ \t]*[-*][ \t]+(.*)$/gm, '<li style="margin-left:16px;">$1</li>');
    // Saltos de línea
    html = html.replace(/\n/g, '<br>');
    return html;
  }

  function addAgentMessage(text) {
    const msgs = $('#chat-messages');
    if (!msgs) return;
    const div = document.createElement('div');
    div.className = 'chat-message agent';
    div.innerHTML = formatMarkdown(text);
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
  }


  function addUserMessage(text) {
    const msgs = $('#chat-messages');
    if (!msgs) return;
    const div = document.createElement('div');
    div.className = 'chat-message user';
    div.textContent = text;
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function addTypingIndicator() {
    const msgs = $('#chat-messages');
    if (!msgs) return;
    const div = document.createElement('div');
    div.className = 'chat-message agent';
    div.id = 'chat-typing-indicator';
    div.innerHTML = '<span style="opacity:0.6;">Pensando...</span>';
    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function removeTypingIndicator() {
    $('#chat-typing-indicator')?.remove();
  }

  // ── Database Action Executor for Agent ──
  function executeAgentActions(actions) {
    if (!Array.isArray(actions)) return;
    let modified = false;

    actions.forEach(action => {
      if (action.type === 'add') {
        if (!action.title) return;
        if (SyncCore.findDuplicateActivity(activities, { ...action, date: action.date || todayStr() })) return;
        activities.push({
          id: uid(),
          title: action.title,
          date: action.date || todayStr(),
          startTime: action.startTime || '',
          endTime: action.endTime || '',
          description: action.description || '',
          priority: action.priority || 'medium',
          tags: action.tags || [],
          completed: false
        });
        modified = true;
      } else if (action.type === 'cancel') {
        const id = action.id;
        if (id) {
          activities = activities.filter(a => a.id !== id);
          modified = true;
        }
      } else if (action.type === 'complete') {
        const act = activities.find(a => a.id === action.id);
        if (act) {
          act.completed = true;
          modified = true;
        }
      } else if (action.type === 'uncomplete') {
        const act = activities.find(a => a.id === action.id);
        if (act) {
          act.completed = false;
          modified = true;
        }
      } else if (action.type === 'update') {
        const act = activities.find(a => a.id === action.id);
        if (act) {
          if (action.title !== undefined) act.title = action.title;
          if (action.date !== undefined) act.date = action.date;
          if (action.startTime !== undefined) act.startTime = action.startTime;
          if (action.endTime !== undefined) act.endTime = action.endTime;
          if (action.priority !== undefined) act.priority = action.priority;
          if (action.tags !== undefined) act.tags = action.tags;
          if (action.description !== undefined) act.description = action.description;
          modified = true;
        }
      }
    });

    if (modified) {
      saveActivities(activities);
      renderDashboard();
      renderActivityList();
      renderCalendar();
      scheduleWebAlarms();
    }
  }

  // ── AI Callers (Groq / n8n) ──
  let groqChatHistory = [];

  async function callGroq(userText, apiKey, relevantActs) {
    const url = 'https://api.groq.com/openai/v1/chat/completions';
    const now = new Date();
    const systemPrompt = `Eres un asistente de productividad para la app "Mi Diario". Debes responder en formato JSON válido con los campos:
1. "reply" (string): Tu respuesta al usuario en español, de forma amable y concisa. Explica brevemente qué cambios has hecho.
2. "actions" (array de objetos): Acciones a realizar en la base de datos de actividades.

Acciones permitidas en el array:
- { "type": "add", "title": string, "date": "YYYY-MM-DD", "startTime": "HH:MM" (opcional), "endTime": "HH:MM" (opcional), "priority": "high"|"medium"|"low" (opcional), "tags": [string] (opcional), "description": string (opcional) }
- { "type": "cancel", "id": string }
- { "type": "complete", "id": string }
- { "type": "uncomplete", "id": string }
- { "type": "update", "id": string, ...campos opcionales... }

La fecha y hora actuales son: ${now.toLocaleString('es-ES', { timeZone: 'America/Bogota' })}. Hoy es ${DAYS_ES[now.getDay()]}.
A continuación, tienes las actividades relevantes en la base de datos (de los últimos y próximos 3 días):
${JSON.stringify(relevantActs, null, 2)}

Si el usuario pide cancelar, cambiar horas, completar o añadir actividades, traduce esto a los objetos correspondientes en "actions" usando sus IDs exactos. Si solo te hace una pregunta, deja el array "actions" vacío.
SIEMPRE devuelve un JSON válido.
`;

    groqChatHistory.push({ role: 'user', content: userText });
    
    if (groqChatHistory.length > 6) {
      groqChatHistory = groqChatHistory.slice(-6);
    }

    const messages = [
      { role: 'system', content: systemPrompt },
      ...groqChatHistory
    ];

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: messages,
          temperature: 0.1,
          response_format: { type: 'json_object' }
        })
      });

      removeTypingIndicator();

      if (!response.ok) {
        const errText = await response.text();
        console.error('Groq Error:', errText);
        let detail = '';
        try { detail = JSON.parse(errText).error.message; } catch (e) { detail = errText.slice(0, 200); }
        const hint = response.status === 401
          ? 'La API Key no es válida.'
          : response.status === 429
            ? 'Límite de uso alcanzado, intenta en un momento.'
            : response.status === 404 || response.status === 400
              ? 'Modelo no disponible o petición inválida.'
              : 'Error del servicio.';
        addAgentMessage(`Groq (${response.status}): ${hint}\n${detail}`);
        return;
      }

      const resData = await response.json();
      const content = resData.choices[0].message.content;
      const parsed = JSON.parse(content);
      
      groqChatHistory.push({ role: 'assistant', content: content });

      addAgentMessage(parsed.reply);

      if (parsed.actions && parsed.actions.length > 0) {
        executeAgentActions(parsed.actions);
      }
    } catch (err) {
      console.error(err);
      removeTypingIndicator();
      addAgentMessage('Error procesando la respuesta del agente.');
    }
  }

  // ── Backend LangGraph agent ──
  // En el APK (Capacitor) la app corre en https://localhost dentro del teléfono: ahí el servidor
  // no se puede adivinar y hay que configurarlo (la dirección de Tailscale de tu PC).
  function isNativeApp() {
    return !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform());
  }

  function getBackendBaseUrl() {
    settings = loadSettings();
    if (settings.backendUrl) return settings.backendUrl.replace(/\/+$/, '');
    if (isNativeApp()) return '';
    // La web la sirve el propio backend (uvicorn en local o Vercel): misma dirección.
    // Solo el servidor estático de desarrollo (npm run dev, puerto 8081) va aparte.
    if (window.location.protocol.startsWith('http') && window.location.port !== '8081') {
      return window.location.origin;
    }
    return 'http://127.0.0.1:8000';
  }

  function hasBackend() {
    return !!getBackendBaseUrl();
  }

  function backendHeaders() {
    settings = loadSettings();
    const h = { 'Content-Type': 'application/json' };
    const session = loadSession();
    if (session && session.token) h['Authorization'] = `Bearer ${session.token}`;
    return h;
  }

  async function backendPost(path, body) {
    const base = getBackendBaseUrl();
    const res = await fetch(base + path, { method: 'POST', headers: backendHeaders(), body: JSON.stringify(body) });
    if (res.status === 401) handleUnauthorized();
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.json()).detail; } catch (e) { detail = await res.text(); }
      throw new Error(`(${res.status}) ${detail}`);
    }
    return res.json();
  }

  const COLLECTION_LABELS = {
    activities: 'Actividad',
    subjects: 'Materia',
    topics: 'Tema',
    focus_sessions: 'Sesión de Enfoque',
    learning_notes: 'Nota de Aprendizaje',
    workout_routines: 'Rutina de Ejercicio',
    workouts: 'Entreno',
    notes: 'Apunte',
    pending_tasks: 'Pendiente'
  };

  // Una sola sincronización a la vez: si llega otra petición mientras hay una en curso,
  // se repite al terminar para subir lo que se haya encolado entretanto.
  let syncPromise = null;
  let syncAgain = false;
  function syncWithBackend() {
    if (syncPromise) { syncAgain = true; return syncPromise; }
    syncPromise = (async () => {
      try {
        let result;
        do { syncAgain = false; result = await runSyncWithBackend(); } while (syncAgain);
        return result;
      } finally {
        syncPromise = null;
      }
    })();
    return syncPromise;
  }

  async function runSyncWithBackend() {
    activities = loadActivities();
    subjects = loadSubjects();
    topics = loadTopics();
    focusSessions = loadFocusSessions();
    learningNotes = loadLearningNotes();

    const base = getBackendBaseUrl();
    let queue = getSyncQueue();
    if (typeof SyncCore !== 'undefined' && SyncCore.migrateLegacyQueue) {
      queue = SyncCore.migrateLegacyQueue(queue);
      saveSyncQueue(queue);
    }
    const lastSync = getLastSync();

    const collectionsPayload = {
      activities: queue.filter(q => !q.collection || q.collection === 'activities'),
      subjects: queue.filter(q => q.collection === 'subjects'),
      topics: queue.filter(q => q.collection === 'topics'),
      focus_sessions: queue.filter(q => q.collection === 'focus_sessions'),
      learning_notes: queue.filter(q => q.collection === 'learning_notes'),
      workout_routines: queue.filter(q => q.collection === 'workout_routines'),
      workouts: queue.filter(q => q.collection === 'workouts'),
      notes: queue.filter(q => q.collection === 'notes'),
      pending_tasks: queue.filter(q => q.collection === 'pending_tasks')
    };

    try {
      const res = await fetch(base + '/sync', {
        method: 'POST',
        headers: backendHeaders(),
        // Sin fecha de última sincronización (dispositivo nuevo o datos locales borrados) se pide todo al servidor.
        body: JSON.stringify({ collections: collectionsPayload, since: lastSync, full_pull: !lastSync })
      });
      if (res.status === 401) { handleUnauthorized(); return false; }
      if (!res.ok) return false;
      const data = await res.json();

      // Solo salen de la cola los cambios enviados que no se tocaron mientras la petición estaba en curso.
      let remainingQueue = (typeof SyncCore !== 'undefined' && SyncCore.remainingAfterSync)
        ? SyncCore.remainingAfterSync(getSyncQueue(), queue)
        : [];
      saveSyncQueue(remainingQueue);

      const results = data.results || {};
      let allConflicts = [];
      let allRejected = [];
      let allUnknown = [];

      Object.entries(results).forEach(([colName, colRes]) => {
        if (Array.isArray(colRes.conflicts)) {
          colRes.conflicts.forEach(c => allConflicts.push({ ...c, collection: colName }));
        }
        if (Array.isArray(colRes.rejected)) {
          allRejected.push(...colRes.rejected);
        }
        if (Array.isArray(colRes.unknown_fields)) {
          allUnknown.push(...colRes.unknown_fields);
        }
      });

      // Manejo de ítems rechazados por validación del servidor
      if (allRejected.length > 0) {
        let rejectedStore = getRejectedStore();
        if (typeof SyncCore !== 'undefined' && SyncCore.handleRejectedItems) {
          // Se guardan en el almacén de rechazados; ya salieron de la cola porque se enviaron.
          const resRej = SyncCore.handleRejectedItems(rejectedStore, queue, allRejected);
          saveRejectedStore(resRej.rejectedStore);
        }
        showToast(`${allRejected.length} elemento(s) rechazado(s) por validación.`, 'warning', 'var(--accent-amber)');
      }

      // Manejo de campos desconocidos reportados
      if (allUnknown.length > 0) {
        console.warn('[SyncCore] Campos desconocidos reportados por el servidor:', allUnknown);
      }

      // Manejo de conflictos sin pérdida silenciosa
      if (allConflicts.length > 0) {
        let conflictsStore = getConflictsStore();
        if (typeof SyncCore !== 'undefined' && SyncCore.handleSyncConflicts) {
          const resConf = SyncCore.handleSyncConflicts(conflictsStore, queue, allConflicts);
          saveConflictsStore(resConf.conflictsStore);
        }
        const first = allConflicts[0];
        const label = COLLECTION_LABELS[first.collection] || 'elemento';
        showToast(`Conflicto en ${label}: el servidor tiene una versión más nueva (v${first.server_version}).`, 'warning', 'var(--accent-amber)');
      }

      if (data.server_time) {
        setLastSync(data.server_time);
      }

      // Mezclar cambios remotos usando SyncCore para cada colección
      const mergeCol = (localList, colName, saveFn) => {
        const colRes = results[colName];
        if (!colRes || !Array.isArray(colRes.changes)) return;
        if (typeof SyncCore !== 'undefined' && SyncCore.mergeCollectionChanges) {
          const { activities: merged, modified } = SyncCore.mergeCollectionChanges(localList, colRes.changes, {
            resyncRequired: Boolean(data.resync_required || colRes.resync_required),
            pendingQueue: remainingQueue.filter(q => q.collection === colName)
          });
          if (modified) saveFn(merged);
        }
      };

      mergeCol(activities, 'activities', (m) => {
        activities = m;
        saveActivities(activities);
        renderDashboard();
        renderActivityList();
        renderCalendar();
        renderDiarioGrid();
        scheduleWebAlarms();
      });
      mergeCol(subjects, 'subjects', (m) => {
        subjects = m;
        saveSubjects(subjects);
        if ($('#view-study')?.classList.contains('active')) renderStudyView();
        if (selectedSubjectIdForDetail) renderSubjectDetailContent(selectedSubjectIdForDetail);
      });
      mergeCol(topics, 'topics', (m) => {
        topics = m;
        saveTopics(topics);
        if ($('#view-study')?.classList.contains('active')) renderStudyView();
        if (selectedSubjectIdForDetail) renderSubjectDetailContent(selectedSubjectIdForDetail);
      });
      mergeCol(focusSessions, 'focus_sessions', (m) => {
        focusSessions = m;
        saveFocusSessions(focusSessions);
        if ($('#view-study')?.classList.contains('active')) renderStudyView();
        if (selectedSubjectIdForDetail) renderSubjectDetailContent(selectedSubjectIdForDetail);
      });
      mergeCol(loadWorkoutRoutines(), 'workout_routines', (m) => {
        saveWorkoutRoutines(m);
        if ($('#view-workout')?.classList.contains('active')) renderWorkoutView();
      });
      mergeCol(loadNotes(), 'notes', (m) => {
        saveNotes(m);
        refreshNotesEverywhere();
      });
      mergeCol(loadPending(), 'pending_tasks', (m) => {
        savePending(m);
        refreshPendingEverywhere();
      });
      mergeCol(loadWorkouts(), 'workouts', (m) => {
        saveWorkouts(m);
        renderDiarioGrid();
        if ($('#view-workout')?.classList.contains('active')) renderWorkoutView();
      });
      mergeCol(learningNotes, 'learning_notes', (m) => {
        learningNotes = m;
        saveLearningNotes(learningNotes);
      });

      return true;
    } catch (err) {
      console.warn('Sync backend en espera:', err);
      return false;
    } finally {
      updateConflictsBadge();
    }
  }

  // ── Conflicts Resolution UI ──
  function updateConflictsBadge() {
    const store = getConflictsStore();
    const count = Object.keys(store).length;
    const btn = $('#btn-conflicts');
    const badge = $('#conflicts-badge');
    if (!btn) return;
    if (count > 0) {
      btn.style.display = 'inline-flex';
      if (badge) badge.textContent = count;
    } else {
      btn.style.display = 'none';
      const overlay = $('#conflicts-overlay');
      if (overlay) overlay.classList.remove('open');
    }
  }

  function openConflictsModal() {
    const overlay = $('#conflicts-overlay');
    if (!overlay) return;
    renderConflictsList();
    overlay.classList.add('open');
  }

  function closeConflictsModal() {
    const overlay = $('#conflicts-overlay');
    if (overlay) overlay.classList.remove('open');
  }

  function renderConflictsList() {
    const container = $('#conflicts-list');
    if (!container) return;
    const store = getConflictsStore();
    const ids = Object.keys(store);

    if (ids.length === 0) {
      container.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:15px;">No hay conflictos pendientes ✓</p>';
      return;
    }

    container.innerHTML = ids.map(id => {
      const conf = store[id];
      const local = conf.localChange || {};
      const server = conf.serverItem || {};
      const collection = conf.collection || local.collection || 'activities';
      const colLabel = COLLECTION_LABELS[collection] || 'Elemento';
      const title = local.title || local.name || local.goal || (local.learned_text ? local.learned_text.substring(0, 30) + '...' : '') || server.title || server.name || id;
      const subtitle = local.date || local.started_at || '';

      return `
        <div class="conflict-card" style="border:1px solid var(--border-medium); border-radius:var(--radius-md); padding:12px; background:var(--bg-card); margin-bottom:10px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:8px;">
            <div>
              <span style="font-size:0.75rem; background:rgba(91,111,160,0.15); color:var(--accent-teal); padding:1px 6px; border-radius:4px; font-weight:600; margin-bottom:4px; display:inline-block;">
                ${colLabel}
              </span>
              <div style="font-weight:600; font-size:0.95rem; color:var(--text-primary);">${escHTML(title)}</div>
              ${subtitle ? `<div style="font-size:0.8rem; color:var(--text-muted);">${subtitle}</div>` : ''}
            </div>
            <span style="font-size:0.75rem; background:rgba(255,171,0,0.15); color:var(--accent-amber); padding:2px 8px; border-radius:12px; font-weight:600;">
              Servidor v${conf.serverVersion || 2}
            </span>
          </div>
          <p style="font-size:0.8rem; color:var(--text-muted); margin-bottom:12px;">
            Tu cambio local: <em>"${escHTML(title)}"</em>
          </p>
          <div style="display:flex; gap:8px;">
            <button class="btn-secondary" style="flex:1; padding:6px 10px; font-size:0.8rem;" data-resolve="discard" data-id="${id}">
              Usar la del servidor
            </button>
            <button class="btn-primary" style="flex:1; padding:6px 10px; font-size:0.8rem;" data-resolve="rebase" data-id="${id}" data-version="${conf.serverVersion || 2}">
              Re-aplicar la mía
            </button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-resolve]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const action = btn.dataset.resolve;
        const id = btn.dataset.id;
        const currentStore = getConflictsStore();

        if (action === 'discard') {
          if (typeof SyncCore !== 'undefined' && SyncCore.discardConflictChange) {
            const res = SyncCore.discardConflictChange(currentStore, id, { generateUUIDFn: generateUUID });
            saveConflictsStore(res.conflictsStore);
            if (res.preservedNote) {
              learningNotes = loadLearningNotes();
              learningNotes.push(res.preservedNote);
              saveLearningNotes(learningNotes);
              enqueueChange({ ...res.preservedNote, collection: 'learning_notes' });
              showToast('Nota preservada como copia local y versión del servidor adoptada ✓');
            } else {
              showToast('Versión del servidor adoptada ✓');
            }
          } else {
            delete currentStore[id];
            saveConflictsStore(currentStore);
            showToast('Versión del servidor adoptada ✓');
          }
          renderConflictsList();
          await syncWithBackend();
        } else if (action === 'rebase') {
          const version = parseInt(btn.dataset.version || '2', 10);
          const queue = getSyncQueue();
          if (typeof SyncCore !== 'undefined' && SyncCore.rebaseConflictChange) {
            const res = SyncCore.rebaseConflictChange(currentStore, queue, id, version);
            saveConflictsStore(res.conflictsStore);
            saveSyncQueue(res.queue);
          }
          showToast('Re-aplicando cambio sobre la versión del servidor...');
          renderConflictsList();
          await syncWithBackend();
        }
      });
    });
  }

  function addConfirmPrompt(pending, onDecision) {
    const msgs = $('#chat-messages');
    if (!msgs) return;
    const div = document.createElement('div');
    div.className = 'chat-message agent';
    div.style.background = 'rgba(255, 171, 0, 0.08)';
    div.style.border = '1px solid rgba(255, 171, 0, 0.3)';

    const actionsList = (pending.actions || []).map(a => {
      if (a.tool === 'delete_activity') {
        const actId = a.args?.activity_id;
        const act = activities.find(x => x.id === actId);
        const title = act ? `<strong>${escHTML(act.title)}</strong> (${act.date})` : `ID <code>${actId}</code>`;
        return `Eliminar: ${title}`;
      }
      return `<strong>${escHTML(a.tool)}</strong>: <code>${escHTML(JSON.stringify(a.args))}</code>`;
    }).join('<br>');

    div.innerHTML = `
      <div style="font-weight:600; color:var(--accent-amber); margin-bottom:6px; display:flex; align-items:center; gap:6px;">
        <span class="material-icons-round" style="font-size:18px;">warning_amber</span>
        Confirmación requerida
      </div>
      <div style="font-size:0.84rem; margin-bottom:10px; line-height:1.4;">
        El asistente solicita ejecutar la siguiente acción:
        <div style="margin-top:6px; padding:8px; background:rgba(0,0,0,0.04); border-radius:6px; font-size:0.8rem;">
          ${actionsList}
        </div>
      </div>
      <div style="display:flex; gap:8px;">
        <button class="btn-confirm-yes" style="flex:1; padding:7px 12px; background:var(--accent-teal); color:#0D0D0F; border:none; border-radius:6px; font-weight:600; cursor:pointer; font-size:0.8rem; display:flex; align-items:center; justify-content:center; gap:4px;">
          <span class="material-icons-round" style="font-size:16px;">check</span> Confirmar
        </button>
        <button class="btn-confirm-no" style="flex:1; padding:7px 12px; background:rgba(255,82,82,0.12); color:var(--accent-red); border:1px solid rgba(255,82,82,0.3); border-radius:6px; font-weight:600; cursor:pointer; font-size:0.8rem; display:flex; align-items:center; justify-content:center; gap:4px;">
          <span class="material-icons-round" style="font-size:16px;">close</span> Cancelar
        </button>
      </div>
    `;

    const btnYes = div.querySelector('.btn-confirm-yes');
    const btnNo = div.querySelector('.btn-confirm-no');

    const handleDecision = (approved) => {
      btnYes.disabled = true;
      btnNo.disabled = true;
      btnYes.style.opacity = '0.5';
      btnNo.style.opacity = '0.5';
      div.insertAdjacentHTML('beforeend', `<div style="margin-top:8px; font-size:0.75rem; color:${approved ? 'var(--accent-teal)' : 'var(--accent-red)'}; font-weight:600;">${approved ? '✓ Acción confirmada' : '✕ Acción cancelada'}</div>`);
      onDecision(approved);
    };

    btnYes.addEventListener('click', () => handleDecision(true));
    btnNo.addEventListener('click', () => handleDecision(false));

    msgs.appendChild(div);
    msgs.scrollTop = msgs.scrollHeight;
  }

  async function handleBackendResult(data) {
    if (data.reply) addAgentMessage(data.reply);
    if (data.pending) {
      addConfirmPrompt(data.pending, async (approved) => {
        addTypingIndicator();
        try {
          const next = await backendPost('/agent/confirm', { thread_id: 'web', approved });
          removeTypingIndicator();
          await handleBackendResult(next);
          await syncWithBackend();
        } catch (e) {
          removeTypingIndicator();
          addAgentMessage(`Error en confirmación: ${e.message}`);
        }
      });
    }
  }

  async function callBackendAgent(userText) {
    try {
      // 1. Sincroniza cambios locales pendientes antes de consultar al agente
      await syncWithBackend();

      // 2. Ejecuta turno del agente
      const data = await backendPost('/agent/chat', { message: userText, thread_id: 'web' });
      removeTypingIndicator();
      await handleBackendResult(data);

      // 3. Sincroniza cambios generados por el agente
      if (!data.pending) {
        await syncWithBackend();
      }
    } catch (err) {
      console.error(err);
      removeTypingIndicator();
      addAgentMessage(`Backend: ${err.message}`);
    }
  }



  async function callN8n(userText, relevantActs) {
    const url = settings.n8nUrl;
    const now = new Date();
    
    const payload = {
      message: userText,
      timestamp: now.toISOString(),
      currentTime: now.toLocaleTimeString(),
      currentDate: todayStr(),
      currentDay: DAYS_ES[now.getDay()],
      activities: relevantActs
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      removeTypingIndicator();

      if (!response.ok) {
        addAgentMessage('Error al conectar con n8n. Verifica la URL del Webhook.');
        return;
      }

      const resData = await response.json();
      if (resData && (resData.reply || resData.actions)) {
        addAgentMessage(resData.reply || 'Procesado.');
        if (resData.actions && resData.actions.length > 0) {
          executeAgentActions(resData.actions);
        }
      } else if (typeof resData === 'string') {
        addAgentMessage(resData);
      } else if (resData && resData.output) {
        addAgentMessage(resData.output);
      } else {
        addAgentMessage('Recibido de n8n, pero no se reconoció el formato (esperaba reply/actions).');
      }
    } catch (err) {
      console.error(err);
      removeTypingIndicator();
      addAgentMessage('Error al conectar con el servidor n8n.');
    }
  }

  // ══════════════════════════════════════════════════════════════
  // ── Ejercicio (calistenia + cardio): rutinas, entreno guiado, registro y progreso ──
  // ══════════════════════════════════════════════════════════════
  let workoutTab = 'train';
  let workoutProgressExercise = '';
  let routineEditing = null; // { id|null, exercises: [...], days: [] }
  let guidedTicker = null;
  let guidedAlerted = {}; // avisos ya emitidos por paso: { 'idx:pre': true, 'idx:end': true }
  let workoutWakeLock = null;

  const MEASURE_LABELS = { reps: 'Reps', time: 'Segundos', cardio: 'Cardio' };

  function activeWorkouts() {
    return loadWorkouts().filter(w => w && !w.deleted_at);
  }
  function activeRoutines() {
    return loadWorkoutRoutines().filter(r => r && !r.deleted_at).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }
  function loadWorkoutDraft() {
    return safeStorageGet(WORKOUT_DRAFT_KEY, null);
  }
  function saveWorkoutDraft(draft) {
    if (draft) safeStorageSet(WORKOUT_DRAFT_KEY, draft);
    else { try { localStorage.removeItem(WORKOUT_DRAFT_KEY); } catch (e) { /* sin almacenamiento */ } }
  }
  function isGuidedWorkoutActive() {
    const d = loadWorkoutDraft();
    return !!(d && d.mode === 'guided' && d.guided && !d.guided.finished);
  }

  function knownExerciseNames() {
    const names = new Map();
    const add = (n) => { const k = WorkoutCore.normalizeName(n); if (k && !names.has(k)) names.set(k, String(n).trim()); };
    activeWorkouts().forEach(w => (w.exercises || []).forEach(ex => add(ex.name)));
    activeRoutines().forEach(r => (r.exercises || []).forEach(ex => add(ex.name)));
    WorkoutCore.SUGGESTED_EXERCISES.forEach(ex => add(ex.name));
    return [...names.values()];
  }
  function suggestedMeasure(name) {
    const key = WorkoutCore.normalizeName(name);
    const known = WorkoutCore.SUGGESTED_EXERCISES.find(ex => WorkoutCore.normalizeName(ex.name) === key);
    if (known) return known.measure;
    const last = WorkoutCore.lastPerformance(activeWorkouts(), name);
    return last ? last.measure : 'reps';
  }
  function fillExerciseDatalist() {
    const dl = $('#workout-exercise-names');
    if (dl) dl.innerHTML = knownExerciseNames().map(n => `<option value="${escHTML(n)}"></option>`).join('');
  }

  function routineExerciseText(ex) {
    if (ex.measure === 'cardio') return WorkoutCore.formatTarget(ex);
    const sets = Number(ex.target_sets) || 1;
    const target = WorkoutCore.formatTarget(ex).replace(' reps', '');
    const rest = ex.rest_seconds == null ? WorkoutCore.DEFAULT_REST_SECONDS : Number(ex.rest_seconds);
    return `${sets}×${target}${rest ? ` · ${rest}s desc.` : ''}`;
  }

  function renderWorkoutView() {
    if (typeof WorkoutCore === 'undefined') return;
    $$('[data-workout-tab]').forEach(b => b.classList.toggle('active', b.dataset.workoutTab === workoutTab));
    ['train', 'routines', 'progress'].forEach(t => { const p = $(`#workout-panel-${t}`); if (p) p.hidden = t !== workoutTab; });
    if (workoutTab === 'train') renderWorkoutTrain();
    if (workoutTab === 'routines') renderWorkoutRoutines();
    if (workoutTab === 'progress') renderWorkoutProgress();
  }

  function routineCardHTML(r, all, { primaryLabel = 'Empezar', showDays = true } = {}) {
    const lastDone = all.filter(w => w.routine_id === r.id).map(w => w.date).sort().pop();
    const days = WorkoutCore.formatDays(r.days);
    return `
      <div class="workout-routine-card ${WorkoutCore.isCardioRoutine(r) ? 'is-cardio' : ''}">
        <div class="workout-routine-head">
          <h4>${escHTML(r.name)}</h4>
          <span class="workout-muted">${lastDone ? `Última vez: ${escHTML(lastDone)}` : 'Aún sin registrar'}</span>
        </div>
        ${showDays && days ? `<span class="workout-days">${escHTML(days)}</span>` : ''}
        <p class="workout-routine-exercises">${(r.exercises || []).map(ex => `${escHTML(ex.name)} <b>${escHTML(routineExerciseText(ex))}</b>`).join(' · ')}</p>
        <button type="button" class="btn-primary" data-start-routine="${escHTML(r.id)}">
          <span class="material-icons-round">play_arrow</span> ${primaryLabel}
        </button>
      </div>`;
  }

  function renderWorkoutTrain() {
    const all = activeWorkouts();
    const routines = activeRoutines();
    const sum = WorkoutCore.weeklySummary(all, todayStr());
    const summary = $('#workout-week-summary');
    if (summary) {
      summary.innerHTML = `
        <div class="workout-stat"><span class="workout-stat-value">${sum.workouts}</span><span class="workout-stat-label">entrenos esta semana</span></div>
        <div class="workout-stat"><span class="workout-stat-value">${sum.reps}</span><span class="workout-stat-label">repeticiones</span></div>
        <div class="workout-stat"><span class="workout-stat-value">${WorkoutCore.formatDuration(sum.seconds)}</span><span class="workout-stat-label">en isométricos</span></div>
        <div class="workout-stat"><span class="workout-stat-value">${sum.cardioMinutes}<small> min</small></span><span class="workout-stat-label">cardio · ${sum.distanceKm} km</span></div>
        <div class="workout-stat workout-stat--accent"><span class="workout-stat-value">${sum.weekStreak}</span><span class="workout-stat-label">semanas seguidas</span></div>`;
    }

    const today = $('#workout-today');
    if (today) {
      const planned = WorkoutCore.plannedRoutinesFor(routines, todayStr());
      const cardioAlternatives = routines.filter(r => WorkoutCore.isCardioRoutine(r) && !planned.includes(r));
      const dayName = WorkoutCore.DAY_NAMES[WorkoutCore.weekdayIndex(todayStr())];
      today.innerHTML = routines.length ? `
        <div class="workout-today-card">
          <div>
            <p class="workout-today-label">Hoy, ${escHTML(dayName)}</p>
            <h3 class="workout-today-title">${planned.length ? `Toca: ${planned.map(r => escHTML(r.name)).join(' + ')}` : 'Día de descanso'}</h3>
            ${planned.length ? `<p class="workout-muted">${escHTML((planned[0].exercises || []).map(ex => ex.name).join(' · '))}</p>` : '<p class="workout-muted">Si te apetece, sal a caminar o elige cualquier rutina.</p>'}
          </div>
          <div class="workout-today-actions">
            ${planned.map(r => `<button type="button" class="btn-primary" data-start-routine="${escHTML(r.id)}"><span class="material-icons-round">play_arrow</span> Empezar ${planned.length > 1 ? escHTML(r.name) : 'guiado'}</button>`).join('')}
            ${cardioAlternatives.map(r => `<button type="button" class="btn-outline" data-start-routine="${escHTML(r.id)}"><span class="material-icons-round">directions_run</span> ${planned.length ? 'Cambiar por' : ''} ${escHTML(r.name)}</button>`).join('')}
          </div>
        </div>` : `
        <div class="workout-empty">
          <span class="material-icons-round">fitness_center</span>
          <p>Aún no tienes rutinas. Carga el plan sugerido (3 días de calistenia + caminar y correr) o crea las tuyas.</p>
          <div class="workout-card-actions">
            <button type="button" class="btn-primary" data-load-plan>Cargar plan sugerido</button>
            <button type="button" class="btn-outline" data-workout-goto="routines">Crear rutina</button>
          </div>
        </div>`;
    }

    const start = $('#workout-start-list');
    if (start) start.innerHTML = routines.map(r => routineCardHTML(r, all)).join('') || '<p class="workout-muted">Sin rutinas todavía.</p>';

    const recent = $('#workout-recent-list');
    if (recent) {
      const routinesById = Object.fromEntries(loadWorkoutRoutines().map(r => [r.id, r]));
      const list = [...all].sort((a, b) => (b.date + (b.started_at || '')).localeCompare(a.date + (a.started_at || ''))).slice(0, 10);
      recent.innerHTML = list.length ? list.map(w => {
        const s = WorkoutCore.summarizeWorkout(w);
        const title = (w.routine_id && routinesById[w.routine_id] && routinesById[w.routine_id].name) || 'Entreno libre';
        const bits = [`${s.exercises} ejercicios`, `${s.sets} series`];
        if (s.reps) bits.push(`${s.reps} reps`);
        if (s.cardioSeconds) bits.push(`${Math.round(s.cardioSeconds / 60)} min cardio`);
        if (s.distanceKm) bits.push(`${s.distanceKm} km`);
        if (w.duration_minutes) bits.push(`${w.duration_minutes} min`);
        return `
          <details class="workout-history-item">
            <summary>
              <span class="workout-history-date">${escHTML(w.date)}</span>
              <span class="workout-history-title">${escHTML(title)}</span>
              <span class="workout-muted">${bits.join(' · ')}</span>
            </summary>
            <ul class="workout-history-sets">
              ${(w.exercises || []).map(ex => `<li><b>${escHTML(ex.name)}</b> ${escHTML(WorkoutCore.formatSets(ex.sets, ex.measure))}</li>`).join('')}
            </ul>
            ${w.notes ? `<p class="workout-muted">${escHTML(w.notes)}</p>` : ''}
            <button type="button" class="btn-text workout-delete" data-delete-workout="${escHTML(w.id)}">Eliminar entreno</button>
          </details>`;
      }).join('') : '<p class="workout-muted">Todavía no hay entrenos registrados.</p>';
    }
  }

  function renderWorkoutRoutines() {
    const el = $('#workout-routines-list');
    if (!el) return;
    const routines = activeRoutines();
    const missingPlan = WorkoutCore.planSeed(loadWorkoutRoutines()).length;
    const planBtn = $('#btn-load-plan');
    if (planBtn) planBtn.hidden = missingPlan === 0;
    el.innerHTML = routines.length ? routines.map(r => `
      <div class="workout-routine-card ${WorkoutCore.isCardioRoutine(r) ? 'is-cardio' : ''}">
        <div class="workout-routine-head"><h4>${escHTML(r.name)}</h4><span class="workout-muted">${(r.exercises || []).length} ejercicios</span></div>
        ${WorkoutCore.formatDays(r.days) ? `<span class="workout-days">${escHTML(WorkoutCore.formatDays(r.days))}</span>` : '<span class="workout-muted">Sin días asignados</span>'}
        <ul class="workout-routine-list">${(r.exercises || []).map(ex => `<li>${escHTML(ex.name)} <b>${escHTML(routineExerciseText(ex))}</b></li>`).join('')}</ul>
        ${r.notes ? `<p class="workout-muted">${escHTML(r.notes)}</p>` : ''}
        <div class="workout-card-actions">
          <button type="button" class="btn-outline" data-edit-routine="${escHTML(r.id)}"><span class="material-icons-round">edit</span> Editar</button>
          <button type="button" class="btn-text workout-delete" data-delete-routine="${escHTML(r.id)}">Eliminar</button>
        </div>
      </div>`).join('') : '<p class="workout-muted">No tienes rutinas todavía. Carga el plan sugerido o pulsa "Nueva rutina".</p>';
  }

  function renderWorkoutProgress() {
    const all = activeWorkouts();
    const records = WorkoutCore.personalRecords(all);
    const select = $('#workout-progress-exercise');
    if (select) {
      if (!records.some(r => WorkoutCore.normalizeName(r.name) === WorkoutCore.normalizeName(workoutProgressExercise))) {
        workoutProgressExercise = records[0] ? records[0].name : '';
      }
      select.innerHTML = records.length
        ? records.map(r => `<option value="${escHTML(r.name)}">${escHTML(r.name)} (${r.sessions})</option>`).join('')
        : '<option value="">Sin ejercicios registrados</option>';
      select.value = workoutProgressExercise;
    }

    const rec = records.find(r => WorkoutCore.normalizeName(r.name) === WorkoutCore.normalizeName(workoutProgressExercise));
    const chart = $('#workout-progress-chart');
    if (chart) {
      if (!rec) {
        chart.innerHTML = '<p class="workout-muted">Registra entrenos para ver tu evolución.</p>';
      } else {
        const series = WorkoutCore.weeklySeries(all, { today: todayStr(), weeks: 8, exerciseName: rec.name });
        const kind = rec.measure;
        const values = series.map(s => (kind === 'cardio' ? Math.round(s.cardioSeconds / 60) : kind === 'time' ? s.seconds : s.bestReps));
        const unit = kind === 'cardio' ? 'min' : kind === 'time' ? 's' : 'reps';
        const caption = kind === 'cardio' ? 'Minutos de cardio por semana' : kind === 'time' ? 'Segundos totales por semana' : 'Mejor serie (reps) por semana';
        const max = Math.max(1, ...values);
        const W = 320, H = 150, gap = 8, bw = (W - gap * 7) / 8;
        const bars = series.map((s, i) => {
          const v = values[i];
          const h = v ? Math.max(4, Math.round((v / max) * (H - 34))) : 0;
          const x = i * (bw + gap), y = H - 18 - h;
          const label = s.weekStart.substring(5).replace('-', '/');
          return `<g><title>Semana del ${s.weekStart}: ${v} ${unit}${s.best1RM ? ` · 1RM est. +${s.best1RM} kg` : ''}${s.distanceKm ? ` · ${s.distanceKm} km` : ''}</title>
            ${h ? `<rect x="${x}" y="${y}" width="${bw}" height="${h}" rx="4" class="workout-bar"></rect>` : `<rect x="${x}" y="${H - 20}" width="${bw}" height="2" class="workout-bar-empty"></rect>`}
            ${v ? `<text x="${x + bw / 2}" y="${y - 4}" text-anchor="middle" class="workout-bar-value">${v}</text>` : ''}
            <text x="${x + bw / 2}" y="${H - 4}" text-anchor="middle" class="workout-bar-label">${label}</text></g>`;
        }).join('');
        chart.innerHTML = `
          <p class="workout-muted">${caption} · últimas 8 semanas</p>
          <svg viewBox="0 0 ${W} ${H}" class="workout-chart" role="img" aria-label="Evolución semanal de ${escHTML(rec.name)}">${bars}</svg>`;
      }
    }

    const recEl = $('#workout-records');
    if (recEl) {
      const best = (r) => (r.measure === 'cardio' ? `${r.maxDistanceKm ? `${r.maxDistanceKm} km` : `${Math.round(r.maxSeconds / 60)} min`}`
        : r.measure === 'time' ? `${r.maxSeconds} s` : `${r.maxReps} reps`);
      const bestDate = (r) => (r.measure === 'cardio' ? (r.maxDistanceDate || r.maxSecondsDate) : r.measure === 'time' ? r.maxSecondsDate : r.maxRepsDate);
      recEl.innerHTML = records.length ? `
        <table class="workout-records-table">
          <thead><tr><th>Ejercicio</th><th>Mejor</th><th>Lastre</th><th>1RM est.</th></tr></thead>
          <tbody>${records.map(r => `
            <tr>
              <td>${escHTML(r.name)}</td>
              <td>${best(r)}<span class="workout-muted"> ${escHTML(bestDate(r) || '')}</span></td>
              <td>${r.maxWeight ? `+${r.maxWeight} kg` : '—'}</td>
              <td>${r.best1RM ? `+${r.best1RM} kg` : '—'}</td>
            </tr>`).join('')}</tbody>
        </table>` : '<p class="workout-muted">Aún no hay récords.</p>';
    }

    const histEl = $('#workout-exercise-history');
    if (histEl) {
      const hist = rec ? WorkoutCore.exerciseHistory(all, rec.name) : [];
      histEl.innerHTML = hist.length
        ? `<ul class="workout-history-sets">${hist.map(h => `<li><span class="workout-history-date">${escHTML(h.date)}</span> ${escHTML(h.text)}</li>`).join('')}</ul>`
        : '<p class="workout-muted">Sin historial.</p>';
    }
  }

  function loadSuggestedPlan() {
    const toCreate = WorkoutCore.planSeed(loadWorkoutRoutines());
    if (!toCreate.length) { showToast('El plan sugerido ya está cargado'); return; }
    const nowIso = new Date().toISOString();
    const list = loadWorkoutRoutines();
    toCreate.forEach(p => {
      const routine = { ...p, created_at: nowIso, updated_at: nowIso, version: 1 };
      list.push(routine);
      enqueueChange({ ...routine, collection: 'workout_routines' });
    });
    saveWorkoutRoutines(list);
    showToast(`Plan cargado ✓ · ${toCreate.length} rutinas (L A · M Caminar · X B · J Correr · V C)`, 'fitness_center', 'var(--accent-amber)');
    renderWorkoutView();
  }

  // ── Registro de un entreno (modo guiado o tabla) ──
  function draftHasData(draft) {
    return !!draft && (draft.exercises || []).some(ex => (ex.sets || []).some(st => st.done || Number(st.reps) > 0 || Number(st.seconds) > 0 || Number(st.distance_km) > 0))
      && (draft.mode !== 'guided' || !!draft.guided);
  }

  async function openWorkoutModal({ routineId = null, activityId = null, mode = null } = {}) {
    let draft = loadWorkoutDraft();
    if (draft && (routineId || activityId) && draftHasData(draft)) {
      const replace = await confirmAction({
        title: 'Tienes un entreno sin guardar',
        message: 'Si empiezas otro se descartará el entreno que tenías a medias.',
        confirmLabel: 'Empezar otro'
      });
      if (!replace) routineId = activityId = null;
      else draft = null;
    }
    if (!draft || routineId || activityId) {
      if (activityId && !routineId) {
        const act = activities.find(a => a.id === activityId);
        const r = act ? WorkoutCore.routineForActivity(activeRoutines(), act, act.date || todayStr()) : null;
        if (r) routineId = r.id;
      }
      const routine = routineId ? activeRoutines().find(r => r.id === routineId) : null;
      const base = routine ? WorkoutCore.buildDraftFromRoutine(routine, activeWorkouts()) : { routine_id: null, exercises: [] };
      draft = {
        id: uid(),
        routine_id: base.routine_id,
        activity_id: activityId,
        date: todayStr(),
        started_at: new Date().toISOString(),
        duration_minutes: null,
        exercises: base.exercises,
        notes: '',
        mode: mode || (routine ? 'guided' : 'table'),
        guided: null
      };
      if (!draft.exercises.length) { draft.exercises.push(newDraftExercise('')); draft.mode = 'table'; }
      saveWorkoutDraft(draft);
      guidedAlerted = {};
    }
    renderWorkoutModal();
    $('#workout-overlay').classList.add('open');
    syncGuidedTicker();
  }

  function newDraftExercise(name, measure = null) {
    const m = measure || (name ? suggestedMeasure(name) : 'reps');
    const last = name ? WorkoutCore.lastPerformance(activeWorkouts(), name) : null;
    return { name, measure: m, sets: [{ reps: 0, seconds: 0, weight_kg: last ? last.maxWeight : 0, distance_km: 0 }], last: last ? `${last.date}: ${last.text}` : '', rest_seconds: WorkoutCore.DEFAULT_REST_SECONDS };
  }

  function renderWorkoutModal() {
    const draft = loadWorkoutDraft();
    if (!draft) return;
    fillExerciseDatalist();
    const routines = activeRoutines();
    const routineSelect = $('#workout-routine-select');
    routineSelect.innerHTML = '<option value="">Entreno libre</option>' + routines.map(r => `<option value="${escHTML(r.id)}">${escHTML(r.name)}</option>`).join('');
    routineSelect.value = draft.routine_id && routines.some(r => r.id === draft.routine_id) ? draft.routine_id : '';
    $('#workout-modal-title').textContent = routineSelect.value ? (routines.find(r => r.id === draft.routine_id) || {}).name : 'Entreno libre';
    $('#workout-date').value = draft.date;
    const elapsed = Math.max(0, Math.round((Date.now() - new Date(draft.started_at).getTime()) / 60000));
    $('#workout-duration').value = draft.duration_minutes != null ? draft.duration_minutes : '';
    $('#workout-duration').placeholder = String(Math.min(elapsed, 1440));
    $('#workout-notes').value = draft.notes || '';

    const linked = $('#workout-linked-activity');
    const act = draft.activity_id ? activities.find(a => a.id === draft.activity_id) : null;
    linked.hidden = !act;
    linked.textContent = act ? `Al guardar se marcará como hecha: "${act.title}" (${act.startTime || ''})` : '';

    const guided = draft.mode === 'guided';
    $$('[data-workout-mode]').forEach(b => b.classList.toggle('active', b.dataset.workoutMode === draft.mode));
    $('#workout-table-panel').hidden = guided;
    $('#workout-guided').hidden = !guided;
    if (guided) renderGuided();
    else renderWorkoutTable(draft);
  }

  function renderWorkoutTable(draft) {
    $('#workout-exercises').innerHTML = draft.exercises.map((ex, ei) => `
      <div class="workout-exercise" data-ex="${ei}">
        <div class="workout-exercise-head">
          <input type="text" class="setting-input workout-ex-name" list="workout-exercise-names" data-field="name" value="${escHTML(ex.name)}" placeholder="Ejercicio (ej. Flexiones)" maxlength="80" aria-label="Nombre del ejercicio" />
          <select class="workout-ex-measure" data-field="measure" aria-label="Cómo se mide">
            ${Object.entries(MEASURE_LABELS).map(([k, label]) => `<option value="${k}" ${ex.measure === k ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <button type="button" class="btn-icon material-icons-round" data-remove-exercise="${ei}" aria-label="Quitar ejercicio">delete</button>
        </div>
        ${ex.last ? `<p class="workout-last">La última vez · ${escHTML(ex.last)}</p>` : ''}
        <div class="workout-sets">
          ${(ex.sets || []).map((st, si) => `
            <div class="workout-set ${st.done ? 'is-done' : ''}" data-set="${si}">
              <span class="workout-set-n">${si + 1}</span>
              ${ex.measure === 'cardio'
                ? `<label><input type="number" inputmode="numeric" min="0" max="1440" data-field="minutes" value="${Number(st.seconds) ? Math.round(Number(st.seconds) / 60) : ''}" aria-label="Minutos" /> min</label>
                   <label><input type="number" inputmode="decimal" min="0" max="200" step="0.01" data-field="distance_km" value="${Number(st.distance_km) || ''}" aria-label="Kilómetros" /> km</label>`
                : ex.measure === 'time'
                  ? `<label><input type="number" inputmode="numeric" min="0" max="7200" data-field="seconds" value="${Number(st.seconds) || ''}" aria-label="Segundos serie ${si + 1}" /> s</label>`
                  : `<label><input type="number" inputmode="numeric" min="0" max="1000" data-field="reps" value="${Number(st.reps) || ''}" aria-label="Repeticiones serie ${si + 1}" /> reps</label>`}
              ${ex.measure === 'reps' ? `<label class="workout-weight">+<input type="number" inputmode="decimal" min="0" max="500" step="0.5" data-field="weight_kg" value="${Number(st.weight_kg) || ''}" aria-label="Lastre serie ${si + 1}" /> kg</label>` : ''}
              <button type="button" class="btn-icon material-icons-round" data-remove-set="${si}" aria-label="Quitar serie">close</button>
            </div>`).join('')}
        </div>
        ${ex.measure !== 'cardio' ? `<div class="workout-exercise-foot">
          <button type="button" class="btn-text" data-add-set="${ei}">+ Serie</button>
          <label class="routine-rest"><span class="material-icons-round" aria-hidden="true">hourglass_bottom</span><input type="number" inputmode="numeric" min="0" max="600" step="5" data-field="rest_seconds" value="${ex.rest_seconds == null ? WorkoutCore.DEFAULT_REST_SECONDS : Number(ex.rest_seconds)}" aria-label="Descanso entre series en segundos" /> s desc. entre series</label>
        </div>` : ''}
      </div>`).join('');
  }

  // ── Modo guiado ──
  function guidedSound(kind) {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const tones = kind === 'pre' ? [[660, 0, 0.12]] : [[880, 0, 0.25], [880, 0.35, 0.25], [1175, 0.7, 0.45]];
      tones.forEach(([freq, at, len]) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.35, ctx.currentTime + at);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + len);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + at);
        osc.stop(ctx.currentTime + at + len);
      });
    } catch (e) { /* sin audio */ }
    if (kind === 'end' && navigator.vibrate) { try { navigator.vibrate([350, 150, 350]); } catch (e) { /* sin vibración */ } }
  }

  async function acquireWorkoutWakeLock() {
    if (workoutWakeLock || !('wakeLock' in navigator)) return;
    try {
      workoutWakeLock = await navigator.wakeLock.request('screen');
      workoutWakeLock.addEventListener('release', () => { workoutWakeLock = null; });
    } catch (e) { /* el navegador lo rechazó */ }
  }
  function releaseWorkoutWakeLock() {
    if (workoutWakeLock) { try { workoutWakeLock.release(); } catch (e) { /* ya liberado */ } workoutWakeLock = null; }
  }

  function syncGuidedTicker() {
    const open = $('#workout-overlay')?.classList.contains('open');
    const active = open && isGuidedWorkoutActive();
    if (active && !guidedTicker) {
      guidedTicker = setInterval(tickGuided, 250);
      acquireWorkoutWakeLock();
    } else if (!active && guidedTicker) {
      clearInterval(guidedTicker);
      guidedTicker = null;
    }
    if (!isGuidedWorkoutActive()) releaseWorkoutWakeLock();
    syncFocusSideEffects();
  }

  function tickGuided() {
    const draft = loadWorkoutDraft();
    if (!draft || !draft.guided) return syncGuidedTicker();
    const v = WorkoutCore.guidedView(draft, draft.guided, Date.now());
    const total = $('#guided-total');
    if (total) total.textContent = WorkoutCore.formatDuration(v.totalElapsed);
    if (v.finished) return;
    const clock = $('#guided-clock');
    const key = draft.guided.index;
    if (clock) {
      const isCardio = v.step.type === 'work' && v.exercise.measure === 'cardio';
      clock.textContent = WorkoutCore.formatDuration(isCardio ? v.elapsed : v.remaining);
    }
    if (v.duration && !v.paused) {
      if (v.step.type === 'rest' && v.remaining <= 3 && v.remaining > 0 && !guidedAlerted[`${key}:pre`]) {
        guidedAlerted[`${key}:pre`] = true;
        guidedSound('pre');
      }
      if (v.timeUp && !guidedAlerted[`${key}:end`]) {
        guidedAlerted[`${key}:end`] = true;
        guidedSound('end');
        renderGuided(); // muestra "Siguiente" y espera
      }
    }
  }

  function updateGuided(mutator) {
    const draft = loadWorkoutDraft();
    if (!draft) return null;
    mutator(draft);
    saveWorkoutDraft(draft);
    renderGuided();
    syncGuidedTicker();
    return draft;
  }

  function renderGuided() {
    const box = $('#workout-guided');
    const draft = loadWorkoutDraft();
    if (!box || !draft) return;
    if (!draft.guided) {
      const steps = WorkoutCore.buildSessionSteps(draft);
      const restTotal = steps.filter(s => s.type === 'rest').reduce((a, s) => a + s.seconds, 0);
      box.innerHTML = `
        <div class="guided-intro">
          <p class="workout-muted">${steps.filter(s => s.type === 'work').length} series · ${Math.round(restTotal / 60)} min de descansos</p>
          <ol class="guided-plan">${draft.exercises.map(ex => `<li><b>${escHTML(ex.name)}</b> ${escHTML(ex.measure === 'cardio' ? WorkoutCore.formatTarget(ex) : `${(ex.sets || []).length}×${WorkoutCore.formatTarget(ex)}`)}${ex.measure !== 'cardio' && ex.rest_seconds ? ` <span class="workout-muted">· ${ex.rest_seconds}s desc.</span>` : ''}</li>`).join('')}</ol>
          <button type="button" class="btn-primary guided-big-btn" data-guided="start"><span class="material-icons-round">play_arrow</span> Empezar entreno</button>
        </div>`;
      return;
    }
    const v = WorkoutCore.guidedView(draft, draft.guided, Date.now());
    const top = `
      <div class="guided-top">
        <span class="guided-total"><span class="material-icons-round">timer</span> <span id="guided-total">${WorkoutCore.formatDuration(v.totalElapsed)}</span></span>
        <span class="workout-muted">Paso ${Math.min(v.position, v.total)}/${v.total}</span>
        ${v.finished ? '' : `<button type="button" class="btn-outline" data-guided="${v.paused ? 'resume' : 'pause'}"><span class="material-icons-round">${v.paused ? 'play_arrow' : 'pause'}</span> ${v.paused ? 'Seguir' : 'Pausa'}</button>`}
      </div>
      <div class="guided-progress"><span style="width:${Math.round((Math.min(v.position - (v.finished ? 0 : 1), v.total) / Math.max(1, v.total)) * 100)}%"></span></div>`;

    if (v.finished) {
      const done = { exercises: draft.exercises.map(ex => ({ ...ex, sets: (ex.sets || []).filter(st => st.done) })) };
      const s = WorkoutCore.summarizeWorkout(done);
      box.innerHTML = `${top}
        <div class="guided-card guided-finished">
          <span class="material-icons-round guided-finished-icon">emoji_events</span>
          <h3>¡Entreno completado!</h3>
          <p>${s.sets} series${s.reps ? ` · ${s.reps} reps` : ''}${s.seconds ? ` · ${WorkoutCore.formatDuration(s.seconds)} en isométricos` : ''}${s.cardioSeconds ? ` · ${Math.round(s.cardioSeconds / 60)} min de cardio` : ''}${s.distanceKm ? ` · ${s.distanceKm} km` : ''}</p>
          <p class="workout-muted">Tiempo total ${WorkoutCore.formatDuration(v.totalElapsed)}. Añade notas si quieres y guarda.</p>
          <button type="button" class="btn-primary guided-big-btn" data-guided="save"><span class="material-icons-round">check</span> Guardar entreno</button>
        </div>`;
      return;
    }

    const ex = v.exercise;
    const set = (ex.sets || [])[v.step.set] || {};
    const back = v.position > 1 ? '<button type="button" class="btn-text" data-guided="back">‹ Anterior</button>' : '';
    if (v.step.type === 'rest') {
      box.innerHTML = `${top}
        <div class="guided-card guided-rest ${v.timeUp ? 'is-up' : ''}">
          <p class="guided-kicker">${v.timeUp ? '¡Descanso terminado!' : 'Descanso'}</p>
          <div class="guided-clock" id="guided-clock">${WorkoutCore.formatDuration(v.remaining)}</div>
          ${v.next ? `<p class="guided-next">Siguiente: <b>${escHTML(v.next.name)}</b> · serie ${v.next.setNumber}/${v.next.setCount} · ${escHTML(v.next.target)}</p>` : ''}
          <div class="guided-actions">
            ${back}
            ${v.timeUp ? '' : '<button type="button" class="btn-outline" data-guided="add15">+15 s</button>'}
            <button type="button" class="${v.timeUp ? 'btn-primary guided-big-btn' : 'btn-outline'}" data-guided="next">${v.timeUp ? 'Siguiente' : 'Saltar descanso'}</button>
          </div>
        </div>`;
      return;
    }

    const header = `
      <p class="guided-kicker">${ex.measure === 'cardio' ? 'Cardio' : `Serie ${v.setNumber} de ${v.setCount}`}</p>
      <h3 class="guided-exercise">${escHTML(ex.name)}</h3>
      <p class="guided-target">Objetivo: <b>${escHTML(v.target)}</b></p>
      ${ex.last ? `<p class="workout-last">La última vez · ${escHTML(ex.last)}</p>` : ''}`;

    if (ex.measure === 'reps') {
      const value = Number(set.reps) || Number(ex.target_reps_max) || Number(ex.target_reps_min) || 10;
      box.innerHTML = `${top}
        <div class="guided-card">
          ${header}
          <div class="guided-stepper">
            <button type="button" class="guided-step-btn" data-guided="reps-1" aria-label="Una repetición menos">−</button>
            <input type="number" inputmode="numeric" min="0" max="1000" id="guided-reps" value="${value}" aria-label="Repeticiones logradas" />
            <button type="button" class="guided-step-btn" data-guided="reps+1" aria-label="Una repetición más">+</button>
          </div>
          <p class="workout-muted">repeticiones logradas</p>
          <label class="guided-weight">Lastre <input type="number" inputmode="decimal" min="0" max="500" step="0.5" id="guided-weight" value="${Number(set.weight_kg) || ''}" placeholder="0" /> kg</label>
          <div class="guided-actions">${back}<button type="button" class="btn-primary guided-big-btn" data-guided="done"><span class="material-icons-round">check</span> Hecho</button></div>
        </div>`;
    } else if (ex.measure === 'time') {
      box.innerHTML = `${top}
        <div class="guided-card ${v.timeUp ? 'is-up' : ''}">
          ${header}
          <div class="guided-clock" id="guided-clock">${WorkoutCore.formatDuration(v.remaining)}</div>
          <p class="workout-muted">${v.timeUp ? '¡Tiempo! Pulsa Hecho para continuar.' : 'En marcha… pulsa Hecho si terminas antes.'}</p>
          <div class="guided-actions">${back}<button type="button" class="btn-primary guided-big-btn" data-guided="done"><span class="material-icons-round">check</span> Hecho</button></div>
        </div>`;
    } else {
      box.innerHTML = `${top}
        <div class="guided-card ${v.timeUp ? 'is-up' : ''}">
          ${header}
          <div class="guided-clock" id="guided-clock">${WorkoutCore.formatDuration(v.elapsed)}</div>
          <p class="workout-muted">${v.timeUp ? '¡Objetivo cumplido! Termina cuando quieras.' : 'Cronómetro en marcha'}</p>
          <label class="guided-weight">Distancia <input type="number" inputmode="decimal" min="0" max="200" step="0.01" id="guided-km" value="${Number(set.distance_km) || ''}" placeholder="0" /> km</label>
          <div class="guided-actions">${back}<button type="button" class="btn-primary guided-big-btn" data-guided="done"><span class="material-icons-round">flag</span> Terminar</button></div>
        </div>`;
    }
  }

  function handleGuidedAction(action) {
    const now = Date.now();
    if (action === 'start') {
      return updateGuided(d => { d.guided = WorkoutCore.guidedStart(now); d.started_at = new Date(now).toISOString(); guidedAlerted = {}; });
    }
    if (action === 'save') return saveWorkout();
    if (action === 'reps-1' || action === 'reps+1') {
      const input = $('#guided-reps');
      if (input) input.value = Math.max(0, (Number(input.value) || 0) + (action === 'reps+1' ? 1 : -1));
      return;
    }
    updateGuided(d => {
      const g = d.guided;
      if (!g) return;
      if (action === 'pause') d.guided = WorkoutCore.guidedPause(g, now);
      else if (action === 'resume') d.guided = WorkoutCore.guidedResume(g, now);
      else if (action === 'add15') d.guided = WorkoutCore.guidedAddRest(g, 15);
      else if (action === 'back') d.guided = WorkoutCore.guidedBack(g, now);
      else if (action === 'next') d.guided = WorkoutCore.guidedAdvance(WorkoutCore.guidedResume(g, now), d, now);
      else if (action === 'done') {
        const v = WorkoutCore.guidedView(d, g, now);
        const ex = d.exercises[v.step.ex];
        const set = ex.sets[v.step.set] || (ex.sets[v.step.set] = {});
        if (ex.measure === 'reps') {
          set.reps = Math.max(0, Number($('#guided-reps')?.value) || 0);
          set.weight_kg = Math.max(0, Number($('#guided-weight')?.value) || 0);
        } else if (ex.measure === 'time') {
          set.seconds = v.timeUp ? v.duration : v.elapsed;
        } else {
          set.seconds = v.elapsed;
          set.distance_km = Math.max(0, Number($('#guided-km')?.value) || 0);
        }
        set.done = true;
        d.guided = WorkoutCore.guidedAdvance(WorkoutCore.guidedResume(g, now), d, now);
      }
    });
  }

  function updateDraft(mutator, rerender = false) {
    const draft = loadWorkoutDraft();
    if (!draft) return;
    mutator(draft);
    saveWorkoutDraft(draft);
    if (rerender) renderWorkoutModal();
  }

  // Repinta tras el cambio de foco (el evento "change" llega al salir del campo) y devuelve el foco
  // al mismo campo de la misma fila, para no perder lo que el usuario empieza a escribir.
  function rerenderKeepingFocus(container, renderFn) {
    setTimeout(() => {
      const box = $(container);
      const active = document.activeElement;
      let path = null;
      if (box && active && box.contains(active)) {
        const row = active.closest('[data-ex],[data-row]');
        const set = active.closest('[data-set]');
        path = {
          row: row ? (row.dataset.ex !== undefined ? `[data-ex="${row.dataset.ex}"]` : `[data-row="${row.dataset.row}"]`) : '',
          set: set ? `[data-set="${set.dataset.set}"]` : '',
          field: active.dataset.field ? `[data-field="${active.dataset.field}"]` : ''
        };
      }
      renderFn();
      if (path && path.field) {
        const target = $(`${container} ${path.row} ${path.set} ${path.field}`.replace(/\s+/g, ' '));
        if (target) target.focus();
      }
    }, 0);
  }

  function closeWorkoutModal() {
    $('#workout-overlay').classList.remove('open');
    const errs = $('#workout-errors');
    if (errs) errs.hidden = true;
    syncGuidedTicker();
  }

  async function discardWorkout() {
    const draft = loadWorkoutDraft();
    if (draftHasData(draft) && !await confirmAction({ title: 'Descartar entreno', message: 'Se perderán las series que anotaste en este entreno.', confirmLabel: 'Descartar' })) return;
    saveWorkoutDraft(null);
    closeWorkoutModal();
  }

  function saveWorkout() {
    const draft = loadWorkoutDraft();
    if (!draft) return;
    const guidedMode = draft.mode === 'guided' && !!draft.guided;
    const nowMs = Date.now();
    const elapsed = guidedMode
      ? Math.round(WorkoutCore.guidedView(draft, draft.guided, nowMs).totalElapsed / 60)
      : Math.max(0, Math.round((nowMs - new Date(draft.started_at).getTime()) / 60000));
    const nowIso = new Date(nowMs).toISOString();
    const hasData = (st, measure) => (measure === 'cardio' ? Number(st.seconds) > 0 || Number(st.distance_km) > 0 : Number(st.reps) > 0 || Number(st.seconds) > 0);
    const record = {
      id: draft.id,
      routine_id: draft.routine_id || null,
      activity_id: draft.activity_id || null,
      date: draft.date,
      started_at: draft.started_at,
      duration_minutes: Math.min(1440, draft.duration_minutes != null ? Number(draft.duration_minutes) || 0 : elapsed),
      exercises: (draft.exercises || [])
        .map(ex => {
          const measure = ['time', 'cardio'].includes(ex.measure) ? ex.measure : 'reps';
          return {
            name: String(ex.name || '').trim(),
            measure,
            // En modo guiado solo cuentan las series marcadas como hechas (las demás traen el objetivo precargado).
            sets: (ex.sets || []).filter(st => (guidedMode ? st.done : true) && hasData(st, measure))
              .map(st => ({ reps: Number(st.reps) || 0, seconds: Number(st.seconds) || 0, weight_kg: Number(st.weight_kg) || 0, distance_km: Number(st.distance_km) || 0 }))
          };
        })
        .filter(ex => ex.name && ex.sets.length),
      notes: String(draft.notes || '').trim(),
      created_at: nowIso,
      updated_at: nowIso,
      version: 1
    };
    const check = WorkoutCore.validateWorkout(record);
    const errs = $('#workout-errors');
    if (!check.valid) {
      errs.innerHTML = check.errors.map(e => `<div>• ${escHTML(e)}</div>`).join('');
      errs.hidden = false;
      return;
    }
    const list = loadWorkouts();
    list.push(record);
    saveWorkouts(list);
    enqueueChange({ ...record, collection: 'workouts' });

    // Entreno iniciado desde la agenda: la actividad queda hecha (también en los demás dispositivos).
    if (record.activity_id) {
      activities = loadActivities();
      const idx = activities.findIndex(a => a.id === record.activity_id);
      if (idx !== -1 && !activities[idx].completed) {
        const act = activities[idx];
        const updated = { ...act, completed: true, updated_at: nowIso, base_version: act.version || 1, version: (act.version || 1) + 1 };
        activities[idx] = updated;
        saveActivities(activities);
        enqueueChange({ ...updated, collection: 'activities' });
      }
    }

    saveWorkoutDraft(null);
    closeWorkoutModal();
    const s = WorkoutCore.summarizeWorkout(record);
    showToast(`Entreno guardado ✓ · ${s.sets} series${s.reps ? ` · ${s.reps} reps` : ''}${s.distanceKm ? ` · ${s.distanceKm} km` : ''}`, 'fitness_center', 'var(--accent-amber)');
    renderWorkoutView();
    renderDashboard();
  }

  async function deleteWorkout(id) {
    const list = loadWorkouts();
    const idx = list.findIndex(w => w.id === id);
    if (idx === -1) return;
    if (!await confirmAction({ title: 'Eliminar entreno', message: `Se eliminará el entreno del ${list[idx].date} en todos tus dispositivos.`, confirmLabel: 'Eliminar' })) return;
    const nowIso = new Date().toISOString();
    const w = list[idx];
    const tomb = { ...w, deleted_at: nowIso, updated_at: nowIso, base_version: w.version || 1, version: (w.version || 1) + 1 };
    list[idx] = tomb;
    saveWorkouts(list);
    enqueueChange({ ...tomb, collection: 'workouts' });
    renderWorkoutView();
    renderDiarioGrid();
  }

  // ── Editor de rutinas ──
  function blankRoutineExercise() {
    return { name: '', measure: 'reps', target_sets: 3, target_reps_min: 10, target_reps_max: 15, target_seconds: 0, rest_seconds: WorkoutCore.DEFAULT_REST_SECONDS };
  }

  function openRoutineEditor(routineId = null) {
    const routine = routineId ? activeRoutines().find(r => r.id === routineId) : null;
    routineEditing = {
      id: routine ? routine.id : null,
      days: routine && Array.isArray(routine.days) ? [...routine.days] : [],
      exercises: routine ? (routine.exercises || []).map(ex => ({
        ...ex,
        target_reps_min: ex.target_reps_min != null ? ex.target_reps_min : ex.target_reps,
        target_reps_max: ex.target_reps_max != null ? ex.target_reps_max : ex.target_reps,
        rest_seconds: ex.rest_seconds == null ? WorkoutCore.DEFAULT_REST_SECONDS : ex.rest_seconds
      })) : [blankRoutineExercise()]
    };
    $('#routine-editor-title').textContent = routine ? 'Editar rutina' : 'Nueva rutina';
    $('#routine-editor-name').value = routine ? routine.name : '';
    $('#routine-editor-notes').value = routine ? (routine.notes || '') : '';
    $('#routine-editor-errors').hidden = true;
    fillExerciseDatalist();
    renderRoutineDays();
    renderRoutineEditorRows();
    $('#routine-editor-overlay').classList.add('open');
    setTimeout(() => $('#routine-editor-name').focus(), 50);
  }

  function renderRoutineDays() {
    const box = $('#routine-editor-days');
    if (!box) return;
    box.innerHTML = WorkoutCore.DAY_LABELS.map((label, d) => `
      <button type="button" class="routine-day ${routineEditing.days.includes(d) ? 'active' : ''}" data-day="${d}" aria-pressed="${routineEditing.days.includes(d)}" title="${WorkoutCore.DAY_NAMES[d]}">${label}</button>`).join('');
  }

  function renderRoutineEditorRows() {
    $('#routine-editor-exercises').innerHTML = routineEditing.exercises.map((ex, i) => {
      let target;
      if (ex.measure === 'cardio') {
        target = `<label><input type="number" min="1" max="600" data-field="target_minutes" value="${Math.round((Number(ex.target_seconds) || 0) / 60) || ''}" aria-label="Minutos ${i + 1}" /> min</label>`;
      } else if (ex.measure === 'time') {
        target = `<label><input type="number" min="1" max="30" data-field="target_sets" value="${Number(ex.target_sets) || 3}" aria-label="Series ${i + 1}" /> ×</label>
          <label><input type="number" min="0" max="7200" data-field="target_seconds" value="${Number(ex.target_seconds) || ''}" aria-label="Segundos ${i + 1}" /> s</label>`;
      } else {
        target = `<label><input type="number" min="1" max="30" data-field="target_sets" value="${Number(ex.target_sets) || 3}" aria-label="Series ${i + 1}" /> ×</label>
          <label><input type="number" min="0" max="1000" data-field="target_reps_min" value="${Number(ex.target_reps_min) || ''}" aria-label="Reps mínimas ${i + 1}" /> –
          <input type="number" min="0" max="1000" data-field="target_reps_max" value="${Number(ex.target_reps_max) || ''}" aria-label="Reps máximas ${i + 1}" /> reps</label>`;
      }
      return `
      <div class="routine-row" data-row="${i}">
        <input type="text" class="setting-input" list="workout-exercise-names" data-field="name" value="${escHTML(ex.name)}" placeholder="Ejercicio" maxlength="80" aria-label="Ejercicio ${i + 1}" />
        <select data-field="measure" aria-label="Medida ${i + 1}">
          ${Object.entries(MEASURE_LABELS).map(([k, label]) => `<option value="${k}" ${ex.measure === k ? 'selected' : ''}>${label}</option>`).join('')}
        </select>
        ${target}
        ${ex.measure !== 'cardio' ? `<label class="routine-rest"><span class="material-icons-round" aria-hidden="true">hourglass_bottom</span><input type="number" min="0" max="600" step="5" data-field="rest_seconds" value="${Number(ex.rest_seconds) || 0}" aria-label="Descanso ${i + 1} en segundos" /> s desc.</label>` : ''}
        <button type="button" class="btn-icon material-icons-round" data-remove-row="${i}" aria-label="Quitar ejercicio">delete</button>
      </div>`;
    }).join('');
  }

  function saveRoutine() {
    const nowIso = new Date().toISOString();
    const data = {
      name: $('#routine-editor-name').value.trim(),
      notes: $('#routine-editor-notes').value.trim(),
      days: [...routineEditing.days].sort((a, b) => a - b),
      exercises: routineEditing.exercises
        .map(ex => {
          const measure = ['time', 'cardio'].includes(ex.measure) ? ex.measure : 'reps';
          const min = Number(ex.target_reps_min) || 0, max = Number(ex.target_reps_max) || 0;
          return {
            name: String(ex.name || '').trim(),
            measure,
            target_sets: measure === 'cardio' ? 1 : Math.max(1, Number(ex.target_sets) || 1),
            target_reps_min: measure === 'reps' ? Math.min(min || max, max || min) : 0,
            target_reps_max: measure === 'reps' ? Math.max(min, max) : 0,
            target_reps: measure === 'reps' ? Math.min(min || max, max || min) : 0,
            target_seconds: measure === 'reps' ? 0 : Number(ex.target_seconds) || 0,
            rest_seconds: measure === 'cardio' ? 0 : Math.min(600, Math.max(0, Number(ex.rest_seconds) || 0))
          };
        })
        .filter(ex => ex.name)
    };
    const check = WorkoutCore.validateRoutine(data);
    if (!check.valid) {
      const errs = $('#routine-editor-errors');
      errs.innerHTML = check.errors.map(e => `<div>• ${escHTML(e)}</div>`).join('');
      errs.hidden = false;
      return;
    }
    const list = loadWorkoutRoutines();
    let saved;
    if (routineEditing.id) {
      const idx = list.findIndex(r => r.id === routineEditing.id);
      const prev = list[idx];
      saved = { ...prev, ...data, updated_at: nowIso, base_version: prev.version || 1, version: (prev.version || 1) + 1 };
      list[idx] = saved;
    } else {
      saved = { id: uid(), ...data, created_at: nowIso, updated_at: nowIso, version: 1 };
      list.push(saved);
    }
    saveWorkoutRoutines(list);
    enqueueChange({ ...saved, collection: 'workout_routines' });
    $('#routine-editor-overlay').classList.remove('open');
    showToast(routineEditing.id ? 'Rutina actualizada ✓' : 'Rutina creada ✓', 'list_alt', 'var(--accent-amber)');
    routineEditing = null;
    renderWorkoutView();
  }

  async function deleteRoutine(id) {
    const list = loadWorkoutRoutines();
    const idx = list.findIndex(r => r.id === id);
    if (idx === -1) return;
    if (!await confirmAction({ title: 'Eliminar rutina', message: `Se eliminará la rutina "${list[idx].name}". Los entrenos que ya registraste con ella se conservan.`, confirmLabel: 'Eliminar' })) return;
    const nowIso = new Date().toISOString();
    const r = list[idx];
    const tomb = { ...r, deleted_at: nowIso, updated_at: nowIso, base_version: r.version || 1, version: (r.version || 1) + 1 };
    list[idx] = tomb;
    saveWorkoutRoutines(list);
    enqueueChange({ ...tomb, collection: 'workout_routines' });
    renderWorkoutView();
  }

  function initWorkoutModule() {
    $$('[data-workout-tab]').forEach(btn => btn.addEventListener('click', () => { workoutTab = btn.dataset.workoutTab; renderWorkoutView(); }));
    $('#btn-workout-free')?.addEventListener('click', () => openWorkoutModal({ routineId: null, activityId: null }));
    $('#btn-new-routine')?.addEventListener('click', () => openRoutineEditor(null));
    $('#btn-train-new-routine')?.addEventListener('click', () => openRoutineEditor(null));
    $('#btn-load-plan')?.addEventListener('click', loadSuggestedPlan);
    $('#workout-progress-exercise')?.addEventListener('change', (e) => { workoutProgressExercise = e.target.value; renderWorkoutProgress(); });

    $('#view-workout')?.addEventListener('click', (e) => {
      const t = e.target.closest('[data-start-routine],[data-edit-routine],[data-delete-routine],[data-delete-workout],[data-workout-goto],[data-load-plan]');
      if (!t) return;
      if (t.dataset.startRoutine) openWorkoutModal({ routineId: t.dataset.startRoutine });
      else if (t.dataset.editRoutine) openRoutineEditor(t.dataset.editRoutine);
      else if (t.dataset.deleteRoutine) deleteRoutine(t.dataset.deleteRoutine);
      else if (t.dataset.deleteWorkout) deleteWorkout(t.dataset.deleteWorkout);
      else if (t.dataset.loadPlan !== undefined) loadSuggestedPlan();
      else if (t.dataset.workoutGoto) { workoutTab = t.dataset.workoutGoto; renderWorkoutView(); openRoutineEditor(null); }
    });

    // Modo del entreno: guiado o tabla
    $$('[data-workout-mode]').forEach(btn => btn.addEventListener('click', () => {
      updateDraft(d => { d.mode = btn.dataset.workoutMode; }, true);
      syncGuidedTicker();
    }));
    $('#workout-guided')?.addEventListener('click', (e) => {
      const t = e.target.closest('[data-guided]');
      if (t) handleGuidedAction(t.dataset.guided);
    });

    // Tabla: cada cambio se guarda en el borrador (sobrevive a recargar la página).
    const exBox = $('#workout-exercises');
    exBox?.addEventListener('input', (e) => {
      const field = e.target.dataset.field;
      const exEl = e.target.closest('[data-ex]');
      if (!field || !exEl) return;
      const ei = Number(exEl.dataset.ex);
      const setEl = e.target.closest('[data-set]');
      updateDraft(d => {
        const ex = d.exercises[ei];
        if (setEl) {
          const st = ex.sets[Number(setEl.dataset.set)];
          if (field === 'minutes') st.seconds = (Number(e.target.value) || 0) * 60;
          else st[field] = Number(e.target.value) || 0;
          st.done = true;
        } else if (field === 'name') ex.name = e.target.value;
        else if (field === 'rest_seconds') ex.rest_seconds = Math.min(600, Math.max(0, Number(e.target.value) || 0));
      });
    });
    exBox?.addEventListener('change', (e) => {
      const field = e.target.dataset.field;
      const exEl = e.target.closest('[data-ex]');
      if (!exEl || (field !== 'measure' && field !== 'name')) return;
      const ei = Number(exEl.dataset.ex);
      let changed = false;
      updateDraft(d => {
        const ex = d.exercises[ei];
        const before = JSON.stringify([ex.measure, ex.last, ex.sets]);
        if (field === 'measure') {
          ex.measure = e.target.value;
          if (ex.measure === 'cardio') ex.sets = [ex.sets[0] || { reps: 0, seconds: 0, weight_kg: 0, distance_km: 0 }];
        }
        if (field === 'name') {
          ex.name = e.target.value.trim();
          const last = ex.name ? WorkoutCore.lastPerformance(activeWorkouts(), ex.name) : null;
          ex.last = last ? `${last.date}: ${last.text}` : '';
          if (last && !ex.sets.some(st => st.reps || st.seconds)) { ex.measure = last.measure; ex.sets.forEach(st => { st.weight_kg = last.maxWeight; }); }
          else if (!last) ex.measure = suggestedMeasure(ex.name);
        }
        changed = JSON.stringify([ex.measure, ex.last, ex.sets]) !== before;
      });
      if (changed) rerenderKeepingFocus('#workout-exercises', renderWorkoutModal);
    });
    exBox?.addEventListener('click', (e) => {
      const t = e.target.closest('[data-add-set],[data-remove-set],[data-remove-exercise]');
      if (!t) return;
      const ei = Number(t.closest('[data-ex]').dataset.ex);
      updateDraft(d => {
        const ex = d.exercises[ei];
        if (t.dataset.addSet !== undefined) {
          const prev = ex.sets[ex.sets.length - 1] || { reps: 0, seconds: 0, weight_kg: 0, distance_km: 0 };
          ex.sets.push({ ...prev, done: false });
        } else if (t.dataset.removeSet !== undefined) {
          ex.sets.splice(Number(t.dataset.removeSet), 1);
          if (!ex.sets.length) ex.sets.push({ reps: 0, seconds: 0, weight_kg: 0, distance_km: 0 });
        } else {
          d.exercises.splice(ei, 1);
        }
      }, true);
    });
    $('#btn-workout-add-exercise')?.addEventListener('click', () => {
      updateDraft(d => d.exercises.push(newDraftExercise('')), true);
      const inputs = $$('#workout-exercises .workout-ex-name');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $('#workout-routine-select')?.addEventListener('change', async (e) => {
      const draft = loadWorkoutDraft();
      if (draftHasData(draft) && !await confirmAction({ title: 'Cambiar de rutina', message: 'Se reemplazarán los ejercicios que ya anotaste.', confirmLabel: 'Cambiar' })) {
        e.target.value = draft.routine_id || '';
        return;
      }
      const routine = activeRoutines().find(r => r.id === e.target.value);
      updateDraft(d => {
        const base = routine ? WorkoutCore.buildDraftFromRoutine(routine, activeWorkouts()) : { routine_id: null, exercises: [newDraftExercise('')] };
        d.routine_id = base.routine_id;
        d.exercises = base.exercises.length ? base.exercises : [newDraftExercise('')];
        d.guided = null;
      }, true);
      syncGuidedTicker();
    });
    $('#workout-date')?.addEventListener('change', (e) => updateDraft(d => { d.date = e.target.value || todayStr(); }));
    $('#workout-duration')?.addEventListener('input', (e) => updateDraft(d => { d.duration_minutes = e.target.value === '' ? null : Number(e.target.value); }));
    $('#workout-notes')?.addEventListener('input', (e) => updateDraft(d => { d.notes = e.target.value; }));
    $('#workout-save')?.addEventListener('click', saveWorkout);
    $('#workout-cancel')?.addEventListener('click', discardWorkout);
    $('#workout-close')?.addEventListener('click', closeWorkoutModal); // cerrar conserva el borrador (y el cronómetro sigue por marcas de tiempo)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && isGuidedWorkoutActive()) { renderGuided(); acquireWorkoutWakeLock(); } });

    // Editor de rutinas
    $('#routine-editor-days')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-day]');
      if (!b) return;
      const d = Number(b.dataset.day);
      routineEditing.days = routineEditing.days.includes(d) ? routineEditing.days.filter(x => x !== d) : [...routineEditing.days, d];
      renderRoutineDays();
    });
    const rows = $('#routine-editor-exercises');
    rows?.addEventListener('input', (e) => {
      const row = e.target.closest('[data-row]');
      const field = e.target.dataset.field;
      if (!row || !field || field === 'measure') return;
      const ex = routineEditing.exercises[Number(row.dataset.row)];
      if (field === 'name') ex.name = e.target.value;
      else if (field === 'target_minutes') ex.target_seconds = (Number(e.target.value) || 0) * 60;
      else ex[field] = Number(e.target.value) || 0;
    });
    rows?.addEventListener('change', (e) => {
      const row = e.target.closest('[data-row]');
      if (!row) return;
      const ex = routineEditing.exercises[Number(row.dataset.row)];
      if (e.target.dataset.field === 'measure') {
        ex.measure = e.target.value;
        ex._measureTouched = true;
        if (ex.measure === 'time' && !ex.target_seconds) ex.target_seconds = 30;
        if (ex.measure === 'cardio' && !ex.target_seconds) ex.target_seconds = 30 * 60;
        renderRoutineEditorRows();
      } else if (e.target.dataset.field === 'name' && ex.name && !ex._measureTouched) {
        const measure = suggestedMeasure(ex.name);
        if (measure !== ex.measure) {
          ex.measure = measure;
          if (ex.measure === 'time' && !ex.target_seconds) ex.target_seconds = 30;
          if (ex.measure === 'cardio' && !ex.target_seconds) ex.target_seconds = 30 * 60;
          rerenderKeepingFocus('#routine-editor-exercises', renderRoutineEditorRows);
        }
      }
    });
    rows?.addEventListener('click', (e) => {
      const t = e.target.closest('[data-remove-row]');
      if (!t) return;
      routineEditing.exercises.splice(Number(t.dataset.removeRow), 1);
      renderRoutineEditorRows();
    });
    $('#btn-routine-add-exercise')?.addEventListener('click', () => {
      routineEditing.exercises.push(blankRoutineExercise());
      renderRoutineEditorRows();
      const inputs = $$('#routine-editor-exercises input[data-field="name"]');
      if (inputs.length) inputs[inputs.length - 1].focus();
    });
    $('#routine-editor-save')?.addEventListener('click', saveRoutine);
    const closeEditor = () => { $('#routine-editor-overlay').classList.remove('open'); routineEditing = null; };
    $('#routine-editor-cancel')?.addEventListener('click', closeEditor);
    $('#routine-editor-close')?.addEventListener('click', closeEditor);
  }

  // ══════════════════════════════════════════════════════════════
  // ── Apuntes: notas con texto, lista de tareas, etiquetas y día ──
  // ══════════════════════════════════════════════════════════════
  let notesFilter = { query: '', tag: '', date: '' };
  let noteEditing = null; // { id|null, checklist: [{text, done}], pinned }

  function activeNotes() {
    return loadNotes().filter(n => n && !n.deleted_at);
  }

  function upsertNote(note) {
    const list = loadNotes();
    const idx = list.findIndex(n => n.id === note.id);
    if (idx === -1) list.push(note); else list[idx] = note;
    saveNotes(list);
    enqueueChange({ ...note, collection: 'notes' });
  }

  function refreshNotesEverywhere() {
    if ($('#view-notes')?.classList.contains('active')) renderNotesView();
    renderCalDayNotes();
    renderAgendaNotesLink();
  }

  function noteCardHTML(n) {
    const prog = NotesCore.checklistProgress(n);
    const items = (n.checklist || []).filter(i => String(i.text || '').trim());
    const shown = items.slice(0, 5);
    return `
      <article class="note-card ${n.pinned ? 'is-pinned' : ''}" data-note-id="${escHTML(n.id)}" tabindex="0" aria-label="Apunte ${escHTML(n.title || 'sin título')}">
        <div class="note-card-head">
          <h4>${escHTML(n.title || 'Sin título')}</h4>
          ${n.pinned ? '<span class="material-icons-round note-pin" title="Fijado">push_pin</span>' : ''}
        </div>
        ${n.content ? `<p class="note-excerpt">${escHTML(NotesCore.excerpt(n))}</p>` : ''}
        ${shown.length ? `<ul class="note-card-checklist">${shown.map(i => {
          const realIdx = n.checklist.indexOf(i);
          return `<li><label class="${i.done ? 'is-done' : ''}"><input type="checkbox" data-note-check="${realIdx}" ${i.done ? 'checked' : ''} /> ${escHTML(i.text)}</label></li>`;
        }).join('')}${items.length > shown.length ? `<li class="workout-muted">+${items.length - shown.length} más</li>` : ''}</ul>` : ''}
        <div class="note-card-foot">
          ${prog.total ? `<span class="note-progress ${prog.complete ? 'is-complete' : ''}">${prog.done}/${prog.total}</span>` : ''}
          ${(n.tags || []).map(t => `<span class="note-tag">#${escHTML(t)}</span>`).join('')}
          ${n.date ? `<span class="note-date"><span class="material-icons-round">event</span>${escHTML(n.date)}</span>` : ''}
          ${(() => { const b = NotesCore.backlinks(activeNotes(), n).length; return b ? `<span class="note-backlinks" title="Apuntes que enlazan aquí"><span class="material-icons-round">link</span>${b}</span>` : ''; })()}
        </div>
      </article>`;
  }

  // ── Segundo cerebro: grafo de apuntes ──
  const NOTES_MODE_KEY = 'diary_notes_mode';
  let notesMode = (safeStorageGet(NOTES_MODE_KEY, null) || {}).mode === 'graph' ? 'graph' : 'list';
  let graphState = null;   // simulación (GraphCore)
  let graphView = { x: 0, y: 0, k: 1 };
  let graphRaf = null;
  let graphDom = null;     // { svg, viewport, lines, nodes }
  let graphNeedsFit = true;

  function setNotesMode(mode) {
    notesMode = mode === 'graph' ? 'graph' : 'list';
    safeStorageSet(NOTES_MODE_KEY, { mode: notesMode });
    graphNeedsFit = true;
    renderNotesView();
  }

  function applyNotesModeChrome() {
    $$('[data-notes-mode]').forEach(b => {
      const on = b.dataset.notesMode === notesMode;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const list = $('#notes-list');
    const graph = $('#notes-graph');
    if (list) list.hidden = notesMode === 'graph';
    if (graph) graph.hidden = notesMode !== 'graph';
    if (notesMode !== 'graph') stopGraphAnimation();
  }

  function stopGraphAnimation() {
    if (graphRaf) cancelAnimationFrame(graphRaf);
    graphRaf = null;
  }

  function renderNotesGraph() {
    const svg = $('#notes-graph-svg');
    if (!svg || typeof GraphCore === 'undefined' || typeof NotesCore === 'undefined') return;
    if (!svg.clientWidth) return; // pantalla oculta: se dibuja al abrir Apuntes
    const includeOrphans = $('#notes-graph-orphans')?.checked !== false;
    const graph = GraphCore.buildGraph(activeNotes(), NotesCore, { includeOrphans });
    const empty = $('#notes-graph-empty');
    if (empty) empty.hidden = graph.nodes.length > 0;

    // Conserva las posiciones de los nodos que ya estaban (al guardar un apunte no se "re-baraja" todo).
    const prev = graphState ? graphState.pos : null;
    const W = svg.clientWidth || 800;
    const H = svg.clientHeight || 520;
    graphState = GraphCore.createLayout(graph, { width: W, height: H, seed: 11 });
    let reused = 0;
    if (prev) {
      graph.nodes.forEach(n => { if (prev[n.id]) { graphState.pos[n.id] = { ...prev[n.id], fixed: false }; reused++; } });
    }
    graphState.alpha = reused && reused === graph.nodes.length ? 0.15 : (reused ? 0.5 : 1);
    GraphCore.run(graphState, reused ? 120 : 320);

    const q = NotesCore.fold(notesFilter.query || '');
    const tag = notesFilter.tag || '';
    const matches = n => (!q || NotesCore.fold(n.title).includes(q)) && (!tag || (n.tags || []).includes(tag));
    const filtering = !!(q || tag);

    svg.innerHTML = `
      <g class="graph-viewport">
        <g class="graph-edges">${graph.edges.map(e => `<line data-s="${escHTML(e.source)}" data-t="${escHTML(e.target)}"></line>`).join('')}</g>
        <g class="graph-nodes">${graph.nodes.map(n => {
          const r = 5 + Math.min(n.degree, 10) * 1.6;
          const label = n.title.length > 26 ? n.title.slice(0, 25) + '…' : n.title;
          const cls = ['graph-node', n.missing ? 'is-missing' : '', n.degree ? '' : 'is-orphan', filtering && !matches(n) ? 'is-faded' : '', filtering && matches(n) ? 'is-match' : ''].join(' ');
          return `<g class="${cls}" data-node="${escHTML(n.id)}" tabindex="0" role="button" aria-label="${escHTML(n.missing ? `Crear apunte ${n.title}` : `Abrir apunte ${n.title}`)}">
            <circle r="${r}"></circle><text dy="${r + 13}">${escHTML(label)}</text></g>`;
        }).join('')}</g>
      </g>`;
    graphDom = {
      svg,
      viewport: svg.querySelector('.graph-viewport'),
      lines: [...svg.querySelectorAll('.graph-edges line')],
      nodes: [...svg.querySelectorAll('.graph-node')],
      graph,
    };
    if (graphNeedsFit || !prev) { fitGraph(); graphNeedsFit = false; }
    drawGraph();
    if (graphState.alpha > 0) animateGraph();
  }

  function drawGraph() {
    if (!graphDom || !graphState) return;
    const { pos } = graphState;
    graphDom.viewport.setAttribute('transform', `translate(${graphView.x.toFixed(1)},${graphView.y.toFixed(1)}) scale(${graphView.k.toFixed(3)})`);
    graphDom.lines.forEach(l => {
      const a = pos[l.dataset.s];
      const b = pos[l.dataset.t];
      if (!a || !b) return;
      l.setAttribute('x1', a.x.toFixed(1)); l.setAttribute('y1', a.y.toFixed(1));
      l.setAttribute('x2', b.x.toFixed(1)); l.setAttribute('y2', b.y.toFixed(1));
    });
    graphDom.nodes.forEach(g => {
      const p = pos[g.dataset.node];
      if (p) g.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
    });
  }

  function animateGraph() {
    if (graphRaf) return;
    const frame = () => {
      graphRaf = null;
      if (!graphState || notesMode !== 'graph') return;
      GraphCore.step(graphState);
      GraphCore.step(graphState);
      drawGraph();
      if (graphState.alpha > 0) graphRaf = requestAnimationFrame(frame);
    };
    graphRaf = requestAnimationFrame(frame);
  }

  function fitGraph() {
    const svg = $('#notes-graph-svg');
    if (!svg || !graphState) return;
    const W = svg.clientWidth || 800;
    const H = svg.clientHeight || 520;
    const b = GraphCore.bounds(graphState, 50);
    const k = Math.max(0.2, Math.min(2, W / b.w, H / b.h));
    graphView = { k, x: W / 2 - k * (b.x + b.w / 2), y: H / 2 - k * (b.y + b.h / 2) };
    drawGraph();
  }

  function graphPoint(e) {
    const rect = graphDom.svg.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    return { sx, sy, x: (sx - graphView.x) / graphView.k, y: (sy - graphView.y) / graphView.k };
  }

  function highlightGraphNode(id) {
    if (!graphDom) return;
    const near = id ? GraphCore.neighbors(graphDom.graph, id) : null;
    graphDom.nodes.forEach(g => g.classList.toggle('is-dim', !!id && g.dataset.node !== id && !near.has(g.dataset.node)));
    graphDom.lines.forEach(l => l.classList.toggle('is-active', !!id && (l.dataset.s === id || l.dataset.t === id)));
  }

  function openGraphNode(id) {
    const node = graphDom && graphDom.graph.nodes.find(n => n.id === id);
    if (!node) return;
    if (node.noteId) openNoteEditor(node.noteId);
    else openNoteEditor(null, '', node.title); // enlace a un apunte que aún no existe: se crea
  }

  function initNotesGraph() {
    const svg = $('#notes-graph-svg');
    if (!svg) return;
    $$('[data-notes-mode]').forEach(b => b.addEventListener('click', () => setNotesMode(b.dataset.notesMode)));
    $('#notes-graph-fit')?.addEventListener('click', fitGraph);
    $('#notes-graph-orphans')?.addEventListener('change', () => { graphNeedsFit = true; renderNotesGraph(); });

    // Puntero: arrastrar un nodo lo mueve; arrastrar el fondo desplaza; dos dedos hacen zoom.
    const pointers = new Map();
    let drag = null;
    let pinch = null;
    svg.addEventListener('pointerdown', (e) => {
      if (!graphDom) return;
      svg.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), k: graphView.k };
        drag = null;
        return;
      }
      const nodeEl = e.target.closest('[data-node]');
      const pt = graphPoint(e);
      if (nodeEl) {
        const id = nodeEl.dataset.node;
        const p = graphState.pos[id];
        drag = { type: 'node', id, startX: e.clientX, startY: e.clientY, moved: false, dx: p.x - pt.x, dy: p.y - pt.y };
        highlightGraphNode(id);
      } else {
        drag = { type: 'pan', startX: e.clientX, startY: e.clientY, vx: graphView.x, vy: graphView.y, moved: false };
      }
    });
    svg.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) {
        // Sin botón pulsado: resaltar al pasar el ratón.
        if (e.pointerType === 'mouse') {
          const nodeEl = e.target.closest('[data-node]');
          highlightGraphNode(nodeEl ? nodeEl.dataset.node : null);
        }
        return;
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const rect = svg.getBoundingClientRect();
        zoomGraphAt((a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top, (pinch.k * Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist) / graphView.k);
        return;
      }
      if (!drag) return;
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) drag.moved = true;
      if (drag.type === 'pan') {
        graphView.x = drag.vx + (e.clientX - drag.startX);
        graphView.y = drag.vy + (e.clientY - drag.startY);
        drawGraph();
      } else if (drag.moved) {
        const pt = graphPoint(e);
        const p = graphState.pos[drag.id];
        Object.assign(p, { x: pt.x + drag.dx, y: pt.y + drag.dy, vx: 0, vy: 0, fixed: true });
        graphState.alpha = Math.max(graphState.alpha, 0.3);
        drawGraph();
        animateGraph();
      }
    });
    const release = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!drag) return;
      if (drag.type === 'node') {
        const p = graphState && graphState.pos[drag.id];
        if (p) p.fixed = false;
        if (!drag.moved && e.type === 'pointerup') openGraphNode(drag.id);
        if (e.pointerType !== 'mouse') highlightGraphNode(null);
      }
      drag = null;
    };
    svg.addEventListener('pointerup', release);
    svg.addEventListener('pointercancel', release);
    svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && !drag) highlightGraphNode(null); });
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = svg.getBoundingClientRect();
      zoomGraphAt(e.clientX - rect.left, e.clientY - rect.top, e.deltaY < 0 ? 1.15 : 1 / 1.15);
    }, { passive: false });
    svg.addEventListener('keydown', (e) => {
      const nodeEl = e.target.closest('[data-node]');
      if (nodeEl && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openGraphNode(nodeEl.dataset.node); }
    });
    window.addEventListener('resize', () => { if (notesMode === 'graph' && $('#view-notes')?.classList.contains('active')) fitGraph(); });
  }

  function zoomGraphAt(sx, sy, factor) {
    const k = Math.max(0.2, Math.min(4, graphView.k * factor));
    const f = k / graphView.k;
    graphView = { k, x: sx - (sx - graphView.x) * f, y: sy - (sy - graphView.y) * f };
    drawGraph();
  }

  function renderNotesView() {
    if (typeof NotesCore === 'undefined') return;
    applyNotesModeChrome();
    const all = activeNotes();
    const tagsEl = $('#notes-tags');
    if (tagsEl) {
      const tags = NotesCore.allTags(all);
      tagsEl.innerHTML = tags.length ? [`<button type="button" class="note-tag-chip ${!notesFilter.tag ? 'active' : ''}" data-note-tag="">Todas</button>`]
        .concat(tags.map(t => `<button type="button" class="note-tag-chip ${notesFilter.tag === t.tag ? 'active' : ''}" data-note-tag="${escHTML(t.tag)}">#${escHTML(t.tag)} <span>${t.count}</span></button>`)).join('') : '';
    }
    const dateInput = $('#notes-date-filter');
    if (dateInput && dateInput.value !== notesFilter.date) dateInput.value = notesFilter.date;
    const info = $('#notes-filter-info');
    if (info) {
      info.hidden = !notesFilter.date;
      info.innerHTML = notesFilter.date ? `Mostrando los apuntes del ${escHTML(notesFilter.date)} · <button type="button" class="btn-text" data-clear-note-date>ver todos</button>` : '';
    }
    if (notesMode === 'graph') { renderNotesGraph(); return; }
    const list = $('#notes-list');
    if (!list) return;
    const shown = NotesCore.sortNotes(NotesCore.filterNotes(all, notesFilter));
    list.innerHTML = shown.length ? shown.map(noteCardHTML).join('') : `
      <div class="workout-empty">
        <span class="material-icons-round">sticky_note_2</span>
        <p>${all.length ? 'Ningún apunte coincide con la búsqueda.' : 'Aún no tienes apuntes. Crea el primero: una idea, una lista de compras, lo que necesites recordar.'}</p>
      </div>`;
  }

  function renderCalDayNotes() {
    const box = $('#cal-day-notes');
    if (!box || typeof NotesCore === 'undefined') return;
    const notes = NotesCore.notesForDate(activeNotes(), calSelectedDate);
    box.innerHTML = `${dayPendingHTML()}
      <div class="day-notes-head">
        <h5>Apuntes del día (${notes.length})</h5>
        <button type="button" class="btn-text" data-new-note-date="${escHTML(calSelectedDate)}">+ Apunte</button>
      </div>
      ${notes.map(n => {
        const prog = NotesCore.checklistProgress(n);
        return `<button type="button" class="day-note-item" data-open-note="${escHTML(n.id)}">
          <span class="material-icons-round">${n.pinned ? 'push_pin' : 'sticky_note_2'}</span>
          <span>${escHTML(n.title || NotesCore.excerpt(n, 40) || 'Sin título')}</span>
          ${prog.total ? `<span class="workout-muted">${prog.done}/${prog.total}</span>` : ''}
        </button>`;
      }).join('')}`;
  }

  function renderAgendaNotesLink() {
    const label = $('#agenda-notes-count');
    if (!label || typeof NotesCore === 'undefined') return;
    const n = NotesCore.notesForDate(activeNotes(), todayStr()).length;
    label.textContent = n ? `Apuntes de hoy (${n})` : 'Apuntes de hoy';
  }

  function openNoteEditor(noteId = null, presetDate = '', presetTitle = '') {
    const note = noteId ? activeNotes().find(n => n.id === noteId) : null;
    noteEditing = {
      id: note ? note.id : null,
      checklist: note ? (note.checklist || []).map(i => ({ text: i.text, done: !!i.done })) : [],
      pinned: note ? !!note.pinned : false
    };
    $('#note-editor-heading').textContent = note ? 'Editar apunte' : 'Nuevo apunte';
    $('#note-editor-title').value = note ? note.title || '' : presetTitle;
    $('#note-editor-content').value = note ? note.content || '' : '';
    $('#note-editor-tags').value = note ? (note.tags || []).join(', ') : (notesFilter.tag || '');
    $('#note-editor-date').value = note ? note.date || '' : (presetDate || notesFilter.date || '');
    $('#note-editor-new-item').value = '';
    $('#note-editor-delete').hidden = !note;
    $('#note-editor-errors').hidden = true;
    renderNotePin();
    renderNoteChecklist();
    hideLinkSuggest();
    renderNoteConnections();
    $('#note-editor-overlay').classList.add('open');
    setTimeout(() => (note ? $('#note-editor-content') : $('#note-editor-title')).focus(), 50);
  }

  // ── Segundo cerebro: [[enlaces]] entre apuntes, sugerencias y backlinks ──
  function renderNoteConnections() {
    const box = $('#note-connections');
    if (!box || !noteEditing || typeof NotesCore === 'undefined') return;
    const all = activeNotes();
    const links = NotesCore.extractLinks($('#note-editor-content').value);
    const title = $('#note-editor-title').value.trim();
    const back = title ? NotesCore.backlinks(all, { id: noteEditing.id, title }) : [];
    box.hidden = !links.length && !back.length;
    if (box.hidden) { box.innerHTML = ''; return; }
    const chip = (label, attrs, icon, missing) =>
      `<button type="button" class="note-link-chip ${missing ? 'is-missing' : ''}" ${attrs}><span class="material-icons-round">${icon}</span>${escHTML(label)}</button>`;
    box.innerHTML = `
      ${links.length ? `<div class="note-conn-group"><span class="note-conn-label">Enlaza a</span>${links.map(t => {
        const target = NotesCore.findByTitle(all, t);
        return chip(t, `data-link-title="${escHTML(t)}" title="${target ? 'Abrir apunte' : 'Aún no existe: pulsa para crearlo'}"`, target ? 'north_east' : 'add', !target);
      }).join('')}</div>` : ''}
      ${back.length ? `<div class="note-conn-group"><span class="note-conn-label">Mencionado en</span>${back.map(n =>
        chip(n.title || 'Sin título', `data-backlink-id="${escHTML(n.id)}"`, 'subdirectory_arrow_left', false)).join('')}</div>` : ''}`;
  }

  // Guarda lo que se está escribiendo (si hay algo) y abre otro apunte, o lo crea con ese título.
  function followNoteLink({ title = '', noteId = null }) {
    const content = $('#note-editor-content').value;
    const hasContent = $('#note-editor-title').value.trim() || content.trim() || (noteEditing && noteEditing.checklist.length);
    if (hasContent) saveNoteFromEditor();
    else { $('#note-editor-overlay').classList.remove('open'); noteEditing = null; }
    const target = noteId ? activeNotes().find(n => n.id === noteId) : NotesCore.findByTitle(activeNotes(), title);
    setTimeout(() => (target ? openNoteEditor(target.id) : openNoteEditor(null, '', title)), 60);
  }

  let linkSuggestState = null;
  function hideLinkSuggest() {
    const box = $('#note-link-suggest');
    if (box) { box.hidden = true; box.innerHTML = ''; }
    linkSuggestState = null;
  }

  // Al escribir "[[algo" se proponen títulos de otros apuntes.
  function updateLinkSuggest() {
    const ta = $('#note-editor-content');
    const box = $('#note-link-suggest');
    if (!ta || !box || !noteEditing) return;
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/\[\[([^\[\]\n|]*)$/);
    if (!m) { hideLinkSuggest(); return; }
    const query = m[1];
    const options = NotesCore.suggestTitles(activeNotes(), query, { excludeId: noteEditing.id });
    if (query.trim() && !options.some(t => NotesCore.fold(t) === NotesCore.fold(query))) options.push(query.trim());
    if (!options.length) { hideLinkSuggest(); return; }
    linkSuggestState = { start: before.length - query.length, end: ta.selectionStart, options, active: 0 };
    renderLinkSuggest();
  }

  function renderLinkSuggest() {
    const box = $('#note-link-suggest');
    if (!box || !linkSuggestState) return;
    const existing = new Set(activeNotes().map(n => NotesCore.fold(n.title)));
    box.innerHTML = linkSuggestState.options.map((t, i) => `
      <button type="button" class="note-suggest-item ${i === linkSuggestState.active ? 'is-active' : ''}" data-suggest="${i}" role="option">
        <span class="material-icons-round">${existing.has(NotesCore.fold(t)) ? 'sticky_note_2' : 'add'}</span>
        ${existing.has(NotesCore.fold(t)) ? escHTML(t) : `Nuevo: ${escHTML(t)}`}
      </button>`).join('');
    box.hidden = false;
  }

  function applyLinkSuggestion(i) {
    const ta = $('#note-editor-content');
    if (!ta || !linkSuggestState) return;
    const title = linkSuggestState.options[i];
    const { start, end } = linkSuggestState;
    const after = ta.value.slice(end).startsWith(']]') ? ta.value.slice(end + 2) : ta.value.slice(end);
    ta.value = ta.value.slice(0, start) + title + ']]' + after;
    const caret = start + title.length + 2;
    ta.setSelectionRange(caret, caret);
    ta.focus();
    hideLinkSuggest();
    renderNoteConnections();
  }

  function renderNotePin() {
    const btn = $('#note-editor-pin');
    btn.classList.toggle('is-active', noteEditing.pinned);
    btn.setAttribute('aria-pressed', String(noteEditing.pinned));
    btn.title = noteEditing.pinned ? 'Fijado arriba (pulsa para soltar)' : 'Fijar arriba';
  }

  function renderNoteChecklist() {
    const items = noteEditing.checklist;
    const prog = NotesCore.checklistProgress({ checklist: items });
    $('#note-checklist-progress').textContent = prog.total ? `${prog.done}/${prog.total}` : '';
    $('#note-editor-checklist').innerHTML = items.map((it, i) => `
      <div class="note-item-row" data-item="${i}">
        <input type="checkbox" data-item-field="done" ${it.done ? 'checked' : ''} aria-label="Hecha" />
        <input type="text" class="setting-input ${it.done ? 'is-done' : ''}" data-item-field="text" value="${escHTML(it.text)}" maxlength="300" aria-label="Tarea ${i + 1}" />
        <button type="button" class="btn-icon material-icons-round" data-item-move="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir">arrow_upward</button>
        <button type="button" class="btn-icon material-icons-round" data-item-move="1" ${i === items.length - 1 ? 'disabled' : ''} aria-label="Bajar">arrow_downward</button>
        <button type="button" class="btn-icon material-icons-round" data-item-remove aria-label="Quitar tarea">close</button>
      </div>`).join('');
  }

  function addNoteItem() {
    const input = $('#note-editor-new-item');
    const text = input.value.trim();
    if (!text) return;
    noteEditing.checklist.push({ text: text.slice(0, 300), done: false });
    input.value = '';
    renderNoteChecklist();
    input.focus();
  }

  function saveNoteFromEditor() {
    if (!noteEditing) return;
    const pendingItem = $('#note-editor-new-item').value.trim();
    if (pendingItem) noteEditing.checklist.push({ text: pendingItem.slice(0, 300), done: false });
    const nowIso = new Date().toISOString();
    const data = {
      title: $('#note-editor-title').value.trim(),
      content: $('#note-editor-content').value.replace(/\s+$/, ''),
      checklist: noteEditing.checklist.filter(i => String(i.text || '').trim()),
      tags: NotesCore.parseTags($('#note-editor-tags').value),
      date: $('#note-editor-date').value || '',
      pinned: noteEditing.pinned ? 1 : 0
    };
    if (NotesCore.isEmpty(data)) {
      const errs = $('#note-editor-errors');
      errs.textContent = 'El apunte está vacío: escribe un título, texto o alguna tarea.';
      errs.hidden = false;
      return;
    }
    let note;
    if (noteEditing.id) {
      const prev = loadNotes().find(n => n.id === noteEditing.id);
      note = { ...prev, ...data, updated_at: nowIso, base_version: prev.version || 1, version: (prev.version || 1) + 1 };
    } else {
      note = { id: uid(), ...data, created_at: nowIso, updated_at: nowIso, version: 1 };
    }
    upsertNote(note);
    $('#note-editor-overlay').classList.remove('open');
    showToast(noteEditing.id ? 'Apunte guardado ✓' : 'Apunte creado ✓', 'sticky_note_2', 'var(--accent-amber)');
    noteEditing = null;
    refreshNotesEverywhere();
  }

  async function deleteNoteFromEditor() {
    if (!noteEditing || !noteEditing.id) return;
    const prev = loadNotes().find(n => n.id === noteEditing.id);
    if (!prev) return;
    if (!await confirmAction({ title: 'Eliminar apunte', message: `Se eliminará "${prev.title || 'Sin título'}" en todos tus dispositivos.`, confirmLabel: 'Eliminar' })) return;
    const nowIso = new Date().toISOString();
    upsertNote({ ...prev, deleted_at: nowIso, updated_at: nowIso, base_version: prev.version || 1, version: (prev.version || 1) + 1 });
    $('#note-editor-overlay').classList.remove('open');
    noteEditing = null;
    refreshNotesEverywhere();
  }

  function toggleNoteItemFromCard(noteId, idx, done) {
    const prev = loadNotes().find(n => n.id === noteId);
    if (!prev || !prev.checklist || !prev.checklist[idx]) return;
    const checklist = prev.checklist.map((it, i) => (i === idx ? { ...it, done } : it));
    upsertNote({ ...prev, checklist, updated_at: new Date().toISOString(), base_version: prev.version || 1, version: (prev.version || 1) + 1 });
    refreshNotesEverywhere();
  }

  function showNotesForDate(date) {
    notesFilter = { query: '', tag: '', date };
    const search = $('#notes-search');
    if (search) search.value = '';
    switchView('notes');
  }

  // ── Pendientes: tareas por hacer sin hora fija (estado, categoría, prioridad, fecha objetivo opcional) ──
  const PENDING_KEY = 'diary_pending_tasks';
  let pendingEditing = null;
  let pendingShowDone = false;   // "ver hechos" dentro del panel
  let pendingPanelOpen = false;
  let pendingPinned = false;     // panel abierto por clic: no se cierra al salir con el mouse

  function loadPending() {
    return safeStorageGet(PENDING_KEY, []);
  }
  function savePending(list) {
    safeStorageSet(PENDING_KEY, list);
  }
  function activePending() {
    return typeof PendingCore !== 'undefined' ? PendingCore.alive(loadPending()) : [];
  }

  function upsertPending(p) {
    const list = loadPending();
    const idx = list.findIndex(x => x.id === p.id);
    if (idx === -1) list.push(p); else list[idx] = p;
    savePending(list);
    enqueueChange({ ...p, collection: 'pending_tasks' });
  }

  function refreshPendingEverywhere() {
    renderPendingWidget();
    renderCalDayNotes();
  }

  function formatPendingDate(iso) {
    const [, m, d] = String(iso || '').split('-');
    return d && m ? `${d}/${m}` : '';
  }

  function pendingCheckIcon(p) {
    return p.status === 'done' ? 'check_circle' : 'radio_button_unchecked';
  }

  function pendingPanelRowHTML(p, today) {
    const done = p.status === 'done';
    const overdue = PendingCore.isOverdue(p, today);
    return `<div class="pending-row ${done ? 'is-done' : ''} ${overdue ? 'is-overdue' : ''}" data-pending-id="${escHTML(p.id)}">
      <button type="button" class="pending-check material-icons-round" data-pending-toggle="${escHTML(p.id)}" aria-pressed="${done}" aria-label="${done ? 'Reabrir' : 'Marcar como hecho'}">${pendingCheckIcon(p)}</button>
      <button type="button" class="pending-row-open" data-pending-open="${escHTML(p.id)}">
        <span class="pending-title">${escHTML(p.title)}</span>
        <span class="pending-meta">
          ${overdue ? '<span class="pending-date is-overdue">Vencida</span>' : ''}
          ${p.target_date ? `<span class="pending-date ${overdue ? 'is-overdue' : ''}">${escHTML(formatPendingDate(p.target_date))}</span>` : ''}
          ${p.category ? `<span class="pending-chip">${escHTML(p.category)}</span>` : ''}
        </span>
      </button>
    </div>`;
  }

  /** Bloque "Pendientes" de la vista principal: contador en reposo y panel con la lista al pasar el mouse / tocar. */
  function renderPendingWidget() {
    if (typeof PendingCore === 'undefined') return;
    const all = activePending();
    const today = todayStr();
    // Las vencidas tienen las fechas más antiguas, así que el orden por fecha las deja arriba.
    const open = PendingCore.sortPending(all.filter(p => p.status !== 'done'));
    const done = PendingCore.sortPending(all.filter(p => p.status === 'done'));
    const count = $('#pending-widget-count');
    if (count) count.textContent = `· ${open.length}`;
    const body = $('#pending-panel-body');
    if (!body) return;
    const list = pendingShowDone ? open.concat(done) : open;
    body.innerHTML = `
      <div class="pending-panel-head">
        <h4>Pendientes</h4>
        <button type="button" class="btn-text" data-pending-show-done>${pendingShowDone ? 'ocultar hechos' : `ver hechos (${done.length})`}</button>
      </div>
      <div class="pending-panel-list">
        ${list.length ? list.map(p => pendingPanelRowHTML(p, today)).join('') : '<p class="workout-muted pending-panel-empty">No tienes pendientes abiertos.</p>'}
      </div>
      <form class="pending-quick" id="pending-quick-form">
        <input type="text" id="pending-quick-title" maxlength="200" placeholder="Nuevo pendiente…" aria-label="Título del nuevo pendiente" />
        <button type="submit" class="btn-outline">+ Agregar</button>
      </form>`;
  }

  function setPendingPanel(open) {
    pendingPanelOpen = open;
    $('#pending-widget')?.classList.toggle('is-open', open);
    $('#pending-widget-btn')?.setAttribute('aria-expanded', String(open));
  }

  function quickAddPending() {
    const input = $('#pending-quick-title');
    const title = (input?.value || '').trim();
    if (!title) return;
    const err = PendingCore.validate({ title });
    if (err) { showToast(err, 'error', 'var(--accent-amber)'); return; }
    const nowIso = new Date().toISOString();
    upsertPending({
      id: uid(), title, detail: '', target_date: '', status: 'pending', category: '', priority: 'medium',
      completed_at: '', created_at: nowIso, updated_at: nowIso, version: 1
    });
    showToast('Pendiente creado ✓', 'task_alt', 'var(--accent-amber)');
    refreshPendingEverywhere();
    $('#pending-quick-title')?.focus();
  }

  /** Bloque de la vista del día: pendientes con fecha objetivo en el día seleccionado, arriba del calendario. */
  function dayPendingHTML() {
    if (typeof PendingCore === 'undefined') return '';
    const items = PendingCore.forDate(activePending(), calSelectedDate);
    const open = items.filter(p => p.status !== 'done').length;
    return `<div class="day-pending">
      <div class="day-notes-head">
        <h5>Pendientes para este día (${open})</h5>
        <button type="button" class="btn-text" data-new-pending-date="${escHTML(calSelectedDate)}">+ Pendiente</button>
      </div>
      ${items.map(p => `<div class="day-pending-item ${p.status === 'done' ? 'is-done' : ''}">
        <button type="button" class="pending-check material-icons-round" data-pending-toggle="${escHTML(p.id)}" aria-pressed="${p.status === 'done'}" aria-label="${p.status === 'done' ? 'Reabrir' : 'Marcar como hecho'}">${pendingCheckIcon(p)}</button>
        <button type="button" class="day-pending-open" data-open-pending="${escHTML(p.id)}">${escHTML(p.title)}</button>
      </div>`).join('')}
    </div>`;
  }

  function openPendingEditor(pendingId = null, presetDate = '') {
    const p = pendingId ? activePending().find(x => x.id === pendingId) : null;
    pendingEditing = { id: p ? p.id : null };
    $('#pending-editor-heading').textContent = p ? 'Editar pendiente' : 'Nuevo pendiente';
    $('#pending-editor-title').value = p ? p.title || '' : '';
    $('#pending-editor-detail').value = p ? p.detail || '' : '';
    $('#pending-editor-status').value = p ? p.status || 'pending' : 'pending';
    $('#pending-editor-priority').value = p ? p.priority || 'medium' : 'medium';
    $('#pending-editor-date').value = p ? p.target_date || '' : presetDate;
    $('#pending-editor-category').value = p ? p.category || '' : '';
    $('#pending-category-options').innerHTML = PendingCore.categories(activePending())
      .map(c => `<option value="${escHTML(c)}"></option>`).join('');
    $('#pending-editor-delete').hidden = !p;
    $('#pending-editor-errors').hidden = true;
    $('#pending-editor-overlay').classList.add('open');
    setTimeout(() => $('#pending-editor-title').focus(), 50);
  }

  function closePendingEditor() {
    $('#pending-editor-overlay').classList.remove('open');
    pendingEditing = null;
  }

  function savePendingFromEditor() {
    if (!pendingEditing) return;
    const data = {
      title: $('#pending-editor-title').value.trim(),
      detail: $('#pending-editor-detail').value.replace(/\s+$/, ''),
      status: $('#pending-editor-status').value,
      priority: $('#pending-editor-priority').value,
      target_date: $('#pending-editor-date').value || '',
      category: $('#pending-editor-category').value.trim()
    };
    const err = PendingCore.validate(data);
    if (err) {
      const errs = $('#pending-editor-errors');
      errs.textContent = err;
      errs.hidden = false;
      return;
    }
    const nowIso = new Date().toISOString();
    const isNew = !pendingEditing.id;
    let p;
    if (!isNew) {
      const prev = loadPending().find(x => x.id === pendingEditing.id);
      // Conserva la fecha de completado si ya estaba hecho; si se completa ahora, la fija.
      const completedAt = data.status !== 'done' ? '' : (prev.status === 'done' ? prev.completed_at || nowIso : nowIso);
      p = { ...prev, ...data, completed_at: completedAt, updated_at: nowIso, base_version: prev.version || 1, version: (prev.version || 1) + 1 };
    } else {
      p = { id: uid(), ...data, completed_at: data.status === 'done' ? nowIso : '', created_at: nowIso, updated_at: nowIso, version: 1 };
    }
    upsertPending(p);
    closePendingEditor();
    showToast(isNew ? 'Pendiente creado ✓' : 'Pendiente guardado ✓', 'task_alt', 'var(--accent-amber)');
    refreshPendingEverywhere();
  }

  async function deletePendingFromEditor() {
    if (!pendingEditing || !pendingEditing.id) return;
    const prev = loadPending().find(x => x.id === pendingEditing.id);
    if (!prev) return;
    if (!await confirmAction({ title: 'Eliminar pendiente', message: `Se eliminará "${prev.title}" en todos tus dispositivos.`, confirmLabel: 'Eliminar' })) return;
    const nowIso = new Date().toISOString();
    upsertPending({ ...prev, deleted_at: nowIso, updated_at: nowIso, base_version: prev.version || 1, version: (prev.version || 1) + 1 });
    closePendingEditor();
    refreshPendingEverywhere();
  }

  /** Marca hecho / reabre con un toque (desde la lista o desde la vista del día). */
  function togglePendingDone(id) {
    const prev = loadPending().find(x => x.id === id);
    if (!prev || prev.deleted_at) return;
    const nowIso = new Date().toISOString();
    const next = PendingCore.toggleDone(prev, nowIso);
    upsertPending({ ...next, updated_at: nowIso, base_version: prev.version || 1, version: (prev.version || 1) + 1 });
    if (next.status === 'done') showToast('Pendiente hecho ✓', 'task_alt', 'var(--accent-teal)');
    refreshPendingEverywhere();
  }

  function initPendingModule() {
    const widget = $('#pending-widget');
    const btn = $('#pending-widget-btn');
    const panel = $('#pending-panel');
    // En equipos con mouse se abre al pasar el cursor; en el celular se abre y cierra con un toque.
    const canHover = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches;
    let closeTimer = null;

    btn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (canHover && pendingPanelOpen && !pendingPinned) { pendingPinned = true; return; }
      const open = !pendingPanelOpen;
      pendingPinned = open;
      setPendingPanel(open);
    });

    if (canHover) {
      widget?.addEventListener('mouseenter', () => {
        clearTimeout(closeTimer);
        if (!pendingPanelOpen) setPendingPanel(true);
      });
      // Pequeño retraso para que el panel no se cierre al pasar de la tarjeta al panel.
      widget?.addEventListener('mouseleave', () => {
        if (pendingPinned) return;
        clearTimeout(closeTimer);
        closeTimer = setTimeout(() => setPendingPanel(false), 300);
      });
    }

    document.addEventListener('click', (e) => {
      if (!pendingPanelOpen || e.target.closest?.('#pending-widget')) return;
      pendingPinned = false;
      setPendingPanel(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && pendingPanelOpen) { pendingPinned = false; setPendingPanel(false); }
    });

    // Clics dentro del panel: no llegan al cierre por clic fuera (el contenido se re-dibuja al marcar).
    panel?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.target.closest('[data-pending-show-done]')) { pendingShowDone = !pendingShowDone; renderPendingWidget(); return; }
      const tog = e.target.closest('[data-pending-toggle]');
      if (tog) { togglePendingDone(tog.dataset.pendingToggle); return; }
      const open = e.target.closest('[data-pending-open]');
      if (open) {
        pendingPinned = false;
        setPendingPanel(false);
        openPendingEditor(open.dataset.pendingOpen);
      }
    });
    panel?.addEventListener('submit', (e) => {
      if (e.target.id !== 'pending-quick-form') return;
      e.preventDefault();
      quickAddPending();
    });

    $('#pending-editor-close')?.addEventListener('click', closePendingEditor);
    $('#pending-editor-cancel')?.addEventListener('click', closePendingEditor);
    $('#pending-editor-save')?.addEventListener('click', savePendingFromEditor);
    $('#pending-editor-delete')?.addEventListener('click', deletePendingFromEditor);

    $('#cal-day-notes')?.addEventListener('click', (e) => {
      const tog = e.target.closest('[data-pending-toggle]');
      if (tog) { togglePendingDone(tog.dataset.pendingToggle); return; }
      const open = e.target.closest('[data-open-pending]');
      if (open) { openPendingEditor(open.dataset.openPending); return; }
      const add = e.target.closest('[data-new-pending-date]');
      if (add) openPendingEditor(null, add.dataset.newPendingDate);
    });

    renderPendingWidget();
  }

  function initNotesModule() {
    $('#btn-new-note')?.addEventListener('click', () => openNoteEditor(null));
    $('#notes-search')?.addEventListener('input', (e) => { notesFilter.query = e.target.value; renderNotesView(); });
    $('#notes-date-filter')?.addEventListener('change', (e) => { notesFilter.date = e.target.value; renderNotesView(); });
    $('#notes-today-filter')?.addEventListener('click', () => { notesFilter.date = notesFilter.date === todayStr() ? '' : todayStr(); renderNotesView(); });
    $('#btn-agenda-notes')?.addEventListener('click', () => showNotesForDate(todayStr()));

    $('#view-notes')?.addEventListener('click', (e) => {
      const tagBtn = e.target.closest('[data-note-tag]');
      if (tagBtn) { notesFilter.tag = tagBtn.dataset.noteTag; renderNotesView(); return; }
      if (e.target.closest('[data-clear-note-date]')) { notesFilter.date = ''; renderNotesView(); return; }
      if (e.target.closest('[data-note-check]') || e.target.closest('label')) return; // las casillas se manejan en "change"
      const card = e.target.closest('[data-note-id]');
      if (card) openNoteEditor(card.dataset.noteId);
    });
    $('#view-notes')?.addEventListener('change', (e) => {
      const check = e.target.closest('[data-note-check]');
      if (!check) return;
      toggleNoteItemFromCard(check.closest('[data-note-id]').dataset.noteId, Number(check.dataset.noteCheck), check.checked);
    });
    $('#view-notes')?.addEventListener('keydown', (e) => {
      const card = e.target.closest('[data-note-id]');
      if (card && e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openNoteEditor(card.dataset.noteId); }
    });

    $('#cal-day-notes')?.addEventListener('click', (e) => {
      const add = e.target.closest('[data-new-note-date]');
      if (add) { openNoteEditor(null, add.dataset.newNoteDate); return; }
      const open = e.target.closest('[data-open-note]');
      if (open) openNoteEditor(open.dataset.openNote);
    });

    // Editor
    $('#note-editor-add-item')?.addEventListener('click', addNoteItem);
    $('#note-editor-new-item')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); addNoteItem(); } });
    const list = $('#note-editor-checklist');
    list?.addEventListener('input', (e) => {
      const row = e.target.closest('[data-item]');
      if (row && e.target.dataset.itemField === 'text') noteEditing.checklist[Number(row.dataset.item)].text = e.target.value;
    });
    list?.addEventListener('change', (e) => {
      const row = e.target.closest('[data-item]');
      if (row && e.target.dataset.itemField === 'done') {
        noteEditing.checklist[Number(row.dataset.item)].done = e.target.checked;
        renderNoteChecklist();
      }
    });
    list?.addEventListener('click', (e) => {
      const row = e.target.closest('[data-item]');
      if (!row) return;
      const i = Number(row.dataset.item);
      const move = e.target.closest('[data-item-move]');
      if (move) {
        const j = i + Number(move.dataset.itemMove);
        if (j < 0 || j >= noteEditing.checklist.length) return;
        [noteEditing.checklist[i], noteEditing.checklist[j]] = [noteEditing.checklist[j], noteEditing.checklist[i]];
        renderNoteChecklist();
      } else if (e.target.closest('[data-item-remove]')) {
        noteEditing.checklist.splice(i, 1);
        renderNoteChecklist();
      }
    });
    const noteContent = $('#note-editor-content');
    let connTimer = null;
    noteContent?.addEventListener('input', () => {
      updateLinkSuggest();
      clearTimeout(connTimer);
      connTimer = setTimeout(renderNoteConnections, 250);
    });
    noteContent?.addEventListener('click', updateLinkSuggest);
    noteContent?.addEventListener('blur', () => setTimeout(hideLinkSuggest, 150));
    noteContent?.addEventListener('keydown', (e) => {
      if (!linkSuggestState) return;
      const n = linkSuggestState.options.length;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        linkSuggestState.active = (linkSuggestState.active + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        renderLinkSuggest();
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        applyLinkSuggestion(linkSuggestState.active);
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        hideLinkSuggest();
      }
    });
    // mousedown (no click) para que el textarea no pierda el foco antes de insertar.
    $('#note-link-suggest')?.addEventListener('mousedown', (e) => {
      const item = e.target.closest('[data-suggest]');
      if (!item) return;
      e.preventDefault();
      applyLinkSuggestion(Number(item.dataset.suggest));
    });
    $('#note-editor-title')?.addEventListener('input', () => { clearTimeout(connTimer); connTimer = setTimeout(renderNoteConnections, 250); });
    $('#note-connections')?.addEventListener('click', (e) => {
      const link = e.target.closest('[data-link-title]');
      if (link) { followNoteLink({ title: link.dataset.linkTitle }); return; }
      const back = e.target.closest('[data-backlink-id]');
      if (back) followNoteLink({ noteId: back.dataset.backlinkId });
    });
    $('#note-editor-pin')?.addEventListener('click', () => { noteEditing.pinned = !noteEditing.pinned; renderNotePin(); });
    $('#note-editor-save')?.addEventListener('click', saveNoteFromEditor);
    $('#note-editor-delete')?.addEventListener('click', deleteNoteFromEditor);
    const closeEditor = () => { $('#note-editor-overlay').classList.remove('open'); noteEditing = null; };
    $('#note-editor-cancel')?.addEventListener('click', closeEditor);
    $('#note-editor-close')?.addEventListener('click', closeEditor);
  }

  // ── Login con correo y contraseña ──
  function setLoginError(msg) {
    const el = $('#login-error');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function showLoginScreen() {
    const appWrapper = $('#app-wrapper');
    if (appWrapper) appWrapper.style.display = 'none';
    const loginScreen = $('#login-screen');
    if (!loginScreen) return;
    document.body.classList.add('is-logged-out');
    loginScreen.hidden = false;
    setLoginError('');

    const urlInput = $('#login-backend-url');
    if (urlInput && !urlInput.value) urlInput.value = loadSettings().backendUrl || '';
    if (!hasBackend()) {
      const details = $('.login-server');
      if (details) details.open = true;
      setLoginError('Escribe la dirección de tu servidor en "Servidor" (la de Tailscale, por ejemplo https://mi-pc.tu-red.ts.net).');
    }

    const form = $('#login-form');
    if (form && !form.dataset.bound) {
      form.dataset.bound = '1';
      form.addEventListener('submit', onLoginSubmit);
    }
    const lastEmail = loadSettings().lastLoginEmail;
    const emailInput = $('#login-email');
    if (emailInput && !emailInput.value && lastEmail) emailInput.value = lastEmail;
    (emailInput && emailInput.value ? $('#login-password') : emailInput)?.focus();
  }

  async function onLoginSubmit(e) {
    e.preventDefault();
    setLoginError('');
    const email = ($('#login-email')?.value || '').trim();
    const password = $('#login-password')?.value || '';
    if (!email || !password) {
      setLoginError('Escribe tu correo y tu contraseña.');
      return;
    }

    // La dirección del servidor es opcional y se guarda antes de intentar entrar.
    settings = loadSettings();
    const urlInput = $('#login-backend-url');
    if (urlInput) settings.backendUrl = urlInput.value.trim();
    settings.lastLoginEmail = email;
    saveSettings(settings);

    if (!hasBackend()) {
      setLoginError('Falta la dirección del servidor: ábrela en "Servidor" y escríbela (https://...ts.net).');
      const details = $('.login-server');
      if (details) details.open = true;
      return;
    }

    const submit = $('#login-submit');
    if (submit) submit.disabled = true;
    try {
      let res;
      try {
        res = await fetch(getBackendBaseUrl() + '/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password })
        });
      } catch (err) {
        throw new Error(`No se pudo conectar con el servidor ${getBackendBaseUrl()}. Revisa la conexión o la dirección del servidor.`);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `Error ${res.status}`);
      saveSession({ token: data.token, expires_at: data.expires_at, profile: data.profile || {} });
      const pw = $('#login-password');
      if (pw) pw.value = '';
      startApp();
    } catch (err) {
      setLoginError(err.message);
    } finally {
      if (submit) submit.disabled = false;
    }
  }

  function handleUnauthorized() {
    // La sesión caducó o fue revocada: se pide login de nuevo sin tocar los datos locales ni la cola de sincronización.
    clearSession();
    if (appStarted) {
      showToast('Tu sesión ha caducado. Vuelve a iniciar sesión.', 'lock', 'var(--accent-amber)');
      setTimeout(() => window.location.reload(), 1200);
    }
  }

  function logout() {
    clearSession();
    window.location.reload();
  }

  async function changePassword() {
    const current = $('#password-current')?.value || '';
    const next = $('#password-new')?.value || '';
    const confirm = $('#password-confirm')?.value || '';
    const status = $('#password-status');
    const setStatus = (msg) => { if (status) { status.textContent = msg; status.hidden = !msg; } };
    setStatus('');
    if (!current || !next) return setStatus('Completa la contraseña actual y la nueva.');
    if (next.length < 8) return setStatus('La nueva contraseña debe tener al menos 8 caracteres.');
    if (next !== confirm) return setStatus('La confirmación no coincide con la nueva contraseña.');
    try {
      const data = await backendRequest('POST', '/auth/change-password', { current_password: current, new_password: next });
      const session = loadSession() || {};
      saveSession({ ...session, token: data.token, expires_at: data.expires_at });
      ['#password-current', '#password-new', '#password-confirm'].forEach(id => { const el = $(id); if (el) el.value = ''; });
      showToast('Contraseña cambiada. Se cerraron las sesiones en otros dispositivos.', 'check_circle', 'var(--accent-amber)');
    } catch (err) {
      setStatus(err.message);
    }
  }

  // ── Perfil ──
  async function backendRequest(method, path, body) {
    const res = await fetch(getBackendBaseUrl() + path, {
      method,
      headers: backendHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (res.status === 401) handleUnauthorized();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Error ${res.status}`);
    return data;
  }

  function renderProfileUI() {
    const p = getProfile();
    const first = (p.first_name || '').trim();
    const fullName = [first, (p.last_name || '').trim()].filter(Boolean).join(' ');

    const greetEl = $('#greeting-text');
    if (greetEl) greetEl.textContent = first ? `¡Hola, ${first}!` : '¡Hola!';
    const nameEl = $('#topbar-username');
    if (nameEl) nameEl.textContent = fullName || p.email || '';
    const roleEl = $('#topbar-role');
    if (roleEl) {
      roleEl.textContent = p.role || '';
      roleEl.hidden = !p.role;
    }

    $$('.js-profile-avatar').forEach(avatar => {
      avatar.textContent = '';
      if (p.photo) {
        const img = document.createElement('img');
        img.src = p.photo;
        img.alt = fullName ? `Foto de ${fullName}` : 'Foto de perfil';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', () => { avatar.textContent = profileInitials(p); });
        avatar.appendChild(img);
      } else {
        avatar.textContent = profileInitials(p);
      }
    });
  }

  async function refreshProfileFromServer() {
    try {
      const profile = await backendRequest('GET', '/profile');
      setProfile(profile);
      renderProfileUI();
      fillProfileForm();
    } catch (e) {
      // Offline o servidor caído: se usa el perfil guardado en el dispositivo.
    }
  }

  function fillProfileForm() {
    const p = getProfile();
    const set = (id, v) => { const el = $(id); if (el) el.value = v || ''; };
    set('#profile-first-name', p.first_name);
    set('#profile-last-name', p.last_name);
    set('#profile-role', p.role);
    const email = $('#profile-email');
    if (email) email.textContent = p.email || '—';
  }

  // Recorta al centro y comprime la foto a 256x256 JPEG para que pese poco al sincronizar.
  function compressProfilePhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith('image/')) return reject(new Error('Selecciona un archivo de imagen.'));
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('La imagen no es válida.'));
        img.onload = () => {
          const size = 256;
          const side = Math.min(img.width, img.height);
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function saveProfileChanges(changes, okMessage) {
    try {
      const profile = await backendRequest('PUT', '/profile', changes);
      setProfile(profile);
      renderProfileUI();
      fillProfileForm();
      showToast(okMessage, 'check_circle', 'var(--accent-amber)');
    } catch (err) {
      showToast(`No se pudo guardar el perfil: ${err.message}`, 'error', 'var(--accent-amber)');
    }
  }

  function initProfileSettings() {
    fillProfileForm();
    $('#btn-save-profile')?.addEventListener('click', () => {
      saveProfileChanges({
        first_name: $('#profile-first-name')?.value.trim() || '',
        last_name: $('#profile-last-name')?.value.trim() || '',
        role: $('#profile-role')?.value.trim() || ''
      }, 'Perfil guardado');
    });
    $('#profile-photo-input')?.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const photo = await compressProfilePhoto(file);
        await saveProfileChanges({ photo }, 'Foto actualizada');
      } catch (err) {
        showToast(err.message, 'error', 'var(--accent-amber)');
      }
    });
    $('#btn-remove-photo')?.addEventListener('click', () => saveProfileChanges({ photo: '' }, 'Foto eliminada'));
    $('#btn-logout')?.addEventListener('click', logout);
    $('#btn-change-password')?.addEventListener('click', changePassword);
  }

  // ── Initialize ──
  function init() {
    initTheme();
    if (hasValidSession()) {
      startApp();
    } else {
      showLoginScreen();
    }
  }

  let appStarted = false;
  function startApp() {
    if (appStarted) return;
    appStarted = true;
    document.body.classList.remove('is-logged-out');
    const loginScreen = $('#login-screen');
    if (loginScreen) loginScreen.hidden = true;
    const appWrapper = $('#app-wrapper');
    if (appWrapper) appWrapper.style.display = '';

    // Theme toggle button
    $('#btn-theme-toggle')?.addEventListener('click', toggleTheme);

    // Dashboard action buttons
    $('#btn-dashboard-new-subject')?.addEventListener('click', () => openSubjectModal());
    $('#btn-dashboard-manual-session')?.addEventListener('click', () => openManualTimeModal());

    // Navigation
    $$('.nav-item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
    $$('.bnav-item').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));

    // Sidebar toggle (mobile)
    const menuToggle = $('#menu-toggle');
    if (menuToggle) menuToggle.addEventListener('click', () => $('#sidebar').classList.toggle('open'));
    const sidebarClose = $('#sidebar-close');
    if (sidebarClose) sidebarClose.addEventListener('click', () => $('#sidebar').classList.remove('open'));

    // Close sidebar when clicking a nav item on mobile
    $$('.nav-item').forEach(btn => btn.addEventListener('click', () => {
      if (window.innerWidth <= 768) $('#sidebar').classList.remove('open');
    }));

    // Add custom row to DIARIO grid
    const addRowBtn = $('#diario-add-row-btn');
    const newRowInput = $('#diario-new-row-label');
    if (addRowBtn && newRowInput) {
      addRowBtn.addEventListener('click', () => {
        const val = newRowInput.value.trim();
        if (!val) return;
        
        // Check for duplicates
        const exists = diarioRows.some(r => r.label.toLowerCase() === val.toLowerCase());
        if (exists) {
          showToast('Esta actividad ya está registrada', 'info', 'var(--accent-amber)');
          return;
        }

        const categorySelect = $('#diario-new-row-category');
        const selectedColor = categorySelect ? categorySelect.value : '#5B6FA0';

        const newRow = {
          label: val,
          keys: [val.toLowerCase()],
          color: selectedColor
        };

        diarioRows.push(newRow);
        saveTrackedRows(diarioRows);
        renderDiarioGrid();
        newRowInput.value = '';
        showToast(`Agregado: "${val}" al Diario ✓`, 'check_circle', 'var(--accent-teal)');
      });

      newRowInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addRowBtn.click();
        }
      });
    }

    // FAB
    const fab = $('#fab-add');
    if (fab) fab.addEventListener('click', () => openModal());
    $('#btn-add-from-dashboard')?.addEventListener('click', () => openModal());

    // Modal
    $('#modal-close')?.addEventListener('click', closeModal);
    $('#btn-cancel')?.addEventListener('click', closeModal);
    $('#modal-overlay')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeModal(); });
    $('#activity-form')?.addEventListener('submit', handleSubmit);

    // Delete modal
    $('#delete-close')?.addEventListener('click', closeDeleteModal);
    $('#delete-cancel')?.addEventListener('click', closeDeleteModal);
    $('#delete-confirm')?.addEventListener('click', executeDelete);
    $('#delete-overlay')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeDeleteModal(); });

    // Search
    $('#btn-search')?.addEventListener('click', openSearch);
    $('#search-close')?.addEventListener('click', closeSearch);
    $('#search-input')?.addEventListener('input', (e) => handleSearch(e.target.value));

    // Conflicts modal
    $('#btn-conflicts')?.addEventListener('click', openConflictsModal);
    $('#conflicts-close')?.addEventListener('click', closeConflictsModal);
    $('#conflicts-done-btn')?.addEventListener('click', closeConflictsModal);
    $('#conflicts-overlay')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeConflictsModal(); });

    // Study view event listeners (Phase B, D & E)
    $('#subtab-btn-subjects')?.addEventListener('click', () => switchStudySubtab('subjects'));
    $('#subtab-btn-stats')?.addEventListener('click', () => switchStudySubtab('stats'));
    $('#subtab-btn-notes')?.addEventListener('click', () => switchStudySubtab('notes'));
    $('#btn-seed-subjects')?.addEventListener('click', handleSeedSubjects);
    $('#btn-add-subject')?.addEventListener('click', () => openSubjectModal());
    $('#study-filter-archived')?.addEventListener('change', (e) => {
      showArchivedSubjects = e.target.checked;
      renderStudyView();
    });

    // Learning Notes (Fase E)
    $('#btn-add-note')?.addEventListener('click', () => openNoteModal());
    $('#note-modal-close')?.addEventListener('click', closeNoteModal);
    $('#btn-cancel-note')?.addEventListener('click', closeNoteModal);
    $('#btn-save-note')?.addEventListener('click', handleSaveNote);
    $('#modal-note-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeNoteModal();
    });
    $('#notes-search-input')?.addEventListener('input', () => renderLearningNotesView());
    $('#notes-subject-filter')?.addEventListener('change', () => renderLearningNotesView());

    // Subject modal
    $('#modal-subject-close')?.addEventListener('click', closeSubjectModal);
    $('#btn-cancel-subject')?.addEventListener('click', closeSubjectModal);
    $('#btn-save-subject')?.addEventListener('click', handleSaveSubject);
    $('#subject-modal-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeSubjectModal();
    });

    // Topic modal
    $('#modal-topic-close')?.addEventListener('click', closeTopicModal);
    $('#btn-cancel-topic')?.addEventListener('click', closeTopicModal);
    $('#btn-save-topic')?.addEventListener('click', handleSaveTopic);
    $('#topic-modal-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeTopicModal();
    });

    // Subject detail modal
    $('#detail-subject-close')?.addEventListener('click', closeSubjectDetailModal);
    $('#btn-close-subject-detail')?.addEventListener('click', closeSubjectDetailModal);
    $('#subject-detail-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeSubjectDetailModal();
    });
    $('#btn-add-topic-from-detail')?.addEventListener('click', () => {
      if (selectedSubjectIdForDetail) openTopicModal(selectedSubjectIdForDetail);
    });
    $('#btn-edit-subject-from-detail')?.addEventListener('click', () => {
      if (selectedSubjectIdForDetail) openSubjectModal(selectedSubjectIdForDetail);
    });
    $('#btn-delete-subject-from-detail')?.addEventListener('click', () => {
      if (selectedSubjectIdForDetail) handleDeleteOrArchiveSubject(selectedSubjectIdForDetail);
    });

    // Focus Timer & Manual Time event listeners (Phase C2)
    $('#btn-focus-timer')?.addEventListener('click', () => openFocusModal());
    $('#btn-focus-fab')?.addEventListener('click', () => openFocusModal());
    $('#focus-timer-close')?.addEventListener('click', closeFocusModal);
    $('#btn-cancel-focus-setup')?.addEventListener('click', closeFocusModal);
    $('#focus-timer-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeFocusModal();
    });

    $('#focus-method-select')?.addEventListener('change', (e) => {
      const customGroup = $('#focus-custom-mins-group');
      if (customGroup) customGroup.style.display = e.target.value === 'custom' ? 'block' : 'none';
    });

    $('#focus-subject-select')?.addEventListener('change', (e) => {
      renderFocusTopicsChecklist(e.target.value);
    });

    $('#btn-start-focus-session')?.addEventListener('click', startFocusSessionFromSetup);

    $('#btn-pause-resume-focus')?.addEventListener('click', () => {
      if (!activeFocusTimer || typeof TimerCore === 'undefined') return;
      if (activeFocusTimer.status === 'running') {
        activeFocusTimer = TimerCore.pause(activeFocusTimer);
      } else {
        activeFocusTimer = TimerCore.resume(activeFocusTimer);
      }
      saveActiveFocusSession(activeFocusTimer);
      renderFocusTimerUI();
    });

    $('#btn-take-break-focus')?.addEventListener('click', () => {
      if (!activeFocusTimer || typeof TimerCore === 'undefined') return;
      if (activeFocusTimer.phase === 'focus') {
        activeFocusTimer = TimerCore.startBreak(activeFocusTimer);
      } else {
        activeFocusTimer = TimerCore.endBreak(activeFocusTimer);
      }
      saveActiveFocusSession(activeFocusTimer);
      renderFocusTimerUI();
    });

    $('#btn-finish-focus')?.addEventListener('click', async () => {
      if (!activeFocusTimer || typeof TimerCore === 'undefined') return;
      const finRes = TimerCore.finish(activeFocusTimer);
      if (finRes && finRes.action === 'ask_discard') {
        if (await confirmAction({ title: 'Sesión muy corta', message: 'La sesión duró menos de 1 minuto. ¿Descartarla sin guardar?', confirmLabel: 'Descartar' })) {
          clearActiveFocusSession();
          closeFocusModal();
          showToast('Sesión corta descartada');
          return;
        }
      }
      activeFocusTimer.status = 'completed';
      saveActiveFocusSession(activeFocusTimer);
      renderFocusTimerUI();
    });

    $('#btn-abandon-focus')?.addEventListener('click', async () => {
      if (await confirmAction({ title: 'Descartar sesión', message: 'Se perderá el tiempo registrado en esta sesión de enfoque.', confirmLabel: 'Descartar' })) {
        clearActiveFocusSession();
        closeFocusModal();
        showToast('Sesión descartada');
      }
    });

    const addDistraction = () => {
      const input = $('#focus-distraction-input');
      const val = input ? input.value.trim() : '';
      if (!val || !activeFocusTimer || typeof TimerCore === 'undefined') return;
      activeFocusTimer = TimerCore.logDistraction(activeFocusTimer, val);
      saveActiveFocusSession(activeFocusTimer);
      input.value = '';
      renderFocusTimerUI();
    };

    $('#btn-add-distraction')?.addEventListener('click', addDistraction);
    $('#focus-distraction-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addDistraction();
      }
    });

    $('#btn-save-session-with-notes')?.addEventListener('click', () => handleSaveSessionWithNotes(true));
    $('#btn-skip-notes-save')?.addEventListener('click', () => handleSaveSessionWithNotes(false));

    $('#btn-force-take-timer')?.addEventListener('click', () => {
      if (activeFocusTimer) {
        activeFocusTimer.tabId = TAB_ID;
        saveActiveFocusSession(activeFocusTimer);
        renderFocusTimerUI();
      }
    });

    // Gap dialog
    $('#btn-gap-keep')?.addEventListener('click', () => {
      if (activeFocusTimer && typeof TimerCore !== 'undefined') {
        activeFocusTimer = TimerCore.resolveGap(activeFocusTimer, true);
        saveActiveFocusSession(activeFocusTimer);
        $('#focus-gap-overlay')?.classList.remove('open');
        renderFocusTimerUI();
      }
    });

    $('#btn-gap-cutoff')?.addEventListener('click', () => {
      if (activeFocusTimer && typeof TimerCore !== 'undefined') {
        activeFocusTimer = TimerCore.resolveGap(activeFocusTimer, false);
        saveActiveFocusSession(activeFocusTimer);
        $('#focus-gap-overlay')?.classList.remove('open');
        renderFocusTimerUI();
      }
    });

    // Detail modal study actions
    $('#btn-start-focus-from-detail')?.addEventListener('click', () => {
      const subId = selectedSubjectIdForDetail;
      closeSubjectDetailModal();
      openFocusModal({ subject_id: subId });
    });

    $('#btn-add-manual-time-from-detail')?.addEventListener('click', () => {
      openManualTimeModal(selectedSubjectIdForDetail);
    });

    // Manual time modal
    $('#manual-time-close')?.addEventListener('click', closeManualTimeModal);
    $('#btn-cancel-manual-time')?.addEventListener('click', closeManualTimeModal);
    $('#btn-save-manual-time')?.addEventListener('click', handleSaveManualTime);
    $('#manual-time-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeManualTimeModal();
    });
    $('#manual-subject-select')?.addEventListener('change', (e) => {
      renderManualTopicsChecklist(e.target.value);
    });

    // Session edit modal
    $('#session-edit-close')?.addEventListener('click', closeSessionEditModal);
    $('#btn-cancel-edit-session')?.addEventListener('click', closeSessionEditModal);
    $('#btn-save-edit-session')?.addEventListener('click', handleSaveEditFocusSession);
    $('#session-edit-overlay')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeSessionEditModal();
    });

    // Storage event for multi-tab synchronization & locking
    window.addEventListener('storage', (e) => {
      if (e.key === ACTIVE_FOCUS_SESSION_KEY) {
        checkMultiTabLock();
        updateFocusUIBadges();
      }
    });

    startFocusTimerTickLoop();

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeSearch();
        closeModal();
        closeDeleteModal();
        closeConflictsModal();
        closeSubjectModal();
        closeTopicModal();
        closeSubjectDetailModal();
        closeFocusModal();
        closeManualTimeModal();
        $('#focus-gap-overlay')?.classList.remove('open');
        $('#routine-overlay')?.classList.remove('open');
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); openSearch(); }
    });

    // Calendar nav
    $('#cal-prev')?.addEventListener('click', () => {
      calMonth--;
      if (calMonth < 0) { calMonth = 11; calYear--; }
      renderCalendar();
    });
    $('#cal-next')?.addEventListener('click', () => {
      calMonth++;
      if (calMonth > 11) { calMonth = 0; calYear++; }
      renderCalendar();
    });

    // Daily timeline nav buttons
    $('#btn-day-prev')?.addEventListener('click', () => {
      const d = new Date(activitiesSelectedDate + 'T12:00:00');
      d.setDate(d.getDate() - 1);
      activitiesSelectedDate = toDateStr(d);
      renderActivityList();
    });
    $('#btn-day-next')?.addEventListener('click', () => {
      const d = new Date(activitiesSelectedDate + 'T12:00:00');
      d.setDate(d.getDate() + 1);
      activitiesSelectedDate = toDateStr(d);
      renderActivityList();
    });
    $('#btn-day-today')?.addEventListener('click', () => {
      activitiesSelectedDate = todayStr();
      renderActivityList();
    });

    // Filters
    $$('.filter-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        currentFilter = btn.dataset.filter;
        $$('.filter-btn').forEach(b => b.classList.toggle('active', b.dataset.filter === currentFilter));
        renderActivityList();
      });
    });

    // Settings
    initSettings();
    initAmbientControls();
    initMeditation();
    initWorkoutModule();
    initNotesModule();
    initNotesGraph();
    initPendingModule();
    updateFocusUIBadges();

    renderProfileUI();
    refreshProfileFromServer();

    // Diario nav buttons
    initDiarioControls();

    // Notification panel
    $('#notif-clear-all')?.addEventListener('click', () => {
      const list = $('#notif-list');
      if (list) list.innerHTML = '<p class="notif-empty">Sin notificaciones</p>';
      const dot = $('#notif-dot');
      if (dot) dot.style.display = 'none';
    });

    $('#btn-notifications')?.addEventListener('click', () => {
      const panel = $('#notif-panel');
      if (panel) panel.classList.toggle('open');
    });

    // --- Routine Modal Event Listeners ---
    $('#btn-open-routine-modal')?.addEventListener('click', () => {
      const startInput = $('#routine-start-date');
      const endInput = $('#routine-end-date');
      if (startInput) startInput.value = todayStr();
      if (endInput) {
        const nextMonth = new Date();
        nextMonth.setDate(nextMonth.getDate() + 30);
        endInput.value = toDateStr(nextMonth);
      }
      $('#routine-overlay').classList.add('open');
    });

    $('#routine-close')?.addEventListener('click', () => $('#routine-overlay').classList.remove('open'));
    $('#routine-cancel')?.addEventListener('click', () => $('#routine-overlay').classList.remove('open'));
    $('#routine-overlay')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) $('#routine-overlay').classList.remove('open'); });

    $('#btn-download-template')?.addEventListener('click', downloadRoutineTemplate);

    const dropArea = $('#routine-drop-area');
    const fileInput = $('#routine-file-input');

    if (dropArea && fileInput) {
      dropArea.addEventListener('click', () => fileInput.click());
      
      fileInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (file) handleRoutineFile(file);
      });

      ['dragenter', 'dragover'].forEach(eventName => {
        dropArea.addEventListener(eventName, (e) => {
          e.preventDefault();
          dropArea.classList.add('dragover');
        }, false);
      });

      ['dragleave', 'drop'].forEach(eventName => {
        dropArea.addEventListener(eventName, (e) => {
          e.preventDefault();
          dropArea.classList.remove('dragover');
        }, false);
      });

      dropArea.addEventListener('drop', (e) => {
        const dt = e.dataTransfer;
        const file = dt.files[0];
        if (file) handleRoutineFile(file);
      }, false);
    }

    // --- Chat Widget Event Listeners ---
    const chatWidget = $('#chat-widget');
    const chatToggle = $('#chat-toggle');
    const chatCloseBtn = $('#chat-close-btn');
    const chatSendBtn = $('#chat-send-btn');
    const chatInput = $('#chat-input');

    if (chatWidget && chatToggle) {
      chatToggle.addEventListener('click', () => {
        chatWidget.classList.toggle('open');
        const badge = $('#chat-badge');
        if (badge) badge.style.display = 'none';
        if (chatWidget.classList.contains('open')) {
          setTimeout(() => chatInput?.focus(), 200);
        }
      });

      chatCloseBtn?.addEventListener('click', () => {
        chatWidget.classList.remove('open');
      });

      const handleSend = () => {
        const text = chatInput.value.trim();
        if (!text) return;
        addUserMessage(text);
        chatInput.value = '';
        chatInput.style.height = 'auto';
        
        const now = new Date();
        const rangeStart = new Date(now.getTime() - 3 * 86400000);
        const rangeEnd = new Date(now.getTime() + 3 * 86400000);
        const relevantActs = activities.filter(a => {
          const d = new Date(a.date + 'T12:00:00');
          return d >= rangeStart && d <= rangeEnd;
        });

        if (hasBackend()) {
          addTypingIndicator();
          callBackendAgent(text);
        } else if (settings.groqKey) {
          addTypingIndicator();
          callGroq(text, settings.groqKey, relevantActs);
        } else if (settings.n8nUrl) {
          addTypingIndicator();
          callN8n(text, relevantActs);
        } else {
          addAgentMessage("Para usar el asistente:<br>• En local: El backend ya está activo en <code>127.0.0.1:8000</code>.<br>• En Vercel: Configura tu API Key o URL del backend en la pestaña <strong>Ajustes</strong>.");
        }
      };

      chatSendBtn?.addEventListener('click', handleSend);

      chatInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          handleSend();
        }
      });

      chatInput?.addEventListener('input', () => {
        chatInput.style.height = 'auto';
        chatInput.style.height = (chatInput.scrollHeight) + 'px';
      });
    }

    // Inicializar Horario Semanal estilo Excel
    initScheduleSheet();

    // Initial render
    switchView('dashboard');

    // La rutina base ya no se carga sola: se carga desde Ajustes → "Cargar rutina base" y se sincroniza.

    // Schedule web alarms for today
    scheduleWebAlarms();

    // Actualiza badge de conflictos pendientes
    updateConflictsBadge();

    // Sincronización inicial no bloqueante con el backend
    if (hasBackend()) {
      syncWithBackend();
    }

    // PC y teléfono se mantienen al día: se sincroniza al volver a la app, al recuperar la red
    // y cada minuto mientras está abierta (la cola offline se sube en cuanto hay conexión).
    const syncIfPossible = () => { if (hasBackend() && loadSession() && navigator.onLine !== false) syncWithBackend(); };
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        syncIfPossible();
        if (settings.notifications) scheduleWebAlarms();
      }
    });
    window.addEventListener('online', syncIfPossible);
    setInterval(syncIfPossible, 60000);

    // Auto-refresh the active view every 30 seconds to update missed status
    setInterval(refreshActiveView, 30000);
  }

  // ── HORARIO SEMANAL TIPO EXCEL (HOJA DE CÁLCULO INTERACTIVA) ──
  const SCHEDULE_SHEET_KEY = 'diary_weekly_schedule_sheet_v1';
  const SCHEDULE_COLS = ['hora', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];
  const SCHEDULE_COL_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
  const SCHEDULE_DAY_KEYS = ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'];

  function getDefaultScheduleSheet() {
    return {
      rows: [
        { hora: '23:00 - 6:30',  lun: 'Dormir',             mar: 'Dormir',             mie: 'Dormir',             jue: 'Dormir',             vie: 'Dormir',             sab: 'Dormir',             dom: 'Dormir',             colors: {} },
        { hora: '6:30 - 7:30',   lun: 'Calistenia',         mar: 'Correr',             mie: 'Calistenia',         jue: 'Correr',             vie: 'Calistenia',         sab: 'Correr',             dom: 'Dormir',             colors: {} },
        { hora: '7:30 - 8:00',   lun: 'Desayunar',          mar: 'Desayunar',          mie: 'Desayunar',          jue: 'Desayunar',          vie: 'Desayunar',          sab: 'Desayunar',          dom: 'Desayunar',          colors: { hora: 'meal' } },
        { hora: '8:00 - 10:00',  lun: 'Ingles',             mar: 'Ingles',             mie: 'Ingles',             jue: 'Ingles',             vie: 'Ingles',             sab: 'Ingles',             dom: 'Libro/Meditar',      colors: {} },
        { hora: '10:00 - 10:45', lun: 'Buscar Trabajo',     mar: 'Buscar Trabajo',     mie: 'Buscar Trabajo',     jue: 'Buscar Trabajo',     vie: 'Buscar Trabajo',     sab: 'Buscar Trabajo',     dom: 'Libro',              colors: {} },
        { hora: '10:45 - 11:10', lun: 'Fuyu',               mar: 'Fuyu',               mie: 'Fuyu',               jue: 'Fuyu',               vie: 'Fuyu',               sab: 'Fuyu',               dom: 'Estudiar/Proyectos', colors: {} },
        { hora: '11:10 - 11:45', lun: 'Fuyu',               mar: 'Fuyu',               mie: 'Fuyu',               jue: 'Fuyu',               vie: 'Benja Recorrido',    sab: 'Fuyu',               dom: 'Estudiar/Proyectos', colors: { sab: 'white' } },
        { hora: '12:00 - 13:00', lun: 'Fuyu',               mar: 'Fuyu',               mie: 'Fuyu',               jue: 'Fuyu',               vie: 'Entretenimiento',    sab: 'Entretenimiento',    dom: 'Estudiar/Proyectos', colors: {} },
        { hora: '13:00 - 14:00', lun: 'Almuerzo',           mar: 'Almuerzo',           mie: 'Almuerzo',           jue: 'Almuerzo',           vie: 'Almuerzo',           sab: 'Almuerzo',           dom: 'Almuerzo',           colors: { hora: 'meal' } },
        { hora: '14:20 - 15:15', lun: 'Benja Recorrido',    mar: 'Benja Recorrido',    mie: 'Benja Recorrido',    jue: 'Benja Recorrido',    vie: 'Benja Recorrido',    sab: 'Entretenimiento',    dom: 'Entretenimiento',    colors: {} },
        { hora: '15:10 - 15:40', lun: '',                   mar: '',                   mie: '',                   jue: '',                   vie: '',                   sab: 'Estudiar/Proyectos', dom: 'Entretenimiento',    colors: {} },
        { hora: '15:40 - 16:20', lun: 'Benja Recorrido',    mar: 'Benja Recorrido',    mie: 'Benja Recorrido',    jue: 'Benja Recorrido',    vie: 'Benja Recorrido',    sab: 'Estudiar/Proyectos', dom: 'Entretenimiento',    colors: {} },
        { hora: '16:50 - 17:20', lun: '',                   mar: '',                   mie: '',                   jue: '',                   vie: '',                   sab: 'Estudiar/Proyectos', dom: 'Entretenimiento',    colors: {} },
        { hora: '17:20 - 19:00', lun: 'Estudiar/Proyectos', mar: 'Estudiar/Proyectos', mie: 'Estudiar/Proyectos', jue: 'Estudiar/Proyectos', vie: 'Estudiar/Proyectos', sab: 'Estudiar/Proyectos', dom: 'Entretenimiento',    colors: {} },
        { hora: '19:00 - 21:00', lun: 'AI-300',             mar: 'MLOPS',              mie: 'AI-300',             jue: 'MLOPS',              vie: 'AI-300',             sab: 'Entretenimiento',    dom: 'Entretenimiento',    colors: {} },
        { hora: '21:00 - 22:00', lun: 'Entretenimiento',    mar: 'Entretenimiento',    mie: 'Entretenimiento',    jue: 'Entretenimiento',    vie: 'Entretenimiento',    sab: 'Entretenimiento',    dom: 'Entretenimiento',    colors: {} },
        { hora: '22:00 - 23:00', lun: 'Libro/Meditar',      mar: 'Libro/Meditar',      mie: 'Libro/Meditar',      jue: 'Libro/Meditar',      vie: 'Libro/Meditar',      sab: 'Entretenimiento',    dom: 'Planificación',      colors: {} }
      ]
    };
  }

  function loadScheduleSheet() {
    const saved = safeStorageGet(SCHEDULE_SHEET_KEY, null);
    if (saved && Array.isArray(saved.rows) && saved.rows.length > 0) {
      return saved;
    }
    const def = getDefaultScheduleSheet();
    safeStorageSet(SCHEDULE_SHEET_KEY, def);
    return def;
  }

  function saveScheduleSheet(sheetData) {
    safeStorageSet(SCHEDULE_SHEET_KEY, sheetData);
  }

  function inferScheduleCellColor(text, colKey, rowObj) {
    if (rowObj && rowObj.colors && rowObj.colors[colKey] && rowObj.colors[colKey] !== 'auto') {
      return rowObj.colors[colKey];
    }
    if (colKey === 'hora') {
      const rowValues = SCHEDULE_DAY_KEYS.map(k => String(rowObj[k] || '').trim().toLowerCase()).filter(Boolean);
      if (rowValues.length > 0 && rowValues.every(v => v.includes('desayunar') || v.includes('almuerzo') || v.includes('cena'))) {
        return 'meal';
      }
      return 'white';
    }
    const val = String(text || '').trim().toLowerCase();
    if (!val) return 'white';
    if (val.includes('desayunar') || val.includes('almuerzo') || val.includes('cena')) return 'meal';
    if (val.includes('planificación') || val.includes('planificacion')) return 'plan';
    if (val.includes('dormir') || val.includes('calistenia') || val.includes('correr') || val.includes('libro') || val.includes('meditar')) return 'sleep';
    if (val.includes('ingles') || val.includes('inglés') || val.includes('estudiar') || val.includes('estudio') || val.includes('proyectos') || val.includes('ai-300') || val.includes('mlops') || val.includes('ia')) return 'study';
    if (val.includes('fuyu')) return 'work';
    if (val.includes('entretenimiento')) return 'leisure';
    return 'white';
  }

  function inferActivityMetadataFromTitle(title) {
    const t = String(title || '').trim().toLowerCase();
    if (t.includes('dormir')) return { priority: 'high', tags: ['salud'] };
    if (t.includes('calistenia') || t.includes('correr') || t.includes('ejercicio')) return { priority: 'high', tags: ['salud', 'ejercicio'] };
    if (t.includes('desayunar') || t.includes('almuerzo') || t.includes('cena')) return { priority: 'medium', tags: ['personal'] };
    if (t.includes('ingles') || t.includes('inglés')) return { priority: 'high', tags: ['estudio', 'idiomas'] };
    if (t.includes('estudiar') || t.includes('proyectos')) return { priority: 'high', tags: ['estudio', 'proyectos'] };
    if (t.includes('ai-300') || t.includes('mlops')) return { priority: 'high', tags: ['estudio', 'ia'] };
    if (t.includes('fuyu') || t.includes('buscar trabajo')) return { priority: 'high', tags: ['trabajo', 'proyectos'] };
    if (t.includes('benja')) return { priority: 'medium', tags: ['personal', 'familia'] };
    if (t.includes('libro') || t.includes('meditar')) return { priority: 'medium', tags: ['personal', 'lectura'] };
    if (t.includes('planificación') || t.includes('planificacion')) return { priority: 'high', tags: ['personal'] };
    if (t.includes('entretenimiento')) return { priority: 'low', tags: ['personal'] };
    return { priority: 'medium', tags: ['general'] };
  }

  let scheduleSheetState = {
    rowIdx: 0,
    colIdx: 1,
    editing: false
  };

  function setScheduleWeekDatesToCurrent() {
    const now = new Date();
    const dayOfWeek = now.getDay();
    const diffToMonday = (dayOfWeek === 0) ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);

    const startInput = $('#schedule-apply-start');
    const endInput = $('#schedule-apply-end');
    if (startInput) startInput.value = toDateStr(monday);
    if (endInput) endInput.value = toDateStr(sunday);
  }

  function updateScheduleToolbarFormula() {
    const sheet = loadScheduleSheet();
    const r = Math.max(0, Math.min(scheduleSheetState.rowIdx, sheet.rows.length - 1));
    const c = Math.max(0, Math.min(scheduleSheetState.colIdx, SCHEDULE_COLS.length - 1));
    scheduleSheetState.rowIdx = r;
    scheduleSheetState.colIdx = c;

    const colKey = SCHEDULE_COLS[c];
    const rowObj = sheet.rows[r] || {};
    const refEl = $('#excel-cell-ref');
    const formulaEl = $('#excel-formula-input');
    if (refEl) refEl.textContent = `${SCHEDULE_COL_LETTERS[c]}${r + 1}`;
    if (formulaEl && document.activeElement !== formulaEl) {
      formulaEl.value = rowObj[colKey] || '';
    }

    const activeColor = (rowObj.colors && rowObj.colors[colKey]) ? rowObj.colors[colKey] : 'auto';
    $$('#excel-color-picker .excel-color-swatch').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.color === activeColor);
    });
  }

  function renderScheduleSheetView() {
    const tbody = $('#schedule-sheet-tbody');
    if (!tbody) return;

    const startInput = $('#schedule-apply-start');
    if (startInput && !startInput.value) {
      setScheduleWeekDatesToCurrent();
    }

    const sheet = loadScheduleSheet();
    if (!sheet.rows || sheet.rows.length === 0) {
      sheet.rows = [{ hora: '08:00 - 09:00', lun: '', mar: '', mie: '', jue: '', vie: '', sab: '', dom: '', colors: {} }];
      saveScheduleSheet(sheet);
    }

    scheduleSheetState.rowIdx = Math.max(0, Math.min(scheduleSheetState.rowIdx, sheet.rows.length - 1));
    scheduleSheetState.colIdx = Math.max(0, Math.min(scheduleSheetState.colIdx, SCHEDULE_COLS.length - 1));

    let html = '';
    sheet.rows.forEach((rowObj, rIdx) => {
      const isSelectedRow = rIdx === scheduleSheetState.rowIdx;
      html += `<tr data-row-idx="${rIdx}" class="${isSelectedRow ? 'is-selected-row' : ''}">`;
      html += `<td class="sheet-row-num" data-row-num="${rIdx}" title="Seleccionar fila ${rIdx + 1}">${rIdx + 1}</td>`;

      SCHEDULE_COLS.forEach((colKey, cIdx) => {
        const isActive = (rIdx === scheduleSheetState.rowIdx && cIdx === scheduleSheetState.colIdx);
        const val = rowObj[colKey] || '';
        const colorClass = inferScheduleCellColor(val, colKey, rowObj);
        const cellRef = `${SCHEDULE_COL_LETTERS[cIdx]}${rIdx + 1}`;

        html += `
          <td class="sheet-cell sheet-cell--${colorClass} ${isActive ? 'is-active-cell' : ''}"
              role="gridcell"
              tabindex="${isActive ? '0' : '-1'}"
              data-row="${rIdx}"
              data-col="${cIdx}"
              data-col-key="${colKey}"
              aria-label="${cellRef}: ${escHTML(val || 'vacío')}">
            <div class="sheet-cell-text">${escHTML(val)}</div>
          </td>
        `;
      });
      html += `</tr>`;
    });

    tbody.innerHTML = html;
    updateScheduleToolbarFormula();
  }

  function startInlineScheduleCellEdit(rIdx, cIdx, initialChar = null) {
    const tbody = $('#schedule-sheet-tbody');
    if (!tbody) return;
    const td = tbody.querySelector(`td.sheet-cell[data-row="${rIdx}"][data-col="${cIdx}"]`);
    if (!td) return;

    const sheet = loadScheduleSheet();
    const colKey = SCHEDULE_COLS[cIdx];
    const currentVal = (sheet.rows[rIdx] && sheet.rows[rIdx][colKey]) ? String(sheet.rows[rIdx][colKey]) : '';
    const startValue = initialChar !== null ? initialChar : currentVal;

    scheduleSheetState.editing = true;
    td.innerHTML = `<input type="text" class="sheet-cell-editor" value="${escHTML(startValue)}" />`;
    const input = td.querySelector('input.sheet-cell-editor');
    if (!input) return;

    input.focus();
    if (initialChar !== null) {
      input.setSelectionRange(input.value.length, input.value.length);
    } else {
      input.select();
    }

    let committed = false;
    const commit = (save, moveDeltaRow = 0, moveDeltaCol = 0) => {
      if (committed) return;
      committed = true;
      scheduleSheetState.editing = false;
      if (save) {
        const fresh = loadScheduleSheet();
        if (fresh.rows[rIdx]) {
          fresh.rows[rIdx][colKey] = input.value.trim();
          saveScheduleSheet(fresh);
        }
      }
      const nextR = Math.max(0, Math.min(rIdx + moveDeltaRow, sheet.rows.length - 1));
      const nextC = Math.max(0, Math.min(cIdx + moveDeltaCol, SCHEDULE_COLS.length - 1));
      scheduleSheetState.rowIdx = nextR;
      scheduleSheetState.colIdx = nextC;
      renderScheduleSheetView();
      const nextTd = tbody.querySelector(`td.sheet-cell[data-row="${nextR}"][data-col="${nextC}"]`);
      nextTd?.focus();
    };

    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commit(true, e.shiftKey ? -1 : 1, 0);
      } else if (e.key === 'Tab') {
        e.preventDefault();
        commit(true, 0, e.shiftKey ? -1 : 1);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        commit(false, 0, 0);
      }
    });

    input.addEventListener('input', () => {
      const formulaEl = $('#excel-formula-input');
      if (formulaEl) formulaEl.value = input.value;
    });

    input.addEventListener('blur', () => {
      commit(true, 0, 0);
    });
  }

  let applyingSchedule = false;
  async function applyScheduleSheetToAgenda() {
    if (applyingSchedule) return; // doble clic mientras se confirma
    applyingSchedule = true;
    try {
      await runApplyScheduleSheet();
    } finally {
      applyingSchedule = false;
    }
  }

  async function runApplyScheduleSheet() {
    const startVal = $('#schedule-apply-start')?.value;
    const endVal = $('#schedule-apply-end')?.value;
    if (!startVal || !endVal) {
      showToast('Selecciona el rango de fechas (Desde / Hasta)', 'warning', 'var(--accent-amber)');
      return;
    }

    const start = new Date(startVal + 'T00:00:00');
    const end = new Date(endVal + 'T23:59:59');
    if (end < start) {
      showToast('La fecha final debe ser igual o posterior a la inicial', 'warning', 'var(--accent-amber)');
      return;
    }

    const replaceExisting = $('#schedule-replace-existing')?.checked !== false;
    if (replaceExisting) {
      const ok = await confirmAction({
        title: 'Aplicar Horario Semanal a la Agenda',
        message: `Se programarán las actividades de la tabla entre ${startVal} y ${endVal}, reemplazando las actividades existentes en esas fechas (las que ya coinciden con la tabla se conservan).`,
        confirmLabel: 'Aplicar a mi Agenda'
      });
      if (!ok) return;
    }

    const sheet = loadScheduleSheet();
    const datesToPopulate = [];
    const curr = new Date(start);
    while (curr <= end) {
      datesToPopulate.push(toDateStr(curr));
      curr.setDate(curr.getDate() + 1);
    }

    const dateSet = new Set(datesToPopulate);
    const nowIso = new Date().toISOString();

    const dayKeyByJsDay = {
      0: 'dom',
      1: 'lun',
      2: 'mar',
      3: 'mie',
      4: 'jue',
      5: 'vie',
      6: 'sab'
    };

    const currentSettings = loadSettings();
    const planned = [];

    datesToPopulate.forEach(dateStr => {
      const dObj = new Date(dateStr + 'T12:00:00');
      const dayKey = dayKeyByJsDay[dObj.getDay()];
      if (!dayKey) return;

      sheet.rows.forEach(rowObj => {
        const rawTitle = String(rowObj[dayKey] || '').trim();
        if (!rawTitle) return;

        const { start: rawStart, end: rawEnd } = parseTimeRange(String(rowObj.hora || ''));
        // Si es 23:00 - 06:30 (Dormir), normalizamos o mantenemos el inicio/fin válido para la agenda
        const startTime = rawStart || '';
        const endTime = rawEnd || '';

        const meta = inferActivityMetadataFromTitle(rawTitle);
        const allowFocus = (typeof FocusCore !== 'undefined' && FocusCore.shouldAllowFocusDefault)
          ? FocusCore.shouldAllowFocusDefault({ tags: meta.tags, title: rawTitle }, currentSettings)
          : false;

        const newAct = {
          id: uid(),
          title: rawTitle,
          date: dateStr,
          startTime,
          endTime,
          description: '',
          priority: meta.priority,
          tags: meta.tags,
          allow_focus: allowFocus,
          completed: false,
          version: 1,
          updated_at: nowIso
        };

        planned.push(newAct);
      });
    });

    // Lo que ya existe igual se conserva (con su "completada") y no se vuelve a crear.
    const plannedKeys = new Set(planned.map(SyncCore.activityKey));
    const keptKeys = new Set();
    const removed = new Set();
    activities.filter(a => a && !a.deleted_at && dateSet.has(a.date))
      .sort((a, b) => Number(!!b.completed) - Number(!!a.completed))
      .forEach(a => {
        const key = SyncCore.activityKey(a);
        if (!replaceExisting || (plannedKeys.has(key) && !keptKeys.has(key))) {
          keptKeys.add(key);
          return;
        }
        removed.add(a.id);
        enqueueChange({
          ...a,
          collection: 'activities',
          deleted_at: nowIso,
          updated_at: nowIso,
          base_version: a.version || 1,
          version: (a.version || 1) + 1
        });
      });
    activities = activities.filter(a => !a || !removed.has(a.id));

    let createdCount = 0;
    planned.forEach(newAct => {
      const key = SyncCore.activityKey(newAct);
      if (keptKeys.has(key)) return;
      keptKeys.add(key);
      activities.push(newAct);
      enqueueChange({ ...newAct, collection: 'activities' });
      createdCount++;
    });

    saveActivities(activities);
    renderDashboard();
    renderActivityList();
    renderCalendar();
    scheduleWebAlarms();
    if (loadSession()) syncWithBackend();

    showToast(`Horario aplicado: ${createdCount} actividades creadas ✓`, 'event_available', 'var(--accent-teal)');
  }

  function pullWeekActivitiesIntoScheduleSheet() {
    const startVal = $('#schedule-apply-start')?.value;
    if (!startVal) {
      setScheduleWeekDatesToCurrent();
    }
    const baseDateStr = $('#schedule-apply-start')?.value || todayStr();
    const baseDate = new Date(baseDateStr + 'T12:00:00');
    const dayOfWeek = baseDate.getDay();
    const diffToMonday = (dayOfWeek === 0) ? -6 : 1 - dayOfWeek;
    const monday = new Date(baseDate);
    monday.setDate(baseDate.getDate() + diffToMonday);

    const weekDatesByKey = {};
    SCHEDULE_DAY_KEYS.forEach((k, idx) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + idx);
      weekDatesByKey[k] = toDateStr(d);
    });

    const weekDateSet = new Set(Object.values(weekDatesByKey));
    const weekActs = activities.filter(a => a && !a.deleted_at && weekDateSet.has(a.date) && a.startTime);

    if (weekActs.length === 0) {
      showToast('No hay actividades con hora en esa semana para traer a la tabla', 'info', 'var(--accent-amber)');
      return;
    }

    const slotMap = new Map();
    weekActs.forEach(a => {
      const slotLabel = a.endTime ? `${a.startTime} - ${a.endTime}` : a.startTime;
      if (!slotMap.has(slotLabel)) {
        slotMap.set(slotLabel, {
          hora: slotLabel,
          sortKey: a.startTime,
          lun: '', mar: '', mie: '', jue: '', vie: '', sab: '', dom: '',
          colors: {}
        });
      }
      const row = slotMap.get(slotLabel);
      const dayEntry = Object.entries(weekDatesByKey).find(([, dStr]) => dStr === a.date);
      if (dayEntry) {
        const dayKey = dayEntry[0];
        row[dayKey] = row[dayKey] ? `${row[dayKey]} / ${a.title}` : a.title;
      }
    });

    const sortedRows = Array.from(slotMap.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map(({ sortKey, ...rest }) => rest);

    saveScheduleSheet({ rows: sortedRows });
    scheduleSheetState.rowIdx = 0;
    scheduleSheetState.colIdx = 1;
    renderScheduleSheetView();
    showToast(`Se cargaron ${sortedRows.length} franjas horarias desde tu agenda ✓`, 'sync_alt', 'var(--accent-teal)');
  }

  function exportScheduleSheetToXlsx() {
    try {
      const sheet = loadScheduleSheet();
      const headers = ['Hora', 'Lunes', 'Martes', 'Miercoles', 'Jueves', 'Viernes', 'Sabado', 'Domingo'];
      const aoa = [headers];
      sheet.rows.forEach(r => {
        aoa.push([
          r.hora || '',
          r.lun || '',
          r.mar || '',
          r.mie || '',
          r.jue || '',
          r.vie || '',
          r.sab || '',
          r.dom || ''
        ]);
      });
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.aoa_to_sheet(aoa);
      XLSX.utils.book_append_sheet(wb, ws, 'Horario Semanal');
      XLSX.writeFile(wb, 'horario_semanal.xlsx');
      showToast('Archivo horario_semanal.xlsx descargado ✓', 'download', 'var(--accent-teal)');
    } catch (err) {
      console.error(err);
      showToast('Error al exportar el archivo Excel', 'error', 'var(--accent-red)');
    }
  }

  function importScheduleSheetFromXlsx(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = XLSX.read(data, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
        if (!rawRows || rawRows.length < 2) {
          showToast('El archivo Excel no contiene filas válidas', 'warning', 'var(--accent-amber)');
          return;
        }

        const headers = rawRows[0].map(h => String(h || '').trim().toLowerCase());
        const findCol = (names, fallbackIdx) => {
          const idx = headers.findIndex(h => names.includes(h));
          return idx !== -1 ? idx : fallbackIdx;
        };

        const cHora = findCol(['hora', 'horario', 'time'], 0);
        const cLun  = findCol(['lunes', 'monday', 'lun'], 1);
        const cMar  = findCol(['martes', 'tuesday', 'mar'], 2);
        const cMie  = findCol(['miercoles', 'miércoles', 'wednesday', 'mie'], 3);
        const cJue  = findCol(['jueves', 'thursday', 'jue'], 4);
        const cVie  = findCol(['viernes', 'friday', 'vie'], 5);
        const cSab  = findCol(['sabado', 'sábado', 'saturday', 'sab'], 6);
        const cDom  = findCol(['domingo', 'sunday', 'dom'], 7);

        const newRows = [];
        for (let i = 1; i < rawRows.length; i++) {
          const r = rawRows[i];
          if (!r || r.every(cell => cell === undefined || cell === null || String(cell).trim() === '')) continue;
          newRows.push({
            hora: String(r[cHora] ?? '').trim(),
            lun:  String(r[cLun]  ?? '').trim(),
            mar:  String(r[cMar]  ?? '').trim(),
            mie:  String(r[cMie]  ?? '').trim(),
            jue:  String(r[cJue]  ?? '').trim(),
            vie:  String(r[cVie]  ?? '').trim(),
            sab:  String(r[cSab]  ?? '').trim(),
            dom:  String(r[cDom]  ?? '').trim(),
            colors: {}
          });
        }

        if (newRows.length === 0) {
          showToast('No se encontraron filas con datos en el archivo', 'warning', 'var(--accent-amber)');
          return;
        }

        saveScheduleSheet({ rows: newRows });
        scheduleSheetState.rowIdx = 0;
        scheduleSheetState.colIdx = 1;
        renderScheduleSheetView();
        showToast(`Horario importado desde Excel (${newRows.length} filas) ✓`, 'table_chart', 'var(--accent-teal)');
      } catch (err) {
        console.error(err);
        showToast('No se pudo leer el archivo Excel', 'error', 'var(--accent-red)');
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function initScheduleSheet() {
    setScheduleWeekDatesToCurrent();

    const tbody = $('#schedule-sheet-tbody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        if (e.target.closest('input.sheet-cell-editor')) return;
        const rowNumTd = e.target.closest('td.sheet-row-num');
        if (rowNumTd) {
          scheduleSheetState.rowIdx = parseInt(rowNumTd.dataset.rowNum, 10) || 0;
          scheduleSheetState.colIdx = 0;
          renderScheduleSheetView();
          const firstCell = tbody.querySelector(`td.sheet-cell[data-row="${scheduleSheetState.rowIdx}"][data-col="0"]`);
          firstCell?.focus();
          return;
        }

        const td = e.target.closest('td.sheet-cell');
        if (!td) return;
        const rIdx = parseInt(td.dataset.row, 10);
        const cIdx = parseInt(td.dataset.col, 10);
        if (rIdx === scheduleSheetState.rowIdx && cIdx === scheduleSheetState.colIdx && !scheduleSheetState.editing) {
          startInlineScheduleCellEdit(rIdx, cIdx);
          return;
        }
        scheduleSheetState.rowIdx = rIdx;
        scheduleSheetState.colIdx = cIdx;
        renderScheduleSheetView();
        const activeTd = tbody.querySelector(`td.sheet-cell[data-row="${rIdx}"][data-col="${cIdx}"]`);
        activeTd?.focus();
      });

      tbody.addEventListener('dblclick', (e) => {
        const td = e.target.closest('td.sheet-cell');
        if (!td) return;
        const rIdx = parseInt(td.dataset.row, 10);
        const cIdx = parseInt(td.dataset.col, 10);
        scheduleSheetState.rowIdx = rIdx;
        scheduleSheetState.colIdx = cIdx;
        startInlineScheduleCellEdit(rIdx, cIdx);
      });

      tbody.addEventListener('keydown', (e) => {
        if (scheduleSheetState.editing) return;
        const sheet = loadScheduleSheet();
        const maxR = sheet.rows.length - 1;
        const maxC = SCHEDULE_COLS.length - 1;
        let { rowIdx, colIdx } = scheduleSheetState;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          scheduleSheetState.rowIdx = Math.min(maxR, rowIdx + 1);
          renderScheduleSheetView();
          tbody.querySelector(`td.sheet-cell[data-row="${scheduleSheetState.rowIdx}"][data-col="${colIdx}"]`)?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          scheduleSheetState.rowIdx = Math.max(0, rowIdx - 1);
          renderScheduleSheetView();
          tbody.querySelector(`td.sheet-cell[data-row="${scheduleSheetState.rowIdx}"][data-col="${colIdx}"]`)?.focus();
        } else if (e.key === 'ArrowRight' || (e.key === 'Tab' && !e.shiftKey)) {
          e.preventDefault();
          scheduleSheetState.colIdx = Math.min(maxC, colIdx + 1);
          renderScheduleSheetView();
          tbody.querySelector(`td.sheet-cell[data-row="${rowIdx}"][data-col="${scheduleSheetState.colIdx}"]`)?.focus();
        } else if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
          e.preventDefault();
          scheduleSheetState.colIdx = Math.max(0, colIdx - 1);
          renderScheduleSheetView();
          tbody.querySelector(`td.sheet-cell[data-row="${rowIdx}"][data-col="${scheduleSheetState.colIdx}"]`)?.focus();
        } else if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          startInlineScheduleCellEdit(rowIdx, colIdx);
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          const colKey = SCHEDULE_COLS[colIdx];
          if (sheet.rows[rowIdx]) {
            sheet.rows[rowIdx][colKey] = '';
            saveScheduleSheet(sheet);
            renderScheduleSheetView();
            tbody.querySelector(`td.sheet-cell[data-row="${rowIdx}"][data-col="${colIdx}"]`)?.focus();
          }
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
          const colKey = SCHEDULE_COLS[colIdx];
          const val = sheet.rows[rowIdx]?.[colKey] || '';
          navigator.clipboard?.writeText(val).catch(() => {});
          showToast('Celda copiada', 'content_copy');
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
          navigator.clipboard?.readText().then(text => {
            if (typeof text === 'string') {
              const fresh = loadScheduleSheet();
              const colKey = SCHEDULE_COLS[scheduleSheetState.colIdx];
              if (fresh.rows[scheduleSheetState.rowIdx]) {
                fresh.rows[scheduleSheetState.rowIdx][colKey] = text.trim();
                saveScheduleSheet(fresh);
                renderScheduleSheetView();
              }
            }
          }).catch(() => {});
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          startInlineScheduleCellEdit(rowIdx, colIdx, e.key);
        }
      });
    }

    const formulaInput = $('#excel-formula-input');
    if (formulaInput) {
      formulaInput.addEventListener('input', () => {
        const sheet = loadScheduleSheet();
        const { rowIdx, colIdx } = scheduleSheetState;
        const colKey = SCHEDULE_COLS[colIdx];
        if (sheet.rows[rowIdx]) {
          sheet.rows[rowIdx][colKey] = formulaInput.value;
          saveScheduleSheet(sheet);
          const td = tbody?.querySelector(`td.sheet-cell[data-row="${rowIdx}"][data-col="${colIdx}"]`);
          if (td) {
            const textDiv = td.querySelector('.sheet-cell-text');
            if (textDiv) textDiv.textContent = formulaInput.value;
            const newColor = inferScheduleCellColor(formulaInput.value, colKey, sheet.rows[rowIdx]);
            td.className = `sheet-cell sheet-cell--${newColor} is-active-cell`;
          }
        }
      });
      formulaInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          const sheet = loadScheduleSheet();
          scheduleSheetState.rowIdx = Math.min(sheet.rows.length - 1, scheduleSheetState.rowIdx + 1);
          renderScheduleSheetView();
        }
      });
    }

    $('#btn-schedule-add-row')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      sheet.rows.push({ hora: '00:00 - 00:00', lun: '', mar: '', mie: '', jue: '', vie: '', sab: '', dom: '', colors: {} });
      saveScheduleSheet(sheet);
      scheduleSheetState.rowIdx = sheet.rows.length - 1;
      scheduleSheetState.colIdx = 0;
      renderScheduleSheetView();
    });

    $('#btn-schedule-insert-above')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      const idx = Math.max(0, Math.min(scheduleSheetState.rowIdx, sheet.rows.length));
      sheet.rows.splice(idx, 0, { hora: '00:00 - 00:00', lun: '', mar: '', mie: '', jue: '', vie: '', sab: '', dom: '', colors: {} });
      saveScheduleSheet(sheet);
      renderScheduleSheetView();
    });

    $('#btn-schedule-move-up')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      const r = scheduleSheetState.rowIdx;
      if (r > 0 && sheet.rows[r]) {
        const tmp = sheet.rows[r - 1];
        sheet.rows[r - 1] = sheet.rows[r];
        sheet.rows[r] = tmp;
        scheduleSheetState.rowIdx = r - 1;
        saveScheduleSheet(sheet);
        renderScheduleSheetView();
      }
    });

    $('#btn-schedule-move-down')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      const r = scheduleSheetState.rowIdx;
      if (r < sheet.rows.length - 1 && sheet.rows[r]) {
        const tmp = sheet.rows[r + 1];
        sheet.rows[r + 1] = sheet.rows[r];
        sheet.rows[r] = tmp;
        scheduleSheetState.rowIdx = r + 1;
        saveScheduleSheet(sheet);
        renderScheduleSheetView();
      }
    });

    $('#btn-schedule-fill-mon-fri')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      const { rowIdx, colIdx } = scheduleSheetState;
      const row = sheet.rows[rowIdx];
      if (!row) return;
      const sourceKey = colIdx >= 1 ? SCHEDULE_COLS[colIdx] : 'lun';
      const val = row[sourceKey] || '';
      ['lun', 'mar', 'mie', 'jue', 'vie'].forEach(k => { row[k] = val; });
      saveScheduleSheet(sheet);
      renderScheduleSheetView();
      showToast('Copiado de Lunes a Viernes ✓');
    });

    $('#btn-schedule-fill-all-week')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      const { rowIdx, colIdx } = scheduleSheetState;
      const row = sheet.rows[rowIdx];
      if (!row) return;
      const sourceKey = colIdx >= 1 ? SCHEDULE_COLS[colIdx] : 'lun';
      const val = row[sourceKey] || '';
      SCHEDULE_DAY_KEYS.forEach(k => { row[k] = val; });
      saveScheduleSheet(sheet);
      renderScheduleSheetView();
      showToast('Copiado de Lunes a Domingo ✓');
    });

    $('#btn-schedule-delete-row')?.addEventListener('click', () => {
      const sheet = loadScheduleSheet();
      if (sheet.rows.length <= 1) {
        sheet.rows[0] = { hora: '', lun: '', mar: '', mie: '', jue: '', vie: '', sab: '', dom: '', colors: {} };
      } else {
        sheet.rows.splice(scheduleSheetState.rowIdx, 1);
        scheduleSheetState.rowIdx = Math.max(0, Math.min(scheduleSheetState.rowIdx, sheet.rows.length - 1));
      }
      saveScheduleSheet(sheet);
      renderScheduleSheetView();
      showToast('Fila eliminada');
    });

    $$('#excel-color-picker .excel-color-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        const color = btn.dataset.color || 'auto';
        const sheet = loadScheduleSheet();
        const { rowIdx, colIdx } = scheduleSheetState;
        const row = sheet.rows[rowIdx];
        if (!row) return;
        if (!row.colors) row.colors = {};
        const colKey = SCHEDULE_COLS[colIdx];
        if (color === 'auto') {
          delete row.colors[colKey];
        } else {
          row.colors[colKey] = color;
        }
        saveScheduleSheet(sheet);
        renderScheduleSheetView();
      });
    });

    $('#btn-schedule-this-week')?.addEventListener('click', () => {
      setScheduleWeekDatesToCurrent();
      showToast('Rango ajustado a la semana actual');
    });

    $('#btn-schedule-apply-agenda')?.addEventListener('click', applyScheduleSheetToAgenda);
    $('#btn-schedule-pull-week')?.addEventListener('click', pullWeekActivitiesIntoScheduleSheet);
    $('#btn-schedule-export-xlsx')?.addEventListener('click', exportScheduleSheetToXlsx);

    const xlsxInput = $('#schedule-xlsx-input');
    $('#btn-schedule-import-xlsx')?.addEventListener('click', () => xlsxInput?.click());
    xlsxInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (file) {
        importScheduleSheetFromXlsx(file);
        xlsxInput.value = '';
      }
    });

    $('#btn-schedule-reset')?.addEventListener('click', async () => {
      const ok = await confirmAction({
        title: 'Restaurar Horario Predeterminado',
        message: 'Se restaurará la tabla con tu horario base original (23:00-6:30 Dormir, Calistenia/Correr, Inglés, Fuyu, AI-300, MLOPS, etc.).',
        confirmLabel: 'Restaurar'
      });
      if (!ok) return;
      saveScheduleSheet(getDefaultScheduleSheet());
      scheduleSheetState.rowIdx = 0;
      scheduleSheetState.colIdx = 1;
      renderScheduleSheetView();
      showToast('Horario base restaurado ✓');
    });
  }

  function buildBaseRoutine() {
    // ── Obtener lunes de la semana actual ──
    const now = new Date();
    const dayOfWeek = now.getDay(); // 0=Dom, 1=Lun, ..., 6=Sab
    const diffToMonday = (dayOfWeek === 0) ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    monday.setHours(0,0,0,0);

    // Helper para obtener fecha de un día de la semana (0=Lun...6=Dom)
    function weekDay(offset) {
      const d = new Date(monday);
      d.setDate(monday.getDate() + offset);
      return toDateStr(d);
    }

    const lun = weekDay(0);
    const mar = weekDay(1);
    const mie = weekDay(2);
    const jue = weekDay(3);
    const vie = weekDay(4);
    const sab = weekDay(5);
    const dom = weekDay(6);

    // ── Rutina base por bloque ──
    // Dormir: 23:00 del día anterior → 06:30
    // Nota: lo registramos como actividad de inicio el mismo día

    const nowIso = new Date().toISOString();
    function block(date, startTime, endTime, title, priority, tags, description) {
      return { id: uid(), title, date, startTime, endTime, description: description || '', priority, tags, completed: false, updated_at: nowIso, version: 1 };
    }

    return [
      // ══ LUNES ══
      block(lun, '00:00', '06:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(lun, '06:30', '07:30', 'Calistenia', 'high', ['salud','ejercicio'], ''),
      block(lun, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(lun, '08:00', '10:00', 'Inglés', 'high', ['estudio','idiomas'], ''),
      block(lun, '10:00', '10:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(lun, '10:45', '11:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(lun, '11:10', '11:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(lun, '12:00', '13:00', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(lun, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(lun, '14:00', '15:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(lun, '15:10', '15:40', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(lun, '15:40', '16:50', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(lun, '16:50', '17:20', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(lun, '17:20', '19:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(lun, '19:00', '21:00', 'AI-300', 'high', ['estudio','ia'], ''),
      block(lun, '21:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(lun, '22:00', '23:00', 'Libro/Meditar', 'medium', ['personal','lectura'], ''),

      // ══ MARTES ══
      block(mar, '00:00', '06:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(mar, '06:30', '07:30', 'Correr', 'high', ['salud','ejercicio'], ''),
      block(mar, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(mar, '08:00', '10:00', 'Inglés', 'high', ['estudio','idiomas'], ''),
      block(mar, '10:00', '10:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mar, '10:45', '11:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mar, '11:10', '11:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mar, '12:00', '13:00', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mar, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(mar, '14:00', '15:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mar, '15:10', '15:40', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mar, '15:40', '16:50', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mar, '16:50', '17:20', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mar, '17:20', '19:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(mar, '19:00', '21:00', 'MLOPS', 'high', ['estudio','ia'], ''),
      block(mar, '21:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(mar, '22:00', '23:00', 'Libro/Meditar', 'medium', ['personal','lectura'], ''),

      // ══ MIÉRCOLES ══
      block(mie, '00:00', '06:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(mie, '06:30', '07:30', 'Calistenia', 'high', ['salud','ejercicio'], ''),
      block(mie, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(mie, '08:00', '10:00', 'Inglés', 'high', ['estudio','idiomas'], ''),
      block(mie, '10:00', '10:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mie, '10:45', '11:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mie, '11:10', '11:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mie, '12:00', '13:00', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mie, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(mie, '14:00', '15:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mie, '15:10', '15:40', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mie, '15:40', '16:50', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(mie, '16:50', '17:20', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(mie, '17:20', '19:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(mie, '19:00', '21:00', 'AI-300', 'high', ['estudio','ia'], ''),
      block(mie, '21:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(mie, '22:00', '23:00', 'Libro/Meditar', 'medium', ['personal','lectura'], ''),

      // ══ JUEVES ══
      block(jue, '00:00', '06:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(jue, '06:30', '07:30', 'Correr', 'high', ['salud','ejercicio'], ''),
      block(jue, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(jue, '08:00', '10:00', 'Inglés', 'high', ['estudio','idiomas'], ''),
      block(jue, '10:00', '10:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(jue, '10:45', '11:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(jue, '11:10', '11:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(jue, '12:00', '13:00', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(jue, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(jue, '14:00', '15:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(jue, '15:10', '15:40', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(jue, '15:40', '16:50', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(jue, '16:50', '17:20', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(jue, '17:20', '19:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(jue, '19:00', '21:00', 'MLOPS', 'high', ['estudio','ia'], ''),
      block(jue, '21:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(jue, '22:00', '23:00', 'Libro/Meditar', 'medium', ['personal','lectura'], ''),

      // ══ VIERNES ══
      block(vie, '00:00', '06:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(vie, '06:30', '07:30', 'Calistenia', 'high', ['salud','ejercicio'], ''),
      block(vie, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(vie, '08:00', '10:00', 'Inglés', 'high', ['estudio','idiomas'], ''),
      block(vie, '10:00', '10:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(vie, '10:45', '11:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(vie, '11:10', '11:45', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(vie, '12:00', '13:00', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(vie, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(vie, '14:00', '15:10', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(vie, '15:10', '15:40', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(vie, '15:40', '16:50', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(vie, '16:50', '17:20', 'Benja Recorrido', 'medium', ['personal','familia'], ''),
      block(vie, '17:20', '19:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(vie, '19:00', '21:00', 'AI-300', 'high', ['estudio','ia'], ''),
      block(vie, '21:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(vie, '22:00', '23:00', 'Libro/Meditar', 'medium', ['personal','lectura'], ''),

      // ══ SÁBADO ══
      block(sab, '00:00', '06:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(sab, '06:30', '07:30', 'Correr', 'high', ['salud','ejercicio'], ''),
      block(sab, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(sab, '08:00', '10:00', 'Inglés', 'high', ['estudio','idiomas'], ''),
      block(sab, '10:00', '11:45', 'Fuyu', 'high', ['trabajo','fuyu'], ''),
      block(sab, '12:00', '13:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(sab, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(sab, '14:00', '15:10', 'Entretenimiento', 'low', ['personal'], ''),
      block(sab, '15:10', '19:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(sab, '19:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(sab, '22:00', '23:00', 'Entretenimiento', 'low', ['personal'], ''),

      // ══ DOMINGO ══
      block(dom, '00:00', '07:30', 'Dormir', 'high', ['salud'], 'Sueño reparador'),
      block(dom, '07:30', '08:00', 'Desayunar', 'medium', ['personal'], ''),
      block(dom, '08:00', '10:00', 'Libro/Meditar', 'medium', ['personal','lectura','bienestar'], ''),
      block(dom, '10:00', '10:45', 'Libro', 'medium', ['personal','lectura'], ''),
      block(dom, '10:45', '13:00', 'Estudiar/Proyectos', 'high', ['estudio','proyectos'], ''),
      block(dom, '13:00', '14:00', 'Almuerzo', 'low', ['personal'], ''),
      block(dom, '14:00', '22:00', 'Entretenimiento', 'low', ['personal'], ''),
      block(dom, '22:00', '23:00', 'Planificación', 'high', ['personal'], ''),
    ];
  }

  // Reemplaza las actividades de la semana actual por la rutina base y lo sincroniza con el servidor
  // (los reemplazos viajan como tombstones). Las demás semanas no se tocan.
  function loadBaseRoutine() {
    const routine = buildBaseRoutine();
    const weekDates = new Set(routine.map(a => a.date));
    const nowIso = new Date().toISOString();
    activities.filter(a => !a.deleted_at && weekDates.has(a.date)).forEach(a => {
      enqueueChange({ ...a, collection: 'activities', deleted_at: nowIso, updated_at: nowIso, base_version: a.version || 1, version: (a.version || 1) + 1 });
    });
    routine.forEach(a => enqueueChange({ ...a, collection: 'activities' }));
    activities = activities.filter(a => !weekDates.has(a.date)).concat(routine);
    saveActivities(activities);
    renderDashboard();
    scheduleWebAlarms();
    if (loadSession()) syncWithBackend();
    return routine.length;
  }

  // ── Window Exports for Tests & Integrations (Guarded strictly by ?e2e=1 or localStorage) ──
  const isTestMode = typeof window !== 'undefined' && (
    window.location && window.location.search && (window.location.search.includes('e2e=1') || window.location.search.includes('test=1'))
  );

  if (isTestMode) {
    window.__AppAgendaTest = {
      syncWithBackend,
      renderDashboard,
      renderCalendar,
      renderActivityList,
      renderStudyView,
      openConflictsModal,
      closeConflictsModal,
      updateConflictsBadge,
      loadActivities,
      saveActivities,
      loadSubjects,
      saveSubjects,
      loadTopics,
      saveTopics,
      handleSeedSubjects,
      openSubjectModal,
      closeSubjectModal,
      handleSaveSubject,
      openTopicModal,
      closeTopicModal,
      handleSaveTopic,
      openSubjectDetailModal,
      closeSubjectDetailModal,
      handleDeleteTopic,
      handleDeleteOrArchiveSubject,
      openFocusModal,
      closeFocusModal,
      openManualTimeModal,
      closeManualTimeModal,
      handleSaveManualTime,
      handleOpenEditFocusSession,
      closeSessionEditModal,
      handleSaveEditFocusSession,
      loadActiveFocusSession,
      saveActiveFocusSession,
      clearActiveFocusSession,
      startFocusSessionFromSetup,
      switchStudySubtab,
      renderStudyStatsView
    };
  function checkAndProposeAllowFocusMigration() {
    activities = loadActivities();
    const settings = loadSettings();
    if (typeof FocusCore === 'undefined' || !FocusCore.shouldAllowFocusDefault) return;

    const candidates = activities.filter(a =>
      a &&
      !a.deleted_at &&
      (a.allow_focus === true || a.allow_focus === undefined) &&
      !a.allow_focus_migrated &&
      FocusCore.shouldAllowFocusDefault({ tags: a.tags, category: a.category }, settings) === false
    );

    if (candidates.length === 0) return;
    openAllowFocusMigrationModal(candidates);
  }

  function openAllowFocusMigrationModal(candidates) {
    const overlay = $('#modal-migration-allow-focus-overlay');
    const listContainer = $('#migration-activities-list');
    if (!overlay || !listContainer) return;

    listContainer.innerHTML = candidates.map(a => `
      <label style="display:flex; align-items:center; gap:8px; font-size:0.85rem; color:var(--text-primary); cursor:pointer;">
        <input type="checkbox" class="migration-activity-checkbox" value="${escHTML(a.id)}" checked />
        <span><strong>${escHTML(a.title)}</strong> (${escHTML((a.tags || []).join(', ') || 'Sin etiquetas')})</span>
      </label>
    `).join('');

    const cancelBtn = $('#btn-cancel-migration');
    if (cancelBtn) {
      cancelBtn.onclick = () => overlay.classList.remove('open');
    }

    const applyBtn = $('#btn-apply-migration');
    if (applyBtn) {
      applyBtn.onclick = () => {
        const checkedIds = new Set(
          Array.from(document.querySelectorAll('.migration-activity-checkbox:checked')).map(cb => cb.value)
        );

        activities = loadActivities();
        const nowIso = new Date().toISOString();

        candidates.forEach(cand => {
          const act = activities.find(x => x.id === cand.id);
          if (!act) return;
          // Checked means user accepts setting allow_focus = false. Unchecked means exception (allow_focus = true).
          const setDisallowed = checkedIds.has(act.id);
          act.allow_focus = !setDisallowed;
          act.allow_focus_migrated = true;
          act.base_version = act.version || 1;
          act.version = (act.version || 1) + 1;
          act.updated_at = nowIso;
          enqueueChange({ ...act, collection: 'activities' });
        });

        saveActivities(activities);
        overlay.classList.remove('open');
        renderDashboard();
        renderActivityList();
        showToast(`${candidates.length} actividades migradas ✓`);
        syncWithBackend();
      };
    }

    overlay.classList.add('open');
  }

    window.syncWithBackend = syncWithBackend;
    window.renderDashboard = renderDashboard;
    window.renderCalendar = renderCalendar;
    window.renderActivityList = renderActivityList;
    window.handleExportNoteMarkdown = handleExportNoteMarkdown;
    window.handleCreateReviewTaskFromNote = handleCreateReviewTaskFromNote;
    window.checkAndProposeAllowFocusMigration = checkAndProposeAllowFocusMigration;
    window.renderStudyView = renderStudyView;
    window.renderStudyStatsView = renderStudyStatsView;
    window.switchStudySubtab = switchStudySubtab;
    window.openConflictsModal = openConflictsModal;
    window.closeConflictsModal = closeConflictsModal;
    window.updateConflictsBadge = updateConflictsBadge;
    window.handleSeedSubjects = handleSeedSubjects;
    window.openSubjectModal = openSubjectModal;
    window.closeSubjectModal = closeSubjectModal;
    window.handleSaveSubject = handleSaveSubject;
    window.openTopicModal = openTopicModal;
    window.closeTopicModal = closeTopicModal;
    window.handleSaveTopic = handleSaveTopic;
    window.openSubjectDetailModal = openSubjectDetailModal;
    window.closeSubjectDetailModal = closeSubjectDetailModal;
    window.handleDeleteTopic = handleDeleteTopic;
    window.handleDeleteOrArchiveSubject = handleDeleteOrArchiveSubject;
    window.openFocusModal = openFocusModal;
    window.closeFocusModal = closeFocusModal;
    window.openManualTimeModal = openManualTimeModal;
    window.closeManualTimeModal = closeManualTimeModal;
    window.handleSaveManualTime = handleSaveManualTime;
    window.handleOpenEditFocusSession = handleOpenEditFocusSession;
    window.closeSessionEditModal = closeSessionEditModal;
    window.handleSaveEditFocusSession = handleSaveEditFocusSession;
    window.loadActiveFocusSession = loadActiveFocusSession;
    window.saveActiveFocusSession = saveActiveFocusSession;
    window.clearActiveFocusSession = clearActiveFocusSession;
    window.startFocusSessionFromSetup = startFocusSessionFromSetup;
  }

  // ── Boot ──
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
