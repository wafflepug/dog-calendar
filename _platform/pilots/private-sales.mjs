import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { PGlite } from '@electric-sql/pglite';

const script = name => readFileSync(new URL('../../apps-script/' + name + '.js', import.meta.url), 'utf8');
const source = ['CareRoutineLog', 'SitterPlanning', 'PrivateSales'].map(script).join('\n');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sampleId = /^00000000-0000-4000-8000-0000000000[ab][0-9]$/;

// Only the in-memory sheet adapter is available to the production ledger.
function ledger(grid, inventory, request) {
  const sheet = {
    getLastRow: () => grid.length,
    getDataRange: () => ({ getValues: () => grid }),
    appendRow: row => grid.push(Array.from(row)),
    getMaxRows: () => Infinity,
    getRange: first => ({ setValues(rows) {
      if (first !== grid.length + 1) throw new Error('Unexpected sales overwrite');
      grid.push(...rows);
    } })
  };
  const context = {
    Date,
    Utilities: { getUuid: randomUUID, formatDate: date => date.toISOString().slice(0, 10) },
    Session: { getScriptTimeZone: () => 'UTC' },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null }) },
    SpreadsheetApp: { flush() {} }
  };
  runInNewContext(source, context);
  context.palzPrivateWorkbook_ = () => ({
    getSheetByName: () => sheet,
    insertSheet: () => sheet
  });
  context.stayOperationBookingIndexV11226_ = () => inventory;
  return context.privateSalesLedger_(request).records;
}

export async function startSalesPilot(bookings) {
  const inventory = { byId: {}, idCounts: {} };
  for (const booking of bookings) {
    const { stayId, dogName } = booking;
    if (!sampleId.test(stayId) || !dogName.startsWith('Sample ') || inventory.byId[stayId]) {
      throw new Error('Distinct sample bookings required');
    }
    inventory.byId[stayId] = structuredClone(booking);
    inventory.idCounts[stayId] = 1;
  }
  const db = new PGlite();
  await db.exec(`
    CREATE TABLE sales_gate (store text NOT NULL);
    INSERT INTO sales_gate VALUES ('postgres');
    CREATE TABLE sales (
      sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      stay_id uuid NOT NULL, revision uuid NOT NULL UNIQUE, change_id uuid NOT NULL,
      saved_at timestamptz NOT NULL, sale text NOT NULL,
      UNIQUE (stay_id, change_id)
    );
  `);
  const sheet = [];
  const read = { operation: 'read' };
  async function snapshot(tx) {
    const { rows } = await tx.query('SELECT stay_id, revision, change_id, saved_at, sale FROM sales ORDER BY sequence');
    const grid = rows.map(r => [r.stay_id, r.revision, r.change_id, r.saved_at, r.sale]);
    return grid.length ? [['Stay ID', 'Revision', 'Change ID', 'Saved at', 'Sale JSON'], ...grid] : [];
  }

  async function apply(request) {
    return db.transaction(async tx => {
      const { rows } = await tx.query('SELECT store FROM sales_gate FOR UPDATE');
      const onSheets = rows[0].store === 'sheets';
      const grid = onSheets ? structuredClone(sheet) : await snapshot(tx);
      const before = grid.length;
      const records = ledger(grid, inventory, request);
      if (onSheets) {
        sheet.splice(0, sheet.length, ...grid);
      } else {
        for (const row of grid.slice(Math.max(1, before))) {
          await tx.query('INSERT INTO sales (stay_id,revision,change_id,saved_at,sale) VALUES ($1,$2,$3,$4,$5)', row);
        }
      }
      return structuredClone(records);
    });
  }

  async function rollback(readBack = () => structuredClone(sheet)) {
    return db.transaction(async tx => {
      const { rows } = await tx.query('SELECT store FROM sales_gate FOR UPDATE');
      if (rows[0].store !== 'postgres') throw new Error('Already restored');
      const grid = await snapshot(tx);
      if (!same(sheet, grid.slice(0, sheet.length))) throw new Error('Competing sheet edit');
      const expected = ledger(grid, inventory, read);
      sheet.push(...structuredClone(grid.slice(sheet.length)));
      const restored = readBack();
      if (!same(restored, grid) || !same(ledger(restored, inventory, read), expected)) {
        throw new Error('Sales readback failed');
      }
      await tx.query("UPDATE sales_gate SET store = 'sheets'");
      return { revisions: Math.max(0, grid.length - 1), stays: Object.keys(expected).length };
    });
  }

  return { apply, rollback, sheet, close: () => db.close() };
}
