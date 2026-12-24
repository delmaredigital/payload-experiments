import { is, Table } from 'drizzle-orm'
import { getTableConfig, isPgEnum } from 'drizzle-orm/pg-core'
import { describe, expect, test } from 'vitest'
import { TABLES, COLUMNS, ENUMS } from '../../src/db/names.js'
import * as schema from '../_fixtures/generated-schema.js'

const pluginTable = (name: string) => /^_?xp_/.test(name)
const tables = Object.values(schema).filter(value => is(value, Table)).map(table => getTableConfig(table))
const pluginTables = tables.filter(table => pluginTable(table.name))
const enumNames = Object.values(schema).flatMap(value => isPgEnum(value) && /^enum__?xp_/.test(value.enumName) ? [value.enumName] : [])

describe('SQL identifiers match the generated Payload schema', () => {
  test('every plugin table, column and enum is represented, with no invented identifiers', () => {
    // Pin exclusions for the host fixture and Payload core so a plugin enum cannot silently escape the prefix check.
    expect(Object.values(schema).flatMap(value => isPgEnum(value) && !/^enum__?xp_/.test(value.enumName) ? [value.enumName] : []).sort())
      .toEqual([
        'enum__fixture_pages_v_blocks_xp_experiment_slots_slot',
        'enum__fixture_pages_v_version_status',
        'enum_fixture_pages_blocks_xp_experiment_slots_slot',
        'enum_fixture_pages_status',
        'enum_payload_llm_instructions_entity_type',
      ].sort())
    expect(Object.values(TABLES).sort()).toEqual(pluginTables.map(table => table.name).sort())
    for (const key of Object.keys(TABLES) as Array<keyof typeof TABLES>) {
      const table = pluginTables.find(table => table.name === TABLES[key])
      expect(table, TABLES[key]).toBeDefined()
      expect(Object.values(COLUMNS[key]).sort(), TABLES[key]).toEqual(table!.columns.map(column => column.name).sort())
    }
    expect(Object.values(ENUMS).sort()).toEqual(enumNames.sort())
  })

  test('only Tests retain plugin version tables on Payload 4', () => {
    const versionTables = pluginTables.map(table => table.name).filter(name => /^_xp_.*_v(?:$|_)/.test(name))
    expect(versionTables.sort()).toEqual([
      '_xp_experiments_v',
      '_xp_experiments_v_rels',
      '_xp_experiments_v_version_arms',
      '_xp_experiments_v_version_schedule_windows',
      '_xp_experiments_v_version_targeting',
      '_xp_experiments_v_version_targeting_arms',
    ])
  })

  test('events dedupe_key is varchar with the unique index needed by ON CONFLICT', () => {
    const events = getTableConfig(schema.xp_events)
    expect(schema.xp_events.dedupeKey.name).toBe(COLUMNS.events.dedupeKey)
    expect(schema.xp_events.dedupeKey.getSQLType()).toBe('varchar')
    expect(events.indexes.some(index => index.config.unique && index.config.columns.length === 1 &&
      'name' in index.config.columns[0]! && index.config.columns[0].name === COLUMNS.events.dedupeKey,
    )).toBe(true)
  })

  test('state is xp_state with timestamps; hasMany metrics live in xp_experiments_rels', () => {
    expect(getTableConfig(schema.xp_state).name).toBe(TABLES.state)
    expect(COLUMNS.state).toMatchObject({ createdAt: 'created_at', updatedAt: 'updated_at' })
    const rels = getTableConfig(schema.xp_experiments_rels)
    expect(rels.name).toBe(TABLES.experimentsRels)
    expect(rels.columns.map(column => column.name)).toEqual(['id', 'order', 'parent_id', 'path', 'xp_metrics_id'])
    const foreignKeys = rels.foreignKeys.map(key => key.reference())
    expect(foreignKeys.some(key => key.foreignTable === schema.xp_metrics)).toBe(true)
    expect(foreignKeys.some(key => key.foreignTable === schema.xp_experiments)).toBe(true)
    expect(Object.values(COLUMNS.experiments)).not.toContain('metrics_secondary_id')
    expect(Object.values(COLUMNS.experiments)).not.toContain('metrics_guardrails_id')
    // The two hasMany fields use the relation path, not separate scalar columns.
    expect(schema.relations_xp_experiments).toBeDefined()
  })

  test('array children cascade and store their public row id apart from a serial key', () => {
    const arms = getTableConfig(schema.xp_experiments_arms)
    expect(arms.foreignKeys[0]?.onDelete).toBe('cascade')
    // Payload 4 beta.14 moved the public row id to _uuid; SQL must not read `id` as a row's public id.
    expect(schema.xp_experiments_arms.id.getSQLType()).toBe('serial')
    expect(schema.xp_experiments_arms._uuid.getSQLType()).toBe('varchar')
    expect(schema._xp_experiments_v_version_arms.id.getSQLType()).toBe('serial')
  })

  test('phase, snapshot and event experiment relationships are nullable', () => {
    for (const column of [schema.xp_phases.experiment, schema.xp_results_snapshots.experiment, schema.xp_events.experiment]) {
      expect(column.name).toBe('experiment_id')
      expect(column.notNull).toBe(false)
    }
  })

  test('legacy experiment rows may have null claim dates', () => {
    expect(schema.xp_experiments.claimFrom.notNull).toBe(false)
    expect(schema.xp_experiments.claimTo.notNull).toBe(false)
  })
})

test('Experiment block reuses host block tables with no _2 table or unique slot index', () => {
  expect(tables.filter(t => /_2$/.test(t.name))).toEqual([])
  const slots = tables.filter(t => t.name.includes('slots'))
  expect(slots.length).toBeGreaterThanOrEqual(2)
  expect(slots.flatMap(t => t.indexes).filter(i => i.config.unique && i.config.columns.some(c => 'name' in c && c.name === 'slot'))).toEqual([])
})
