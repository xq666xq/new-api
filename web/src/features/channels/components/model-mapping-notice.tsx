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
import { Route } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'

import type { ModelMappingGuardrail } from '../lib/model-mapping-validation'

export function ModelMappingLink({
  count,
  onView,
}: {
  count: number
  onView: () => void
}) {
  const { t } = useTranslation()
  return (
    <div className='text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-1 text-xs'>
      <Route className='size-3.5 shrink-0' aria-hidden='true' />
      {count > 0 && (
        <span>{t('{{count}} model(s) redirected', { count })}</span>
      )}
      <Button
        type='button'
        variant='link'
        size='sm'
        className='h-auto p-0 text-xs'
        onClick={onView}
      >
        {count > 0 ? t('Edit mapping') : t('Set up model redirects')}
      </Button>
    </div>
  )
}

interface ModelMappingNoticeProps {
  field: 'models' | 'model_mapping'
  guardrail: ModelMappingGuardrail
  models: string[]
  onUpdateModels: (models: string[]) => void
  onView: () => void
}

export function ModelMappingNotice({
  field,
  guardrail,
  models,
  onUpdateModels,
  onView,
}: ModelMappingNoticeProps) {
  const { t } = useTranslation()
  const add = field === 'model_mapping'
  const names = add
    ? guardrail.missingSourceModels
    : guardrail.exposedTargetModels
  if (!names.length) return null

  const quotedNames = names.map((name) => `"${name}"`).join(', ')
  return (
    <Alert className='border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-50'>
      <AlertDescription className='flex flex-wrap items-center justify-between gap-2'>
        <span className='min-w-0 flex-[1_1_16rem] wrap-anywhere'>
          {add ? (
            <>
              {t('Add')} {quotedNames}{' '}
              {t(
                'to the Models list so users can use them before the mapping sends traffic upstream.'
              )}
            </>
          ) : (
            <>
              {t('The mapped upstream model(s)')} {quotedNames}{' '}
              {t(
                'are also listed here. Remove them from Models to keep the `/v1/models` response user-friendly and hide vendor-specific names.'
              )}
            </>
          )}
        </span>
        <div className='flex flex-wrap gap-2'>
          <Button
            type='button'
            variant='outline'
            size='sm'
            onClick={() => {
              if (add) {
                onUpdateModels([...models, ...names])
                return
              }
              const hiddenTargets = new Set(names)
              onUpdateModels(
                models.filter((model) => !hiddenTargets.has(model))
              )
            }}
          >
            {add ? t('Add missing models') : t('Remove mapped targets')}
          </Button>
          <Button type='button' variant='ghost' size='sm' onClick={onView}>
            {add ? t('View models') : t('View mapping')}
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}
