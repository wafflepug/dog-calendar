import { randomUUID } from 'node:crypto';

export const scheduleHeaders = ['Stay ID', 'Dog ID', 'Revision', 'Schedule JSON'];

const schema = `
  CREATE TABLE sample_care_schedules (
    position integer GENERATED ALWAYS AS IDENTITY UNIQUE,
    stay_id text PRIMARY KEY,
    dog_id text NOT NULL,
    revision uuid NOT NULL,
    slots jsonb NOT NULL CHECK (jsonb_typeof(slots) = 'array')
  );
  CREATE TABLE sample_care_schedule_state (
    singleton boolean PRIMARY KEY CHECK (singleton),
    mode text NOT NULL CHECK (mode IN ('postgres', 'restoring', 'sheets')),
    original_rows jsonb NOT NULL
  );
`;

const sameRow = (first, second) => JSON.stringify(first) === JSON.stringify(second);

function normalizeSlots(slots, medicationConfirmed) {
  if (!Array.isArray(slots) || slots.length > 18) throw Error('Add up to 18 daily care times.');
  const seen = new Set();
  return slots.map(slot => {
    if (!['feeding', 'walk', 'medication'].includes(slot?.type)) throw Error('Choose a care activity.');
    const key = slot.type + ':' + slot.time;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(slot.time) || seen.has(key)) {
      throw Error('Choose a time for each activity and remove duplicates.');
    }
    if (slot.type === 'medication' && medicationConfirmed !== true) {
      throw Error('Confirm the medication schedule before saving.');
    }
    seen.add(key);
    return {type: slot.type, time: slot.time};
  });
}

async function storedSchedules(db) {
  const {rows} = await db.query(`
    SELECT stay_id AS "stayId", dog_id AS "dogId", revision, slots
    FROM sample_care_schedules ORDER BY position
  `);
  return rows.map(row => ({...row, slots: row.slots.map(({type, time}) => ({type, time}))}));
}

export async function startCareSchedulePilot(db, sheet, sampleStays) {
  const dogsByStay = new Map(sampleStays.map(({stayId, dogId}) => [stayId, dogId]));
  function checkIdentity(stayId, dogId) {
    if (!/^sample-[a-z0-9-]+$/.test(stayId) || !/^sample-[a-z0-9-]+$/.test(dogId) ||
        dogsByStay.get(stayId) !== dogId) throw Error('Choose a valid sample stay and pet.');
  }

  const original = await sheet.readRows();
  if (!sameRow(original[0], scheduleHeaders)) throw Error('Care schedule headers need review.');
  await db.transaction(async tx => {
    await tx.exec(schema);
    for (const row of original.slice(1)) {
      if (row.length !== 4) throw Error('Care schedule row needs review.');
      const [stayId, dogId, revision, rawSlots] = row;
      checkIdentity(stayId, dogId);
      const slots = normalizeSlots(JSON.parse(rawSlots), true);
      await tx.query('INSERT INTO sample_care_schedules (stay_id, dog_id, revision, slots) VALUES ($1, $2, $3, $4)',
        [stayId, dogId, revision, JSON.stringify(slots)]);
    }
    await tx.query("INSERT INTO sample_care_schedule_state VALUES (true, 'postgres', $1)", [JSON.stringify(original)]);
  });

  let rollbackInProgress = false;
  return {
    list: () => storedSchedules(db),
    async save({stayId, dogId, expectedRevision = '', slots, medicationConfirmed}) {
      checkIdentity(stayId, dogId);
      const normalized = normalizeSlots(slots, medicationConfirmed);
      return db.transaction(async tx => {
        const {rows: [state]} = await tx.query('SELECT mode FROM sample_care_schedule_state FOR UPDATE');
        if (state.mode !== 'postgres') throw Error('Sample PostgreSQL writes are paused or closed.');
        const {rows: [previous]} = await tx.query('SELECT revision FROM sample_care_schedules WHERE stay_id = $1', [stayId]);
        if (expectedRevision !== (previous?.revision ?? '')) throw Error('The care schedule changed. Reload before saving.');
        const revision = randomUUID();
        await tx.query(`
          INSERT INTO sample_care_schedules (stay_id, dog_id, revision, slots) VALUES ($1, $2, $3, $4)
          ON CONFLICT (stay_id) DO UPDATE SET revision = EXCLUDED.revision, slots = EXCLUDED.slots
        `, [stayId, dogId, revision, JSON.stringify(normalized)]);
        return {stayId, dogId, revision, slots: normalized};
      });
    },
    async rollbackToSheets() {
      if (rollbackInProgress) throw Error('Sample rollback is already running.');
      rollbackInProgress = true;
      try {
        const {mode, original_rows: checkpoint, schedules} = await db.transaction(async tx => {
          const {rows: [state]} = await tx.query('SELECT mode, original_rows FROM sample_care_schedule_state FOR UPDATE');
          if (state.mode !== 'sheets') await tx.query("UPDATE sample_care_schedule_state SET mode = 'restoring'");
          return {...state, schedules: await storedSchedules(tx)};
        });

        const target = [scheduleHeaders, ...schedules.map(({stayId, dogId, revision, slots}, index) => {
          const original = checkpoint[index + 1];
          return original?.[2] === revision ? original : [stayId, dogId, revision, JSON.stringify(slots)];
        })];
        const current = await sheet.readRows();
        if (mode === 'sheets') {
          if (!sameRow(target, current)) throw Error('Sample rollback already finished and Sheets has newer data.');
          return {rowsVerified: schedules.length};
        }
        if (!sameRow(current[0], scheduleHeaders) || current.length > target.length ||
            target.some((row, index) => !sameRow(row, current[index]) && !sameRow(checkpoint[index], current[index]))) {
          throw Error('Sample Sheets rows changed unexpectedly. Review before retrying.');
        }
        for (const [index, row] of target.entries()) {
          if (!sameRow(row, current[index])) await sheet.writeRow(index + 1, row);
        }
        if (!sameRow(target, await sheet.readRows())) throw Error('Sample Sheets restore did not verify.');
        await db.query("UPDATE sample_care_schedule_state SET mode = 'sheets'");
        return {rowsVerified: schedules.length};
      } finally {
        rollbackInProgress = false;
      }
    }
  };
}
