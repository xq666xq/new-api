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
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, onTestFinished, test, vi } from 'vitest'

import { api } from '@/lib/api'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import { CHANNEL_TYPE_TASK_PLUGIN } from '../../constants'
import type { BatchChannel } from '../../lib/channel-batch-edit'
import { ChannelBatchEditDialog } from '../dialogs/channel-batch-edit-dialog'

function mappingEditor(channel: string) {
  return within(
    screen.getByRole('group', { name: `Model Mapping · ${channel}` })
  )
}

function allowModelDiscovery() {
  const auth = useAuthStore.getState().auth
  useAuthStore.setState({
    auth: {
      ...auth,
      user: { id: 1, username: 'root', role: ROLE.SUPER_ADMIN },
    },
  })
  onTestFinished(() => useAuthStore.setState({ auth }))
}

async function renderEditor(
  sensitive = true,
  type = 1,
  extraOpenAI = false,
  withMonitoring = false
) {
  const user = userEvent.setup()
  const onSaved = vi.fn(),
    onClose = vi.fn()
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const channels: BatchChannel[] = [
    {
      id: 12,
      name: 'Alpha',
      type,
      models: 'gpt-a',
      priority: 12,
      group: 'default',
      version: 'a',
      field_passthrough:
        type === CHANNEL_TYPE_TASK_PLUGIN
          ? undefined
          : { allow_service_tier: true },
      auto_ban: 1,
      header_override: '{"*":true,"X-A":"secret"}',
      param_override: '{"one":1}',
      setting: '{"pass_through_body_enabled":true}',
      model_mapping: '{"a":"x"}',
      has_key: true,
      channel_info: { is_multi_key: false, multi_key_size: 0 },
    },
    {
      id: 17,
      name: 'Beta',
      type: 1,
      models: 'gpt-b',
      group: 'vip',
      priority: 5,
      auto_ban: 0,
      weight: 8,
      version: 'b',
      field_passthrough: { disable_store: true },
      has_key: true,
      param_override: '{"two":2}',
      channel_info: { is_multi_key: true, multi_key_size: 2 },
    },
  ]
  if (withMonitoring) {
    for (const channel of channels) {
      channel.monitor = {
        version: `config-${channel.id}`,
        enabled: true,
        managed: false,
        monitor_mode: 'default',
        interval_seconds: channel.id === 12 ? 300 : 120,
        jitter_seconds: 12,
        monitored_models: [channel.models],
        endpoint_type: 'openai',
        stream: true,
        template_id: 7,
        headers: [{ key: 'X-Probe', value: `private-${channel.id}` }],
        body_mode: 'merge',
        body_json: `{"note":"body-${channel.id}"}`,
        remark: `saved-note-${channel.id}`,
      }
    }
  }
  if (extraOpenAI) {
    channels.push({
      ...channels[1],
      name: 'Gamma',
      id: 21,
      version: 'c',
      field_passthrough: { disable_store: false },
    })
  }
  vi.spyOn(api, 'post').mockResolvedValue({
    data: { success: true, data: [...channels].reverse() },
  })
  vi.spyOn(api, 'get').mockImplementation(async (url) => {
    if (url === '/api/channel/models') {
      return {
        data: { success: true, data: [{ id: 'gpt-one' }, { id: 'other' }] },
      }
    }
    if (url === '/api/prefill_group') {
      return {
        data: {
          success: true,
          data: [{ id: 1, name: 'Starter', items: '["gpt-one","text-two"]' }],
        },
      }
    }
    if (url === '/api/channel/fetch_models/17') {
      return { data: { success: true, data: ['gpt-b', 'upstream-b'] } }
    }
    if (url === '/api/channel_monitor/templates') {
      return {
        data: {
          success: true,
          data: [
            { id: 7, name: 'Probe template', endpoint_type: 'openai' },
            {
              id: 8,
              name: 'Other template',
              endpoint_type: 'embeddings',
              headers: [{ key: 'X-Sample', value: 'hidden-value' }],
              body_mode: 'merge',
              body_json: '{"note":"hidden-body"}',
            },
          ],
        },
      }
    }
    const data = url.startsWith('/api/proxy_pool/')
      ? { items: [{ id: 7, name: 'Office', url: 'http://proxy.test:8999' }] }
      : [{ id: 'provider-a' }]
    return { data: { success: true, data } }
  })
  const put = vi.spyOn(api, 'put').mockImplementation(async (_url, body) => {
    const { channels } = body as { channels: { id: number; version: string }[] }
    return {
      data: {
        success: true,
        data: {
          revision: 'v1',
          changes: channels.map(({ id, version, ...changes }) => ({
            id,
            fields: Object.entries(changes).flatMap(([name, value]) =>
              name === 'field_passthrough'
                ? Object.keys(value as object)
                : [name]
            ),
          })),
        },
      },
    }
  })
  render(
    <QueryClientProvider client={client}>
      <ChannelBatchEditDialog
        channels={channels}
        canEditSensitive={sensitive}
        onClose={onClose}
        onSaved={onSaved}
      />
    </QueryClientProvider>
  )
  await screen.findByLabelText('Name · Alpha #12')
  const tab = async (name: string) =>
    user.click(screen.getByRole('tab', { name }))
  const button = async (name: string) =>
    user.click(await screen.findByRole('button', { name }))
  return { user, onSaved, onClose, put, tab, button }
}

test('shows all tabs and saves different priorities and explicit false/zero per selected row', async () => {
  const { user, tab, button, put, onSaved } = await renderEditor()
  const tabs = screen.getAllByRole('tab')
  expect(tabs).toHaveLength(15)
  expect(tabs.at(-3)).toHaveAccessibleName('Field passthrough controls')
  expect(screen.queryByRole('tab', { name: /Pass Through/ })).toBeNull()
  expect(tabs.at(-1)).toHaveAccessibleName('Monitoring configuration')
  await tab('Priority')
  expect(screen.getByLabelText('Priority · Alpha #12')).toHaveValue('12')
  expect(screen.getByLabelText('Priority · Beta #17')).toHaveValue('5')
  await button('Set for all')
  const all = screen.getByLabelText('Priority · All channels')
  await user.clear(all)
  await user.type(all, '100')
  await button('Apply to all')
  const alpha = screen.getByLabelText('Priority · Alpha #12')
  await user.clear(alpha)
  await user.type(alpha, '0')
  await tab('Auto Ban')
  await user.click(screen.getByRole('switch', { name: /Alpha/ }))
  await tab('Priority')
  expect(screen.getByLabelText('Priority · Alpha #12')).toHaveValue('0')
  await button('Preview changes')
  expect(await screen.findByText('100')).toBeInTheDocument()
  const channels = [
    { id: 12, version: 'a', priority: 0, auto_ban: false },
    { id: 17, version: 'b', priority: 100 },
  ]
  expect(put.mock.calls[0][1]).toEqual({ channels, preview: true })
  expect(onSaved).not.toHaveBeenCalled()
  await button('Apply changes')
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
  expect(put.mock.calls[1][1]).toEqual({
    channels,
    preview: false,
    revision: 'v1',
  })
})

test('sets monitoring for each channel’s own models and keeps per-row overrides across tabs', async () => {
  const { user, tab, button, put, onSaved } = await renderEditor()
  await tab('Monitoring configuration')
  const unconfigured = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  expect(unconfigured.getByLabelText('Monitoring mode')).toHaveValue('default')
  expect(
    unconfigured.getByRole('switch', { name: 'Stream Mode' })
  ).toBeChecked()
  await button('Set for all')
  const all = within(screen.getByRole('dialog', { name: /Set for all/ }))
  await user.selectOptions(all.getByLabelText('Enable monitoring'), 'true')
  await user.selectOptions(all.getByLabelText('Monitoring mode'), 'banned_only')
  await user.selectOptions(all.getByLabelText('Stream Mode'), 'false')
  await user.selectOptions(all.getByLabelText('Monitored models'), 'all')
  await button('Apply to all')
  const alpha = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  expect(alpha.getByRole('switch', { name: 'Enable monitoring' })).toBeChecked()
  const jitter = alpha.getByLabelText('Random jitter (seconds)')
  await user.clear(jitter)
  await user.type(jitter, '0')
  await tab('Name')
  await tab('Monitoring configuration')
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toMatchObject({
    preview: true,
    channels: [
      {
        id: 12,
        monitor: {
          enabled: true,
          monitor_mode: 'banned_only',
          stream: false,
          jitter_seconds: 0,
          monitored_models: ['gpt-a'],
        },
      },
      {
        id: 17,
        monitor: {
          enabled: true,
          monitor_mode: 'banned_only',
          stream: false,
          monitored_models: ['gpt-b'],
        },
      },
    ],
  })
  await button('Apply changes')
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce())
})

test('toggles each channel’s own monitored models and omits saved remarks from editing and preview', async () => {
  const { user, tab, button, put } = await renderEditor(true, 1, false, true)
  await tab('Monitoring configuration')
  const alpha = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  const beta = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Beta #17' })
  )
  expect(screen.queryByLabelText('Remark')).toBeNull()
  expect(screen.queryByText(/saved-note-/)).toBeNull()
  expect(alpha.queryByRole('switch', { name: /gpt-b/ })).toBeNull()
  const model = alpha.getByRole('switch', { name: /gpt-a/ })
  expect(model).toBeChecked()
  await user.click(model)
  expect(model).not.toBeChecked()
  expect(beta.getByRole('switch', { name: /gpt-b/ })).toBeChecked()
  await user.click(alpha.getByRole('switch', { name: 'Enable monitoring' }))
  await button('Preview changes')
  expect(
    await screen.findByRole('button', { name: 'Apply changes' })
  ).toBeVisible()
  expect(screen.queryByText(/saved-note-/)).toBeNull()
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 12,
        version: 'a',
        monitor: { version: 'config-12', enabled: false, monitored_models: [] },
      },
    ],
  })
})

test('uniform model switches only select models available on each channel', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Monitoring configuration')
  await button('Set for all')
  const all = within(screen.getByRole('dialog', { name: /Set for all/ }))
  expect(all.queryByLabelText('Remark')).toBeNull()
  await user.selectOptions(all.getByLabelText('Monitored models'), 'custom')
  expect(all.getByRole('button', { name: 'Apply to all' })).toBeDisabled()
  await user.click(all.getByRole('switch', { name: /gpt-a/ }))
  expect(all.getByRole('switch', { name: /gpt-b/ })).not.toBeChecked()
  await button('Apply to all')
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 12,
        version: 'a',
        monitor: { version: '', monitored_models: ['gpt-a'] },
      },
    ],
  })
})

test('applies only selected managed policy sections and lets one channel inherit again', async () => {
  const { user, tab, button, put } = await renderEditor(true, 1, false, true)
  await tab('Monitoring configuration')
  const beta = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Beta #17' })
  )
  await user.click(beta.getByRole('button', { name: /Managed policy/ }))
  await user.selectOptions(beta.getByLabelText('Ban and recover'), 'on')
  await user.type(beta.getByLabelText('Confirmation interval (seconds)'), '45')
  await button('Set for all')
  const all = within(screen.getByRole('dialog', { name: /Set for all/ }))
  await user.click(all.getByRole('button', { name: /Managed policy/ }))
  expect(all.getByLabelText('Curfew')).toHaveValue('')
  await user.selectOptions(all.getByLabelText('Curfew'), 'on')
  fireEvent.change(all.getByLabelText('Start Time'), {
    target: { value: '07:00' },
  })
  expect(
    all.getByText('Curfew start and end times must be different.')
  ).toBeVisible()
  expect(all.getByRole('button', { name: 'Apply to all' })).toBeDisabled()
  fireEvent.change(all.getByLabelText('Start Time'), {
    target: { value: '22:30' },
  })
  await user.selectOptions(all.getByLabelText('Ban and recover'), 'on')
  await user.type(all.getByLabelText('Confirmation count'), '4')
  await user.selectOptions(
    all.getByLabelText('Speed-based up/downgrade'),
    'off'
  )
  await button('Apply to all')
  const alpha = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  await user.click(alpha.getByRole('button', { name: /Managed policy/ }))
  expect(alpha.getByLabelText('Confirmation count')).toHaveValue(4)
  expect(alpha.getByLabelText('Start Time')).toHaveValue('22:30')
  await user.selectOptions(alpha.getByLabelText('Curfew'), 'off')
  expect(alpha.queryByLabelText('End Time')).toBeNull()
  await user.selectOptions(alpha.getByLabelText('Ban and recover'), 'inherit')
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 12,
        version: 'a',
        monitor: {
          version: 'config-12',
          managed_policy: {
            curfew: { enabled: false },
            speed: { enabled: false },
          },
        },
      },
      {
        id: 17,
        version: 'b',
        monitor: {
          version: 'config-17',
          managed_policy: {
            curfew: { enabled: true, start: '22:30', end: '07:00' },
            ban: { enabled: true, confirm_count: 4, interval_seconds: 45 },
            speed: { enabled: false },
          },
        },
      },
    ],
  })
})

test('keeps monitoring models and request snapshots when copying between unrelated channels', async () => {
  const { user, tab, button, put } = await renderEditor(true, 1, false, true)
  await tab('Monitoring configuration')
  const alpha = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  await user.click(alpha.getByRole('button', { name: /Managed policy/ }))
  expect(alpha.getByLabelText('Curfew')).toHaveValue('inherit')
  await user.selectOptions(alpha.getByLabelText('Curfew'), 'off')
  await button('Copy to channels · Alpha')
  const copy = within(screen.getByRole('dialog', { name: /Copy to channels/ }))
  expect(
    copy.getByRole('checkbox', { name: /Copy template/ })
  ).not.toBeChecked()
  await user.click(copy.getByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: /Beta/ }))
  await user.keyboard('{Escape}')
  await button('Apply')
  await button('Set for all')
  const all = within(screen.getByRole('dialog', { name: /Set for all/ }))
  await user.selectOptions(all.getByLabelText('Channel hosting'), 'true')
  await button('Apply to all')
  await button('Reset · Alpha')
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 17,
        version: 'b',
        monitor: {
          version: 'config-17',
          managed: true,
          interval_seconds: 300,
          managed_policy: { curfew: { enabled: false } },
        },
      },
    ],
  })
})

test('shows template and endpoint inline, applies snapshots without exposing their contents', async () => {
  const { user, tab, button, put } = await renderEditor(true, 1, false, true)
  await tab('Monitoring configuration')
  const alpha = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  await user.click(alpha.getByRole('button', { name: 'Select none' }))
  await button('Preview changes')
  expect(await screen.findByText('Pick at least one model')).toBeVisible()
  await user.click(alpha.getByRole('button', { name: 'Select all' }))
  expect(await alpha.findByLabelText('Detection template')).toHaveDisplayValue(
    'Probe template'
  )
  expect(alpha.getByLabelText('Endpoint Type')).toHaveValue('openai')
  expect(alpha.queryByDisplayValue('private-12')).toBeNull()
  expect(alpha.queryByText('Request customization')).toBeNull()
  await user.selectOptions(alpha.getByLabelText('Detection template'), '8')
  expect(alpha.getByLabelText('Endpoint Type')).toHaveValue('embeddings')
  expect(alpha.queryByLabelText('Body JSON')).toBeNull()
  expect(alpha.queryByDisplayValue('hidden-value')).toBeNull()
  await button('Preview changes')
  expect(await screen.findByText(/Detection template #8/)).toBeVisible()
  expect(
    screen.queryByText(
      /X-Probe|X-Sample|private-12|body-12|hidden-value|hidden-body/
    )
  ).toBeNull()
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 12,
        version: 'a',
        monitor: {
          version: 'config-12',
          template_id: 8,
          endpoint_type: 'embeddings',
          stream: false,
          headers: [{ key: 'X-Sample', value: 'hidden-value' }],
          body_json: '{"note":"hidden-body"}',
        },
      },
    ],
  })
})

test('clears detached snapshots and validates custom requests without a template', async () => {
  const { user, tab, button, put } = await renderEditor(true, 1, false, true)
  await tab('Monitoring configuration')
  const alpha = within(
    screen.getByRole('group', { name: 'Monitoring configuration · Alpha #12' })
  )
  await user.selectOptions(alpha.getByLabelText('Detection template'), '0')
  await user.click(alpha.getByRole('button', { name: /Request customization/ }))
  expect(alpha.queryByDisplayValue('private-12')).toBeNull()
  expect(alpha.getByLabelText('Request body handling')).toHaveValue('default')
  await user.selectOptions(
    alpha.getByLabelText('Request body handling'),
    'merge'
  )
  const body = alpha.getByRole('textbox', { name: 'Body JSON' })
  expect(body).toHaveValue('')
  await user.type(body, 'bad')
  await button('Preview changes')
  expect(
    await screen.findByText('Request body must be a valid JSON object')
  ).toBeVisible()
  expect(put).not.toHaveBeenCalled()
})

test('copies the current field only, resets changes and requires confirmation before discarding', async () => {
  const { user, tab, button, put, onClose } = await renderEditor()
  await tab('Model Mapping')
  await button('Copy to channels · Alpha')
  const dialog = screen.getByRole('dialog', { name: /Copy to channels/ })
  await user.click(within(dialog).getByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: /Beta/ }))
  await user.keyboard('{Escape}')
  await button('Apply')
  const beta = mappingEditor('Beta #17')
  expect(
    beta.getByRole('combobox', { name: 'Request Model Name' })
  ).toHaveValue('a')
  expect(
    beta.getByRole('combobox', { name: 'Upstream Model Name' })
  ).toHaveValue('x')
  await tab('Name')
  await user.type(screen.getByLabelText('Name · Alpha #12'), '2')
  await button('Reset · Alpha')
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    channels: [
      {
        id: 17,
        version: 'b',
        model_mapping: { mode: 'replace', value: '{"a":"x"}' },
      },
    ],
    preview: true,
  })
  await button('Back')
  await button('Cancel')
  expect(onClose).not.toHaveBeenCalled()
  await button('Discard changes')
  expect(onClose).toHaveBeenCalledOnce()
})

test('focuses invalid JSON from another tab, restricts sensitive fields and preserves untouched values', async () => {
  const { user, tab, button, put } = await renderEditor(false)
  expect(screen.queryByRole('tab', { name: 'API Key' })).not.toBeInTheDocument()
  expect(
    screen.queryByRole('tab', { name: 'Monitoring configuration' })
  ).toBeNull()
  expect(screen.queryByRole('tab', { name: 'Proxy' })).not.toBeInTheDocument()
  expect(
    screen.queryByRole('tab', { name: 'Field passthrough controls' })
  ).toBeNull()
  expect(screen.queryByRole('tab', { name: /Override/ })).toBeNull()
  await tab('Model Mapping')
  const alpha = mappingEditor('Alpha #12')
  await user.click(alpha.getByRole('tab', { name: 'JSON' }))
  await user.type(alpha.getByRole('textbox', { name: 'Model Mapping' }), 'bad')
  await tab('Tag')
  await button('Preview changes')
  expect(await screen.findByText('Invalid model mapping format')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  const json = mappingEditor('Alpha #12').getByRole('textbox', {
    name: 'Model Mapping',
  })
  expect(json).toHaveValue('{"a":"x"}bad')
  await user.clear(json)
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    channels: [{ id: 12, version: 'a', model_mapping: { mode: 'clear' } }],
    preview: true,
  })
})

test('restricts only the task plugin row and keeps passthrough confirmation and stale-preview protection', async () => {
  const { user, tab, button, put, onSaved } = await renderEditor(
    true,
    CHANNEL_TYPE_TASK_PLUGIN
  )
  await tab('Field passthrough controls')
  expect(
    within(screen.getByRole('row', { name: /Alpha/ })).queryByRole('switch')
  ).toBeNull()
  await tab('Parameter Override')
  expect(screen.getAllByRole('switch')).toHaveLength(1)
  await user.click(screen.getByRole('switch', { name: /Beta/ }))
  await tab('Request Header Override')
  expect(screen.getAllByRole('switch')).toHaveLength(1)
  await user.click(screen.getByRole('switch', { name: /Beta/ }))
  await button('Preview changes')
  await screen.findByText('Enable request body passthrough?')
  await button('Enable passthrough')
  await screen.findByText('Enable request header passthrough?')
  await button('Enable passthrough')
  expect(put).toHaveBeenCalledTimes(1)
  put.mockResolvedValueOnce({
    data: {
      success: false,
      message: 'Channel settings changed. Reload the editor.',
      channel_id: 17,
    },
  })
  await button('Apply changes')
  expect(await screen.findByRole('switch', { name: /Beta/ })).toBeChecked()
  expect(onSaved).not.toHaveBeenCalled()
})

test('scopes field passthrough to each provider and only applies chosen fields within one type', async () => {
  const { user, tab, button, put } = await renderEditor(true, 14, true)
  await tab('Field passthrough controls')
  const row = (name: RegExp) => within(screen.getByRole('row', { name }))
  const alpha = row(/Alpha/)
  expect(alpha.getAllByRole('switch')).toHaveLength(4)
  expect(alpha.getByRole('switch', { name: /service_tier/ })).toBeChecked()
  expect(alpha.getByRole('switch', { name: /Claude beta/ })).not.toBeChecked()
  expect(alpha.queryByRole('switch', { name: /store/ })).toBeNull()
  expect(row(/Beta/).getAllByRole('switch')).toHaveLength(5)
  expect(row(/Beta/).queryByRole('switch', { name: /speed/ })).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Copy to channels · Alpha' })
  ).toBeDisabled()
  await user.click(alpha.getByRole('switch', { name: /speed/ }))
  await button('Set for all')
  const uniform = within(screen.getByRole('dialog', { name: /Set for all/ }))
  expect(uniform.getByRole('button', { name: 'Apply' })).toBeDisabled()
  await user.selectOptions(
    uniform.getByRole('combobox', { name: /service_tier/ }),
    'Enable'
  )
  await button('Apply')
  expect(row(/Beta/).getByRole('switch', { name: /store/ })).toBeChecked()
  expect(row(/Gamma/).getByRole('switch', { name: /store/ })).not.toBeChecked()
  await button('Copy to channels · Beta')
  const copy = within(screen.getByRole('dialog', { name: /Copy to channels/ }))
  await user.click(copy.getByRole('combobox'))
  expect(await screen.findByRole('option', { name: /Gamma/ })).toBeVisible()
  expect(screen.queryByRole('option', { name: /Alpha/ })).toBeNull()
  await user.keyboard('{Escape}')
  await user.keyboard('{Escape}')
  await user.click(alpha.getByRole('switch', { name: /service_tier/ }))
  await button('Preview changes')
  expect(await screen.findByText('Allow speed passthrough')).toBeVisible()
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 12,
        version: 'a',
        field_passthrough: { allow_speed: true, allow_service_tier: false },
      },
      { id: 17, version: 'b', field_passthrough: { allow_service_tier: true } },
      { id: 21, version: 'c', field_passthrough: { allow_service_tier: true } },
    ],
  })
})

test('uses the edited type for field passthrough and drops hidden edits from the preview', async () => {
  const { user, tab, button, put } = await renderEditor(true, 14)
  await tab('Field passthrough controls')
  expect(screen.getByRole('button', { name: 'Set for all' })).toBeDisabled()
  await user.click(screen.getByRole('switch', { name: /speed/ }))
  await button('Reset · Alpha')
  expect(screen.getByRole('switch', { name: /speed/ })).not.toBeChecked()
  await user.click(screen.getByRole('switch', { name: /speed/ }))
  await tab('Type')
  await user.selectOptions(screen.getByLabelText('Type · Alpha #12'), 'OpenAI')
  await tab('Field passthrough controls')
  expect(screen.queryByRole('switch', { name: /speed/ })).toBeNull()
  expect(screen.getByRole('button', { name: 'Set for all' })).toBeEnabled()
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [{ id: 12, version: 'a', type: 1 }],
  })
})

test('formats each override inline without changing other channels or passthrough', async () => {
  const { user, tab, button } = await renderEditor()
  const row = (name: RegExp) => within(screen.getByRole('row', { name }))
  await tab('Request Header Override')
  await user.click(row(/Alpha/).getByRole('button', { name: 'Format JSON' }))
  expect(row(/Alpha/).getByRole('textbox')).toHaveValue(
    JSON.stringify({ '*': true, 'X-A': 'secret' }, null, 2)
  )
  expect(row(/Alpha/).getByRole('switch')).toBeChecked()
  expect(
    row(/Beta/).getByRole('button', { name: 'Format JSON' })
  ).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Preview changes' })).toBeDisabled()

  await tab('Parameter Override')
  await user.click(row(/Beta/).getByRole('button', { name: 'Format JSON' }))
  expect(row(/Beta/).getByRole('textbox')).toHaveValue(
    JSON.stringify({ two: 2 }, null, 2)
  )
  expect(row(/Alpha/).getByRole('textbox')).toHaveValue('{"one":1}')
  await button('Set for all')
  const uniform = within(screen.getByRole('dialog', { name: /Set for all/ }))
  await user.click(uniform.getByRole('button', { name: 'Format JSON' }))
  expect(uniform.getByRole('textbox')).toHaveValue(
    JSON.stringify({ one: 1 }, null, 2)
  )
})

test('shows the full header override and toggles only the wildcard, including from the keyboard', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Request Header Override')
  const headers = screen.getByLabelText('Request Header Override · Alpha #12')
  expect(headers).toHaveValue('{"*":true,"X-A":"secret"}')
  const toggle = screen.getByRole('switch', {
    name: /Pass Through Request Headers · Alpha/,
  })
  expect(toggle).toBeChecked()
  toggle.focus()
  await user.keyboard(' ')
  expect(headers).toHaveValue(JSON.stringify({ 'X-A': 'secret' }, null, 2))
  await user.click(toggle)
  expect(screen.getByRole('button', { name: 'Preview changes' })).toBeDisabled()
  await user.click(toggle)
  await user.click(screen.getByRole('switch', { name: /Beta/ }))
  expect(
    screen.getByLabelText('Request Header Override · Beta #17')
  ).toHaveValue(JSON.stringify({ '*': true }, null, 2))
  await button('Preview changes')
  await screen.findByText('Enable request header passthrough?')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      { id: 12, version: 'a', pass_through_headers: false },
      { id: 17, version: 'b', pass_through_headers: true },
    ],
  })
})

test('reflects hand-edited header JSON in the switch and requires confirmation before enabling', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Request Header Override')
  const input = screen.getByLabelText('Request Header Override · Beta #17')
  const toggle = screen.getByRole('switch', { name: /Beta/ })
  await user.click(input)
  await user.paste('{"*":')
  expect(toggle).toHaveAttribute('aria-disabled', 'true')
  expect(
    screen.getByText('Fix the Request Header Override JSON first')
  ).toBeVisible()
  await button('Preview changes')
  expect(await screen.findByText('Invalid JSON format')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  await user.click(input)
  await user.paste('true,"X-B":"two"}')
  expect(toggle).toBeChecked()
  await button('Preview changes')
  await screen.findByText('Enable request header passthrough?')
  expect(put.mock.calls[0][1]).toMatchObject({
    channels: [
      {
        id: 17,
        pass_through_headers: true,
        header_override: {
          mode: 'replace',
          value: expect.stringContaining('X-B'),
        },
      },
    ],
  })
})

test('applies just the selected passthrough settings and resets body and parameters together', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Parameter Override')
  expect(screen.getByRole('switch', { name: /Alpha/ })).toBeChecked()
  await button('Set for all')
  await user.click(screen.getByRole('switch', { name: /All channels/ }))
  await button('Apply to all')
  expect(screen.getByRole('switch', { name: /Alpha/ })).not.toBeChecked()
  expect(screen.getByLabelText('Parameter Override · Beta #17')).toHaveValue(
    '{"two":2}'
  )
  await user.clear(screen.getByLabelText('Parameter Override · Alpha #12'))
  await button('Reset · Alpha')
  expect(screen.getByLabelText('Parameter Override · Alpha #12')).toHaveValue(
    '{"one":1}'
  )
  expect(screen.getByRole('switch', { name: /Alpha/ })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Preview changes' })).toBeDisabled()
  await user.click(screen.getByRole('switch', { name: /Alpha/ }))
  await tab('Request Header Override')
  await button('Set for all')
  await user.click(
    screen.getByRole('checkbox', { name: 'Pass Through Request Headers' })
  )
  await button('Apply to all')
  expect(
    screen.getByLabelText('Request Header Override · Beta #17')
  ).toHaveValue(JSON.stringify({ '*': true }, null, 2))
  await button('Preview changes')
  await screen.findByText('Enable request header passthrough?')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      { id: 12, version: 'a', pass_through_body_enabled: false },
      { id: 17, version: 'b', pass_through_headers: true },
    ],
  })
})

test('copies header rules without enabling passthrough on the target when only rules are selected', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Request Header Override')
  await button('Copy to channels · Alpha')
  const copy = within(screen.getByRole('dialog', { name: /Copy to channels/ }))
  await user.click(
    copy.getByRole('checkbox', { name: 'Pass Through Request Headers' })
  )
  await user.click(copy.getByRole('combobox'))
  await user.click(await screen.findByRole('option', { name: /Beta/ }))
  await user.keyboard('{Escape}')
  await button('Apply')
  expect(screen.getByRole('switch', { name: /Beta/ })).not.toBeChecked()
  expect(
    screen.getByLabelText('Request Header Override · Beta #17')
  ).toHaveValue(JSON.stringify({ 'X-A': 'secret' }, null, 2))
  await button('Preview changes')
  expect(
    await screen.findByRole('button', { name: 'Apply changes' })
  ).toBeVisible()
  expect(screen.queryByText(/secret/)).toBeNull()
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 17,
        version: 'b',
        header_override: {
          mode: 'replace',
          value: JSON.stringify({ 'X-A': 'secret' }, null, 2),
        },
      },
    ],
  })
})

test('masks proxy credentials and retains drafts after going back, pool choice excludes manual URLs', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Proxy')
  await user.type(
    screen.getByLabelText('Proxy Address · Alpha'),
    'socks5://user:private@localhost:1080'
  )
  await user.type(
    screen.getByLabelText('Proxy Address · Beta'),
    'http://unused:8123'
  )
  await user.click(screen.getByLabelText('Proxy · Beta #17'))
  await user.click(await screen.findByRole('option', { name: /Office/ }))
  await button('Preview changes')
  expect(
    await screen.findByText('socks5://***:***@localhost:1080')
  ).toBeInTheDocument()
  expect(screen.queryByText(/private/)).not.toBeInTheDocument()
  expect(put.mock.calls[0][1]).toMatchObject({
    channels: [{ id: 12 }, { id: 17, proxy: { mode: 'set', id: 7 } }],
  })
  expect(JSON.stringify(put.mock.calls[0][1])).not.toContain('unused')
  await button('Back')
  expect(screen.getByLabelText('Proxy Address · Alpha')).toHaveValue(
    'socks5://user:private@localhost:1080'
  )
})

test('keeps a cleared header override and its disabled wildcard when editing a mapping', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Request Header Override')
  const headers = screen.getByLabelText('Request Header Override · Alpha #12')
  expect(headers).toHaveValue('{"*":true,"X-A":"secret"}')
  await user.clear(headers)
  await tab('Model Mapping')
  const beta = mappingEditor('Beta #17')
  await user.click(beta.getByRole('button', { name: 'Add Mapping' }))
  await user.click(await screen.findByRole('option', { name: 'gpt-b' }))
  await user.click(beta.getByRole('combobox', { name: 'Upstream Model Name' }))
  expect(
    (await screen.findAllByRole('option')).map((o) => o.textContent)
  ).toEqual(['gpt-b'])
  await user.keyboard('provider-a')
  await tab('Weight')
  await tab('Model Mapping')
  expect(
    mappingEditor('Beta #17').getByDisplayValue('provider-a')
  ).toBeVisible()
  expect(mappingEditor('Alpha #12').getByDisplayValue('x')).toBeVisible()
  await button('Preview changes')
  expect(await screen.findByText('gpt-b → provider-a')).toBeVisible()
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 12,
        version: 'a',
        header_override: { mode: 'clear' },
        pass_through_headers: false,
      },
      {
        id: 17,
        version: 'b',
        model_mapping: {
          mode: 'replace',
          value: expect.stringContaining('provider-a'),
        },
      },
    ],
  })
})

test('model shortcuts edit only the chosen row and copy its current draft without submitting', async () => {
  const { user, tab, button, put } = await renderEditor(false)
  await tab('Models')
  const beta = within(screen.getByRole('row', { name: /Beta/ }))
  expect(
    beta.getByRole('button', { name: 'Fetch from Upstream' })
  ).toBeDisabled()
  await user.click(beta.getByRole('button', { name: 'Clear All' }))
  expect(beta.getByRole('button', { name: 'Clear All' })).toBeDisabled()
  expect(beta.getByRole('button', { name: 'Copy All' })).toBeDisabled()
  await button('Preview changes')
  expect(await beta.findByText('Pick at least one model')).toBeVisible()
  const fill = beta.getByRole('button', { name: 'Fill Related Models' })
  fill.focus()
  await user.keyboard('{Enter}')
  await user.click(beta.getByRole('button', { name: 'Starter' }))
  await user.click(beta.getByRole('button', { name: 'Copy All' }))
  expect(await navigator.clipboard.readText()).toBe('gpt-one,text-two')
  expect(put).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Reset · Alpha' })).toBeDisabled()
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 17,
        version: 'b',
        models: { mode: 'replace', values: ['gpt-one', 'text-two'] },
      },
    ],
  })
})

test('fetches only the requested channel and applies upstream picks to its unsaved models after retry', async () => {
  allowModelDiscovery()
  const { user, tab, button, put } = await renderEditor(true, 3)
  await tab('Models')
  const alpha = within(screen.getByRole('row', { name: /Alpha/ }))
  expect(
    alpha.queryByRole('button', { name: 'Fetch from Upstream' })
  ).toBeNull()
  await user.type(screen.getByLabelText('Models · Beta #17'), 'draft-b{Enter}')
  expect(screen.getByRole('row', { name: /Beta/ })).toHaveTextContent('draft-b')
  vi.mocked(api.get).mockResolvedValueOnce({
    data: { success: false, message: 'Unavailable' },
  })
  await button('Fetch from Upstream')
  await screen.findByText('No models fetched yet.')
  await button('Fetch Models')
  await screen.findByRole('checkbox', { name: 'upstream-b' })
  expect(
    screen.getByRole('dialog', { name: 'Fetch Models' })
  ).toHaveTextContent('2 model(s) selected')
  await user.click(screen.getByRole('checkbox', { name: 'upstream-b' }))
  expect(
    screen.getByRole('dialog', { name: 'Fetch Models' })
  ).toHaveTextContent('3 model(s) selected')
  await button('Apply')
  expect(put).not.toHaveBeenCalled()
  expect(
    vi
      .mocked(api.get)
      .mock.calls.filter(([url]) => url.includes('/fetch_models/'))
      .map(([url]) => url)
  ).toEqual(['/api/channel/fetch_models/17', '/api/channel/fetch_models/17'])
  await button('Preview changes')
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 17,
        version: 'b',
        models: { mode: 'replace', values: ['gpt-b', 'draft-b', 'upstream-b'] },
      },
    ],
  })
})

test('uniform model shortcuts use the chosen source and wait for Apply to all', async () => {
  allowModelDiscovery()
  const { user, tab, button, put } = await renderEditor(true, 14)
  await tab('Models')
  await button('Set for all')
  const all = within(screen.getByRole('dialog', { name: /Set for all/ }))
  await user.click(all.getByRole('button', { name: 'Fill Related Models' }))
  expect(all.getByText('other')).toBeVisible()
  await user.selectOptions(all.getByRole('combobox', { name: 'Source' }), '17')
  await user.click(all.getByRole('button', { name: 'Clear All' }))
  await user.click(all.getByRole('button', { name: 'Fetch from Upstream' }))
  await user.click(await screen.findByRole('checkbox', { name: 'upstream-b' }))
  await button('Apply')
  expect(all.getByText('upstream-b')).toBeVisible()
  expect(put).not.toHaveBeenCalled()
  await button('Apply to all')
  await button('Preview changes')
  const models = { mode: 'replace', values: ['upstream-b'] }
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      { id: 12, version: 'a', models },
      { id: 17, version: 'b', models },
    ],
  })
})

test('links mapping warnings to the same channel and only edits its models on explicit actions', async () => {
  const { user, tab, button, put } = await renderEditor()
  const beta = () => within(screen.getByRole('row', { name: /Beta/ }))
  await tab('Model Mapping')
  await user.click(beta().getByRole('button', { name: 'Add Mapping' }))
  await user.keyboard('alias')
  expect(
    beta().queryByRole('button', { name: 'Add missing models' })
  ).toBeNull()
  await user.type(
    beta().getByRole('combobox', { name: 'Upstream Model Name' }),
    'gpt-b'
  )
  await user.keyboard('{Escape}')
  expect(beta().getByRole('alert')).toHaveTextContent('"alias"')
  await user.click(beta().getByRole('button', { name: 'View models' }))
  await waitFor(() =>
    expect(beta().getByRole('cell', { name: /Edit mapping/ })).toContainElement(
      document.activeElement as HTMLElement
    )
  )
  expect(beta().getByText('1 model(s) redirected')).toBeVisible()
  expect(beta().getByRole('alert')).toHaveTextContent('"gpt-b"')
  expect(screen.getByRole('button', { name: 'Reset · Beta' })).toBeDisabled()
  await user.click(beta().getByRole('button', { name: 'View mapping' }))
  await waitFor(() =>
    expect(
      beta().getByRole('cell', { name: /Add missing models/ })
    ).toContainElement(document.activeElement as HTMLElement)
  )
  await user.click(beta().getByRole('button', { name: 'Add missing models' }))
  expect(beta().queryByRole('alert')).toBeNull()
  expect(mappingEditor('Beta #17').getByDisplayValue('alias')).toBeVisible()
  await tab('Models')
  expect(beta().getByTitle('Redirects to gpt-b')).toBeVisible()
  await user.click(
    beta().getByRole('button', { name: 'Remove mapped targets' })
  )
  expect(beta().queryByRole('alert')).toBeNull()
  await user.click(beta().getByRole('button', { name: 'Edit mapping' }))
  const source = beta().getByRole('combobox', { name: 'Request Model Name' })
  await user.click(source)
  expect(await screen.findByRole('option', { name: 'alias' })).toBeVisible()
  expect(screen.queryByRole('option', { name: 'gpt-b' })).toBeNull()
  await user.keyboard('{Escape}')
  await button('Preview changes')
  expect(await screen.findByText('alias → gpt-b')).toBeVisible()
  expect(put.mock.calls[0][1]).toEqual({
    preview: true,
    channels: [
      {
        id: 17,
        version: 'b',
        models: { mode: 'replace', values: ['alias'] },
        model_mapping: {
          mode: 'replace',
          value: expect.stringContaining('"alias": "gpt-b"'),
        },
      },
    ],
  })
})

test('suggests newly added models on both sides and does not offer to remove a request name', async () => {
  const { user, tab, button } = await renderEditor()
  await tab('Models')
  const input = screen.getByLabelText('Models · Beta #17')
  await user.type(input, 'custom-model{Enter}')
  expect(
    within(screen.getByRole('row', { name: /Beta/ })).getByText('custom-model')
  ).toBeVisible()
  await button('Set up model redirects')
  const beta = mappingEditor('Beta #17')
  await user.click(beta.getByRole('button', { name: 'Add Mapping' }))
  await user.click(beta.getByRole('combobox', { name: 'Request Model Name' }))
  await user.click(await screen.findByRole('option', { name: 'custom-model' }))
  await user.click(beta.getByRole('combobox', { name: 'Upstream Model Name' }))
  await user.click(await screen.findByRole('option', { name: 'custom-model' }))
  await tab('Models')
  expect(
    screen.queryByRole('button', { name: 'Remove mapped targets' })
  ).toBeNull()
  await button('Reset · Beta')
  await tab('Model Mapping')
  expect(
    within(screen.getByRole('row', { name: /Beta/ })).getByRole('alert')
  ).toHaveTextContent('"custom-model"')
})

test('viewing JSON and opening a blank mapping leave both channels unchanged', async () => {
  const { user, tab } = await renderEditor()
  await tab('Model Mapping')
  const alpha = mappingEditor('Alpha #12')
  const beta = mappingEditor('Beta #17')
  expect(screen.getByText('a → x')).toBeVisible()
  await user.click(alpha.getByRole('tab', { name: 'JSON' }))
  expect(alpha.getByRole('textbox', { name: 'Model Mapping' })).toHaveValue(
    '{"a":"x"}'
  )
  expect(beta.getByRole('tab', { name: 'Visual' })).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await user.click(alpha.getByRole('tab', { name: 'Visual' }))
  await user.click(beta.getByRole('button', { name: 'Add Mapping' }))
  expect(
    beta.getByRole('combobox', { name: 'Request Model Name' })
  ).toHaveFocus()
  expect(screen.getByRole('button', { name: 'Preview changes' })).toBeDisabled()
})

test('sets mappings visually for all channels, then edits and resets individual rows', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Model Mapping')
  await button('Set for all')
  const all = mappingEditor('All channels')
  await user.click(all.getByRole('combobox', { name: 'Upstream Model Name' }))
  expect(
    (await screen.findAllByRole('option')).map((o) => o.textContent)
  ).toEqual(['gpt-a', 'gpt-b'])
  await user.click(all.getByRole('combobox', { name: 'Request Model Name' }))
  await user.click(await screen.findByRole('option', { name: 'gpt-b' }))
  await button('Apply to all')
  const alpha = mappingEditor('Alpha #12')
  const beta = mappingEditor('Beta #17')
  expect(alpha.getByDisplayValue('gpt-b')).toBeVisible()
  expect(beta.getByDisplayValue('gpt-b')).toBeVisible()
  await user.type(
    beta.getByRole('combobox', { name: 'Upstream Model Name' }),
    '-custom'
  )
  expect(alpha.getByDisplayValue('x')).toBeVisible()
  await button('Reset · Alpha')
  expect(alpha.getByDisplayValue('a')).toBeVisible()
  await button('Preview changes')
  expect(await screen.findByText('gpt-b → x-custom')).toBeVisible()
  expect(put.mock.calls[0][1]).toMatchObject({
    channels: [
      {
        id: 17,
        model_mapping: {
          mode: 'replace',
          value: expect.stringContaining('x-custom'),
        },
      },
    ],
  })
})

test('keeps duplicate visual rows editable across tabs and blocks incomplete mappings', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('Model Mapping')
  const alpha = mappingEditor('Alpha #12')
  await user.click(alpha.getByRole('button', { name: 'Add Mapping' }))
  await user.keyboard('a')
  expect(
    alpha.getByText('Duplicate source model mappings are not allowed')
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Copy to channels · Alpha' })
  ).toBeDisabled()
  await tab('Weight')
  await button('Preview changes')
  expect(put).not.toHaveBeenCalled()
  const current = mappingEditor('Alpha #12')
  expect(current.getAllByDisplayValue('a')).toHaveLength(2)
  await user.type(current.getAllByDisplayValue('a')[1], '-two')
  await button('Preview changes')
  expect(put).not.toHaveBeenCalled()
  await user.type(
    current.getAllByRole('combobox', { name: 'Upstream Model Name' })[1],
    'second'
  )
  await button('Preview changes')
  expect(await screen.findByText('a → x a-two → second')).toBeVisible()
})

test('never loads stored keys on tab change, and asks for verification before writing credentials', async () => {
  const { user, tab, button, put } = await renderEditor()
  await tab('API Key')
  expect(screen.getByLabelText('API Key · Alpha #12')).toHaveValue('')
  expect(api.post).toHaveBeenCalledTimes(1)
  await user.type(screen.getByLabelText('API Key · Alpha #12'), 'new-private')
  await user.type(screen.getByLabelText('API Key · Beta #17'), 'append-private')
  await button('Preview changes')
  expect(screen.queryByText(/private/)).not.toBeInTheDocument()
  expect(put.mock.calls[0][1]).toMatchObject({
    channels: [
      { id: 12, key: { mode: 'replace', value: 'new-private' } },
      { id: 17, key: { mode: 'append', value: 'append-private' } },
    ],
  })
  vi.mocked(api.get).mockResolvedValue({
    data: {
      success: true,
      data: {
        methods: [{ method: 'password', available: true }],
        oauth_providers: [],
      },
    },
  })
  await button('Apply changes')
  expect(await screen.findByText('Verify channel changes')).toBeInTheDocument()
  expect(put).toHaveBeenCalledTimes(1)
})
