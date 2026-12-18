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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { api } from '@/lib/api'

import { ChannelMonitor } from '..'

it('keeps managed policy accessible without a channel recommendation action', async () => {
  const user = userEvent.setup()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => ({
    data: {
      success: true,
      data: url.endsWith('/settings') || url.endsWith('/policy') ? {} : [],
    },
  }))

  render(
    <QueryClientProvider client={client}>
      <ChannelMonitor />
    </QueryClientProvider>
  )

  expect(
    screen.queryByRole('button', { name: 'Channel recommendation' })
  ).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Managed policy' }))
  expect(await screen.findByText('Ban and recover')).toBeVisible()
})
