import { COHORT_ARMS, cohortRelationshipId } from '../../cohorts/rule.js'
import { COHORT_COPY } from '../../testSurface/copy/cohorts.js'
import type { CollectionConfig, Field, FieldAccess } from 'payload'
import { date, relationship } from 'payload/shared'
import type { Arm, ExperimentKind, ResolvedOptions } from '../../types/contracts.js'
import { SURFACE_COPY } from '../../testSurface/copy/surface.js'
import { SCHEDULE_VALIDATION } from '../../testSurface/copy/testPage.js'
import { isValidTimeZone } from '../../schedule/activeTime.js'
import type { Weekday } from '../../schedule/types.js'
import * as paths from '../../admin/paths.js'
import { managedAccess } from '../access.js'
import { serializeAttributeKeys, serializeFlagPoints } from '../serialize.js'
import { TARGETING_OPS, isOpValid } from '../../targeting/ops.js'
import { readListValue } from '../../targeting/values.js'
import { createDefaults } from './createDefaults.js'
import { flagControlParams } from './flagControlParams.js'
import { pickExperimentSlug } from './pickSlug.js'
import { lockHook } from './lockHook.js'
import { deleteGuard, deleteGuardAfter, deleteGuardBeforeOperation } from './deleteGuard.js'
import { checkArms } from './armInvariants.js'
import { XpNotImplemented, XpRefusal } from '../../errors.js'

type TargetingRow = { id?: string | number; kind?: string | null; attribute?: string; op?: string; value?: unknown; goalMetric?: unknown }
type ValidationContext = { id?: string | number; data?: { id?: unknown; kind?: unknown; status?: unknown; exposurePolicy?: unknown }; siblingData?: TargetingRow }
const targetingValue = (rule: TargetingRow) => rule.op === 'in' || rule.op === 'nin' ? readListValue(rule.value) : rule.value
const positiveInteger = (value: number | null | undefined) => (value != null && Number.isInteger(value) && value > 0) || 'Enter a positive whole number.'
const weekdays: Weekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const validClockTime = (value: unknown) => typeof value === 'string' && value.length === 5 && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) || SCHEDULE_VALIDATION.clockTime

export function experimentsCollection(options: ResolvedOptions): CollectionConfig {
  const flagPoints = serializeFlagPoints(options)
  const attributeKeys = serializeAttributeKeys(options)
  const adminOnly: FieldAccess = async ({ req }) => (await (options.access.admin ?? options.access.manage)({ req })) === true
  const metric = (name: string, hasMany = false): Field => hasMany
    ? { name, type: 'relationship', relationTo: 'xp-metrics', hasMany: true }
    : { name, type: 'relationship', relationTo: 'xp-metrics', hasMany: false }
  return {
    slug: 'xp-experiments', graphQL: false, authorship: false, disableDuplicate: true, versions: { drafts: false, maxPerDoc: 50 },
    labels: { singular: SURFACE_COPY.test, plural: SURFACE_COPY.navAllTests },
    access: {
      ...managedAccess(options),
      delete: async ({ req, id }) => {
        if (await options.access.manage({ req }) !== true) return false
        // Single deletes report status through the locked beforeDelete guard.
        // Payload catches per-document hook failures in bulk deletes, so keep their status filter in access.
        return id != null ? true : { status: { in: ['draft', 'archived'] } }
      },
    },
    admin: {
      group: SURFACE_COPY.title, useAsTitle: 'name', defaultColumns: ['name', 'status', 'kind', 'flagPoint'],
      components: { views: { list: { Component: paths.XP_TESTS_COLLECTION_LIST }, edit: {
        default: { Component: paths.XP_TEST_EDIT_REDIRECT },
        results: { Component: paths.XP_TEST_EDIT_REDIRECT, path: '/results', tab: { label: 'Results', href: '/results' } },
      } } },
    },
    hooks: {
      beforeOperation: [deleteGuardBeforeOperation], beforeValidate: [createDefaults], beforeChange: [flagControlParams, lockHook, pickExperimentSlug], beforeDelete: [deleteGuard], afterDelete: [deleteGuardAfter],
      afterError: [({ error }) => {
        // Payload preserves public Error status/message, but omits custom codes; the admin maps refusals by code.
        if (error instanceof XpRefusal) {
          return { status: error.status, response: { errors: [{ code: error.code, message: error.message }] } }
        }
      }],
    },
    fields: [
      { name: 'status', type: 'select', defaultValue: 'draft', required: true, options: ['draft', 'running', 'paused', 'stopped', 'decided', 'archived'], admin: { position: 'sidebar', readOnly: true } },
      { type: 'tabs', tabs: [
        { label: 'What', fields: [
          { name: 'name', type: 'text', required: true },
          { name: 'slug', type: 'text', required: true, unique: true },
          { name: 'hypothesis', type: 'textarea' },
          { name: 'kind', type: 'select', required: true, options: ['block', 'page', 'flag', 'code'], access: { read: async args => args.doc?.kind !== 'code' || adminOnly(args) } },
          { name: 'pageCollection', type: 'text', validate: (value: unknown, { previousValue }: { previousValue?: unknown }) => value === previousValue || value == null || value === '' || options.pages?.collections.some(entry => entry.slug === value) || 'Choose a registered page collection.' },
          { name: 'flagPoint', type: 'text',
            validate: (value: unknown, { data }: ValidationContext) => (!value && data?.kind !== 'flag') || flagPoints.some(point => point.id === value) || 'Choose a registered flag point.' },
          { name: 'exposurePolicy', type: 'select', required: true, options: ['render', 'viewport', 'pageview', 'manual'],
            validate: (value: unknown, { data }: ValidationContext) => {
              const allowed = data?.kind === 'block' ? ['render', 'viewport'] : data?.kind === 'page' ? ['pageview'] : ['manual']
              return allowed.includes(value as string) || 'Choose an exposure policy supported by this experiment kind.'
            } },
        ] },
        { label: 'Who', fields: [
          { name: 'unitType', type: 'select', required: true, defaultValue: 'visitor', options: ['visitor', 'user'],
            validate: (value: unknown, { data }: ValidationContext) => (value === 'visitor' || value === 'user') && (data?.kind !== 'page' || value === 'visitor') || 'Page experiments require visitors.' },
          { name: 'allocation', type: 'number', required: true, defaultValue: 100, min: 1, max: 100, validate: (value: number | null | undefined) => positiveInteger(value) === true && value! <= 100 || 'Enter a whole percentage from 1 to 100.' },
          { name: 'layer', type: 'relationship', relationTo: 'xp-layers' },
          { name: 'targeting', type: 'array', validate: (value: unknown[] | null | undefined, { data, previousValue }: ValidationContext & { previousValue?: unknown[] | null }) => {
            // Payload 3.90.2 beforeChange/promise.js passes merged document data
            // and this document's stored array as previousValue, including in bulk updates.
            const status = data?.status ?? 'draft'
            if (data?.kind === 'block' && (status === 'draft' || status === 'stopped')) {
              for (const rule of (value ?? []) as TargetingRow[]) {
                if (rule.kind === 'cohort' || rule.attribute !== 'path') continue
                const previous = rule.id == null ? undefined
                  : (previousValue as TargetingRow[] | null | undefined)?.find(stored => stored.id != null && String(stored.id) === String(rule.id))
                if (!previous || previous.attribute !== rule.attribute || previous.op !== rule.op
                  || JSON.stringify(targetingValue(previous)) !== JSON.stringify(targetingValue(rule))) {
                  return 'Page block tests run on their page; remove the page-path rule.'
                }
              }
            }
            return true
          }, fields: [
            { name: 'kind', type: 'select', required: true, defaultValue: 'attribute', options: ['attribute', 'cohort'] },
            { name: 'attribute', type: 'text',
              validate: (value: unknown, { siblingData }: ValidationContext) => siblingData?.kind === 'cohort' || (typeof value === 'string' && Object.hasOwn(attributeKeys, value)) || 'Choose a registered attribute.' },
            { name: 'op', type: 'select', options: [...new Set(Object.values(TARGETING_OPS).flat())],
              validate: (value: unknown, { siblingData }: ValidationContext) => siblingData?.kind === 'cohort' || isOpValid(attributeKeys[siblingData?.attribute ?? '']?.type ?? '', value as string) || 'Choose an operator supported by this attribute.' },
            { name: 'value', type: 'json',
              validate: (value: unknown, { siblingData }: ValidationContext) => {
                if (siblingData?.kind === 'cohort') return true
                const type = attributeKeys[siblingData?.attribute ?? '']?.type
                const op = siblingData?.op ?? ''
                if (!type || !isOpValid(type, op)) return 'Choose a registered attribute and supported operator.'
                const valid = type === 'string' && (op === 'in' || op === 'nin')
                  ? Array.isArray(value) && value.length > 0 && value.every(item => typeof item === 'string')
                  : typeof value === type && (type !== 'number' || Number.isFinite(value))
                if (!valid && type === 'string' && (op === 'in' || op === 'nin') && Array.isArray(value) && value.length === 0) return 'Add at least one value; an empty list matches nobody.'
                return valid || 'Enter a value of the type required by this attribute and operator.'
              } },
            { name: 'sourceExperiment', type: 'relationship', relationTo: 'xp-experiments', validate: (value: Parameters<typeof relationship>[0], context: Parameters<typeof relationship>[1]) => {
              const { id, data, siblingData } = context as ValidationContext
              if (siblingData?.kind !== 'cohort') return true
              const source = cohortRelationshipId(value)
              if (source === undefined) return COHORT_COPY.source
              if (String(source) === String(id ?? data?.id)) return COHORT_COPY.self
              return relationship(value, context)
            } },
            { name: 'sourcePhase', type: 'number', validate: (value: number | null | undefined, { siblingData }: ValidationContext) =>
              siblingData?.kind !== 'cohort' || value == null || positiveInteger(value) === true || COHORT_COPY.round },
            { name: 'arms', type: 'select', hasMany: true, options: [...COHORT_ARMS], validate: (value: unknown, { siblingData }: ValidationContext) =>
              siblingData?.kind !== 'cohort' || (Array.isArray(value) && value.length > 0 && value.every(arm => COHORT_ARMS.includes(arm))) || COHORT_COPY.arms },
            metric('goalMetric'),
            { name: 'goalCompleted', type: 'select', options: ['completed', 'notCompleted'], validate: (value: unknown, { siblingData }: ValidationContext) =>
              siblingData?.kind !== 'cohort' || siblingData.goalMetric == null || value === 'completed' || value === 'notCompleted' || COHORT_COPY.goal },
            { name: 'include', type: 'checkbox', defaultValue: true },
          ] },
        ] },
        { label: 'Groups', fields: [
          { name: 'arms', type: 'array', required: true,
            validate: (value: unknown[] | null | undefined, { siblingData, data }: { siblingData: { kind?: ExperimentKind }; data: { kind?: ExperimentKind } }) => {
              try {
                const issues = checkArms(value as Arm[], (siblingData.kind ?? data.kind) as ExperimentKind)
                return issues.length ? issues.map(issue => issue.message).join('; ') : true
              } catch (error) {
                // TODO(CORE-03 merged): remove the temporary stub allowance.
                if (error instanceof XpNotImplemented) return true
                throw error
              }
            },
            fields: [
            { name: 'key', type: 'select', required: true, options: ['control', 'variantA', 'variantB', 'variantC', 'holdout'] },
            { name: 'label', type: 'text', required: true },
            { name: 'weight', type: 'number', required: true, min: 0, max: 100, validate: (value: number | null | undefined) => value != null && Number.isInteger(value) && value >= 0 && value <= 100 || 'Enter a whole percentage from 0 to 100.' },
            { name: 'kind', type: 'select', required: true, options: ['control', 'variant', 'holdout'] },
            { name: 'slot', type: 'select', options: ['control', 'variantA', 'variantB', 'variantC'] },
            { name: 'params', type: 'json' }, { name: 'pageTarget', type: 'text' },
          ] },
        ] },
        { label: 'Metrics', fields: [
          { name: 'metrics', type: 'group', fields: [metric('primary'), metric('secondary', true), metric('guardrails', true)] },
          { name: 'analysis', type: 'group', fields: [
            { name: 'method', type: 'select', defaultValue: 'sequential', options: ['sequential', 'bayesian'], access: { read: adminOnly } },
            { name: 'cuped', type: 'select', defaultValue: 'auto', options: ['auto', 'off'] },
            { name: 'minExposuresPerArm', type: 'number', defaultValue: 200, min: 1, validate: positiveInteger },
            { name: 'plannedDurationDays', type: 'number', min: 1, validate: (value: number | null | undefined) => value == null || positiveInteger(value) },
            { name: 'attributionWindowHours', type: 'number', min: 1 },
            { name: 'sequentialTuningParameter', type: 'number', min: 0 },
            { name: 'reachPerDay', type: 'number', min: 1, validate: (value: number | null | undefined) => value == null || positiveInteger(value) },
          ] },
        ] },
      ] },
      { name: 'schedule', type: 'group', hooks: { beforeValidate: [({ value }) => {
        // Give Payload a group object to traverse when a PATCH clears the schedule.
        return value === null ? { startAt: null, endAt: null, timeZone: null, windows: [] } : value
      }] }, fields: [
        { name: 'startAt', type: 'date' },
        { name: 'endAt', type: 'date', validate: async (value, context) => {
          const valid = await date(value, context)
          const start = (context.siblingData as { startAt?: string | Date } | undefined)?.startAt
          return valid === true && value && start && new Date(value).getTime() <= new Date(start).getTime()
            ? SCHEDULE_VALIDATION.endAt : valid
        } },
        { name: 'timeZone', type: 'text',
          hooks: { beforeValidate: [({ operation, originalDoc, value }) =>
            (operation === 'create' || operation === 'validate' && originalDoc?.id == null) && value === undefined ? options.timeZone : value] },
          validate: (value: string | null | undefined) => value == null || value === '' || isValidTimeZone(value) || SCHEDULE_VALIDATION.timeZone },
        { name: 'windows', type: 'array', fields: [
          { name: 'days', type: 'json', required: true,
            validate: value => Array.isArray(value) && value.length > 0 && value.every(day => weekdays.includes(day as Weekday)) || SCHEDULE_VALIDATION.days },
          { name: 'from', type: 'text', required: true, validate: validClockTime },
          { name: 'to', type: 'text', required: true, validate: validClockTime },
        ] },
      ] },
      { name: 'layerSlices', type: 'json', admin: { hidden: true } },
      { name: 'phase', type: 'number', defaultValue: 0, admin: { hidden: true } },
      { name: 'seed', type: 'text', admin: { hidden: true } },
      ...['startedAt', 'stoppedAt', 'pausedAt', 'decidedAt', 'archivedAt', 'claimFrom', 'claimTo'].map((name): Field => ({ name, type: 'date', admin: { hidden: true } })),
      { name: 'pausedBy', type: 'text', admin: { hidden: true } },
      { name: 'pauseReason', type: 'textarea', maxLength: 500, admin: { hidden: true } },
      { name: 'decision', type: 'group', admin: { hidden: true }, fields: [
        { name: 'winnerArm', type: 'text' }, { name: 'verdictCode', type: 'text' }, { name: 'note', type: 'textarea' },
        // The frozen options contract has no auth collection or host config at factory time.
        { name: 'decidedBy', type: 'text' }, { name: 'snapshotId', type: 'text' },
        { name: 'discardedAt', type: 'date' }, { name: 'contentReport', type: 'json' }, { name: 'holdoutReleasedAt', type: 'date' },
        { name: 'pagesReleasedAt', type: 'date' }, { name: 'pagesReleasedBy', type: 'text' },
      ] },
    ],
  }
}
