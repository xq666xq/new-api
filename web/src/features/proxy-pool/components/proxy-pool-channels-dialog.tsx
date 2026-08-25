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
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'

import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import {
  CHANNEL_STATUS_CONFIG,
  CHANNEL_TYPES,
} from '@/features/channels/constants'

import { getProxyPoolChannels } from '../api'
import { ERROR_MESSAGES } from '../constants'
import { useProxyPool } from './proxy-pool-provider'

const SKELETON_KEYS = [
  'proxy-channels-skeleton-1',
  'proxy-channels-skeleton-2',
  'proxy-channels-skeleton-3',
]

export function ProxyPoolChannelsDialog() {
  const { t } = useTranslation()
  const { open, setOpen, currentRow } = useProxyPool()
  const isOpen = open === 'channels'
  const proxyId = currentRow?.id

  const { data, isLoading, isError } = useQuery({
    queryKey: ['proxy-pool-channels', proxyId],
    queryFn: async () => {
      if (proxyId === undefined) return []
      const result = await getProxyPoolChannels(proxyId)
      if (!result.success) return []
      return result.data || []
    },
    enabled: isOpen && proxyId !== undefined,
  })

  const channels = data || []

  let body
  if (isLoading) {
    body = (
      <div className='space-y-2'>
        {SKELETON_KEYS.map((key) => (
          <Skeleton key={key} className='h-10 w-full' />
        ))}
      </div>
    )
  } else if (isError) {
    body = (
      <p className='text-destructive text-sm'>
        {t(ERROR_MESSAGES.LOAD_CHANNELS_FAILED)}
      </p>
    )
  } else if (channels.length === 0) {
    body = (
      <p className='text-muted-foreground text-sm'>
        {t('No channels are using this proxy.')}
      </p>
    )
  } else {
    body = (
      <ul className='divide-border max-h-[50vh] divide-y overflow-auto rounded-md border'>
        {channels.map((channel) => {
          const statusConfig =
            CHANNEL_STATUS_CONFIG[
              channel.status as keyof typeof CHANNEL_STATUS_CONFIG
            ]
          const typeLabel =
            CHANNEL_TYPES[channel.type as keyof typeof CHANNEL_TYPES]
          return (
            <li
              key={channel.id}
              className='flex items-center justify-between gap-3 px-3 py-2'
            >
              <div className='min-w-0'>
                <div className='truncate text-sm font-medium'>
                  {channel.name}
                </div>
                <div className='text-muted-foreground text-xs'>
                  {t('ID')} {channel.id}
                  {typeLabel ? ` · ${typeLabel}` : ''}
                </div>
              </div>
              {statusConfig && (
                <StatusBadge
                  label={t(statusConfig.label)}
                  variant={statusConfig.variant}
                  copyable={false}
                />
              )}
            </li>
          )
        })}
      </ul>
    )
  }

  return (
    <Dialog open={isOpen} onOpenChange={(v) => !v && setOpen(null)}>
      <DialogContent className='sm:max-w-[520px]'>
        <DialogHeader>
          <DialogTitle>{t('Channels Using This Proxy')}</DialogTitle>
          <DialogDescription>{currentRow?.name}</DialogDescription>
        </DialogHeader>

        {body}

        <DialogFooter>
          <Button
            variant='outline'
            onClick={() => setOpen(null)}
            render={<Link to='/channels' />}
          >
            {t('Go to Channels')}
          </Button>
          <Button onClick={() => setOpen(null)}>{t('Close')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
