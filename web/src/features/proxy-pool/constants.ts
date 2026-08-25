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
import type { TFunction } from 'i18next'

import type { StatusBadgeProps } from '@/components/status-badge'

// ============================================================================
// Proxy Status Configuration
//
// Status is a display-only label. The relay path resolves a channel's proxy by
// ID regardless of status, so disabling a proxy here does not stop traffic —
// it only marks the entry for operators.
// ============================================================================

export const PROXY_POOL_STATUS = {
  ENABLED: 1,
  DISABLED: 2,
} as const

export const PROXY_POOL_STATUS_VALUES = Object.values(PROXY_POOL_STATUS).map(
  (value) => String(value)
) as `${number}`[]

// labelKey values are i18n keys; use t(config.labelKey) in components
export const PROXY_POOL_STATUSES: Record<
  number,
  Pick<StatusBadgeProps, 'variant'> & {
    labelKey: string
    value: number
  }
> = {
  [PROXY_POOL_STATUS.ENABLED]: {
    labelKey: 'Enabled',
    variant: 'success',
    value: PROXY_POOL_STATUS.ENABLED,
  },
  [PROXY_POOL_STATUS.DISABLED]: {
    labelKey: 'Disabled',
    variant: 'neutral',
    value: PROXY_POOL_STATUS.DISABLED,
  },
} as const

export function getProxyPoolStatusOptions(t: TFunction) {
  return Object.values(PROXY_POOL_STATUSES).map((config) => ({
    label: t(config.labelKey),
    value: String(config.value),
  }))
}

// ============================================================================
// Validation Constants
// ============================================================================

export const PROXY_POOL_VALIDATION = {
  NAME_MIN_LENGTH: 1,
  NAME_MAX_LENGTH: 64,
  TAG_MAX_LENGTH: 64,
  REMARK_MAX_LENGTH: 255,
} as const

/** Schemes accepted by the backend proxy parser (common/proxy_url.go). */
export const PROXY_POOL_SCHEMES = [
  'http://',
  'https://',
  'socks5://',
  'socks5h://',
] as const

// ============================================================================
// Error Messages (i18n keys; use t(ERROR_MESSAGES.xxx) when displaying)
// ============================================================================

export const ERROR_MESSAGES = {
  LOAD_FAILED: 'Failed to load proxies',
  CREATE_FAILED: 'Failed to create proxy',
  UPDATE_FAILED: 'Failed to update proxy',
  DELETE_FAILED: 'Failed to delete proxy',
  LOAD_CHANNELS_FAILED: 'Failed to load channels using this proxy',
  NAME_LENGTH_INVALID: 'Name must be between {{min}} and {{max}} characters',
  TAG_TOO_LONG: 'Tag must not exceed {{max}} characters',
  REMARK_TOO_LONG: 'Remark must not exceed {{max}} characters',
  URL_REQUIRED: 'Proxy address is required',
  INVALID_URL:
    'Proxy address must be a valid http, https, socks5, or socks5h URL without a path',
} as const

/** For form schema only: returns translated messages with interpolation. */
export function getProxyPoolFormErrorMessages(t: TFunction) {
  return {
    NAME_LENGTH_INVALID: t(ERROR_MESSAGES.NAME_LENGTH_INVALID, {
      min: PROXY_POOL_VALIDATION.NAME_MIN_LENGTH,
      max: PROXY_POOL_VALIDATION.NAME_MAX_LENGTH,
    }),
    TAG_TOO_LONG: t(ERROR_MESSAGES.TAG_TOO_LONG, {
      max: PROXY_POOL_VALIDATION.TAG_MAX_LENGTH,
    }),
    REMARK_TOO_LONG: t(ERROR_MESSAGES.REMARK_TOO_LONG, {
      max: PROXY_POOL_VALIDATION.REMARK_MAX_LENGTH,
    }),
    URL_REQUIRED: t(ERROR_MESSAGES.URL_REQUIRED),
    INVALID_URL: t(ERROR_MESSAGES.INVALID_URL),
  } as const
}

// ============================================================================
// Success Messages (i18n keys; use t(SUCCESS_MESSAGES.xxx) when displaying)
// ============================================================================

export const SUCCESS_MESSAGES = {
  PROXY_CREATED: 'Proxy created successfully',
  PROXY_UPDATED: 'Proxy updated successfully',
  PROXY_DELETED: 'Proxy deleted successfully',
} as const
