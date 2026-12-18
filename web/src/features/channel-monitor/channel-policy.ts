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
import { z } from 'zod'

export const channelPolicySchema = z.object({
  curfew: z
    .object({
      enabled: z.boolean(),
      start: z.string().optional(),
      end: z.string().optional(),
    })
    .optional(),
  ban: z
    .object({
      enabled: z.boolean(),
      confirm_count: z.number().optional(),
      interval_seconds: z.number().optional(),
    })
    .optional(),
  error_probe: z
    .object({
      enabled: z.boolean(),
      threshold: z.number().optional(),
      window_seconds: z.number().optional(),
    })
    .optional(),
  speed: z
    .object({
      enabled: z.boolean(),
      window: z.number().optional(),
      tier_diff_percent: z.number().optional(),
    })
    .optional(),
  dingtalk: z
    .object({
      enabled: z.boolean(),
      has_webhook: z.boolean().optional(),
      has_secret: z.boolean().optional(),
      webhook_url: z.string().optional(),
      secret: z.string().optional(),
    })
    .optional(),
})

export type ChannelPolicy = z.infer<typeof channelPolicySchema>
// A uniform edit distinguishes "leave this section alone" from "inherit".
export type ChannelPolicyPatch = {
  [K in keyof ChannelPolicy]?: ChannelPolicy[K] | null
}

export function applyChannelPolicy(
  current: ChannelPolicy = {},
  patch: ChannelPolicyPatch,
  keepUnset = false
): ChannelPolicy {
  const next = { ...current }
  for (const key of channelPolicySchema.keyof().options) {
    const section = patch[key]
    if (section === undefined) continue
    if (section === null) {
      delete next[key]
      continue
    }
    // A uniform edit changes only the entered parameters. A replacement URL
    // always starts with a clean signing key, including unsaved row edits.
    if (
      keepUnset &&
      key !== 'curfew' &&
      !(key === 'dingtalk' && patch.dingtalk?.webhook_url !== undefined)
    ) {
      const fields = Object.entries(section).filter(([, v]) => v !== undefined)
      next[key] = {
        ...current[key],
        enabled: section.enabled,
        ...Object.fromEntries(fields),
      }
    } else {
      next[key] = section
    }
  }
  return channelPolicySchema.parse(next)
}

export function curfewTimeError(start = '', end = '') {
  const clock = /^([01]\d|2[0-3]):[0-5]\d$/
  if (!clock.test(start) || !clock.test(end)) {
    return 'Enter valid times in HH:MM format.'
  }
  if (start === end) return 'Curfew start and end times must be different.'
}

export function channelPolicyError(policy?: ChannelPolicyPatch) {
  if (!policy) return
  if (policy.curfew?.enabled) {
    const error = curfewTimeError(policy.curfew.start, policy.curfew.end)
    if (error) return error
  }
  const { ban, error_probe: probe, speed, dingtalk: robot } = policy
  const bounds = [
    [ban?.confirm_count, 1],
    [ban?.interval_seconds, 15],
    [probe?.threshold, 1],
    [probe?.window_seconds, 1],
    [speed?.window, 1],
    [speed?.tier_diff_percent, 0],
  ] as const
  if (
    bounds.some(
      ([n, min]) =>
        n !== undefined && (!Number.isInteger(n) || n < min || n > 2147483647)
    )
  ) {
    return 'Please enter a valid number'
  }
  if (robot?.webhook_url) {
    const url = URL.parse(robot.webhook_url)
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      !robot.webhook_url.startsWith('https://')
    ) {
      return 'Enter a valid DingTalk webhook URL (must start with https://)'
    }
  }
}
