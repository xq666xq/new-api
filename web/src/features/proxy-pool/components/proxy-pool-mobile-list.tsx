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
import type { Table as TanstackTable } from '@tanstack/react-table'
import { Network } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { MaskedValueDisplay } from '@/components/masked-value-display'
import { StatusBadge } from '@/components/status-badge'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'

import { PROXY_POOL_STATUSES } from '../constants'
import { maskProxyURL } from '../lib'
import type { ProxyPoolEntry } from '../types'
import { DataTableRowActions } from './data-table-row-actions'

const MOBILE_SKELETON_KEYS = [
  'proxy-pool-mobile-skeleton-1',
  'proxy-pool-mobile-skeleton-2',
  'proxy-pool-mobile-skeleton-3',
  'proxy-pool-mobile-skeleton-4',
  'proxy-pool-mobile-skeleton-5',
]

function ProxyPoolMobileSkeleton() {
  return (
    <div className='divide-border overflow-hidden rounded-lg border'>
      {MOBILE_SKELETON_KEYS.map((key) => (
        <div
          key={key}
          className='space-y-2 border-b px-3 py-2.5 last:border-b-0'
        >
          <div className='flex items-center justify-between'>
            <Skeleton className='h-4 w-32' />
            <Skeleton className='h-5 w-16 rounded-md' />
          </div>
          <div className='flex items-center justify-between gap-3'>
            <Skeleton className='h-7 w-44' />
            <Skeleton className='h-8 w-16' />
          </div>
          <Skeleton className='h-3 w-28' />
        </div>
      ))}
    </div>
  )
}

interface ProxyPoolMobileListProps {
  table: TanstackTable<ProxyPoolEntry>
  isLoading: boolean
}

export function ProxyPoolMobileList(props: ProxyPoolMobileListProps) {
  const { t } = useTranslation()
  const rows = props.table.getRowModel().rows

  if (props.isLoading) return <ProxyPoolMobileSkeleton />

  if (!rows.length) {
    return (
      <div className='rounded-lg border p-8'>
        <Empty className='border-none p-0'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <Network className='size-6' />
            </EmptyMedia>
            <EmptyTitle>{t('No Proxies Found')}</EmptyTitle>
            <EmptyDescription>
              {t(
                'No proxies available. Add your first proxy to reuse it across channels.'
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    )
  }

  return (
    <div className='divide-border overflow-hidden rounded-lg border'>
      {rows.map((row) => {
        const proxy = row.original
        const statusConfig = PROXY_POOL_STATUSES[proxy.status]
        const maskedURL = maskProxyURL(proxy.url)

        return (
          <div
            key={row.id}
            className='bg-card space-y-2.5 border-b px-3 py-2.5 last:border-b-0'
          >
            <div className='flex items-start justify-between gap-3'>
              <div className='min-w-0'>
                <div className='truncate text-sm font-semibold'>
                  {proxy.name}
                </div>
                <div className='text-muted-foreground text-[11px]'>
                  {t('Proxy')}
                </div>
              </div>
              {statusConfig && (
                <StatusBadge
                  label={t(statusConfig.labelKey)}
                  variant={statusConfig.variant}
                  copyable={false}
                />
              )}
            </div>

            <div className='flex min-w-0 items-center justify-between gap-2'>
              <div className='min-w-0 flex-1 [&_button:first-child]:max-w-full [&_button:first-child]:truncate [&_button:first-child]:px-0'>
                {maskedURL === proxy.url ? (
                  <span className='block truncate font-mono text-xs'>
                    {proxy.url}
                  </span>
                ) : (
                  <MaskedValueDisplay
                    label={t('Full Proxy Address')}
                    fullValue={proxy.url}
                    maskedValue={maskedURL}
                    copyTooltip={t('Copy proxy address')}
                    copyAriaLabel={t('Copy proxy address')}
                  />
                )}
              </div>
              <DataTableRowActions row={row} />
            </div>

            <div className='flex items-center justify-between gap-2 text-xs'>
              <span className='text-muted-foreground'>
                {t('Channels in Use')}
              </span>
              <span className='font-medium tabular-nums'>
                {proxy.channel_count}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
