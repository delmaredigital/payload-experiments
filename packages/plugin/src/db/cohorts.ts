import type { FrozenCohortRule } from '../cohorts/rule.js'
import { inactiveIntervals } from '../schedule/activeTime.js'
import type { ActiveSpec, RoundTiming } from '../schedule/types.js'
import type { ResultsPhase } from './snapshots.js'
import type { DocId, UnitType } from '../types/contracts.js'
import { cohortIdentitySet } from './cohortMembership.js'
import { ResultsBudgetError, type Executor } from './executor.js'
import { COLUMNS, TABLES } from './names.js'
import { qualifiedTable, quoteIdentifier as q } from './sql.js'

const e = COLUMNS.events
const m = COLUMNS.cohortMembers
const c = COLUMNS.cohorts
const p = COLUMNS.phases
const x = COLUMNS.experiments
const BATCH_SIZE = 10_000

export type CohortSource = { phase: ResultsPhase; unitType: UnitType }
export type CohortRegistry = { key: string; rule: Omit<FrozenCohortRule, 'include'>; closed: boolean; members: number; builtAt: string }

type ExposureQuery = { experiment: DocId; phase: number; to: Date; from?: Date; inactive: Array<{ from: Date; to: Date }> }

/** Exclude the same half-open intervals from cohort membership and results. */
export function inactiveRangesPredicate(column: string, fromParam: string, toParam: string): string {
  return `NOT EXISTS (SELECT 1 FROM unnest(${fromParam}::timestamptz[], ${toParam}::timestamptz[]) g(f, t)
    WHERE ${column} >= g.f AND ${column} < g.t)`
}

/** Append the bound inactive ranges to the results query. */
export function inactiveTimeFilter(spec: ActiveSpec, pauses: NonNullable<RoundTiming['pauses']>, range: { from: Date; to: Date }, params: unknown[], alias?: string): string {
  const intervals = inactiveIntervals(spec, pauses, range)
  if (intervals.length === 0) return 'TRUE'
  const starts = params.push(intervals.map(interval => interval.from.toISOString()))
  const ends = params.push(intervals.map(interval => interval.to.toISOString()))
  const ts = `${alias === undefined ? '' : `${q(alias)}.`}${q(e.ts)}`
  return inactiveRangesPredicate(ts, `$${starts}`, `$${ends}`)
}

function exposureFilter(exec: Executor, offset = 0) {
  return `FROM ${qualifiedTable(exec, TABLES.events)}
    WHERE ${q(e.experimentId)} = $${offset + 1} AND ${q(e.phase)} = $${offset + 2} AND ${q(e.type)} = 'exposure'
      AND ${q(e.ts)} < $${offset + 3} AND ${q(e.ts)} >= $${offset + 6} AND ${inactiveRangesPredicate(q(e.ts), `$${offset + 4}`, `$${offset + 5}`)}`
}

function exposureParams({ experiment, phase, from, to, inactive }: ExposureQuery) {
  return [experiment, phase, to.toISOString(), inactive.map(g => g.from.toISOString()), inactive.map(g => g.to.toISOString()), from?.toISOString() ?? '-infinity']
}

export async function sourceExposureCount(exec: Executor, query: ExposureQuery): Promise<number> {
  const { rows } = await exec.query<{ exposure_count: number }>(`SELECT count(*) AS exposure_count ${exposureFilter(exec)}`, exposureParams(query))
  return rows[0]!.exposure_count
}

export async function hasExposure(exec: Executor, query: ExposureQuery): Promise<boolean> {
  const { rows } = await exec.query<{ present: boolean }>(`SELECT EXISTS (SELECT 1 ${exposureFilter(exec)}) AS present`, exposureParams(query))
  return rows[0]?.present === true
}

export async function cohortExposureUnits(exec: Executor, query: ExposureQuery) {
  const { rows } = await exec.query<{ unitId: string; arm: string; firstTs: string }>(`SELECT ${q(e.unitId)} AS "unitId",
    min(${q(e.arm)}) AS arm, min(${q(e.ts)}) AS "firstTs" ${exposureFilter(exec)}
    GROUP BY ${q(e.unitId)} HAVING count(DISTINCT ${q(e.arm)}) = 1 AND count(${q(e.arm)}) = count(*)`, exposureParams(query))
  return rows
}

async function replaceMembers(exec: Executor, key: string, now: Date, desired: string, params: unknown[] = []): Promise<number> {
  const members = qualifiedTable(exec, TABLES.cohortMembers)
  const { rows } = await exec.query<{ member_count: number }>(`WITH desired AS MATERIALIZED (${desired}),
    present AS (
      INSERT INTO ${members} AS m (${q(m.cohortKey)}, ${q(m.unitId)}, ${q(m.builtAt)}, ${q(m.enteredAt)})
      SELECT $1, unit_id, $2, $2 FROM desired
      ON CONFLICT (${q(m.cohortKey)}, ${q(m.unitId)}) DO UPDATE SET
        ${q(m.builtAt)} = excluded.${q(m.builtAt)}, ${q(m.updatedAt)} = excluded.${q(m.builtAt)},
        ${q(m.enteredAt)} = CASE WHEN m.${q(m.exitedAt)} IS NULL THEN m.${q(m.enteredAt)} ELSE excluded.${q(m.enteredAt)} END,
        ${q(m.exitedAt)} = NULL
      RETURNING 1
    ), exited AS (
      UPDATE ${members} m SET ${q(m.exitedAt)} = $2, ${q(m.updatedAt)} = $2
      WHERE m.${q(m.cohortKey)} = $1 AND m.${q(m.exitedAt)} IS NULL
        AND NOT EXISTS (SELECT 1 FROM desired d WHERE d.unit_id = m.${q(m.unitId)})
    ) SELECT count(*) AS member_count FROM present`, [key, now.toISOString(), ...params])
  return rows[0]!.member_count
}

export function replaceExposureCohort(exec: Executor, key: string, now: Date, query: ExposureQuery, arms: readonly string[]) {
  return replaceMembers(exec, key, now, `SELECT ${q(e.unitId)} AS unit_id ${exposureFilter(exec, 2)}
    GROUP BY ${q(e.unitId)} HAVING count(DISTINCT ${q(e.arm)}) = 1 AND count(${q(e.arm)}) = count(*) AND min(${q(e.arm)})::text  = ANY($9::text[])`,
  [...exposureParams(query), arms])
}

export async function replaceGoalCohort(exec: Executor, key: string, now: Date, ids: readonly string[]) {
  // One staging table per transaction. Multiple goal rules in Start reuse it.
  await exec.query('CREATE TEMP TABLE IF NOT EXISTS xp_cohort_desired (unit_id text PRIMARY KEY) ON COMMIT DROP')
  await exec.query('TRUNCATE pg_temp.xp_cohort_desired')
  for (let offset = 0; offset < ids.length; offset += BATCH_SIZE) {
    await exec.query('INSERT INTO pg_temp.xp_cohort_desired SELECT unnest($1::text[])', [ids.slice(offset, offset + BATCH_SIZE)])
  }
  return replaceMembers(exec, key, now, 'SELECT unit_id FROM pg_temp.xp_cohort_desired')
}

const registryColumns = `${q(c.cohortKey)} AS key, ${q(c.rule)}, ${q(c.closed)}, ${q(c.members)}, ${q(c.builtAt)} AS "builtAt"`
export async function readCohort(exec: Executor, key: string): Promise<CohortRegistry | undefined> {
  const { rows } = await exec.query<CohortRegistry>(`SELECT ${registryColumns} FROM ${qualifiedTable(exec, TABLES.cohorts)}
    WHERE ${q(c.cohortKey)} = $1 AND ${q(c.state)} = 'ready'`, [key])
  return rows[0]
}

export async function writeCohort(exec: Executor, rule: FrozenCohortRule, { closed, members, now }: { closed: boolean; members: number; now: Date }) {
  const { include: _include, ...criteria } = rule
  await exec.query(`INSERT INTO ${qualifiedTable(exec, TABLES.cohorts)} (${q(c.cohortKey)}, ${q(c.rule)}, ${q(c.state)},
    ${q(c.closed)}, ${q(c.members)}, ${q(c.builtAt)}) VALUES ($1, $2::jsonb, 'ready', $3, $4, $5)
    ON CONFLICT (${q(c.cohortKey)}) DO UPDATE SET ${q(c.closed)} = excluded.${q(c.closed)},
      ${q(c.members)} = excluded.${q(c.members)}, ${q(c.builtAt)} = excluded.${q(c.builtAt)}, ${q(c.updatedAt)} = excluded.${q(c.builtAt)}`,
  [rule.key, JSON.stringify(criteria), closed, members, now.toISOString()])
}

export async function readCohortSource(exec: Executor, experiment: DocId, phase: number | 'latest'): Promise<CohortSource | undefined> {
  const params = phase === 'latest' ? [experiment] : [experiment, phase]
  const { rows } = await exec.query<CohortSource>(`SELECT e.${q(x.unitType)} AS "unitType",
    jsonb_build_object('experiment', p.${q(p.experimentId)}, 'phase', p.${q(p.phase)}, 'phaseKind', p.${q(p.phaseKind)},
      'startedAt', p.${q(p.startedAt)}, 'endedAt', p.${q(p.endedAt)}, 'seed', p.${q(p.seed)}, 'arms', p.${q(p.arms)},
      'allocation', p.${q(p.allocation)}, 'metricDefinitions', p.${q(p.metricDefinitions)}, 'analysis', p.${q(p.analysis)},
      'targeting', p.${q(p.targeting)}, 'schedule', p.${q(p.schedule)}, 'pauses', p.${q(p.pauses)}) AS phase
    FROM ${qualifiedTable(exec, TABLES.phases)} p
    JOIN ${qualifiedTable(exec, TABLES.experiments)} e ON e.${q(x.id)} = p.${q(p.experimentId)}
    WHERE p.${q(p.experimentId)} = $1 AND p.${q(p.phaseKind)} = 'test'
    ${phase === 'latest' ? '' : `AND p.${q(p.phase)} = $2`}
    ORDER BY p.${q(p.phase)} DESC LIMIT 1`, params)
  return rows[0]
}

/** Managers may see the latest test round's dates and number. Frozen settings
 * and snapshots are still read through Payload under readResults. */
export async function latestCohortRounds(exec: Executor, ids: DocId[]) {
  if (!ids.length) return []
  const p = COLUMNS.phases
  const { rows } = await exec.query<{ id: DocId; phase: number; startedAt: string | Date; endedAt: string | Date | null }>(
    `SELECT DISTINCT ON (${q(p.experimentId)}) ${q(p.experimentId)} AS id, ${q(p.phase)} AS phase,
      ${q(p.startedAt)} AS "startedAt", ${q(p.endedAt)} AS "endedAt"
    FROM ${qualifiedTable(exec, TABLES.phases)}
    WHERE ${q(p.experimentId)} = ANY($1) AND ${q(p.phaseKind)} = 'test'
    ORDER BY ${q(p.experimentId)}, ${q(p.phase)} DESC`, [ids])
  return rows
}

export async function cohortDependencies(exec: Executor, experiment: DocId): Promise<string[]> {
  const t = COLUMNS.experimentsTargeting
  const { rows } = await exec.query<{ source: string }>(`SELECT t.${q(t.sourceExperimentId)}::text AS source
    FROM ${qualifiedTable(exec, TABLES.experimentsTargeting)} t
    WHERE t.${q(t._parentId)} = $1 AND t.${q(t.kind)} = 'cohort' AND t.${q(t.sourceExperimentId)} IS NOT NULL
    UNION SELECT targeting.rule->>'experiment'
    FROM ${qualifiedTable(exec, TABLES.experiments)} e JOIN ${qualifiedTable(exec, TABLES.phases)} p
      ON p.${q(p.experimentId)} = e.${q(x.id)} AND p.${q(p.phase)} = e.${q(x.phase)},
      jsonb_array_elements(p.${q(p.targeting)}) AS targeting(rule)
    WHERE e.${q(x.id)} = $1 AND targeting.rule->>'kind' = 'cohort' AND targeting.rule->>'experiment' IS NOT NULL`, [experiment])
  return rows.map(row => row.source)
}

function references(exec: Executor) {
  return `SELECT DISTINCT targeting.rule->>'key' AS key FROM ${qualifiedTable(exec, TABLES.experiments)} e
    JOIN ${qualifiedTable(exec, TABLES.phases)} p ON p.${q(p.experimentId)} = e.${q(x.id)} AND p.${q(p.phase)} = e.${q(x.phase)},
    jsonb_array_elements(p.${q(p.targeting)}) AS targeting(rule) WHERE e.${q(x.status)} IN ('running', 'paused', 'decided')
    AND targeting.rule->>'kind' = 'cohort' AND targeting.rule->>'key' IS NOT NULL`
}

export async function referencedCohortKeys(exec: Executor): Promise<string[]> {
  const { rows } = await exec.query<{ key: string }>(references(exec))
  return rows.map(row => row.key)
}

export async function cohortIsReferenced(exec: Executor, key: string): Promise<boolean> {
  const { rows } = await exec.query<{ present: boolean }>(`SELECT $1::text IN (${references(exec)}) AS present`, [key])
  return rows[0]?.present === true
}

export async function refreshableCohortKeys(exec: Executor): Promise<string[]> {
  const { rows } = await exec.query<{ key: string }>(`SELECT ${q(c.cohortKey)} AS key FROM ${qualifiedTable(exec, TABLES.cohorts)}
    WHERE ${q(c.closed)} IS NOT TRUE AND ${q(c.cohortKey)} IN (${references(exec)})
    ORDER BY ${q(c.builtAt)}, ${q(c.cohortKey)}`)
  return rows.map(row => row.key)
}

function sweepPredicate(exec: Executor) {
  return `(r.${q(c.builtAt)} < $1 AND r.${q(c.cohortKey)} NOT IN (${references(exec)}))
    OR NOT EXISTS (SELECT 1 FROM ${qualifiedTable(exec, TABLES.phases)} p
      WHERE p.${q(p.experimentId)}::text = r.${q(c.rule)}->>'experiment'
      AND p.${q(p.phase)} = (r.${q(c.rule)}->>'phase')::numeric
      AND (p.${q(p.endedAt)} IS NULL OR p.${q(p.endedAt)} >= $2))`
}

export async function sweepableCohortKeys(exec: Executor, stale: Date, cutoff: Date): Promise<string[]> {
  const { rows } = await exec.query<{ key: string }>(`SELECT r.${q(c.cohortKey)} AS key FROM ${qualifiedTable(exec, TABLES.cohorts)} r
    WHERE ${sweepPredicate(exec)} ORDER BY r.${q(c.builtAt)}, r.${q(c.cohortKey)}`, [stale.toISOString(), cutoff.toISOString()])
  return rows.map(row => row.key)
}

/** Recheck after obtaining the key lock in case Start claimed it meanwhile. */
export async function sweepCohortKey(exec: Executor, key: string, stale: Date, cutoff: Date) {
  const removed = await exec.query(`DELETE FROM ${qualifiedTable(exec, TABLES.cohorts)} r WHERE r.${q(c.cohortKey)} = $3
    AND (${sweepPredicate(exec)}) RETURNING r.${q(c.cohortKey)}`, [stale.toISOString(), cutoff.toISOString(), key])
  if (!removed.rows.length) return
  const members = qualifiedTable(exec, TABLES.cohortMembers)
  while (true) {
    const batch = await exec.query(`DELETE FROM ${members} WHERE ${q(m.id)} IN (SELECT ${q(m.id)} FROM ${members}
      WHERE ${q(m.cohortKey)} = $1 LIMIT ${BATCH_SIZE}) RETURNING ${q(m.id)}`, [key])
    if (batch.rows.length < BATCH_SIZE) return
  }
}

export async function cohortExitedUnits(exec: Executor, rule: FrozenCohortRule, unitType: UnitType, units: ReadonlyMap<string, { firstTs: Date | string | number }>) {
  const ids = [...units.keys()]
  const table = qualifiedTable(exec, TABLES.cohortMembers)
  const current = `m.${q(m.exitedAt)} IS NULL`
  const condition = rule.include
    ? `NOT coalesce(bool_or(${current}), false) AND bool_or(m.${q(m.exitedAt)} > u.first_ts)`
    : `bool_or(${current} AND m.${q(m.enteredAt)} > u.first_ts)`
  const identitySet = cohortIdentitySet(exec, unitType === 'visitor' ? 'u.id' : 'NULL', unitType === 'user' ? 'u.id' : 'NULL')
  const exited = new Set<string>()
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    const batch = ids.slice(i, i + BATCH_SIZE)
    const { rows } = await exec.query<{ id: string }>(`SELECT u.id FROM unnest($2::text[], $3::timestamptz[]) u(id, first_ts)
      WHERE (WITH ${identitySet} SELECT ${condition}
        FROM ids JOIN ${table} m ON m.${q(m.unitId)} = ids.id AND m.${q(m.cohortKey)} = $1)`,
    [rule.key, batch, batch.map(id => new Date(units.get(id)!.firstTs).toISOString())])
    for (const row of rows) exited.add(row.id)
  }
  return exited
}

export function isCohortTimeout(error: unknown): boolean {
  const seen = new Set<object>()
  for (let current = error; current && typeof current === 'object' && !seen.has(current);) {
    seen.add(current)
    if (current instanceof ResultsBudgetError || 'code' in current && current.code === '57014') return true
    if (!('cause' in current) || current.cause === current) return false
    current = current.cause
  }
  return false
}

/** The wrapped executor stays on the caller's transaction. A failed statement
 * aborts it, so rollback restores settings. On success restore them explicitly. */
export async function withCohortTimeout<T>(exec: Executor, deadline: number, work: (timed: Executor) => Promise<T>): Promise<T> {
  if (Date.now() >= deadline) throw new ResultsBudgetError()
  const { rows } = await exec.query<{ timeout: string }>("SELECT current_setting('statement_timeout') AS timeout")
  let aborted = false
  let completed = false
  const timed = Object.assign({
    async query<R>(statement: string, params?: unknown[]) {
      const remaining = Math.floor(deadline - Date.now())
      if (remaining <= 0) throw new ResultsBudgetError()
      try {
        await exec.query("SELECT set_config('statement_timeout', $1, true)", [`${remaining}ms`])
        if (Date.now() >= deadline) throw new ResultsBudgetError()
        return await exec.query<R>(statement, params)
      } catch (error) {
        aborted = true
        throw error
      }
    },
  }, { schemaName: (exec as Executor & { schemaName?: string }).schemaName })
  try {
    const result = await work(timed)
    if (Date.now() >= deadline) throw new ResultsBudgetError()
    completed = true
    return result
  } finally {
    if (!aborted && (completed || Date.now() < deadline)) await exec.query("SELECT set_config('statement_timeout', $1, true)", [rows[0]!.timeout])
  }
}
