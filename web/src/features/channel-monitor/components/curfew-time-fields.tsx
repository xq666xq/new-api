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
import { useId } from 'react'
import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Props = {
  start: string
  end: string
  onStartChange: (value: string) => void
  onEndChange: (value: string) => void
  disabled?: boolean
}

export function CurfewTimeFields({
  start,
  end,
  onStartChange,
  onEndChange,
  disabled,
}: Props) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <div className='grid grid-cols-2 gap-3'>
      <div className='min-w-0 space-y-1.5'>
        <Label htmlFor={`${id}-start`} className='text-xs'>
          {t('Start Time')}
        </Label>
        <Input
          id={`${id}-start`}
          type='time'
          value={start}
          disabled={disabled}
          onChange={(e) => onStartChange(e.target.value)}
        />
      </div>
      <div className='min-w-0 space-y-1.5'>
        <Label htmlFor={`${id}-end`} className='text-xs'>
          {t('End Time')}
        </Label>
        <Input
          id={`${id}-end`}
          type='time'
          value={end}
          disabled={disabled}
          onChange={(e) => onEndChange(e.target.value)}
        />
      </div>
    </div>
  )
}
