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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test, vi } from 'vitest'

import { api } from '@/lib/api'

import { CopyChannelDialog } from '../copy-channel-dialog'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

test('copies with an editable full name and refreshes monitoring on success', async () => {
  const user = userEvent.setup()
  const client = new QueryClient()
  const onClose = vi.fn()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: { id: 43 } },
  })
  const monitorKey = ['channel-monitor', 'list']
  client.setQueryData(monitorKey, [])
  render(
    <QueryClientProvider client={client}>
      <CopyChannelDialog
        channel={{ id: 42, name: 'Source A' }}
        onClose={onClose}
      />
    </QueryClientProvider>
  )

  const name = screen.getByRole('textbox', { name: 'Channel name' })
  const copy = screen.getByRole('button', { name: 'Copy Channel' })
  const reset = screen.getByRole('checkbox', {
    name: 'Reset balance and used quota',
  })
  expect(name).toHaveValue('Source A')
  expect(reset).toBeChecked()
  await user.clear(name)
  await user.type(name, '   ')
  expect(copy).toBeDisabled()
  expect(name).toHaveAccessibleDescription('Channel name is required')
  await user.type(name, 'Backup & B ')
  await user.click(reset)
  await user.click(copy)
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(post).toHaveBeenCalledWith(
    '/api/channel/copy/42',
    null,
    expect.objectContaining({
      params: { name: 'Backup & B', reset_balance: false },
    })
  )
  expect(client.getQueryState(monitorKey)?.isInvalidated).toBe(true)
  client.clear()
})
