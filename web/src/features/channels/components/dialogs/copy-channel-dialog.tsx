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
import { useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Dialog } from '@/components/dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

import { handleCopyChannel } from '../../lib'
import type { Channel } from '../../types'

type CopyChannelDialogProps = {
  channel: Pick<Channel, 'id' | 'name'>
  onClose: () => void
}

export function CopyChannelDialog({
  channel,
  onClose,
}: CopyChannelDialogProps) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [name, setName] = useState(channel.name)
  const [resetBalance, setResetBalance] = useState(true)
  const [isCopying, setIsCopying] = useState(false)

  const trimmedName = name.trim()

  const handleCopy = async () => {
    if (!trimmedName || isCopying) return
    setIsCopying(true)

    await handleCopyChannel(
      channel.id,
      {
        name: trimmedName,
        reset_balance: resetBalance,
      },
      queryClient,
      onClose
    )

    setIsCopying(false)
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !isCopying && onClose()}
      title={t('Copy Channel')}
      description={
        <>
          {t('Create a copy of:')} <strong>{channel.name}</strong>
        </>
      }
      contentHeight='auto'
      bodyClassName='space-y-4'
      footer={
        <>
          <Button variant='outline' onClick={onClose} disabled={isCopying}>
            {t('Cancel')}
          </Button>
          <Button onClick={handleCopy} disabled={isCopying || !trimmedName}>
            {isCopying && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            {isCopying ? t('Copying...') : t('Copy Channel')}
          </Button>
        </>
      }
    >
      <div className='space-y-4 py-4'>
        <div className='space-y-2'>
          <Label htmlFor='copy-channel-name'>{t('Channel name')}</Label>
          <Input
            id='copy-channel-name'
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            aria-invalid={!trimmedName}
            aria-describedby={!trimmedName ? 'copy-name-error' : undefined}
            disabled={isCopying}
          />
          {!trimmedName && (
            <p id='copy-name-error' className='text-destructive text-xs'>
              {t('Channel name is required')}
            </p>
          )}
        </div>

        <div className='flex items-center space-x-2'>
          <Checkbox
            id='reset-balance'
            checked={resetBalance}
            onCheckedChange={(checked) => setResetBalance(!!checked)}
            disabled={isCopying}
          />
          <Label htmlFor='reset-balance' className='text-sm font-normal'>
            {t('Reset balance and used quota')}
          </Label>
        </div>
      </div>
    </Dialog>
  )
}
