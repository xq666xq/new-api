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
import type { Row } from '@tanstack/react-table'
import { Edit, Link2, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { DataTableRowActionMenu } from '@/components/data-table/core/row-action-menu'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from '@/components/ui/dropdown-menu'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

import { proxyPoolSchema } from '../types'
import { useProxyPool } from './proxy-pool-provider'

interface DataTableRowActionsProps<TData> {
  row: Row<TData>
}

export function DataTableRowActions<TData>({
  row,
}: DataTableRowActionsProps<TData>) {
  const { t } = useTranslation()
  const proxy = proxyPoolSchema.parse(row.original)
  const { setOpen, setCurrentRow } = useProxyPool()
  const isReferenced = proxy.channel_count > 0

  return (
    <div className='-ml-1.5 flex items-center gap-1'>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant='ghost'
              size='icon-sm'
              onClick={() => {
                setCurrentRow(proxy)
                setOpen('update')
              }}
              aria-label={t('Edit')}
            />
          }
        >
          <Edit />
        </TooltipTrigger>
        <TooltipContent>{t('Edit')}</TooltipContent>
      </Tooltip>

      <DataTableRowActionMenu ariaLabel={t('Open menu')} modal={false}>
        {isReferenced && (
          <DropdownMenuItem
            onClick={() => {
              setCurrentRow(proxy)
              setOpen('channels')
            }}
          >
            {t('View Channels')}
            <DropdownMenuShortcut>
              <Link2 size={16} />
            </DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        {isReferenced && <DropdownMenuSeparator />}
        <Tooltip>
          <TooltipTrigger
            render={
              <DropdownMenuItem
                onClick={() => {
                  setCurrentRow(proxy)
                  setOpen('delete')
                }}
                // A referenced proxy cannot be deleted: a dangling reference
                // would make the channel fall back to a direct connection and
                // leak the real egress IP. The backend rejects it too.
                disabled={isReferenced}
                className='text-destructive focus:text-destructive'
              />
            }
          >
            {t('Delete')}
            <DropdownMenuShortcut>
              <Trash2 size={16} />
            </DropdownMenuShortcut>
          </TooltipTrigger>
          {isReferenced && (
            <TooltipContent>
              {t('Unbind this proxy from all channels before deleting it')}
            </TooltipContent>
          )}
        </Tooltip>
      </DataTableRowActionMenu>
    </div>
  )
}
