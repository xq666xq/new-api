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
import type { ColumnDef } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'

import { MaskedValueDisplay } from '@/components/masked-value-display'
import { StatusBadge } from '@/components/status-badge'
import { TableId } from '@/components/table-id'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { formatTimestampToDate } from '@/lib/format'

import { PROXY_POOL_STATUSES } from '../constants'
import { maskProxyURL } from '../lib'
import type { ProxyPoolEntry } from '../types'
import { DataTableRowActions } from './data-table-row-actions'
import { useProxyPool } from './proxy-pool-provider'

export function useProxyPoolColumns(): ColumnDef<ProxyPoolEntry>[] {
  const { t } = useTranslation()
  return [
    {
      accessorKey: 'id',
      header: t('ID'),
      meta: { mobileHidden: true },
      cell: ({ row }) => (
        <TableId value={row.getValue('id') as number} className='w-[60px]' />
      ),
      size: 80,
    },
    {
      accessorKey: 'name',
      header: t('Name'),
      meta: { mobileTitle: true },
      cell: ({ row }) => (
        <span className='font-medium'>{row.getValue('name')}</span>
      ),
      size: 160,
    },
    {
      accessorKey: 'url',
      header: t('Proxy Address'),
      cell: function ProxyURLCell({ row }) {
        const url = row.getValue('url') as string
        const masked = maskProxyURL(url)

        // Only offer reveal when something was actually hidden; otherwise the
        // address is already fully visible and a toggle would be noise.
        if (masked === url) {
          return <span className='font-mono text-sm'>{url}</span>
        }

        return (
          <MaskedValueDisplay
            label={t('Full Proxy Address')}
            fullValue={url}
            maskedValue={masked}
            copyTooltip={t('Copy proxy address')}
            copyAriaLabel={t('Copy proxy address')}
          />
        )
      },
      enableSorting: false,
      size: 300,
    },
    {
      accessorKey: 'status',
      header: t('Status'),
      meta: { mobileBadge: true },
      cell: ({ row }) => {
        const statusValue = row.getValue('status') as number
        const statusConfig = PROXY_POOL_STATUSES[statusValue]
        if (!statusConfig) return null

        return (
          <Tooltip>
            <TooltipTrigger
              render={
                <StatusBadge
                  label={t(statusConfig.labelKey)}
                  variant={statusConfig.variant}
                  copyable={false}
                  className='-ml-1.5 cursor-help'
                />
              }
            />
            <TooltipContent>
              {t(
                'Label only. Channels referencing this proxy keep using it regardless of status.'
              )}
            </TooltipContent>
          </Tooltip>
        )
      },
      size: 120,
    },
    {
      accessorKey: 'channel_count',
      header: t('Channels in Use'),
      cell: function ChannelCountCell({ row }) {
        const { setCurrentRow, setOpen } = useProxyPool()
        const proxy = row.original
        const count = row.getValue('channel_count') as number

        if (count === 0) {
          return <span className='text-muted-foreground text-sm'>-</span>
        }

        return (
          <Button
            variant='ghost'
            size='sm'
            className='-ml-2 h-auto py-1'
            onClick={() => {
              setCurrentRow(proxy)
              setOpen('channels')
            }}
          >
            <StatusBadge
              label={t('{{count}} channels', { count })}
              variant='neutral'
              copyable={false}
            />
          </Button>
        )
      },
      enableSorting: false,
      size: 140,
    },
    {
      accessorKey: 'tag',
      header: t('Tag'),
      meta: { mobileHidden: true },
      cell: ({ row }) => {
        const tag = row.getValue('tag') as string | undefined
        if (!tag) {
          return <span className='text-muted-foreground text-sm'>-</span>
        }
        return (
          <StatusBadge
            label={tag}
            variant='neutral'
            copyable={false}
            className='-ml-1.5'
          />
        )
      },
      size: 120,
    },
    {
      accessorKey: 'updated_time',
      header: t('Updated'),
      meta: { mobileHidden: true },
      cell: ({ row }) => (
        <div className='min-w-[160px] font-mono text-sm'>
          {formatTimestampToDate(row.getValue('updated_time'))}
        </div>
      ),
      size: 180,
    },
    {
      id: 'actions',
      header: () => t('Actions'),
      cell: ({ row }) => <DataTableRowActions row={row} />,
      meta: { pinned: 'right' as const },
    },
  ]
}
