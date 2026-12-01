import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  gtfsRtSpec,
  rtEnum,
  rtEnumValues,
  rtField,
  rtMessage,
} from '../src/gtfs/rt-spec/index';
import { baseGtfsSpec } from '../src/gtfs/spec/gtfs-spec';
import { deriveGTFSFieldSpecs } from '../src/gtfs/spec/adapter';
import {
  compare,
  parseReference,
  REFERENCE_PATH,
} from '../scripts/check-rt-spec';

const SCALARS = new Set([
  'string',
  'bool',
  'uint32',
  'uint64',
  'int32',
  'int64',
  'float',
  'double',
]);

const allFields = gtfsRtSpec.messages.flatMap((m) =>
  m.fields.map((f) => ({ message: m.name, field: f }))
);

describe('rt-spec lookups', () => {
  it('finds a message, a field and an enum by name', () => {
    assert.equal(rtMessage('Position')?.fields.length, 5);
    assert.equal(rtField('VehiclePosition', 'odometer'), undefined);
    assert.equal(rtField('Position', 'odometer')?.type, 'double');
    assert.equal(rtEnum('WheelchairBoarding')?.values.length, 3);
    assert.equal(rtMessage('Nope'), undefined);
  });

  it('qualifies the two ScheduleRelationship enums by message', () => {
    assert.equal(rtEnum('ScheduleRelationship'), undefined);
    assert.deepEqual(rtEnumValues('StopTimeUpdate.ScheduleRelationship'), [
      'SCHEDULED',
      'SKIPPED',
      'NO_DATA',
      'UNSCHEDULED',
    ]);
    assert.ok(
      rtEnumValues('TripDescriptor.ScheduleRelationship').includes('DUPLICATED')
    );
  });

  it('throws on an unknown enum', () => {
    assert.throws(() => rtEnumValues('Nope'), /no enum named Nope/);
  });
});

describe('rt-spec data', () => {
  it('matches the reference, every section declared', () => {
    const sections = parseReference(readFileSync(REFERENCE_PATH, 'utf8'));
    const findings = compare(sections, new Set()).map(
      (f) => `${f.owner}.${f.member ?? ''} ${f.aspect}`
    );
    assert.deepEqual(findings, ['FeedEntity.trip_modifications type']);
  });

  it('types every field as a scalar, a message or an enum', () => {
    const messages = new Set(gtfsRtSpec.messages.map((m) => m.name));
    const enums = new Set(
      gtfsRtSpec.enums.map((e) => e.name.slice(e.name.lastIndexOf('.') + 1))
    );
    for (const { message, field } of allFields) {
      assert.ok(
        SCALARS.has(field.type) ||
          messages.has(field.type) ||
          enums.has(field.type),
        `${message}.${field.name}: ${field.type}`
      );
    }
  });

  it('gives every enum-typed field an enumName that resolves', () => {
    const enumTypes = new Set(
      gtfsRtSpec.enums.map((e) => e.name.slice(e.name.lastIndexOf('.') + 1))
    );
    for (const { message, field } of allFields) {
      if (!enumTypes.has(field.type)) {
        continue;
      }
      assert.ok(field.enumName, `${message}.${field.name} has no enumName`);
      assert.ok(
        rtEnum(field.enumName),
        `${message}.${field.name}: ${field.enumName}`
      );
    }
  });

  it('points every gtfsField at a schedule field', () => {
    const schedule = deriveGTFSFieldSpecs(baseGtfsSpec);
    for (const { message, field } of allFields) {
      if (!field.gtfsField) {
        continue;
      }
      const { file, field: column } = field.gtfsField;
      assert.ok(
        schedule[file]?.[column],
        `${message}.${field.name}: ${file} ${column}`
      );
    }
  });

  it('labels every enum value', () => {
    for (const e of gtfsRtSpec.enums) {
      for (const v of e.values) {
        assert.ok(v.label.trim(), `${e.name}.${v.value}`);
      }
    }
  });
});
