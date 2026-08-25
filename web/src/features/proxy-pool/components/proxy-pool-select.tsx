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
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Combobox } from '@/components/ui/combobox'

import { useProxyPoolOptions } from '../hooks/use-proxy-pool-options'
import { maskProxyURL } from '../lib'

/** Sentinel option meaning "type the address by hand instead". */
export const PROXY_POOL_MANUAL_VALUE = '0'

type ProxyPoolSelectProps = {
  /** Selected proxy id; 0 means manual entry. */
  value: number
  onValueChange: (proxyId: number) => void
  id?: string
  disabled?: boolean
}

export function ProxyPoolSelect({
  value,
  onValueChange,
  id,
  disabled,
}: ProxyPoolSelectProps) {
  const { t } = useTranslation()

  const { proxies } = useProxyPoolOptions()

  const options = useMemo(() => {
    const manualOption = {
      value: PROXY_POOL_MANUAL_VALUE,
      label: t('Enter address manually'),
    }
    return [
      manualOption,
      ...proxies.map((proxy) => ({
        value: String(proxy.id),
        // The masked address disambiguates same-purpose proxies without
        // putting credentials on screen.
        label: `${proxy.name} · ${maskProxyURL(proxy.url)}`,
      })),
    ]
  }, [proxies, t])

  // A channel can reference a proxy this admin's list page has not loaded (or
  // one removed from the first 100). Keep the id visible rather than silently
  // snapping the field back to manual entry.
  const selectedValue = String(value || 0)
  const hasSelectedOption = options.some(
    (option) => option.value === selectedValue
  )
  const resolvedOptions = hasSelectedOption
    ? options
    : [
        ...options,
        {
          value: selectedValue,
          label: t('Proxy #{{id}} (not found)', { id: selectedValue }),
        },
      ]

  return (
    <Combobox
      id={id}
      options={resolvedOptions}
      value={selectedValue}
      onValueChange={(nextValue) => {
        const nextId = Number(nextValue)
        onValueChange(Number.isInteger(nextId) && nextId > 0 ? nextId : 0)
      }}
      placeholder={t('Select a proxy')}
      searchPlaceholder={t('Search proxy...')}
      emptyText={t('No proxy found.')}
      openOnFocus={false}
      className={disabled ? 'pointer-events-none opacity-50' : undefined}
    />
  )
}
