/**
 * Row keys come from the spec: every table in `gtfsSpec` (base plus overlay)
 * has exactly one key in `GTFS_PRIMARY_KEYS`, built from its `primaryKey` as
 * the reference states it.
 * https://github.com/gtfs-zone/gtfs-zone-web-common/blob/main/reference/README.md
 */

import { describe, expect, it } from 'vitest';
import { gtfsSpec } from '../src/gtfs/spec/gtfs-spec';
import {
  GTFS_PRIMARY_KEYS,
  getGTFSPrimaryKey,
  getNaturalKeyField,
} from '../src/gtfs/spec/primary-keys';

describe('GTFS_PRIMARY_KEYS', () => {
  it('has one key per spec file, in spec order', () => {
    expect(GTFS_PRIMARY_KEYS.map((k) => k.tableName)).toEqual(
      gtfsSpec.files.map((f) => f.filename.replace(/\.(txt|geojson)$/, ''))
    );
  });

  it('keeps each listed key field as the spec names it', () => {
    for (const file of gtfsSpec.files) {
      const key = getGTFSPrimaryKey(file.filename.replace(/\.\w+$/, ''));
      const names = new Set(file.fields?.map((f) => f.name));
      for (const field of key?.fields ?? []) {
        expect(names, `${file.filename} ${field}`).toContain(field);
      }
      if (Array.isArray(file.primaryKey) && key?.type !== 'all_fields') {
        expect(key?.fields).toEqual(file.primaryKey);
      }
    }
  });

  it('keys a table on one Required field as natural', () => {
    expect(getGTFSPrimaryKey('stops')).toEqual({
      tableName: 'stops',
      fields: ['stop_id'],
      type: 'natural',
    });
    expect(getNaturalKeyField('stops')).toBe('stop_id');
  });

  it('keys a table on several fields as composite', () => {
    expect(getGTFSPrimaryKey('stop_times')).toEqual({
      tableName: 'stop_times',
      fields: ['trip_id', 'stop_sequence'],
      type: 'composite',
    });
    expect(getNaturalKeyField('stop_times')).toBeNull();
  });

  it('keys a `*` table on all fields', () => {
    expect(getGTFSPrimaryKey('fare_rules')).toEqual({
      tableName: 'fare_rules',
      fields: [],
      type: 'all_fields',
    });
  });

  it('keys a single Optional key field (attributions) on all fields', () => {
    expect(getGTFSPrimaryKey('attributions')?.type).toBe('all_fields');
    expect(getNaturalKeyField('attributions')).toBeNull();
  });

  it('marks feed_info and locations.geojson as single-row', () => {
    for (const table of ['feed_info', 'locations']) {
      expect(getGTFSPrimaryKey(table)).toEqual({
        tableName: table,
        fields: [],
        type: 'none',
        singleRow: true,
      });
    }
  });

  it('includes the overlay files', () => {
    expect(getGTFSPrimaryKey('ticketing_identifiers')).toEqual({
      tableName: 'ticketing_identifiers',
      fields: ['agency_id', 'stop_id'],
      type: 'composite',
    });
  });

  it('returns null for an unknown table', () => {
    expect(getGTFSPrimaryKey('nope')).toBeNull();
    expect(getNaturalKeyField('nope')).toBeNull();
  });
});
