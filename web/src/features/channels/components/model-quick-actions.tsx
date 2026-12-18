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
import {
  EraserIcon,
  File01Icon,
  SparklesIcon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { CopyButton } from '@/components/copy-button'
import { Button } from '@/components/ui/button'

import type { useChannelModelPresets } from '../hooks/use-channel-model-presets'

interface ModelQuickActionsProps {
  presets: ReturnType<typeof useChannelModelPresets>
  channelType: number
  models: string[]
  onChange: (models: string[]) => void
  onFetch?: () => void
  canFetch: boolean
  fetching?: boolean
  compact?: boolean
}

export function ModelQuickActions(props: ModelQuickActionsProps) {
  const { t } = useTranslation()
  const size = props.compact ? 'xs' : 'sm'
  const related =
    props.channelType === 1 ? props.presets.openAIModels : props.presets.models
  const empty = props.models.length === 0

  return (
    <div
      role='group'
      aria-label={t('Quick actions')}
      className={props.compact ? 'space-y-1.5' : 'space-y-3'}
    >
      {!props.compact && (
        <div>
          <p className='text-sm font-medium'>{t('Quick actions')}</p>
          <p className='text-muted-foreground text-xs'>
            {t(
              'Use presets or upstream discovery to populate the model list faster.'
            )}
          </p>
        </div>
      )}
      <div className='flex flex-wrap items-center gap-1.5'>
        <Button
          type='button'
          variant='outline'
          size={size}
          disabled={!related.length}
          onClick={() => {
            props.onChange(related)
            toast.success(
              t('Filled {{count}} related model(s)', { count: related.length })
            )
          }}
        >
          <HugeiconsIcon
            icon={File01Icon}
            data-icon='inline-start'
            aria-hidden='true'
          />
          {t('Fill Related Models')}
        </Button>
        {props.onFetch && (
          <Button
            type='button'
            variant='outline'
            size={size}
            onClick={props.onFetch}
            disabled={!props.canFetch || props.fetching}
          >
            <HugeiconsIcon
              icon={SparklesIcon}
              data-icon='inline-start'
              aria-hidden='true'
            />
            {t('Fetch from Upstream')}
          </Button>
        )}
        <CopyButton
          value={props.models.join(',')}
          variant='outline'
          size={size}
          aria-label={t('Copy All')}
          disabled={empty}
        >
          {t('Copy All')}
        </CopyButton>
        <Button
          type='button'
          variant='ghost'
          size={size}
          disabled={empty}
          onClick={() => {
            props.onChange([])
            toast.success(t('Cleared all models'))
          }}
        >
          <HugeiconsIcon
            icon={EraserIcon}
            data-icon='inline-start'
            aria-hidden='true'
          />
          {t('Clear All')}
        </Button>
        {props.onFetch && !props.canFetch && (
          <span className='text-muted-foreground basis-full text-xs'>
            {t('No permission to perform this action')}
          </span>
        )}
      </div>
      {props.presets.groups.length > 0 && (
        <div className='flex flex-wrap items-center gap-1.5'>
          <span className='text-muted-foreground text-xs'>
            {t('Preset groups')}:
          </span>
          {props.presets.groups.map((group) => (
            <Button
              key={group.id}
              type='button'
              variant='secondary'
              size={size}
              className='max-w-full'
              onClick={() => {
                try {
                  const items: unknown = Array.isArray(group.items)
                    ? group.items
                    : JSON.parse(group.items)
                  if (
                    !Array.isArray(items) ||
                    !items.every((item) => typeof item === 'string')
                  ) {
                    throw new Error('Invalid items format')
                  }
                  props.onChange([...new Set([...props.models, ...items])])
                  toast.success(
                    t('Added {{count}} models from "{{name}}"', {
                      count: items.length,
                      name: group.name,
                    })
                  )
                } catch {
                  toast.error(t('Failed to parse group items'))
                }
              }}
            >
              <span className='truncate'>{group.name}</span>
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}
