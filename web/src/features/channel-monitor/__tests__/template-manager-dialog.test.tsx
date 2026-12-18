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
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { TemplateManagerDialog } from '../components/template-manager-dialog'
import type { MonitorTemplate } from '../types'

const chat: MonitorTemplate = {
  id: 1,
  name: 'Chat probe',
  description: '',
  endpointType: 'openai',
  stream: true,
  headers: [],
  bodyMode: 'default',
  bodyJson: '',
  updatedAt: 0,
}
const responses = {
  ...chat,
  id: 2,
  name: 'Responses probe',
  endpointType: 'openai-response',
}

function renderManager(templates: MonitorTemplate[]) {
  const props = {
    open: true,
    rows: [],
    onClose: vi.fn(),
    onSaveTemplate: vi.fn(),
    onDeleteTemplate: vi.fn(),
    onApplyTemplate: vi.fn(),
  }
  const view = render(
    <TemplateManagerDialog {...props} templates={templates} />
  )
  return {
    ...props,
    user: userEvent.setup(),
    refresh: (next: MonitorTemplate[]) =>
      view.rerender(<TemplateManagerDialog {...props} templates={next} />),
  }
}

it('counts templates by endpoint and filters the list with mouse and keyboard', async () => {
  const { user } = renderManager([
    responses,
    chat,
    { ...chat, id: 3, name: 'Second chat probe' },
  ])

  expect(screen.getByRole('tablist', { name: 'Endpoint Type' })).toBeVisible()
  expect(screen.getAllByRole('tab')).toHaveLength(3)
  expect(
    screen.getByRole('tab', { name: 'All 3', selected: true })
  ).toBeVisible()
  expect(screen.getByText(chat.name)).toBeVisible()
  expect(screen.getByText(responses.name)).toBeVisible()

  await user.click(screen.getByRole('tab', { name: 'OpenAI 2' }))
  expect(screen.getByText(chat.name)).toBeVisible()
  expect(screen.getByText('Second chat probe')).toBeVisible()
  expect(screen.queryByText(responses.name)).not.toBeInTheDocument()

  await user.keyboard('{ArrowRight}{Enter}')
  expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(
    'OpenAI Responses 1'
  )
  expect(screen.getByText(responses.name)).toBeVisible()
  expect(screen.queryByText(chat.name)).not.toBeInTheDocument()
})

it('uses the selected endpoint for new templates and keeps non-streaming endpoints disabled', async () => {
  const { user, onSaveTemplate } = renderManager([
    chat,
    {
      ...chat,
      id: 3,
      name: 'Embedding probe',
      endpointType: 'embeddings',
      stream: false,
    },
  ])
  await user.click(screen.getByRole('tab', { name: 'Embeddings 1' }))
  await user.click(screen.getByRole('button', { name: 'New template' }))
  expect(
    screen.getByRole('combobox', { name: 'Endpoint Type' })
  ).toHaveTextContent('Embeddings (/v1/embeddings)')
  expect(screen.getByRole('switch', { checked: false })).toHaveAttribute(
    'aria-disabled',
    'true'
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Template name' }),
    'Vector test'
  )
  await user.click(screen.getByRole('button', { name: 'Save template' }))

  expect(onSaveTemplate).toHaveBeenCalledWith(
    expect.objectContaining({
      id: 0,
      name: 'Vector test',
      endpointType: 'embeddings',
      stream: false,
    })
  )
  expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(
    'Embeddings 1'
  )
})

it('preserves the tab when returning from editing and falls back to All when the group disappears', async () => {
  const { user, refresh, onDeleteTemplate } = renderManager([chat, responses])
  await user.click(screen.getByRole('tab', { name: 'OpenAI Responses 1' }))
  await user.click(screen.getByRole('button', { name: 'Edit' }))
  expect(screen.getByRole('textbox', { name: 'Template name' })).toHaveValue(
    responses.name
  )
  await user.click(screen.getByRole('button', { name: 'Back to templates' }))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(onDeleteTemplate).toHaveBeenCalledWith(responses.id)

  refresh([chat])
  expect(screen.getByRole('tab', { selected: true })).toHaveAccessibleName(
    'All 1'
  )
  expect(screen.getByText(chat.name)).toBeVisible()
  refresh([])
  expect(
    screen.getByText('No templates yet. Create one to get started.')
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'New template' })).toBeEnabled()
})
