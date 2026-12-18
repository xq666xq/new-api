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
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { PasswordInput } from '@/components/password-input'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from '@/components/ui/collapsible'
import { FieldError } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'

import { channelPolicyError, type ChannelPolicyPatch } from '../channel-policy'
import { CurfewTimeFields } from './curfew-time-fields'

type Props = {
  value?: ChannelPolicyPatch
  onChange: (change: ChannelPolicyPatch) => void
  uniform?: boolean
  disabled?: boolean
}

export function ChannelPolicyFields({
  value = {},
  onChange,
  uniform = false,
  disabled,
}: Props) {
  const { t } = useTranslation()
  const id = useId()
  const sections = {
    curfew: t('Curfew'),
    ban: t('Ban and recover'),
    error_probe: t('Error-triggered probe'),
    speed: t('Speed-based up/downgrade'),
    dingtalk: t('DingTalk notification'),
  }
  const keys = Object.keys(sections) as (keyof ChannelPolicyPatch)[]
  const summary = keys
    .filter((key) => value[key] !== undefined)
    .map((key) => {
      if (key !== 'curfew') return sections[key]
      if (!value.curfew?.enabled) {
        return `${sections[key]} · ${value.curfew ? t('Disabled') : t('Inherit global default')}`
      }
      return t('Curfew {{start}}–{{end}}', {
        start: value.curfew.start,
        end: value.curfew.end,
      })
    })
    .join(' · ')
  const robot = value.dingtalk
  let webhookPlaceholder = robot?.has_webhook
    ? t('Configured')
    : t('Global default')
  if (uniform && robot?.webhook_url === undefined) {
    webhookPlaceholder = t('Unchanged')
  }
  const error = channelPolicyError(value)
  function numeric(
    label: string,
    name: string,
    n: number | undefined,
    min: number,
    update: (next?: number) => void
  ) {
    const inputId = `${id}-${name}`
    return (
      <div className='grid min-w-0 gap-1.5'>
        <Label htmlFor={inputId}>{label}</Label>
        <Input
          id={inputId}
          type='number'
          min={min}
          max={2147483647}
          value={n ?? ''}
          aria-invalid={
            n !== undefined &&
            (!Number.isInteger(n) || n < min || n > 2147483647)
          }
          placeholder={`${uniform ? t('Unchanged') : t('Global default')} (≥ ${min})`}
          onChange={(e) =>
            update(e.target.value === '' ? undefined : Number(e.target.value))
          }
        />
      </div>
    )
  }
  return (
    <Collapsible className='min-w-0 rounded-md border px-3'>
      <CollapsibleTrigger
        type='button'
        disabled={disabled}
        className='group flex w-full items-center gap-2 py-2.5 text-start text-sm font-medium'
      >
        <span className='shrink-0'>{t('Managed policy')}</span>
        <span className='text-muted-foreground truncate text-xs font-normal'>
          {summary || (uniform ? t('Unchanged') : t('Inherit global default'))}
        </span>
        <ChevronDown className='ms-auto size-4 shrink-0 group-aria-expanded:rotate-180' />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <fieldset disabled={disabled} className='min-w-0 divide-y'>
          <p className='text-muted-foreground pb-2 text-xs'>
            {t(
              'When on, this channel is governed by the hosting policy: probes drive automatic ban/recover and speed-based up/downgrade per model.'
            )}
          </p>
          {keys.map((key) => {
            const section = value[key]
            let mode = uniform && section === undefined ? '' : 'inherit'
            if (section) mode = section.enabled ? 'on' : 'off'
            return (
              <div
                key={key}
                className='grid min-w-0 gap-2 py-2 sm:grid-cols-3 sm:items-end'
              >
                <div className='grid min-w-0 gap-1.5 sm:col-span-1'>
                  <Label htmlFor={`${id}-${key}`}>{sections[key]}</Label>
                  <NativeSelect
                    id={`${id}-${key}`}
                    className='w-full'
                    value={mode}
                    onChange={(e) => {
                      const choice = e.target.value
                      if (!choice) onChange({ [key]: undefined })
                      else if (choice === 'inherit') onChange({ [key]: null })
                      else if (key === 'curfew') {
                        onChange({
                          curfew:
                            choice === 'on'
                              ? { enabled: true, start: '23:00', end: '07:00' }
                              : { enabled: false },
                        })
                      } else if (
                        choice === 'off' &&
                        channelPolicyError({ [key]: section })
                      ) {
                        onChange({ [key]: { enabled: false } })
                      } else {
                        onChange({
                          [key]: { ...section, enabled: choice === 'on' },
                        })
                      }
                    }}
                  >
                    {uniform && (
                      <NativeSelectOption value=''>
                        {t('Unchanged')}
                      </NativeSelectOption>
                    )}
                    <NativeSelectOption value='inherit'>
                      {t('Inherit global default')}
                    </NativeSelectOption>
                    <NativeSelectOption value='on'>
                      {t('Enable')}
                    </NativeSelectOption>
                    <NativeSelectOption value='off'>
                      {t('Disable')}
                    </NativeSelectOption>
                  </NativeSelect>
                </div>
                {key === 'curfew' && value.curfew?.enabled && (
                  <div className='min-w-0 sm:col-span-2'>
                    <CurfewTimeFields
                      start={value.curfew.start ?? ''}
                      end={value.curfew.end ?? ''}
                      onStartChange={(start) =>
                        onChange({
                          curfew: { ...value.curfew, enabled: true, start },
                        })
                      }
                      onEndChange={(end) =>
                        onChange({
                          curfew: { ...value.curfew, enabled: true, end },
                        })
                      }
                    />
                  </div>
                )}
                {key === 'ban' && value.ban?.enabled && (
                  <>
                    {numeric(
                      t('Confirmation count'),
                      'confirm',
                      value.ban.confirm_count,
                      1,
                      (confirm_count) =>
                        onChange({
                          ban: { ...value.ban, enabled: true, confirm_count },
                        })
                    )}
                    {numeric(
                      t('Confirmation interval (seconds)'),
                      'interval',
                      value.ban.interval_seconds,
                      15,
                      (interval_seconds) =>
                        onChange({
                          ban: {
                            ...value.ban,
                            enabled: true,
                            interval_seconds,
                          },
                        })
                    )}
                  </>
                )}
                {key === 'error_probe' && value.error_probe?.enabled && (
                  <>
                    {numeric(
                      t('Error threshold'),
                      'threshold',
                      value.error_probe.threshold,
                      1,
                      (threshold) =>
                        onChange({
                          error_probe: {
                            ...value.error_probe,
                            enabled: true,
                            threshold,
                          },
                        })
                    )}
                    {numeric(
                      t('Error window (seconds)'),
                      'seconds',
                      value.error_probe.window_seconds,
                      1,
                      (window_seconds) =>
                        onChange({
                          error_probe: {
                            ...value.error_probe,
                            enabled: true,
                            window_seconds,
                          },
                        })
                    )}
                  </>
                )}
                {key === 'speed' && value.speed?.enabled && (
                  <>
                    {numeric(
                      t('Speed sample window'),
                      'window',
                      value.speed.window,
                      1,
                      (window) =>
                        onChange({
                          speed: { ...value.speed, enabled: true, window },
                        })
                    )}
                    {numeric(
                      t('Tier gap (%)'),
                      'gap',
                      value.speed.tier_diff_percent,
                      0,
                      (tier_diff_percent) =>
                        onChange({
                          speed: {
                            ...value.speed,
                            enabled: true,
                            tier_diff_percent,
                          },
                        })
                    )}
                  </>
                )}
                {key === 'dingtalk' && robot?.enabled && (
                  <>
                    <div className='grid min-w-0 gap-1.5'>
                      <div className='flex items-center justify-between gap-1'>
                        <Label htmlFor={`${id}-url`}>{t('Webhook URL')}</Label>
                        {(uniform || robot.has_webhook) && (
                          <Button
                            type='button'
                            size='sm'
                            variant='link'
                            className='h-auto p-0 text-xs'
                            onClick={() =>
                              onChange({
                                dingtalk: { enabled: true, webhook_url: '' },
                              })
                            }
                          >
                            {t('Global default')}
                          </Button>
                        )}
                      </div>
                      <PasswordInput
                        id={`${id}-url`}
                        autoComplete='new-password'
                        maxLength={4096}
                        value={robot.webhook_url ?? ''}
                        placeholder={webhookPlaceholder}
                        onChange={(e) =>
                          onChange({
                            dingtalk: {
                              ...robot,
                              webhook_url: e.target.value || undefined,
                              secret: undefined,
                            },
                          })
                        }
                      />
                    </div>
                    <div className='grid min-w-0 gap-1.5'>
                      <div className='flex items-center justify-between gap-1'>
                        <Label htmlFor={`${id}-secret`}>
                          {t('Signing secret')}
                        </Label>
                        {robot.has_secret && !robot.webhook_url && (
                          <Button
                            type='button'
                            size='sm'
                            variant='link'
                            className='h-auto p-0 text-xs'
                            onClick={() =>
                              onChange({ dingtalk: { ...robot, secret: '' } })
                            }
                          >
                            {t('Clear')}
                          </Button>
                        )}
                      </div>
                      <PasswordInput
                        id={`${id}-secret`}
                        autoComplete='new-password'
                        maxLength={1024}
                        disabled={!robot.has_webhook && !robot.webhook_url}
                        value={robot.secret ?? ''}
                        placeholder={
                          robot.has_secret &&
                          !robot.webhook_url &&
                          robot.secret === undefined
                            ? t('Configured')
                            : t('Optional, for robots with sign enabled')
                        }
                        onChange={(e) =>
                          onChange({
                            dingtalk: { ...robot, secret: e.target.value },
                          })
                        }
                      />
                    </div>
                  </>
                )}
              </div>
            )
          })}
        </fieldset>
      </CollapsibleContent>
      {error && <FieldError className='pb-2'>{t(error)}</FieldError>}
    </Collapsible>
  )
}
