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

/**
 * Replaces the userinfo in a proxy URL with `***` so credentials are not shown
 * in the table or in the channel form's selected-proxy label. The address is
 * still sensitive, but a password does not need to sit on screen to identify
 * which proxy a row is.
 *
 * Returns the input unchanged when it carries no credentials or cannot be
 * parsed, so an operator can still see (and fix) a malformed value.
 */
export function maskProxyURL(url: string): string {
  const trimmedURL = url?.trim() || ''
  if (!trimmedURL || !trimmedURL.includes('@')) return trimmedURL

  try {
    const parsedURL = new URL(trimmedURL)
    if (!parsedURL.username && !parsedURL.password) return trimmedURL
    const credentials = parsedURL.password ? '***:***' : '***'
    return `${parsedURL.protocol}//${credentials}@${parsedURL.host}`
  } catch {
    return trimmedURL
  }
}
