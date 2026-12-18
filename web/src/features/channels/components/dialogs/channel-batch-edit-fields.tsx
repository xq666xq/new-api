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
import { useQuery } from '@tanstack/react-query'
import { Copy, Expand, Eye, RotateCcw } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { useFormContext, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'

import { StaticDataTable } from '@/components/data-table'
import { Dialog } from '@/components/dialog'
import { JsonCodeEditor } from '@/components/json-code-editor'
import { MultiSelect } from '@/components/multi-select'
import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { SecureVerificationDialog } from '@/features/auth/secure-verification'
import { channelPolicyError } from '@/features/channel-monitor/channel-policy'
import { ProxyPoolSelect } from '@/features/proxy-pool/components/proxy-pool-select'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import {
  ADMIN_PERMISSION_ACTIONS,
  ADMIN_PERMISSION_RESOURCES,
  hasPermission,
} from '@/lib/admin-permissions'
import { formatNumber } from '@/lib/format'
import { ROLE } from '@/lib/roles'
import { requireServerSuccess } from '@/lib/server-error-message'
import { useAuthStore } from '@/stores/auth-store'

import { getGroups, getMonitorTemplates } from '../../api'
import {
  CHANNEL_TYPE_OPTIONS,
  CHANNEL_TYPE_TASK_PLUGIN,
  MODEL_FETCHABLE_TYPES,
} from '../../constants'
import { useChannelKeyDisclosure } from '../../hooks/use-channel-key-disclosure'
import { useChannelModelPresets } from '../../hooks/use-channel-model-presets'
import {
  type BatchChannel,
  type Draft,
  type BatchEditForm,
  type Field,
  type MonitorPatch,
  applyMonitorPatch,
  headerChanges,
  individualOnly,
  passthroughFields,
  individualTypes,
  isCompleteMapping,
  useBatchEditLabels,
} from '../../lib/channel-batch-edit'
import {
  getPassthroughKeys,
  getPassthroughLabels,
} from '../../lib/channel-configuration'
import { getChannelTypeLabel } from '../../lib/channel-utils'
import {
  getHeaderPassthroughState,
  setHeaderPassthrough,
} from '../../lib/header-passthrough'
import {
  extractMappingSourceModels,
  extractRedirectModels,
  getModelMappingGuardrail,
  modelOptionsWithRedirects,
} from '../../lib/model-mapping-validation'
import type { MonitorTemplate } from '../../types'
import { ChannelTypeLogo } from '../channel-type-badge'
import { ModelMappingEditor } from '../model-mapping-editor'
import { ModelMappingLink, ModelMappingNotice } from '../model-mapping-notice'
import { ModelQuickActions } from '../model-quick-actions'
import { BatchMonitorFields } from './channel-batch-monitor'
import { FetchModelsDialog } from './fetch-models-dialog'

function BatchModelActions(props: {
  channel: BatchChannel
  source: Draft
  presets: ReturnType<typeof useChannelModelPresets>
  models: string[]
  onChange: (models: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const canFetch = useAuthStore((s) =>
    hasPermission(
      s.auth.user,
      ADMIN_PERMISSION_RESOURCES.CHANNEL,
      ADMIN_PERMISSION_ACTIONS.OPERATE
    )
  )
  // Discovery uses the saved channel. Only provider plugins have passthrough fields in batch details.
  const fetchable =
    MODEL_FETCHABLE_TYPES.has(props.channel.type) ||
    (props.channel.type === CHANNEL_TYPE_TASK_PLUGIN &&
      !!props.channel.field_passthrough)
  return (
    <>
      <ModelQuickActions
        compact
        presets={props.presets}
        channelType={props.source.type}
        models={props.models}
        onChange={props.onChange}
        canFetch={canFetch}
        onFetch={fetchable ? () => setOpen(true) : undefined}
      />
      {open && canFetch && fetchable && (
        <FetchModelsDialog
          open
          onOpenChange={setOpen}
          channel={props.channel}
          existingModelsOverride={props.models}
          onModelsSelected={props.onChange}
          redirectModels={extractRedirectModels(props.source.model_mapping)}
          redirectSourceModels={extractMappingSourceModels(
            props.source.model_mapping
          )}
        />
      )}
    </>
  )
}

function SavedKey({ id }: { id: number }) {
  const { t } = useTranslation()
  const { channelKey, isChannelKeyLoading, handleRevealKey, verification } =
    useChannelKeyDisclosure(true, id)
  return (
    <>
      {channelKey === null ? (
        <Button
          type='button'
          variant='ghost'
          size='sm'
          onClick={handleRevealKey}
          disabled={isChannelKeyLoading || verification.isActive}
        >
          <Eye />
          {t('Reveal key')}
        </Button>
      ) : (
        <Textarea
          readOnly
          aria-label={t('Current key')}
          value={channelKey}
          className='font-mono'
        />
      )}
      <SecureVerificationDialog {...verification.dialogProps} />
    </>
  )
}

type InputProps = {
  templates?: MonitorTemplate[]
  field: Field
  row: Draft
  channel?: BatchChannel
  options: { value: string; label: string }[]
  onChange: (value: Draft[Field]) => void
  onPassthroughChange?: (enabled: boolean) => void
}
function BatchInput({
  templates,
  field,
  row,
  channel,
  options,
  onChange,
  onPassthroughChange,
}: InputProps) {
  const { t } = useTranslation()
  const { labels } = useBatchEditLabels()
  const root = useAuthStore((s) => s.auth.user?.role === ROLE.SUPER_ADMIN)
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const channelName = channel
    ? `${channel.name} #${channel.id}`
    : t('All channels')
  const label = `${labels[field]} · ${channelName}`
  if (channel && individualOnly(channel.type, field)) {
    return (
      <span className='text-muted-foreground text-xs'>
        {t('Edit this setting in the individual channel editor.')}
      </span>
    )
  }
  switch (field) {
    case 'monitor':
      return (
        <BatchMonitorFields
          label={label}
          models={row.models}
          value={row.monitor}
          templates={templates ?? []}
          onChange={(patch) => onChange(applyMonitorPatch(row, patch))}
        />
      )
    case 'type':
      return (
        <NativeSelect
          className='w-full'
          aria-label={label}
          value={row.type}
          onChange={(e) => onChange(Number(e.target.value))}
        >
          {CHANNEL_TYPE_OPTIONS.map((o) => (
            <NativeSelectOption
              key={o.value}
              value={o.value}
              disabled={individualTypes.includes(o.value)}
            >
              {t(o.label)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      )
    case 'key': {
      const multi = channel?.channel_info.is_multi_key
      const placeholder = t('Leave blank to keep the existing key')
      return (
        <div className='space-y-2'>
          {multi && (
            <NativeSelect
              aria-label={t('API Key')}
              value={row.key.mode}
              onChange={(e) =>
                onChange({
                  ...row.key,
                  mode: e.target.value === 'append' ? 'append' : 'replace',
                })
              }
            >
              <NativeSelectOption value='append'>
                {t('Append')}
              </NativeSelectOption>
              <NativeSelectOption value='replace'>
                {t('Replace')}
              </NativeSelectOption>
            </NativeSelect>
          )}
          {multi || [41, 57].includes(row.type) ? (
            <Textarea
              autoComplete='off'
              spellCheck={false}
              aria-label={label}
              placeholder={placeholder}
              value={row.key.value}
              onChange={(e) => onChange({ ...row.key, value: e.target.value })}
            />
          ) : (
            <PasswordInput
              aria-label={label}
              placeholder={placeholder}
              autoComplete='new-password'
              value={row.key.value}
              onChange={(e) => onChange({ ...row.key, value: e.target.value })}
            />
          )}
          {channel?.has_key && root && <SavedKey id={channel.id} />}
        </div>
      )
    }
    case 'groups':
    case 'models':
      return (
        <>
          <label htmlFor={id} className='sr-only'>
            {label}
          </label>
          <MultiSelect
            id={id}
            selected={row[field]}
            onChange={onChange}
            options={options}
            allowCreate={field === 'models'}
            maxVisibleChips={6}
            placeholder={
              field === 'models' ? t('Select models') : t('Select groups')
            }
          />
        </>
      )
    case 'field_passthrough': {
      const keys = getPassthroughKeys(
        row.type,
        !channel || !!channel.field_passthrough
      )
      if (!keys.length) {
        return (
          <span className='text-muted-foreground text-xs'>
            {t('This channel does not support field passthrough.')}
          </span>
        )
      }
      const names = getPassthroughLabels(t, row.type)
      return (
        <div
          role='group'
          aria-label={label}
          className={
            channel
              ? 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-x-6'
              : 'divide-y'
          }
        >
          {keys.map((key) => {
            const value = row.field_passthrough[key]
            const controlId = `${id}-${key}`
            if (channel) {
              return (
                <SettingsSwitchField
                  key={key}
                  controlId={controlId}
                  className='gap-2 py-1.5 wrap-anywhere'
                  label={names[key]}
                  checked={!!value}
                  onCheckedChange={(enabled) =>
                    onChange({ ...row.field_passthrough, [key]: enabled })
                  }
                />
              )
            }
            return (
              <div
                key={key}
                className='flex items-center justify-between gap-3 py-2'
              >
                <Label htmlFor={controlId} className='wrap-anywhere'>
                  {names[key]}
                </Label>
                <NativeSelect
                  id={controlId}
                  value={value === undefined ? '' : String(value)}
                  onChange={(event) => {
                    const next = { ...row.field_passthrough }
                    if (event.target.value === '') delete next[key]
                    else next[key] = event.target.value === 'true'
                    onChange(next)
                  }}
                >
                  <NativeSelectOption value=''>
                    {t('Unchanged')}
                  </NativeSelectOption>
                  <NativeSelectOption value='true'>
                    {t('Enable')}
                  </NativeSelectOption>
                  <NativeSelectOption value='false'>
                    {t('Disable')}
                  </NativeSelectOption>
                </NativeSelect>
              </div>
            )
          })}
        </div>
      )
    }
    case 'auto_ban':
      return (
        <div className='flex items-center gap-2'>
          <Switch
            checked={row[field]}
            onCheckedChange={onChange}
            aria-label={label}
          />
          {row[field] ? t('Enabled') : t('Disabled')}
        </div>
      )
    case 'proxy':
      return (
        <div className='space-y-2'>
          <label className='sr-only' htmlFor={id}>
            {label}
          </label>
          <ProxyPoolSelect
            id={id}
            value={row.proxy.id}
            onValueChange={(next) => onChange({ id: next, url: '' })}
          />
          {!row.proxy.id && (
            <Input
              aria-label={`${t('Proxy Address')} · ${channel?.name ?? t('All channels')}`}
              value={row.proxy.url}
              autoComplete='off'
              onChange={(e) => onChange({ id: 0, url: e.target.value })}
              placeholder={t('Leave empty for a direct connection')}
            />
          )}
        </div>
      )
    case 'model_mapping':
      return (
        <div role='group' aria-label={label}>
          <ModelMappingEditor
            compact={!!channel}
            requireComplete
            value={row.model_mapping}
            onChange={onChange}
            sourceModelOptions={row.models}
            targetModelOptions={row.models}
          />
        </div>
      )
    case 'param_override':
    case 'header_override': {
      const headerState =
        field === 'header_override'
          ? getHeaderPassthroughState(row.header_override)
          : undefined
      const toggle = onPassthroughChange && (
        <SettingsSwitchField
          className='justify-start gap-3 py-1'
          controlId={id}
          label={
            <>
              {labels[passthroughFields[field]]}{' '}
              <span className='sr-only'>· {channelName}</span>
            </>
          }
          checked={
            field === 'param_override'
              ? row.pass_through_body_enabled
              : headerState === 'enabled'
          }
          disabled={headerState === 'invalid'}
          description={
            headerState === 'invalid'
              ? t('Fix the Request Header Override JSON first')
              : undefined
          }
          onCheckedChange={onPassthroughChange}
        />
      )
      return (
        <div className='space-y-1'>
          <div className='flex items-center gap-2'>
            {!expanded && toggle}
            <Button
              type='button'
              size='icon'
              variant='ghost'
              className='ms-auto'
              aria-label={`${t('Expand')} · ${label}`}
              onClick={() => setExpanded(true)}
            >
              <Expand />
            </Button>
          </div>
          <JsonCodeEditor
            ariaLabel={label}
            value={row[field]}
            onChange={onChange}
            placeholder='{}'
            heightClassName={channel ? 'h-24' : 'h-40'}
          />
          {expanded && (
            <Dialog
              open
              onOpenChange={setExpanded}
              title={label}
              contentClassName='sm:max-w-3xl'
              footer={
                <Button type='button' onClick={() => setExpanded(false)}>
                  {t('Done')}
                </Button>
              }
            >
              {toggle}
              <JsonCodeEditor
                ariaLabel={label}
                value={row[field]}
                onChange={onChange}
                heightClassName='h-80'
              />
            </Dialog>
          )}
        </div>
      )
    }
    default:
      return (
        <Input
          value={row[field]}
          aria-label={label}
          autoComplete='off'
          inputMode={
            field === 'priority' || field === 'weight' ? 'numeric' : 'text'
          }
          onChange={(e) => onChange(e.target.value)}
        />
      )
  }
}

interface Props {
  field: Field
  channels: BatchChannel[]
  original: Draft[]
  changed: Field[][]
  invalidID?: number
  onViewRow: (i: number, field: Field) => void
}
export function ChannelBatchEditFields({
  field,
  channels,
  original,
  changed,
  invalidID,
  onViewRow,
}: Props) {
  const { t } = useTranslation()
  const { labels, describe, locale } = useBatchEditLabels()
  const {
    control,
    setValue,
    formState: { errors },
  } = useFormContext<BatchEditForm>()
  const rows = useWatch({ control, name: 'rows' })
  const [copyFrom, setCopyFrom] = useState<number | null>(null)
  const [targets, setTargets] = useState<string[]>([])
  const [uniform, setUniform] = useState<Draft | null>(null)
  const [monitorPatch, setMonitorPatch] = useState<MonitorPatch>({})
  const [copyRequest, setCopyRequest] = useState(false)
  const monitoring = field === 'monitor'
  const templates = useQuery({
    queryKey: ['channel-batch-monitor-templates'],
    queryFn: getMonitorTemplates,
    enabled: monitoring,
    gcTime: 0,
    staleTime: Infinity,
  })
  const [scope, setScope] = useState({ rules: false, passthrough: false })
  const scopeId = useId()
  const modelPresets = useChannelModelPresets(field === 'models')
  const [modelSource, setModelSource] = useState(0)
  const groupQuery = useQuery({
    queryKey: ['groups'],
    queryFn: async () => requireServerSuccess(await getGroups()),
    enabled: field === 'groups',
  })
  const mapping = field === 'model_mapping'
  const modelNames = useMemo(() => {
    if (field !== 'models') return []
    return [
      ...new Set([
        ...original.flatMap((d) => d.models),
        ...modelPresets.models,
      ]),
    ]
  }, [original, field, modelPresets.models])
  const options = useMemo(() => {
    const values =
      field === 'groups'
        ? new Set([
            ...original.flatMap((d) => d.groups),
            ...(groupQuery.data?.data ?? []),
          ])
        : modelNames
    return Array.from(values, (value) => ({ label: value, value }))
  }, [original, field, modelNames, groupQuery.data])
  const fieldControls = field === 'field_passthrough'
  // Only channels of the same effective type can share a set of controls.
  const groups = new Map<number, number[]>()
  if (fieldControls) {
    rows.forEach((row, i) => {
      if (
        !getPassthroughKeys(row.type, !!channels[i].field_passthrough).length
      ) {
        return
      }
      const group = groups.get(row.type)
      if (group) group.push(i)
      else groups.set(row.type, [i])
    })
  }
  const uniformGroups = [...groups].filter(([, indexes]) => indexes.length > 1)
  const source = copyFrom === null ? uniform : rows[copyFrom]
  const eligible = fieldControls
    ? (groups.get(source?.type ?? uniformGroups[0]?.[0]) ?? [])
    : channels.flatMap((ch, i) => (individualOnly(ch.type, field) ? [] : [i]))
  const override = field === 'header_override' || field === 'param_override'
  const wideEditor = mapping || override || fieldControls || monitoring
  const canToggle = (i: number) =>
    override && !individualOnly(channels[i].type, passthroughFields[field])
  const set = (i: number, value: Draft[Field], key: keyof Draft = field) => {
    setValue(`rows.${i}.${key}`, value, {
      shouldDirty: true,
      shouldValidate: !!errors.rows,
    })
  }
  const apply = (draft: Draft, indexes: number[]) => {
    for (const i of indexes) {
      if (monitoring) {
        let patch = monitorPatch
        if (copyFrom !== null) {
          const m = draft.monitor
          patch = {
            enabled: m.enabled,
            managed: m.managed,
            // Robot credentials and destinations always stay with the target.
            managed_policy: {
              curfew: m.managed_policy.curfew ?? null,
              ban: m.managed_policy.ban ?? null,
              error_probe: m.managed_policy.error_probe ?? null,
              speed: m.managed_policy.speed ?? null,
            },
            monitor_mode: m.monitor_mode,
            interval_seconds: m.interval_seconds,
            jitter_seconds: m.jitter_seconds,
            stream: m.stream,
            endpoint_type: m.endpoint_type,
          }
          const selected = m.monitored_models.filter((model) =>
            draft.models.includes(model)
          )
          if (selected.length) patch.monitored_models = selected
          if (copyRequest) {
            Object.assign(patch, {
              template_id: m.template_id,
              headers: m.headers,
              body_mode: m.body_mode,
              body_json: m.body_json,
            })
          }
        }
        set(i, applyMonitorPatch(rows[i], patch, copyFrom === null))
      } else if (fieldControls) {
        if (rows[i].type !== draft.type) continue
        const next = { ...rows[i].field_passthrough }
        for (const key of getPassthroughKeys(
          draft.type,
          !!channels[i].field_passthrough
        )) {
          const value = draft.field_passthrough[key]
          if (copyFrom !== null || value !== undefined) next[key] = !!value
        }
        set(i, next)
      } else if (field === 'key') {
        set(i, { ...rows[i].key, value: draft.key.value })
      } else if (field === 'param_override') {
        if (scope.rules) set(i, draft.param_override)
        if (scope.passthrough && canToggle(i)) {
          set(i, draft.pass_through_body_enabled, 'pass_through_body_enabled')
        }
      } else if (field === 'header_override') {
        const changeSwitch = scope.passthrough && canToggle(i)
        if (!scope.rules && !changeSwitch) continue
        const text = scope.rules
          ? draft.header_override
          : rows[i].header_override
        const switchSource = changeSwitch
          ? draft.header_override
          : rows[i].header_override
        const enabled = getHeaderPassthroughState(switchSource) === 'enabled'
        const matches =
          (getHeaderPassthroughState(text) === 'enabled') === enabled
        set(i, matches ? text : setHeaderPassthrough(text, enabled))
      } else {
        set(i, draft[field])
      }
    }
  }
  const selected =
    copyFrom === null
      ? eligible
      : eligible.filter((i) => i !== copyFrom && targets.includes(String(i)))
  const supportsSwitch =
    override &&
    eligible.some(canToggle) &&
    (copyFrom === null || canToggle(copyFrom))
  const invalidHeaders =
    field === 'header_override' &&
    source &&
    (getHeaderPassthroughState(source.header_override) === 'invalid' ||
      (!scope.rules &&
        selected.some(
          (i) =>
            canToggle(i) &&
            getHeaderPassthroughState(rows[i].header_override) === 'invalid'
        )))
  const missingSelection =
    override && !scope.rules && !(scope.passthrough && selected.some(canToggle))
  const overrideScope = override && source && supportsSwitch && (
    <div className='space-y-2'>
      <p className='text-muted-foreground text-xs'>
        {t(
          'Only checked settings are applied. Each channel keeps its other settings.'
        )}
      </p>
      <div className='flex flex-wrap gap-x-5 gap-y-2'>
        <Label htmlFor={`${scopeId}-passthrough`}>
          <Checkbox
            id={`${scopeId}-passthrough`}
            checked={scope.passthrough}
            onCheckedChange={(passthrough) =>
              setScope({ ...scope, passthrough })
            }
          />
          {labels[passthroughFields[field]]}
        </Label>
        <Label htmlFor={`${scopeId}-rules`}>
          <Checkbox
            id={`${scopeId}-rules`}
            checked={scope.rules}
            onCheckedChange={(rules) => setScope({ ...scope, rules })}
          />
          {labels[field]}
        </Label>
      </div>
      {invalidHeaders && (
        <FieldError>
          {t('Fix the Request Header Override JSON first')}
        </FieldError>
      )}
    </div>
  )
  let hint = t('Only modified fields will be saved.')
  if (field === 'type') {
    hint = t('Check the upstream address and key before changing the type.')
  }
  if (fieldControls) {
    hint = t(
      'Set for all and Copy to channels only apply to channels of the same type.'
    )
  }
  if (field === 'models') {
    hint = t('Model discovery uses the saved channel connection settings.')
  }
  if (field === 'key') hint = t('Only newly entered keys can be copied.')
  if (mapping) {
    hint = t(
      'Users call the model on the left. The platform forwards the request to the upstream model on the right.'
    )
  }
  if (monitoring) {
    hint = t(
      'Choose at least one model for each channel with monitoring enabled.'
    )
  }
  if (field === 'header_override') {
    hint = t(
      'The switch adds or removes the * rule. Other header overrides are preserved.'
    )
  }
  if (field === 'param_override') {
    hint = t(
      'Body passthrough bypasses parameter overrides. Saved rules are kept.'
    )
  }
  return (
    <div className='space-y-3'>
      <div className='flex flex-wrap items-center justify-between gap-2'>
        <p className='text-muted-foreground text-xs'>{hint}</p>
        <Button
          type='button'
          variant='outline'
          size='sm'
          disabled={!eligible.length}
          onClick={() => {
            setScope({ rules: !supportsSwitch, passthrough: false })
            setMonitorPatch({})
            setModelSource(eligible[0])
            setUniform({
              ...rows[eligible[0]],
              field_passthrough: {},
              model_mapping:
                mapping && !isCompleteMapping(rows[eligible[0]].model_mapping)
                  ? original[eligible[0]].model_mapping
                  : rows[eligible[0]].model_mapping,
              models:
                mapping || monitoring
                  ? [...new Set(eligible.flatMap((i) => rows[i].models))]
                  : rows[eligible[0]].models,
              key: { mode: 'replace', value: '' },
            })
          }}
        >
          {t('Set for all')}
        </Button>
      </div>
      <StaticDataTable
        data={channels}
        getRowKey={(ch) => ch.id}
        tableClassName={
          wideEditor ? 'table-fixed min-w-[820px]' : 'table-fixed min-w-[620px]'
        }
        getRowClassName={(ch, i) => {
          if (invalidID === ch.id || errors.rows?.[i]?.[field]) {
            return 'bg-destructive/5'
          }
          return changed[i].includes(field) ? 'bg-primary/5' : undefined
        }}
        columns={[
          {
            id: 'channel',
            header: t('Channel'),
            className: wideEditor ? 'w-[17%]' : 'w-[23%]',
            cell: (ch, i) => (
              <div className='space-y-1 wrap-anywhere whitespace-normal'>
                <div className='flex items-center gap-2 font-medium'>
                  <ChannelTypeLogo type={rows[i].type} />
                  {rows[i].name || ch.name}
                </div>
                <div className='text-muted-foreground text-xs'>
                  #{ch.id} · {t(getChannelTypeLabel(rows[i].type))}
                </div>
              </div>
            ),
          },
          {
            id: 'current',
            header: t('Current value'),
            className: wideEditor ? 'w-[19%]' : 'w-[22%]',
            cell: (ch, i) => (
              <div className='text-muted-foreground max-h-24 overflow-auto text-xs wrap-anywhere whitespace-pre-line'>
                {override && canToggle(i) && (
                  <div className='mb-1 font-medium'>
                    {labels[passthroughFields[field]]} ·{' '}
                    {describe(original[i], passthroughFields[field], ch)}
                  </div>
                )}
                {monitoring && !ch.monitor
                  ? t('Not configured')
                  : describe(original[i], field, ch)}
                {field === 'key' &&
                  ch.channel_info.is_multi_key &&
                  ` (${formatNumber(ch.channel_info.multi_key_size, locale)})`}
              </div>
            ),
          },
          {
            id: 'edit',
            header: labels[field],
            cellClassName: 'whitespace-normal overflow-visible',
            cell: (ch, i) => {
              const error = errors.rows?.[i]?.[field]?.message
              const row = rows[i]
              const guardrail =
                mapping || field === 'models'
                  ? getModelMappingGuardrail(row.model_mapping, row.models)
                  : undefined
              return (
                <div
                  id={`batch-row-${field}-${ch.id}`}
                  tabIndex={-1}
                  className='focus-visible:outline-ring space-y-2 rounded-md'
                >
                  <BatchInput
                    templates={templates.data}
                    row={row}
                    channel={ch}
                    field={field}
                    options={
                      field === 'models' && guardrail
                        ? modelOptionsWithRedirects(
                            new Set([
                              ...modelNames,
                              ...row.models,
                              ...guardrail.missingSourceModels,
                            ]),
                            guardrail.entries,
                            t
                          )
                        : options
                    }
                    onChange={(v) => set(i, v)}
                    onPassthroughChange={
                      canToggle(i)
                        ? (enabled) => {
                            if (field === 'header_override') {
                              set(
                                i,
                                setHeaderPassthrough(
                                  row.header_override,
                                  enabled
                                )
                              )
                            } else set(i, enabled, 'pass_through_body_enabled')
                          }
                        : undefined
                    }
                  />
                  {field === 'models' && guardrail && (
                    <ModelMappingLink
                      count={guardrail.entries.length}
                      onView={() => onViewRow(i, 'model_mapping')}
                    />
                  )}
                  {guardrail && (
                    <ModelMappingNotice
                      field={mapping ? 'model_mapping' : 'models'}
                      guardrail={guardrail}
                      models={row.models}
                      onUpdateModels={(models) => set(i, models, 'models')}
                      onView={() =>
                        onViewRow(i, mapping ? 'models' : 'model_mapping')
                      }
                    />
                  )}
                  {field === 'models' && (
                    <BatchModelActions
                      channel={ch}
                      source={row}
                      presets={modelPresets}
                      models={row.models}
                      onChange={(models) => set(i, models)}
                    />
                  )}
                  {error && <FieldError>{t(error)}</FieldError>}
                </div>
              )
            },
          },
          {
            id: 'actions',
            header: t('Actions'),
            className: 'w-24 text-end',
            cellClassName: 'text-end',
            cell: (ch, i) => (
              <>
                <Button
                  type='button'
                  size='icon'
                  variant='ghost'
                  title={t('Reset')}
                  aria-label={`${t('Reset')} · ${ch.name}`}
                  disabled={!changed[i].includes(field)}
                  onClick={() => {
                    set(i, original[i][field])
                    if (field === 'param_override') {
                      set(
                        i,
                        original[i].pass_through_body_enabled,
                        'pass_through_body_enabled'
                      )
                    }
                  }}
                >
                  <RotateCcw />
                </Button>
                <Button
                  type='button'
                  size='icon'
                  variant='ghost'
                  title={t('Copy to channels')}
                  aria-label={`${t('Copy to channels')} · ${ch.name}`}
                  disabled={
                    (fieldControls
                      ? !uniformGroups.some(([, indexes]) =>
                          indexes.includes(i)
                        )
                      : !eligible.includes(i) || eligible.length < 2) ||
                    (mapping && !isCompleteMapping(rows[i].model_mapping)) ||
                    (field === 'key' && !rows[i].key.value.trim())
                  }
                  onClick={() => {
                    setScope({ rules: true, passthrough: canToggle(i) })
                    setCopyRequest(false)
                    setCopyFrom(i)
                    setTargets([])
                  }}
                >
                  <Copy />
                </Button>
              </>
            ),
          },
        ]}
      />
      {uniform && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setUniform(null)
          }}
          contentClassName={mapping || monitoring ? 'sm:max-w-3xl' : undefined}
          title={`${t('Set for all')} · ${labels[field]}`}
          description={t(
            'Apply to {{total}} eligible channels. You can still edit individual rows.',
            { total: formatNumber(eligible.length, locale) }
          )}
          footer={
            <Button
              type='button'
              disabled={
                missingSelection ||
                !!invalidHeaders ||
                (monitoring &&
                  (!Object.keys(monitorPatch).length ||
                    !!channelPolicyError(monitorPatch.managed_policy) ||
                    (monitorPatch.modelScope === 'custom' &&
                      !monitorPatch.monitored_models?.length))) ||
                (fieldControls &&
                  (!eligible.length ||
                    !Object.keys(uniform.field_passthrough).length)) ||
                (mapping && !isCompleteMapping(uniform.model_mapping)) ||
                (field === 'key' && !uniform.key.value.trim())
              }
              onClick={() => {
                apply(uniform, eligible)
                setUniform(null)
              }}
            >
              {fieldControls ? t('Apply') : t('Apply to all')}
            </Button>
          }
        >
          {fieldControls && (
            <div className='flex items-center justify-between gap-3'>
              <Label htmlFor={`${scopeId}-type`}>{t('Channel type')}</Label>
              <NativeSelect
                id={`${scopeId}-type`}
                value={uniform.type}
                onChange={(e) => {
                  const type = Number(e.target.value)
                  setUniform({ ...uniform, type, field_passthrough: {} })
                }}
              >
                {uniformGroups.map(([type, indexes]) => (
                  <NativeSelectOption key={type} value={type}>
                    {t(getChannelTypeLabel(type))} (
                    {formatNumber(indexes.length, locale)})
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </div>
          )}
          {monitoring ? (
            <BatchMonitorFields
              uniform
              label={labels.monitor}
              models={uniform.models}
              templates={templates.data ?? []}
              value={monitorPatch}
              onChange={setMonitorPatch}
            />
          ) : (
            <BatchInput
              row={uniform}
              field={field}
              options={options}
              onChange={(v) => {
                if (
                  field === 'header_override' &&
                  typeof v === 'string' &&
                  getHeaderPassthroughState(v) !== 'invalid'
                ) {
                  const diff = headerChanges(
                    rows[eligible[0]].header_override,
                    v
                  )
                  setScope({
                    rules: diff.rules,
                    passthrough:
                      supportsSwitch && (scope.passthrough || diff.passthrough),
                  })
                }
                if (field === 'param_override') {
                  setScope({ ...scope, rules: true })
                }
                setUniform({ ...uniform, [field]: v })
              }}
              onPassthroughChange={
                supportsSwitch
                  ? (enabled) => {
                      setScope({ ...scope, passthrough: true })
                      if (field === 'header_override') {
                        setUniform({
                          ...uniform,
                          header_override: setHeaderPassthrough(
                            uniform.header_override,
                            enabled
                          ),
                        })
                      } else {
                        setUniform({
                          ...uniform,
                          pass_through_body_enabled: enabled,
                        })
                      }
                    }
                  : undefined
              }
            />
          )}
          {field === 'models' && (
            <div className='space-y-2'>
              <div className='flex items-center gap-2'>
                <Label htmlFor={`${scopeId}-source`}>{t('Source')}</Label>
                <NativeSelect
                  id={`${scopeId}-source`}
                  className='min-w-0 flex-1'
                  value={channels[modelSource].id}
                  onChange={(e) => setModelSource(e.target.selectedIndex)}
                >
                  {channels.map((channel, i) => (
                    <NativeSelectOption key={channel.id} value={channel.id}>
                      {channel.name} #{channel.id} ·{' '}
                      {t(getChannelTypeLabel(rows[i].type))}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              </div>
              <BatchModelActions
                channel={channels[modelSource]}
                source={rows[modelSource]}
                presets={modelPresets}
                models={uniform.models}
                onChange={(models) => setUniform({ ...uniform, models })}
              />
            </div>
          )}
          {overrideScope}
        </Dialog>
      )}
      {copyFrom !== null && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setCopyFrom(null)
          }}
          title={`${t('Copy to channels')} · ${labels[field]}`}
          description={`${channels[copyFrom].name} #${channels[copyFrom].id}`}
          footer={
            <Button
              type='button'
              disabled={
                !selected.length || missingSelection || !!invalidHeaders
              }
              onClick={() => {
                apply(rows[copyFrom], selected)
                setCopyFrom(null)
              }}
            >
              {t('Apply')}
            </Button>
          }
        >
          <MultiSelect
            options={eligible
              .filter((i) => i !== copyFrom)
              .map((i) => ({
                value: String(i),
                label: `${channels[i].name} #${channels[i].id}`,
              }))}
            selected={targets}
            onChange={setTargets}
            placeholder={t('Channels')}
          />
          {monitoring && (
            <div className='space-y-3'>
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Only matching models are selected. Channels with no matches keep their selection.'
                )}
              </p>
              <Label htmlFor={`${scopeId}-request`}>
                <Checkbox
                  id={`${scopeId}-request`}
                  checked={copyRequest}
                  onCheckedChange={setCopyRequest}
                />
                {t('Copy template, custom headers and request body')}
              </Label>
            </div>
          )}
          {overrideScope}
        </Dialog>
      )}
    </div>
  )
}
