/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { useTranslation } from 'react-i18next'
import { z } from 'zod'

import {
  channelPolicySchema,
  channelPolicyError,
  applyChannelPolicy,
  type ChannelPolicyPatch,
} from '@/features/channel-monitor/channel-policy'
import {
  MONITOR_ENDPOINT_OPTIONS,
  newDefaultConfig,
  STREAM_INCOMPATIBLE_ENDPOINTS,
} from '@/features/channel-monitor/constants'
import { isProxyPoolURL } from '@/features/proxy-pool/lib/proxy-pool-form'
import { maskProxyURL } from '@/features/proxy-pool/lib/utils'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import { CHANNEL_TYPE_TASK_PLUGIN, ERROR_MESSAGES } from '../constants'
import type { Channel } from '../types'
import {
  getPassthroughKeys,
  getPassthroughLabels,
  passthroughKeys,
  type PassthroughKey,
} from './channel-configuration'
import {
  getChannelTypeLabel,
  parseChannelSettings,
  parseModelsList,
  parseGroupsList,
} from './channel-utils'
import {
  getHeaderPassthroughState,
  setHeaderPassthrough,
} from './header-passthrough'
import { validateModelMappingJson } from './model-mapping-validation'

const monitorSchema = z.object({
  enabled: z.boolean(),
  managed: z.boolean(),
  managed_policy: channelPolicySchema,
  monitor_mode: z.enum(['default', 'banned_only']),
  interval_seconds: z.number(),
  jitter_seconds: z.number(),
  monitored_models: z.array(z.string()),
  endpoint_type: z.string(),
  stream: z.boolean(),
  template_id: z.number(),
  headers: z.array(
    z.object({ id: z.string(), key: z.string(), value: z.string() })
  ),
  body_mode: z.enum(['default', 'merge', 'override']),
  body_json: z.string(),
})
export type MonitorDraft = z.infer<typeof monitorSchema>
type MonitorSettings = Omit<MonitorDraft, 'headers'> & {
  headers: { key: string; value: string }[]
}
export type MonitorPatch = Partial<Omit<MonitorDraft, 'managed_policy'>> & {
  managed_policy?: ChannelPolicyPatch
  modelScope?: 'all' | 'custom' | 'none'
}

export function applyMonitorPatch(
  row: Draft,
  patch: MonitorPatch,
  uniform = false
): MonitorDraft {
  const { modelScope, managed_policy, ...settings } = patch
  const next = { ...row.monitor, ...settings }
  // Detaching a template must not expose or keep sending its hidden snapshot.
  // Preserve custom requests on channels that already had no template.
  if (settings.template_id === 0 && row.monitor.template_id) {
    next.headers = settings.headers ?? []
    next.body_mode = settings.body_mode ?? 'default'
    next.body_json = settings.body_json ?? ''
  }
  if (managed_policy) {
    next.managed_policy = applyChannelPolicy(
      next.managed_policy,
      managed_policy,
      uniform
    )
  }
  if (modelScope === 'all') {
    next.monitored_models = row.models
  } else if (modelScope === 'none') {
    next.monitored_models = []
  } else if (settings.monitored_models) {
    const matches = settings.monitored_models.filter((m) =>
      row.models.includes(m)
    )
    // Copying a selection to an unrelated channel must not clear its own models.
    if (settings.monitored_models.length && !matches.length) {
      next.monitored_models = row.monitor.monitored_models
    } else next.monitored_models = matches
  }
  if (STREAM_INCOMPATIBLE_ENDPOINTS.has(next.endpoint_type)) next.stream = false
  return next
}

function monitorSettings(draft: MonitorDraft): MonitorSettings {
  return {
    ...draft,
    headers: draft.headers.map(({ key, value }) => ({ key, value })),
  }
}

export type BatchChannel = Pick<
  Channel,
  | 'id'
  | 'type'
  | 'name'
  | 'tag'
  | 'priority'
  | 'auto_ban'
  | 'weight'
  | 'models'
  | 'group'
  | 'model_mapping'
  | 'param_override'
  | 'header_override'
  | 'proxy_id'
  | 'setting'
> & {
  version: string
  monitor?: Omit<MonitorSettings, 'managed_policy'> & {
    version: string
    remark?: string
    managed_policy?: MonitorSettings['managed_policy']
  }
  field_passthrough?: Partial<Record<PassthroughKey, boolean>>
  has_key: boolean
  channel_info: Pick<Channel['channel_info'], 'is_multi_key' | 'multi_key_size'>
}
const draftSchema = z.object({
  type: z.number(),
  name: z.string(),
  key: z.object({ mode: z.enum(['append', 'replace']), value: z.string() }),
  models: z.array(z.string()),
  model_mapping: z.string(),
  priority: z.string(),
  tag: z.string(),
  groups: z.array(z.string()),
  weight: z.string(),
  auto_ban: z.boolean(),
  pass_through_body_enabled: z.boolean(),
  param_override: z.string(),
  header_override: z.string(),
  field_passthrough: z.partialRecord(z.enum(passthroughKeys), z.boolean()),
  proxy: z.object({ id: z.number(), url: z.string() }),
  monitor: monitorSchema,
})
export type Draft = z.infer<typeof draftSchema>
export type Field = Exclude<keyof Draft, 'pass_through_body_enabled'>
export const passthroughFields = {
  param_override: 'pass_through_body_enabled',
  header_override: 'pass_through_headers',
} as const
export type OverrideField = keyof typeof passthroughFields
type EditField =
  | Field
  | PassthroughKey
  | (typeof passthroughFields)[OverrideField]
export const fields = draftSchema
  .keyof()
  .options.filter((field) => field !== 'pass_through_body_enabled')
export const sensitiveFields: Field[] = [
  'type',
  'key',
  'param_override',
  'header_override',
  'field_passthrough',
  'proxy',
  'monitor',
]
export const individualTypes = [41, 57, CHANNEL_TYPE_TASK_PLUGIN]
export function individualOnly(type: number, field: EditField) {
  return (
    (field === 'type' && individualTypes.includes(type)) ||
    (type === CHANNEL_TYPE_TASK_PLUGIN &&
      (field === 'key' ||
        field === 'pass_through_body_enabled' ||
        field === 'pass_through_headers'))
  )
}
export function initialDraft(ch: BatchChannel): Draft {
  const setting = parseChannelSettings(ch.setting)
  const config = ch.monitor
  const defaults = newDefaultConfig()
  const models = parseModelsList(ch.models)
  return {
    type: ch.type,
    name: ch.name,
    key: {
      mode: ch.channel_info.is_multi_key ? 'append' : 'replace',
      value: '',
    },
    models,
    monitor: {
      enabled: config?.enabled ?? false,
      managed: config?.managed ?? defaults.managed,
      managed_policy: config?.managed_policy ?? {},
      monitor_mode: config?.monitor_mode ?? defaults.monitorMode,
      interval_seconds: config?.interval_seconds ?? defaults.intervalSeconds,
      jitter_seconds: config?.jitter_seconds ?? defaults.jitterSeconds,
      monitored_models: (config?.monitored_models ?? []).filter((m) =>
        models.includes(m)
      ),
      endpoint_type: config?.endpoint_type || 'auto',
      stream: config?.stream ?? defaults.stream,
      template_id: config?.template_id ?? 0,
      headers: (config?.headers ?? []).map((h, i) => ({ ...h, id: String(i) })),
      body_mode: config?.body_mode || 'default',
      body_json: config?.body_json ?? '',
    },
    groups: parseGroupsList(ch.group),
    model_mapping: ch.model_mapping ?? '',
    priority: String(ch.priority ?? 0),
    weight: String(ch.weight ?? 0),
    tag: ch.tag ?? '',
    auto_ban: ch.auto_ban === 1,
    pass_through_body_enabled: !!setting.pass_through_body_enabled,
    param_override: ch.param_override ?? '',
    header_override: ch.header_override ?? '',
    field_passthrough: ch.field_passthrough ?? {},
    proxy: {
      id: ch.proxy_id ?? 0,
      url: ch.proxy_id ? '' : (setting.proxy ?? ''),
    },
  }
}
export function isCompleteMapping(value: string) {
  if (!value.trim()) return true
  return (
    validateModelMappingJson(value).valid &&
    Object.entries<string>(JSON.parse(value)).every(
      ([from, to]) => from.trim() && to.trim()
    )
  )
}
// The editor shows the complete JSON, while the batch API applies the
// wildcard separately. Never replace a channel's rules for a switch-only edit.
export function headerChanges(before: string, after: string) {
  const enabled = getHeaderPassthroughState(after) === 'enabled'
  const passthrough =
    enabled !== (getHeaderPassthroughState(before) === 'enabled')
  const rules =
    setHeaderPassthrough(before, false) !== setHeaderPassthrough(after, false)
  return { enabled, passthrough, rules }
}
// A provider change can hide controls. Never send a hidden draft to another provider.
function passthroughChanges(before: Draft, after: Draft) {
  return getPassthroughKeys(after.type, true).filter(
    (key) => !!before.field_passthrough[key] !== !!after.field_passthrough[key]
  )
}
export function changedFields(before: Draft, after: Draft) {
  return fields.filter((field) => {
    if (field === 'key') return !!after.key.value.trim()
    if (field === 'monitor') {
      return (
        JSON.stringify(monitorSettings(before.monitor)) !==
        JSON.stringify(monitorSettings(after.monitor))
      )
    }
    if (field === 'field_passthrough') {
      return passthroughChanges(before, after).length > 0
    }
    const a = before[field],
      b = after[field]
    if (
      field === 'param_override' &&
      before.pass_through_body_enabled !== after.pass_through_body_enabled
    ) {
      return true
    }
    if (field === 'header_override' && a !== b) {
      const diff = headerChanges(before.header_override, after.header_override)
      return diff.passthrough || diff.rules
    }
    if (field === 'model_mapping' && a !== b) {
      try {
        return (
          JSON.stringify(JSON.parse(before.model_mapping.trim() || '{}')) !==
          JSON.stringify(JSON.parse(after.model_mapping.trim() || '{}'))
        )
      } catch {
        return true
      }
    }
    if (typeof a === 'object') return JSON.stringify(a) !== JSON.stringify(b)
    return a !== b
  })
}
export function batchEditSchema(original: Draft[]) {
  return z
    .object({ rows: z.array(draftSchema) })
    .superRefine(({ rows }, ctx) => {
      rows.forEach((row, i) => {
        for (const field of changedFields(original[i], row)) {
          let message: string | undefined
          const value = row[field]
          if (field === 'monitor') {
            const m = row.monitor
            message = channelPolicyError(m.managed_policy)
            if (
              !Number.isInteger(m.interval_seconds) ||
              m.interval_seconds < 5 ||
              m.interval_seconds > 86400 ||
              !Number.isInteger(m.jitter_seconds) ||
              m.jitter_seconds < 0 ||
              m.jitter_seconds >= m.interval_seconds
            ) {
              message = 'Please enter a valid number'
            }
            if (
              m.enabled &&
              !m.monitored_models.some((model) => row.models.includes(model))
            ) {
              message = 'Pick at least one model'
            }
            if (
              m.headers.length > 32 ||
              m.headers.some((h) => !h.key.trim() || /[\r\n]/.test(h.value))
            ) {
              message = 'Invalid parameters'
            }
            if (m.body_mode !== 'default') {
              try {
                const body: unknown = JSON.parse(m.body_json)
                if (!body || Array.isArray(body) || typeof body !== 'object') {
                  message = 'Request body must be a valid JSON object'
                }
              } catch {
                message = 'Request body must be a valid JSON object'
              }
            }
          }
          if (field === 'name' && !row.name.trim()) {
            message = 'Channel name is required'
          }
          if (
            (field === 'name' || field === 'tag') &&
            [...row[field].trim()].length > 191
          ) {
            message = 'Invalid parameters'
          }
          if (field === 'priority' || field === 'weight') {
            const n = Number(value)
            if (
              !/^-?\d+$/.test(row[field]) ||
              !Number.isSafeInteger(n) ||
              (field === 'weight' && (n < 0 || n > 2147483647))
            ) {
              message = 'Please enter a valid number'
            }
          }
          if (field === 'models' && !row.models.length) {
            message = 'Pick at least one model'
          }
          if (field === 'groups' && !row.groups.length) {
            message = 'Pick at least one group'
          }
          if (field === 'groups' && [...row.groups.join(',')].length > 64) {
            message = 'Channel groups cannot exceed 64 characters.'
          }
          if (
            field === 'proxy' &&
            !row.proxy.id &&
            row.proxy.url.trim() &&
            !isProxyPoolURL(row.proxy.url.trim())
          ) {
            message = ERROR_MESSAGES.INVALID_PROXY
          }
          if (
            field === 'model_mapping' &&
            !isCompleteMapping(row.model_mapping)
          ) {
            message = ERROR_MESSAGES.INVALID_MODEL_MAPPING
          }
          if (field === 'param_override' || field === 'header_override') {
            const text = row[field].trim()
            if (row[field] === original[i][field]) continue
            try {
              const object: unknown = JSON.parse(text || '{}')
              if (
                !object ||
                typeof object !== 'object' ||
                Array.isArray(object)
              ) {
                message = ERROR_MESSAGES.INVALID_JSON
              } else if (
                field === 'header_override' &&
                individualOnly(original[i].type, 'pass_through_headers') &&
                headerChanges(original[i].header_override, text).passthrough
              ) {
                message =
                  'Task plugin channels do not support passthrough switches.'
              }
            } catch {
              message = ERROR_MESSAGES.INVALID_JSON
            }
          }
          if (message) {
            ctx.addIssue({ code: 'custom', path: ['rows', i, field], message })
          }
        }
      })
    })
}
export type BatchEditForm = { rows: Draft[] }
type ObjectEdit = { mode: 'replace'; value: string } | { mode: 'clear' }
type ListEdit = { mode: 'replace'; values: string[] }
export type ChannelEdits = { id: number; version: string } & Partial<
  Omit<
    Draft,
    | 'models'
    | 'groups'
    | 'proxy'
    | 'priority'
    | 'weight'
    | 'model_mapping'
    | 'param_override'
    | 'header_override'
    | 'monitor'
  > & {
    monitor: Partial<MonitorSettings> & { version: string }
    priority: number
    weight: number
    models: ListEdit
    groups: ListEdit
    model_mapping: ObjectEdit
    param_override: ObjectEdit
    header_override: ObjectEdit
    pass_through_headers: boolean
    proxy:
      | { mode: 'clear' }
      | { mode: 'set'; id: number }
      | { mode: 'set'; url: string }
  }
>
export type ChannelEditPreview = {
  revision: string
  changes: { id: number; name?: string; fields: EditField[] }[]
}
export function channelEdits(
  channels: BatchChannel[],
  original: Draft[],
  rows: Draft[]
): ChannelEdits[] {
  return rows.flatMap((row, i) => {
    const changed = changedFields(original[i], row)
    if (!changed.length) return []
    const { id, version } = channels[i]
    const edits: ChannelEdits = { id, version }
    if (
      row.pass_through_body_enabled !== original[i].pass_through_body_enabled
    ) {
      edits.pass_through_body_enabled = row.pass_through_body_enabled
    }
    for (const field of changed) {
      switch (field) {
        case 'monitor': {
          const before = monitorSettings(original[i].monitor)
          const next = monitorSettings(row.monitor)
          next.monitored_models = next.monitored_models.filter((m) =>
            row.models.includes(m)
          )
          const changes = Object.fromEntries(
            Object.entries(next).filter(
              ([name, value]) =>
                JSON.stringify(value) !==
                JSON.stringify(before[name as keyof MonitorSettings])
            )
          )
          edits.monitor = {
            version: channels[i].monitor?.version ?? '',
            ...changes,
          }
          break
        }
        case 'models':
        case 'groups':
          edits[field] = { mode: 'replace', values: row[field] }
          break
        case 'model_mapping':
        case 'param_override':
        case 'header_override': {
          let value = row[field].trim()
          if (field === 'param_override' && row[field] === original[i][field]) {
            break
          }
          if (field === 'header_override') {
            const diff = headerChanges(original[i].header_override, value)
            if (diff.passthrough) edits.pass_through_headers = diff.enabled
            if (!diff.rules) break
            if (diff.enabled) value = setHeaderPassthrough(value, false)
          }
          edits[field] =
            value && Object.keys(JSON.parse(value)).length
              ? { mode: 'replace', value }
              : { mode: 'clear' }
          break
        }
        case 'field_passthrough': {
          edits.field_passthrough = {}
          for (const key of passthroughChanges(original[i], row)) {
            edits.field_passthrough[key] = !!row.field_passthrough[key]
          }
          break
        }
        case 'proxy': {
          const url = row.proxy.url.trim()
          if (row.proxy.id) edits.proxy = { mode: 'set', id: row.proxy.id }
          else edits.proxy = url ? { mode: 'set', url } : { mode: 'clear' }
          break
        }
        case 'name':
        case 'tag':
          edits[field] = row[field].trim()
          break
        case 'priority':
        case 'weight':
          edits[field] = Number(row[field])
          break
        case 'type':
          edits.type = row.type
          break
        case 'key':
          edits.key = { ...row.key, value: row.key.value.trim() }
          break
        default:
          edits[field] = row[field]
      }
    }
    return [edits]
  })
}

function isPassthroughKey(field: EditField): field is PassthroughKey {
  return passthroughKeys.some((key) => key === field)
}

export function useBatchEditLabels() {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const labels = {
    type: t('Type'),
    name: t('Name'),
    key: t('API Key'),
    models: t('Models'),
    groups: t('Groups'),
    model_mapping: t('Model Mapping'),
    param_override: t('Parameter Override'),
    header_override: t('Request Header Override'),
    field_passthrough: t('Field passthrough controls'),
    monitor: t('Monitoring configuration'),
    pass_through_body_enabled: t('Pass Through Body'),
    pass_through_headers: t('Pass Through Request Headers'),
    proxy: t('Proxy'),
    auto_ban: t('Auto Ban'),
    priority: t('Priority'),
    weight: t('Weight'),
    tag: t('Tag'),
  } satisfies Record<Exclude<EditField, PassthroughKey>, string>
  function describe(row: Draft, field: EditField, ch: BatchChannel) {
    if (field === 'monitor') {
      const m = row.monitor
      const endpoint = MONITOR_ENDPOINT_OPTIONS.find(
        (item) => item.value === m.endpoint_type
      )
      const lines = [
        `${t('Monitoring')} · ${m.enabled ? t('Enabled') : t('Disabled')} · ${t('Channel hosting')} · ${m.managed ? t('Enabled') : t('Disabled')}`,
        m.monitor_mode === 'banned_only'
          ? t('Banned-only probing')
          : t('Default probing'),
        t('Every {{count}}s ±{{jitter}}s', {
          count: m.interval_seconds,
          jitter: formatNumber(m.jitter_seconds, locale),
        }),
        `${t(endpoint?.label ?? m.endpoint_type)} · ${m.stream ? t('Stream') : t('Non-stream')}`,
        `${t('Monitored models')} · ${m.monitored_models.filter((model) => row.models.includes(model)).join(', ') || t('None')}`,
      ]
      if (m.template_id) {
        lines.push(`${t('Detection template')} #${m.template_id}`)
      }
      const {
        curfew,
        ban,
        error_probe: probe,
        speed,
        dingtalk,
      } = m.managed_policy
      if (!curfew && !ban && !probe && !speed && !dingtalk) {
        lines.push(`${t('Managed policy')} · ${t('Inherit global default')}`)
      }
      if (curfew?.enabled) {
        lines.push(
          t('Curfew {{start}}–{{end}}', {
            start: curfew.start,
            end: curfew.end,
          })
        )
      } else if (curfew || ch.monitor?.managed_policy?.curfew) {
        lines.push(
          `${t('Curfew')} · ${curfew ? t('Disabled') : t('Inherit global default')}`
        )
      }
      const state = (enabled: boolean) =>
        enabled ? t('Enabled') : t('Disabled')
      const value = (n?: number) =>
        n === undefined ? t('Global default') : formatNumber(n, locale)
      if (ban) {
        lines.push(
          `${t('Ban and recover')} · ${state(ban.enabled)} · ${t('Confirmation count')} ${value(ban.confirm_count)} · ${t('Confirmation interval (seconds)')} ${value(ban.interval_seconds)}`
        )
      }
      if (probe) {
        lines.push(
          `${t('Error-triggered probe')} · ${state(probe.enabled)} · ${t('Error threshold')} ${value(probe.threshold)} · ${t('Error window (seconds)')} ${value(probe.window_seconds)}`
        )
      }
      if (speed) {
        lines.push(
          `${t('Speed-based up/downgrade')} · ${state(speed.enabled)} · ${t('Speed sample window')} ${value(speed.window)} · ${t('Tier gap (%)')} ${value(speed.tier_diff_percent)}`
        )
      }
      if (dingtalk) {
        const custom = dingtalk.webhook_url ?? dingtalk.has_webhook
        const modified =
          dingtalk.webhook_url !== undefined || dingtalk.secret !== undefined
        lines.push(
          `${t('DingTalk notification')} · ${state(dingtalk.enabled)} · ${custom ? t('Custom') : t('Global default')}${modified ? ` · ${t('Modified')}` : ''}`
        )
      }
      const headersChanged =
        JSON.stringify(monitorSettings(m).headers) !==
        JSON.stringify(ch.monitor?.headers ?? [])
      if (!m.template_id && (m.headers.length || headersChanged)) {
        lines.push(
          `${t('Custom headers')} · ${m.headers.map((h) => h.key).join(', ') || t('None')}${headersChanged ? ` · ${t('Modified')}` : ''}`
        )
      }
      const bodyChanged = m.body_json !== (ch.monitor?.body_json ?? '')
      if (!m.template_id && (m.body_mode !== 'default' || bodyChanged)) {
        const modes = {
          default: t('Default'),
          merge: t('Merge'),
          override: t('Override'),
        }
        lines.push(
          `${t('Request body')} · ${modes[m.body_mode]}${bodyChanged ? ` · ${t('Modified')}` : ''}`
        )
      }
      return lines.join('\n')
    }
    if (field === 'pass_through_headers') {
      return getHeaderPassthroughState(row.header_override) === 'enabled'
        ? t('Enabled')
        : t('Disabled')
    }
    if (isPassthroughKey(field)) {
      return row.field_passthrough[field] ? t('Enabled') : t('Disabled')
    }
    if (field === 'field_passthrough') {
      const keys = getPassthroughKeys(row.type, !!ch.field_passthrough)
      if (!keys.length) return '—'
      const names = getPassthroughLabels(t, row.type)
      return (
        keys
          .filter((key) => row.field_passthrough[key])
          .map((key) => names[key])
          .join('\n') || t('None')
      )
    }
    const value = row[field]
    if (field === 'key') {
      if (row.key.value) {
        return row.key.mode === 'append' ? t('Append') : t('Replace')
      }
      return ch.has_key ? '••••••••' : t('Not configured')
    }
    if (field === 'type') return t(getChannelTypeLabel(row.type))
    if (field === 'proxy') {
      if (row.proxy.id) return `${t('Proxy Pool')} #${row.proxy.id}`
      return row.proxy.url ? maskProxyURL(row.proxy.url) : t('None')
    }
    if (field === 'model_mapping') {
      const mapping = row.model_mapping.trim()
      if (!mapping) return '—'
      if (!validateModelMappingJson(mapping).valid) {
        return t('Invalid JSON format')
      }
      return (
        Object.entries<string>(JSON.parse(mapping))
          .map(([from, to]) => `${from} → ${to}`)
          .join('\n') || '—'
      )
    }
    if (field === 'param_override' || field === 'header_override') {
      try {
        const rules = JSON.parse(row[field].trim() || '{}')
        // Keep custom header values out of summaries and previews.
        return (
          Object.keys(rules)
            .map((key) =>
              field === 'header_override' &&
              key.trim() === '*' &&
              rules[key] === true
                ? '"*": true'
                : key
            )
            .join(', ') || '—'
        )
      } catch {
        return t('Invalid JSON format')
      }
    }
    if (field === 'priority' || field === 'weight') {
      return formatNumber(Number(value), locale)
    }
    if (typeof value === 'boolean') return value ? t('Enabled') : t('Disabled')
    if (Array.isArray(value)) return value.join(', ') || '—'
    return String(value || '—')
  }
  function previewLabel(field: EditField, type: number) {
    return isPassthroughKey(field)
      ? getPassthroughLabels(t, type)[field]
      : labels[field]
  }
  return { labels, describe, locale, previewLabel }
}
