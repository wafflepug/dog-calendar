import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';

const script = name => readFileSync(new URL('../../apps-script/' + name + '.js', import.meta.url), 'utf8');
const sampleId = /^00000000-0000-4000-8000-0000000000[ab][0-9]$/;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Run the production readers against a detached snapshot, with no Google services.
export function sampleReaders(rows, bookings) {
  const audit = {
    getLastRow: () => rows.length,
    getRange(first, column, count, width) {
      const cells = rows.slice(first - 1, first - 1 + count).map(row => row.slice(column - 1, column - 1 + width));
      return {
        getValues: () => structuredClone(cells),
        createTextFinder: reference => ({
          matchEntireCell: () => ({
            findAll: () => cells.flatMap(([value], i) => value === reference ? [{getRow: () => first + i}] : [])
          })
        })
      };
    }
  };
  const sheet = {
    getName: () => 'Bookings',
    getParent: () => ({getSheetByName: name => name === 'Audit_Log' ? audit : null}),
    getDataRange: () => ({getValues: () => bookings})
  };
  const ctx = {Date, console, getTargetSheet_: () => sheet, getAuditLogSheet_: () => audit};
  runInNewContext(script('Code') + '\n' + script('CareRoutineLog'), ctx);
  ctx.getAuditLogSheet_ = () => audit;
  ctx.getTargetSheet_ = () => sheet;
  return {
    headers: Array.from(ctx.AUDIT_LOG_HEADERS_),
    audit: () => ctx.readAuditLogRecords_(),
    changes: identity => ctx.readStayReviewChanges_(identity),
    resolve: record => ctx.resolveIntakeBookingForRecord_(sheet, bookings, record)
  };
}

export async function startAuditPilot(sheet, stays) {
  const headers = sampleReaders([], []).headers;
  const identities = new Map(stays.map(({stayId, dogId}) => [stayId, dogId]));
  if (identities.size !== stays.length || stays.some(s => !sampleId.test(s.stayId) || !sampleId.test(s.dogId))) {
    throw Error('Only distinct sample stays are accepted.');
  }
  const original = await sheet.readRows();
  if (!same(original[0], headers)) throw Error('Audit headers differ.');
  const db = new PGlite();
  async function insert(tx, row) {
    const [timestamp, id, category, action, name, , reference, , , before, after] = row;
    if (row.length !== headers.length || row.some(value => typeof value !== 'string' || /^[=+@\t\r\n-]/.test(value)) ||
        !/^sample-[a-z0-9-]+$/.test(id) || !name.startsWith('Sample ') || !Number.isFinite(Date.parse(timestamp))) {
      throw Error('Invalid sample event.');
    }
    const changes = category === 'Stay changes';
    const data = JSON.parse(after);
    const [stay, dog] = changes ? reference.split('|') : [data.stayId, data.dogId];
    if (!identities.has(stay) || identities.get(stay) !== dog ||
        (changes && (reference !== stay + '|' + dog || !Array.isArray(data.changes)))) {
      throw Error('Sample identity mismatch.');
    }
    if (!changes) {
      const previous = JSON.parse(before);
      if (!/^Bookings!A[2-9][0-9]*$/.test(reference) || previous.stayId !== stay || previous.dogId !== dog) {
        throw Error('Invalid migration evidence.');
      }
    }
    await tx.query(`INSERT INTO audit_events (event_id, stay_id, dog_id, category, action, event_time, cells)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`, [id, stay, dog, category, action, timestamp, JSON.stringify(row)]);
  }
  try {
    await db.transaction(async tx => {
      await tx.exec(`
        CREATE TABLE audit_events (
          position bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          event_id text UNIQUE NOT NULL, stay_id uuid NOT NULL, dog_id uuid NOT NULL,
          category text NOT NULL, action text NOT NULL, event_time timestamptz NOT NULL,
          cells jsonb NOT NULL CHECK (jsonb_array_length(cells) = 13)
        );
        CREATE INDEX review_history ON audit_events(stay_id, dog_id, position DESC) WHERE category = 'Stay changes';
        CREATE TABLE audit_state (mode text NOT NULL);
        INSERT INTO audit_state VALUES ('postgres');
      `);
      for (const row of original.slice(1)) await insert(tx, row);
    });
  } catch (error) {
    await db.close();
    throw error;
  }
  async function snapshot(tx = db) {
    const {rows} = await tx.query('SELECT cells FROM audit_events ORDER BY position');
    return [headers, ...rows.map(row => row.cells)];
  }
  let restoring = false;
  return {
    close: () => db.close(),
    snapshot,
    async history({stayId, dogId}) {
      if (identities.get(stayId) !== dogId || !identities.has(stayId)) throw Error('Sample identity mismatch.');
      const {rows} = await db.query(`SELECT cells FROM audit_events
        WHERE category = 'Stay changes' AND stay_id = $1 AND dog_id = $2
        ORDER BY position DESC LIMIT 30`, [stayId, dogId]);
      return rows.map(row => row.cells);
    },
    async append(row) {
      await db.transaction(async tx => {
        const {rows: [state]} = await tx.query('SELECT mode FROM audit_state FOR UPDATE');
        if (state.mode !== 'postgres') throw Error('Audit writes paused or closed.');
        await insert(tx, row);
      });
    },
    async rollbackToSheets() {
      if (restoring) throw Error('Rollback already running.');
      restoring = true;
      try {
        const {mode, target} = await db.transaction(async tx => {
          const {rows: [{mode}]} = await tx.query('SELECT mode FROM audit_state FOR UPDATE');
          if (mode !== 'sheets') await tx.query("UPDATE audit_state SET mode = 'restoring'");
          return {mode, target: await snapshot(tx)};
        });
        const current = await sheet.readRows();
        if (mode === 'sheets' && !same(current, target)) throw Error('Sheets has newer data.');
        if (current.length < original.length || current.length > target.length ||
            !same(current, target.slice(0, current.length))) throw Error('Competing Sheets edit.');
        for (let i = current.length; i < target.length; i++) {
          await sheet.writeRow(i + 1, target[i]);
        }
        if (!same(await sheet.readRows(), target)) throw Error('Audit readback failed.');
        await db.query("UPDATE audit_state SET mode = 'sheets'");
        return {rowsVerified: target.length - 1, cellsVerified: target.length * headers.length};
      } finally {
        restoring = false;
      }
    }
  };
}
