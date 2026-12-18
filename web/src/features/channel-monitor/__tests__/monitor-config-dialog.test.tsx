import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { MonitorConfigDialog } from '../components/monitor-config-dialog'
import { newDefaultConfig } from '../constants'
import type { ChannelMonitorRow, MonitorTemplate } from '../types'

const template: MonitorTemplate = {
  id: 1,
  name: 'Claude CLI',
  description: '',
  endpointType: 'anthropic',
  stream: true,
  headers: [],
  bodyMode: 'default',
  bodyJson: '',
  updatedAt: 0,
}

const row: ChannelMonitorRow = {
  id: 7,
  name: 'Test channel',
  type: 'Anthropic',
  group: 'default',
  models: ['model-a'],
  priority: 0,
  config: { ...newDefaultConfig(), templateName: 'Claude CLI' },
  lastCheckedAt: 0,
  managedStates: [],
}

it('defaults to regular probing with streaming for an unconfigured channel', () => {
  render(
    <MonitorConfigDialog
      row={{ ...row, config: null }}
      templates={[]}
      onClose={vi.fn()}
      onSave={vi.fn()}
    />
  )

  expect(
    screen.getByRole('button', { name: 'Default probing' })
  ).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('switch', { name: 'Stream Mode' })).toBeChecked()
})

it('shows the saved request template name and updates the label when switching or clearing it', async () => {
  const user = userEvent.setup()
  render(
    <MonitorConfigDialog
      row={row}
      templates={[template, { ...template, id: 2, name: 'Streaming probe' }]}
      onClose={vi.fn()}
      onSave={vi.fn()}
    />
  )

  const trigger = screen.getByRole('combobox', { name: 'Request template' })
  expect(trigger).toHaveTextContent('Claude CLI')

  await user.click(trigger)
  await user.click(
    await screen.findByRole('option', { name: 'Streaming probe' })
  )
  expect(trigger).toHaveTextContent('Streaming probe')

  await user.click(trigger)
  await user.click(await screen.findByRole('option', { name: 'No template' }))
  expect(trigger).toHaveTextContent('No template')
})
