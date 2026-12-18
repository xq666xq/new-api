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
import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { JsonCodeEditor } from '@/components/json-code-editor'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ChannelPolicyFields } from '@/features/channel-monitor/components/channel-policy-fields'
import { CustomHeadersEditor } from '@/features/channel-monitor/components/custom-headers-editor'
import {
  MONITOR_ENDPOINT_OPTIONS,
  STREAM_INCOMPATIBLE_ENDPOINTS,
} from '@/features/channel-monitor/constants'
import { SettingsSwitchField } from '@/features/system-settings/components/settings-form-layout'
import { toIntlLocale } from '@/i18n/languages'
import { formatNumber } from '@/lib/format'

import type { MonitorPatch } from '../../lib/channel-batch-edit'
import type { MonitorTemplate } from '../../types'
import { ModelMonitoringSwitch } from './model-monitoring-switch'

type Props = {
  label: string
  models: string[]
  templates: MonitorTemplate[]
  value: MonitorPatch
  onChange: (patch: MonitorPatch) => void
  uniform?: boolean
}

function MonitoredModelSwitches(props: {
  models: string[]
  selected?: string[]
  onChange: (models: string[]) => void
  uniform: boolean
}) {
  const { t, i18n } = useTranslation()
  const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)
  const [search, setSearch] = useState('')
  const models = [...new Set(props.models)]
  const selected = new Set(props.selected)
  const searchable = models.length > 8
  const query = searchable ? search.trim().toLowerCase() : ''
  const visible = query
    ? models.filter((model) => model.toLowerCase().includes(query))
    : models
  const count = models.filter((model) => selected.has(model)).length
  function toggleModel(model: string) {
    const next = new Set(selected)
    if (next.has(model)) next.delete(model)
    else next.add(model)
    props.onChange(models.filter((name) => next.has(name)))
  }

  return (
    <div
      role='group'
      aria-label={props.uniform ? t('Select models') : t('Monitored models')}
      className='grid min-w-0 gap-1.5'
    >
      <div className='flex flex-wrap items-center gap-2'>
        {!props.uniform && (
          <span className='text-sm font-medium'>{t('Monitored models')}</span>
        )}
        <span className='text-muted-foreground text-xs'>
          {t('Selected {{selected}} / {{total}}', {
            selected: formatNumber(count, locale),
            total: formatNumber(models.length, locale),
          })}
        </span>
        <div className='ms-auto flex gap-1'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            className='h-6 text-xs'
            disabled={!visible.length}
            onClick={() =>
              props.onChange(
                query ? [...new Set([...selected, ...visible])] : models
              )
            }
          >
            {query ? t('Select all matching models') : t('Select all')}
          </Button>
          {!query && (
            <Button
              type='button'
              variant='ghost'
              size='sm'
              className='h-6 text-xs'
              disabled={!count}
              onClick={() => props.onChange([])}
            >
              {t('Select none')}
            </Button>
          )}
        </div>
      </div>
      {searchable && (
        <Input
          type='search'
          aria-label={t('Search models...')}
          placeholder={t('Search models...')}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      )}
      <div className='grid max-h-44 grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-5 overflow-y-auto rounded-lg border px-3'>
        {visible.length === 0 && (
          <span className='text-muted-foreground py-2 text-sm'>
            {query
              ? t('No models match your search')
              : t('No models available')}
          </span>
        )}
        {visible.map((model) => (
          <Label
            key={model}
            className='min-w-0 cursor-pointer justify-between gap-3 py-2 font-normal'
          >
            <span className='min-w-0 leading-5 wrap-anywhere'>{model}</span>
            <ModelMonitoringSwitch
              model={model}
              checked={selected.has(model)}
              onCheckedChange={() => toggleModel(model)}
            />
          </Label>
        ))}
      </div>
    </div>
  )
}

export function BatchMonitorFields({
  label,
  models,
  templates,
  value,
  onChange,
  uniform = false,
}: Props) {
  const { t } = useTranslation()
  const id = useId()
  const streamDisabled = STREAM_INCOMPATIBLE_ENDPOINTS.has(
    value.endpoint_type ?? ''
  )
  const update = (change: MonitorPatch) => {
    if (!uniform) {
      onChange(change)
      return
    }
    const next = { ...value, ...change }
    for (const key of Object.keys(next) as (keyof MonitorPatch)[]) {
      if (next[key] === undefined) delete next[key]
    }
    onChange(next)
  }
  const keep = uniform && (
    <NativeSelectOption value=''>{t('Unchanged')}</NativeSelectOption>
  )
  const switches = {
    enabled: t('Enable monitoring'),
    managed: t('Channel hosting'),
    stream: t('Stream Mode'),
  }
  const seconds = {
    interval_seconds: t('Probe interval (seconds)'),
    jitter_seconds: t('Random jitter (seconds)'),
  }
  const showModels = !uniform || value.modelScope === 'custom'
  const templateId = value.template_id
  const templateSelected = !!templateId
  const headers = value.headers
  const bodyMode = value.body_mode
  return (
    <div role='group' aria-label={label} className='min-w-0 space-y-2.5'>
      <div className='grid gap-x-4 gap-y-1.5 sm:grid-cols-3'>
        {(['enabled', 'managed', 'stream'] as const).map((key) => {
          const controlId = `${id}-${key}`
          const disabled = key === 'stream' && streamDisabled
          if (!uniform) {
            return (
              <SettingsSwitchField
                key={key}
                className='gap-2 py-1'
                controlId={controlId}
                label={switches[key]}
                checked={!!value[key] && !disabled}
                disabled={disabled}
                onCheckedChange={(checked) => update({ [key]: checked })}
              />
            )
          }
          return (
            <div key={key} className='grid gap-1.5'>
              <Label htmlFor={controlId}>{switches[key]}</Label>
              <NativeSelect
                id={controlId}
                className='w-full'
                disabled={disabled}
                value={disabled ? 'false' : String(value[key] ?? '')}
                onChange={(e) =>
                  update({
                    [key]:
                      e.target.value === ''
                        ? undefined
                        : e.target.value === 'true',
                  })
                }
              >
                {keep}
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
      <div className='grid grid-cols-2 items-start gap-3 sm:grid-cols-3'>
        <div className='col-span-2 grid min-w-0 gap-1.5 sm:col-span-1'>
          <Label htmlFor={`${id}-mode`}>{t('Monitoring mode')}</Label>
          <NativeSelect
            className='w-full'
            id={`${id}-mode`}
            value={value.monitor_mode ?? ''}
            onChange={(e) =>
              update({
                monitor_mode:
                  (e.target.value as MonitorPatch['monitor_mode']) || undefined,
              })
            }
          >
            {keep}
            <NativeSelectOption value='default'>
              {t('Default probing')}
            </NativeSelectOption>
            <NativeSelectOption value='banned_only'>
              {t('Banned-only probing')}
            </NativeSelectOption>
          </NativeSelect>
        </div>
        {(['interval_seconds', 'jitter_seconds'] as const).map((key) => {
          const interval = key === 'interval_seconds'
          const min = interval ? 5 : 0
          const max = interval
            ? 86400
            : Math.max(0, (value.interval_seconds ?? 86400) - 1)
          const number = value[key]
          const invalid =
            number !== undefined &&
            (!Number.isInteger(number) || number < min || number > max)
          return (
            <div key={key} className='grid min-w-0 gap-1.5'>
              <Label htmlFor={`${id}-${key}`}>{seconds[key]}</Label>
              <Input
                id={`${id}-${key}`}
                type='number'
                min={min}
                max={max}
                placeholder={uniform ? t('Unchanged') : undefined}
                value={number ?? ''}
                aria-invalid={invalid}
                onChange={(e) =>
                  update({
                    [key]:
                      e.target.value === '' && uniform
                        ? undefined
                        : Number(e.target.value),
                  })
                }
              />
              {invalid && (
                <FieldError>
                  {t('Enter a whole number between {{min}} and {{max}}.', {
                    min,
                    max,
                  })}
                </FieldError>
              )}
            </div>
          )
        })}
      </div>
      <div className='grid min-w-0 gap-1.5'>
        {uniform && (
          <div className='flex items-center justify-between gap-2'>
            <Label htmlFor={`${id}-models`}>{t('Monitored models')}</Label>
            <NativeSelect
              id={`${id}-models`}
              value={value.modelScope ?? ''}
              onChange={(e) =>
                update({
                  modelScope:
                    (e.target.value as MonitorPatch['modelScope']) || undefined,
                  monitored_models: undefined,
                })
              }
            >
              {keep}
              <NativeSelectOption value='all'>
                {t('All models')}
              </NativeSelectOption>
              <NativeSelectOption value='custom'>
                {t('Select models')}
              </NativeSelectOption>
              <NativeSelectOption value='none'>
                {t('Select none')}
              </NativeSelectOption>
            </NativeSelect>
          </div>
        )}
        {showModels && (
          <MonitoredModelSwitches
            uniform={uniform}
            models={models}
            selected={value.monitored_models}
            onChange={(monitored_models) => update({ monitored_models })}
          />
        )}
        {uniform && value.modelScope === 'custom' && (
          <p className='text-muted-foreground text-xs'>
            {t(
              'Only matching models are selected. Channels with no matches keep their selection.'
            )}
          </p>
        )}
      </div>
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='grid min-w-0 gap-1.5'>
          <Label htmlFor={`${id}-template`}>{t('Detection template')}</Label>
          <NativeSelect
            className='w-full'
            id={`${id}-template`}
            value={templateId ?? ''}
            onChange={(e) => {
              const template = templates.find(
                (item) => String(item.id) === e.target.value
              )
              if (template) {
                update({
                  template_id: template.id,
                  endpoint_type: template.endpointType,
                  stream: template.stream,
                  headers: template.headers,
                  body_mode: template.bodyMode,
                  body_json: template.bodyJson,
                })
                return
              }
              if (uniform) {
                update({
                  template_id: e.target.value === '' ? undefined : 0,
                  endpoint_type: templateSelected
                    ? undefined
                    : value.endpoint_type,
                  stream: templateSelected ? undefined : value.stream,
                  headers: undefined,
                  body_mode: undefined,
                  body_json: undefined,
                })
              } else update({ template_id: 0 })
            }}
          >
            {keep}
            <NativeSelectOption value={0}>
              {t('No template')}
            </NativeSelectOption>
            {templateSelected &&
              !templates.some((item) => item.id === templateId) && (
                <NativeSelectOption value={templateId}>
                  #{templateId}
                </NativeSelectOption>
              )}
            {templates.map((item) => (
              <NativeSelectOption key={item.id} value={item.id}>
                {item.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        <div className='grid min-w-0 gap-1.5'>
          <Label htmlFor={`${id}-endpoint`}>{t('Endpoint Type')}</Label>
          <NativeSelect
            className='w-full'
            id={`${id}-endpoint`}
            value={value.endpoint_type ?? ''}
            onChange={(e) =>
              update({ endpoint_type: e.target.value || undefined })
            }
          >
            {keep}
            {MONITOR_ENDPOINT_OPTIONS.map((item) => (
              <NativeSelectOption key={item.value} value={item.value}>
                {t(item.label)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      </div>
      <ChannelPolicyFields
        value={value.managed_policy}
        uniform={uniform}
        onChange={(change) => {
          if (!uniform) {
            update({ managed_policy: change })
            return
          }
          const patch = { ...value.managed_policy, ...change }
          for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
            if (patch[key] === undefined) delete patch[key]
          }
          update({
            managed_policy: Object.keys(patch).length ? patch : undefined,
          })
        }}
      />
      {templateId === 0 && (
        <Collapsible>
          <CollapsibleTrigger
            type='button'
            className='group text-muted-foreground hover:text-foreground flex w-full items-center gap-2 py-1 text-xs font-medium'
          >
            {t('Request customization')}
            <ChevronDown className='ms-auto size-4 group-aria-expanded:rotate-180' />
          </CollapsibleTrigger>
          <CollapsibleContent className='space-y-3 pt-2'>
            {uniform && (
              <Label htmlFor={`${id}-headers`}>
                <Checkbox
                  id={`${id}-headers`}
                  checked={!!headers}
                  onCheckedChange={(checked) =>
                    update({ headers: checked ? [] : undefined })
                  }
                />
                {t('Custom headers')}
              </Label>
            )}
            {headers && (
              <CustomHeadersEditor
                headers={headers}
                onChange={(items) => update({ headers: items })}
              />
            )}
            <div className='grid gap-1.5'>
              <Label htmlFor={`${id}-body`}>{t('Request body handling')}</Label>
              <NativeSelect
                id={`${id}-body`}
                value={bodyMode ?? ''}
                onChange={(e) => {
                  const mode =
                    (e.target.value as MonitorPatch['body_mode']) || undefined
                  update({
                    body_mode: mode,
                    body_json: mode ? (value.body_json ?? '') : undefined,
                  })
                }}
              >
                {keep}
                <NativeSelectOption value='default'>
                  {t('Default')}
                </NativeSelectOption>
                <NativeSelectOption value='merge'>
                  {t('Merge')}
                </NativeSelectOption>
                <NativeSelectOption value='override'>
                  {t('Override')}
                </NativeSelectOption>
              </NativeSelect>
              {bodyMode && bodyMode !== 'default' && (
                <JsonCodeEditor
                  ariaLabel={t('Body JSON')}
                  value={value.body_json ?? ''}
                  onChange={(body_json) => update({ body_json })}
                  heightClassName='h-36'
                  placeholder='{}'
                />
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  )
}
