/**
 * Spec adapter: the Zod schemas, enums, field types, entity ids and foreign
 * keys are derived from the spec alone, and overlay fields get the same
 * treatment as base ones (optional when added to a base file).
 * https://github.com/OpenRailAssociation/gtfs-zone-editor/blob/main/docs/architecture.md#spec-overlays
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  deriveGTFSEntityIdFields,
  deriveGTFSEnums,
  deriveGTFSFieldSpecs,
  deriveGTFSFieldTypes,
  deriveGTFSFileInfos,
  deriveGTFSForeignKeys,
  deriveGTFSSchemas,
} from '../src/gtfs/spec/adapter';
import { GTFS_FIELD_TYPE_METADATA } from '../src/gtfs/spec/field-types';
import { baseGtfsSpec, gtfsSpec } from '../src/gtfs/spec/gtfs-spec';
import type { GTFSSpec } from '../src/gtfs/spec/types';

const spec: GTFSSpec = {
  specVersion: 'test',
  files: [
    {
      filename: 'things.txt',
      presence: 'Required',
      description: 'Things.',
      fields: [
        {
          name: 'thing_id',
          type: 'Unique ID',
          presence: 'Required',
          description: 'Id.',
          isEntityId: true,
        },
        {
          name: 'kind',
          type: 'Enum',
          presence: 'Optional',
          description: 'Kind.',
          enumValues: [
            { value: 0, label: 'A', description: 'a' },
            { value: 1, label: 'B', description: 'b' },
          ],
        },
        {
          name: 'code',
          type: 'Enum',
          presence: 'Required',
          description: 'Code.',
          enumValues: [{ value: 'x', label: 'X', description: 'x' }],
        },
        {
          name: 'count',
          type: 'Non-negative integer',
          presence: 'Required',
          description: 'Count.',
        },
        {
          name: 'color',
          type: 'Color',
          presence: 'Optional',
          description: 'Color.',
          allowEmpty: true,
        },
        {
          name: 'parent_id',
          type: 'Foreign ID referencing `things.thing_id`',
          presence: 'Optional',
          description: 'Parent.',
          foreignKey: [{ file: 'things.txt', field: 'thing_id' }],
        },
        {
          name: 'note',
          type: 'Text or URL or Email or Phone number',
          presence: 'Optional',
          description: 'Note.',
        },
      ],
    },
    {
      filename: 'others.txt',
      presence: 'Optional',
      description: 'Others.',
      fields: [
        {
          name: 'kind',
          type: 'Enum',
          presence: 'Optional',
          description: 'Other kind.',
          enumValues: [{ value: 9, label: 'Z', description: 'z' }],
        },
      ],
    },
    {
      filename: 'shapes.geojson',
      format: 'geojson',
      presence: 'Optional',
      description: 'Shapes.',
    },
  ],
};

describe('deriveGTFSSchemas', () => {
  const schemas = deriveGTFSSchemas(spec, GTFS_FIELD_TYPE_METADATA);
  const things = schemas['things.txt'];
  const valid = { thing_id: 't1', code: 'x', count: 3 };

  it('builds one schema per CSV file and none for GeoJSON', () => {
    expect(Object.keys(schemas)).toEqual(['things.txt', 'others.txt']);
  });

  it('requires Required fields and leaves the rest optional', () => {
    expect(things.safeParse(valid).success).toBe(true);
    expect(things.safeParse({ code: 'x', count: 3 }).success).toBe(false);
  });

  it('types an all-numeric enum as a number, otherwise a string', () => {
    expect(things.safeParse({ ...valid, kind: 1 }).success).toBe(true);
    expect(things.safeParse({ ...valid, kind: '1' }).success).toBe(false);
    expect(things.safeParse({ ...valid, code: 1 }).success).toBe(false);
  });

  it("applies the field type's validator", () => {
    expect(things.safeParse({ ...valid, count: -1 }).success).toBe(false);
    expect(things.safeParse({ ...valid, color: 'FF0000' }).success).toBe(true);
    expect(things.safeParse({ ...valid, color: 'red' }).success).toBe(false);
  });

  it('accepts an empty string only where allowEmpty is set', () => {
    expect(things.safeParse({ ...valid, color: '' }).success).toBe(true);
    expect(things.safeParse({ ...valid, count: '' }).success).toBe(false);
  });

  it('falls back through the type string for compound types', () => {
    expect(things.safeParse({ ...valid, parent_id: 't0' }).success).toBe(true);
    expect(things.safeParse({ ...valid, note: 'a@b.c' }).success).toBe(true);
  });

  it('carries the spec description on each field', () => {
    const kind = things.shape.kind as z.ZodOptional<z.ZodNumber>;
    expect((things.shape.count as z.ZodNumber).description).toBe('Count.');
    expect(kind.unwrap().description).toBe('Kind.');
  });
});

describe('derived lookups', () => {
  it('maps each file to its entity id field', () => {
    expect(deriveGTFSEntityIdFields(spec)).toEqual({
      'things.txt': 'thing_id',
    });
  });

  it('projects the verbatim type strings', () => {
    const types = deriveGTFSFieldTypes(spec);
    expect(types['things.txt'].parent_id).toBe(
      'Foreign ID referencing `things.thing_id`'
    );
    expect(types['shapes.geojson']).toBeUndefined();
  });

  it('keeps the first enum of a field name', () => {
    const enums = deriveGTFSEnums(spec);
    expect(Object.keys(enums)).toEqual(['kind', 'code']);
    expect(enums.kind.map((v) => v.value)).toEqual([0, 1]);
  });

  it('lists every declared foreign key', () => {
    expect(deriveGTFSForeignKeys(spec)).toEqual([
      {
        file: 'things.txt',
        field: 'parent_id',
        targets: [{ file: 'things.txt', field: 'thing_id' }],
      },
    ]);
  });

  it('indexes field specs by file and name', () => {
    const specs = deriveGTFSFieldSpecs(spec);
    expect(specs['others.txt'].kind.description).toBe('Other kind.');
  });

  it('gives a file without a schema z.any()', () => {
    const infos = deriveGTFSFileInfos(
      spec,
      deriveGTFSSchemas(spec, GTFS_FIELD_TYPE_METADATA)
    );
    expect(infos.map((i) => i.filename)).toEqual([
      'things.txt',
      'others.txt',
      'shapes.geojson',
    ]);
    expect(infos[2].schema.safeParse({ any: 'thing' }).success).toBe(true);
  });
});

describe('adapter over gtfsSpec', () => {
  const schemas = deriveGTFSSchemas(gtfsSpec, GTFS_FIELD_TYPE_METADATA);
  const baseFiles = new Set(baseGtfsSpec.files.map((f) => f.filename));

  it('builds a schema for every CSV file, overlay files included', () => {
    const csv = gtfsSpec.files.filter((f) => f.format !== 'geojson');
    expect(Object.keys(schemas).sort()).toEqual(
      csv.map((f) => f.filename).sort()
    );
  });

  it('makes every overlay field on a base file optional', () => {
    let count = 0;
    for (const file of gtfsSpec.files) {
      if (!baseFiles.has(file.filename)) {
        continue;
      }
      for (const field of file.fields ?? []) {
        if (field.origin === undefined) {
          continue;
        }
        const entry = schemas[file.filename].shape[field.name];
        expect(entry, `${file.filename} ${field.name}`).toBeInstanceOf(
          z.ZodOptional
        );
        count++;
      }
    }
    expect(count).toBeGreaterThan(0);
  });

  it('includes overlay enum values in the derived enums', () => {
    const enums = deriveGTFSEnums(gtfsSpec);
    const overlay = Object.values(enums)
      .flat()
      .filter((v) => 'origin' in v && v.origin !== undefined);
    expect(overlay.length).toBeGreaterThan(0);
  });
});
