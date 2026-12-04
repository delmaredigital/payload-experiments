import type { CollectionConfig } from 'payload'
import type { ResolvedOptions } from '../types/contracts.js'
import { readOnlyAccess } from './access.js'

function hiddenCollection(options: ResolvedOptions) {
  return {
    graphQL: false, authorship: false, versions: false, disableDuplicate: true, admin: { hidden: true },
    access: readOnlyAccess(options.access.readIdentities ?? options.access.admin ?? options.access.manage),
  } as const
}

export function cohortMembersCollection(options: ResolvedOptions): CollectionConfig {
  return {
    ...hiddenCollection(options), slug: 'xp-cohort-members',
    indexes: [{ fields: ['cohortKey', 'unitId'], unique: true }],
    fields: [
      { name: 'cohortKey', type: 'text', required: true },
      { name: 'unitId', type: 'text', required: true },
      { name: 'builtAt', type: 'date', required: true },
      { name: 'enteredAt', type: 'date', required: true },
      { name: 'exitedAt', type: 'date' },
    ],
  }
}

export function cohortsCollection(options: ResolvedOptions): CollectionConfig {
  return {
    ...hiddenCollection(options), slug: 'xp-cohorts',
    fields: [
      { name: 'cohortKey', type: 'text', required: true, unique: true },
      { name: 'rule', type: 'json', required: true },
      { name: 'state', type: 'select', options: ['ready'], required: true },
      { name: 'closed', type: 'checkbox', defaultValue: false },
      { name: 'members', type: 'number', required: true },
      { name: 'builtAt', type: 'date', required: true },
    ],
  }
}
