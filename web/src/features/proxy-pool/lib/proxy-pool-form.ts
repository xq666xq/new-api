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
import { z } from 'zod'

import {
  PROXY_POOL_STATUS,
  PROXY_POOL_VALIDATION,
  getProxyPoolFormErrorMessages,
} from '../constants'
import type { ProxyPoolEntry, ProxyPoolFormData } from '../types'

// ============================================================================
// Proxy URL Validation
//
// Mirrors common.ParseProxyURLStrict on the backend: only http/https/socks5/
// socks5h, a host is required, and no path/query/fragment. Kept in sync with
// isOptionalProxyURL in features/channels/lib/channel-form.ts, which validates
// the same value when typed directly into a channel.
// ============================================================================

const SUPPORTED_PROXY_PROTOCOLS = new Set([
  'http:',
  'https:',
  'socks5:',
  'socks5h:',
])

export function isProxyPoolURL(value: string | undefined): boolean {
  const trimmedValue = value?.trim() || ''
  if (!trimmedValue) return false

  const schemeSeparatorIndex = trimmedValue.indexOf('://')
  if (schemeSeparatorIndex <= 0) return false

  const authorityAndSuffix = trimmedValue.slice(schemeSeparatorIndex + 3)
  const suffixIndex = authorityAndSuffix.search(/[/?#]/)
  if (suffixIndex >= 0 && authorityAndSuffix.slice(suffixIndex) !== '/') {
    return false
  }

  try {
    const parsedURL = new URL(trimmedValue)
    return (
      SUPPORTED_PROXY_PROTOCOLS.has(parsedURL.protocol) &&
      Boolean(parsedURL.hostname) &&
      parsedURL.port !== '0'
    )
  } catch {
    return false
  }
}

// ============================================================================
// Form Schema (use getProxyPoolFormSchema(t) in components for i18n messages)
// ============================================================================

export function getProxyPoolFormSchema(t: TFunction) {
  const msg = getProxyPoolFormErrorMessages(t)
  return z.object({
    name: z
      .string()
      .trim()
      .min(PROXY_POOL_VALIDATION.NAME_MIN_LENGTH, msg.NAME_LENGTH_INVALID)
      .max(PROXY_POOL_VALIDATION.NAME_MAX_LENGTH, msg.NAME_LENGTH_INVALID),
    url: z
      .string()
      .trim()
      .min(1, msg.URL_REQUIRED)
      .refine(isProxyPoolURL, msg.INVALID_URL),
    status: z.number(),
    tag: z
      .string()
      .trim()
      .max(PROXY_POOL_VALIDATION.TAG_MAX_LENGTH, msg.TAG_TOO_LONG)
      .optional(),
    remark: z
      .string()
      .trim()
      .max(PROXY_POOL_VALIDATION.REMARK_MAX_LENGTH, msg.REMARK_TOO_LONG)
      .optional(),
  })
}

export type ProxyPoolFormValues = {
  name: string
  url: string
  status: number
  tag?: string
  remark?: string
}

// ============================================================================
// Form Defaults
// ============================================================================

export const PROXY_POOL_FORM_DEFAULT_VALUES: ProxyPoolFormValues = {
  name: '',
  url: '',
  status: PROXY_POOL_STATUS.ENABLED,
  tag: '',
  remark: '',
}

// ============================================================================
// Form Data Transformation
// ============================================================================

export function transformFormDataToPayload(
  data: ProxyPoolFormValues
): ProxyPoolFormData {
  return {
    name: data.name.trim(),
    url: data.url.trim(),
    status: data.status,
    tag: data.tag?.trim() || '',
    remark: data.remark?.trim() || '',
  }
}

export function transformProxyPoolToFormDefaults(
  proxy: ProxyPoolEntry
): ProxyPoolFormValues {
  return {
    name: proxy.name,
    url: proxy.url,
    status: proxy.status,
    tag: proxy.tag || '',
    remark: proxy.remark || '',
  }
}
