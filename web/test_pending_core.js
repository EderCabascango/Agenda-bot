/**
 * test_pending_core.js
 * Tests unitarios con node:test para web/pending-core.js (sección Pendientes).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const PendingCore = require('./pending-core.js');

const TODAY = '2026-12-14';
const LIST = [
  { id: 'p1', title: 'Pagar factura', detail: 'Luz de diciembre', target_date: '2026-12-10', status: 'pending', category: 'Personal', priority: 'high' },
  { id: 'p2', title: 'Enviar propuesta', detail: '', target_date: TODAY, status: 'in_progress', category: 'Fuyu', priority: 'medium' },
  { id: 'p3', title: 'Revisar contrato', detail: '', target_date: '2026-12-20', status: 'pending', category: 'fuyu', priority: 'low' },
  { id: 'p4', title: 'Idea sin fecha', detail: 'Explorar', target_date: '', status: 'pending', category: '', priority: 'medium' },
  { id: 'p5', title: 'Ya hecha', detail: '', target_date: '2026-12-01', status: 'done', category: 'Joa', priority: 'high', completed_at: '2026-12-02T10:00:00Z' },
  { id: 'p6', title: 'Borrada', detail: '', target_date: TODAY, status: 'pending', category: 'Joa', priority: 'high', deleted_at: '2026-12-03T10:00:00Z' }
];

test('PendingCore - Pendientes', async (t) => {

  await t.test('1. isOverdue: fecha pasada y no hecha; hecha o sin fecha no vencen', () => {
    assert.equal(PendingCore.isOverdue(LIST[0], TODAY), true);
    assert.equal(PendingCore.isOverdue(LIST[1], TODAY), false, 'hoy no es vencida');
    assert.equal(PendingCore.isOverdue(LIST[4], TODAY), false, 'hecha no vence');
    assert.equal(PendingCore.isOverdue(LIST[3], TODAY), false, 'sin fecha no vence');
  });

  await t.test('2. categories: únicas sin distinguir mayúsculas, sin vacías, ordenadas y sin borradas', () => {
    assert.deepEqual(PendingCore.categories(LIST), ['Fuyu', 'Joa', 'Personal']);
  });

  await t.test('3. filterPending: por estado, categoría (sin mayúsculas) y texto; ignora borradas', () => {
    assert.deepEqual(PendingCore.filterPending(LIST, { status: 'pending' }).map(p => p.id), ['p1', 'p3', 'p4']);
    assert.deepEqual(PendingCore.filterPending(LIST, { category: 'FUYU' }).map(p => p.id), ['p2', 'p3']);
    assert.deepEqual(PendingCore.filterPending(LIST, { query: 'luz' }).map(p => p.id), ['p1'], 'busca en el detalle');
    assert.equal(PendingCore.filterPending(LIST, { category: 'Joa', status: 'pending' }).length, 0, 'la borrada no sale');
  });

  await t.test('4. groupByStatus: tres grupos en orden Pendiente, En curso, Hecho', () => {
    const groups = PendingCore.groupByStatus(LIST);
    assert.deepEqual(groups.map(g => g.key), ['pending', 'in_progress', 'done']);
    assert.deepEqual(groups[0].items.map(p => p.id), ['p1', 'p3', 'p4'], 'ordenados por fecha, sin fecha al final');
    assert.deepEqual(groups[2].items.map(p => p.id), ['p5']);
  });

  await t.test('5. groupByDate: Vencidas, Hoy, Próximos, Sin fecha y Hechos al final', () => {
    const g = Object.fromEntries(PendingCore.groupByDate(LIST, TODAY).map(x => [x.key, x.items.map(p => p.id)]));
    assert.deepEqual(g.overdue, ['p1']);
    assert.deepEqual(g.today, ['p2']);
    assert.deepEqual(g.upcoming, ['p3']);
    assert.deepEqual(g.nodate, ['p4']);
    assert.deepEqual(g.done, ['p5']);
  });

  await t.test('6. forDate: solo los de esa fecha objetivo, abiertos antes que hechos', () => {
    const extra = [...LIST, { id: 'p7', title: 'Hecha hoy', target_date: TODAY, status: 'done', category: '', priority: 'low' }];
    assert.deepEqual(PendingCore.forDate(extra, TODAY).map(p => p.id), ['p2', 'p7']);
    assert.deepEqual(PendingCore.forDate(LIST, '2026-01-01'), []);
  });

  await t.test('7. toggleDone: completa con fecha y reabre borrando la fecha de completado', () => {
    const now = '2026-12-14T12:00:00Z';
    const done = PendingCore.toggleDone(LIST[1], now);
    assert.equal(done.status, 'done');
    assert.equal(done.completed_at, now);
    const reopened = PendingCore.toggleDone(done, now);
    assert.equal(reopened.status, 'pending');
    assert.equal(reopened.completed_at, '');
    assert.equal(LIST[1].status, 'in_progress', 'no muta el original');
  });

  await t.test('8. validate: exige título y valida fecha, estado y prioridad', () => {
    assert.match(PendingCore.validate({ title: '   ' }), /título/);
    assert.equal(PendingCore.validate({ title: 'Ok', target_date: '' }), '');
    assert.match(PendingCore.validate({ title: 'Ok', target_date: '14/12/2026' }), /fecha/);
    assert.match(PendingCore.validate({ title: 'Ok', status: 'archivada' }), /Estado/);
    assert.match(PendingCore.validate({ title: 'Ok', priority: 'urgente' }), /Prioridad/);
    assert.match(PendingCore.validate({ title: 'x'.repeat(201) }), /200/);
  });

  await t.test('9. summary: abiertos, vencidos y hechos', () => {
    assert.deepEqual(PendingCore.summary(LIST, TODAY), { open: 4, overdue: 1, done: 1 });
  });
});
