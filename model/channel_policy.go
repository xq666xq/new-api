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
package model

import (
	"net/url"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// A missing section inherits the live global switch and parameters. Within an
// override, unset numeric fields continue following their global values.
type ChannelPolicy struct {
	Curfew     *ChannelCurfewPolicy     `json:"curfew,omitempty"`
	Ban        *ChannelBanPolicy        `json:"ban,omitempty"`
	ErrorProbe *ChannelErrorProbePolicy `json:"error_probe,omitempty"`
	Speed      *ChannelSpeedPolicy      `json:"speed,omitempty"`
	DingTalk   *ChannelDingTalkPolicy   `json:"dingtalk,omitempty"`
}

type ChannelCurfewPolicy struct {
	Enabled bool   `json:"enabled"`
	Start   string `json:"start,omitempty"`
	End     string `json:"end,omitempty"`
}

// Curfew governs periodic monitoring independently of channel hosting.
func (c *ChannelMonitorConfig) IsCurfewActive(now time.Time) bool {
	curfew := c.channelPolicy().Curfew
	if curfew == nil {
		return operation_setting.IsChannelMonitorCurfewActive(now)
	}
	return curfew.Enabled && operation_setting.InCurfewWindow(now, curfew.Start, curfew.End)
}

type ChannelBanPolicy struct {
	Enabled         bool `json:"enabled"`
	ConfirmCount    *int `json:"confirm_count,omitempty"`
	IntervalSeconds *int `json:"interval_seconds,omitempty"`
}

type ChannelErrorProbePolicy struct {
	Enabled       bool `json:"enabled"`
	Threshold     *int `json:"threshold,omitempty"`
	WindowSeconds *int `json:"window_seconds,omitempty"`
}

type ChannelSpeedPolicy struct {
	Enabled         bool `json:"enabled"`
	Window          *int `json:"window,omitempty"`
	TierDiffPercent *int `json:"tier_diff_percent,omitempty"`
}

type ChannelDingTalkPolicy struct {
	Enabled    bool    `json:"enabled"`
	WebhookURL *string `json:"webhook_url,omitempty"`
	Secret     *string `json:"secret,omitempty"`
	HasWebhook bool    `json:"has_webhook,omitempty"`
	HasSecret  bool    `json:"has_secret,omitempty"`
}

func (c *ChannelMonitorConfig) channelPolicy() ChannelPolicy {
	var p ChannelPolicy
	if c != nil && len(c.PolicyData) != 0 {
		if err := common.Unmarshal(c.PolicyData, &p); err != nil {
			return ChannelPolicy{}
		}
	}
	return p
}

func (c *ChannelMonitorConfig) PolicySnapshot() *ChannelPolicy {
	p := c.channelPolicy()
	if d := p.DingTalk; d != nil {
		d.HasWebhook, d.HasSecret = d.WebhookURL != nil, d.Secret != nil
		d.WebhookURL, d.Secret = nil, nil
	}
	return &p
}

func (c *ChannelMonitorConfig) setManagedPolicy(p ChannelPolicy) error {
	if curfew := p.Curfew; curfew != nil {
		if !curfew.Enabled {
			p.Curfew = &ChannelCurfewPolicy{Enabled: false}
		} else if !operation_setting.ValidCurfewTime(curfew.Start) || !operation_setting.ValidCurfewTime(curfew.End) {
			return common.NewMessage("Enter valid times in HH:MM format.")
		} else if curfew.Start == curfew.End {
			return common.NewMessage("Curfew start and end times must be different.")
		}
	}
	if b := p.Ban; b != nil {
		if (b.ConfirmCount != nil && *b.ConfirmCount < 1) || (b.IntervalSeconds != nil && *b.IntervalSeconds < operation_setting.ManagedConfirmIntervalFloorSeconds) {
			return common.NewMessage("Invalid parameters")
		}
	}
	if e := p.ErrorProbe; e != nil {
		if (e.Threshold != nil && *e.Threshold < 1) || (e.WindowSeconds != nil && (*e.WindowSeconds < 1 || *e.WindowSeconds > 2147483647)) {
			return common.NewMessage("Invalid parameters")
		}
	}
	if s := p.Speed; s != nil {
		if (s.Window != nil && *s.Window < 1) || (s.TierDiffPercent != nil && *s.TierDiffPercent < 0) {
			return common.NewMessage("Invalid parameters")
		}
	}
	if p.DingTalk != nil {
		// Never move a saved signing secret to a different webhook. Omission keeps
		// this channel's own robot, explicit empty values remove its credentials.
		d := *p.DingTalk
		d.HasWebhook, d.HasSecret = false, false
		old := c.channelPolicy().DingTalk
		if d.WebhookURL == nil && old != nil {
			d.WebhookURL = old.WebhookURL
			if d.Secret == nil {
				d.Secret = old.Secret
			}
		}
		if d.WebhookURL != nil {
			raw := strings.TrimSpace(*d.WebhookURL)
			if raw == "" {
				d.WebhookURL = nil
			} else {
				u, err := url.Parse(raw)
				if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || len(raw) > 4096 {
					return common.NewMessage("Enter a valid DingTalk webhook URL (must start with https://)")
				}
				d.WebhookURL = &raw
			}
		}
		if d.Secret != nil {
			secret := strings.TrimSpace(*d.Secret)
			if secret == "" {
				d.Secret = nil
			} else if len(secret) > 1024 || d.WebhookURL == nil {
				return common.NewMessage("Invalid parameters")
			} else {
				d.Secret = &secret
			}
		}
		if d.Enabled && d.WebhookURL == nil && !strings.HasPrefix(operation_setting.GetManagedPolicySetting().DingTalkWebhookURL, "https://") {
			return common.NewMessage("Enter a valid DingTalk webhook URL (must start with https://)")
		}
		p.DingTalk = &d
	}
	data, err := common.Marshal(p)
	if err != nil {
		return err
	}
	// Explicit reset is distinct from a missing patch during upsert.
	c.PolicyData = JSONValue(data)
	return nil
}

// EffectiveManagedPolicy returns an independent value. Neither a channel edit nor
// a scheduler pass may mutate the shared global policy.
func (c *ChannelMonitorConfig) EffectiveManagedPolicy() operation_setting.ManagedPolicySetting {
	result := *operation_setting.GetManagedPolicySetting()
	if c == nil || !c.Managed {
		return result
	}
	p := c.channelPolicy()
	if b := p.Ban; b != nil {
		result.BanEnabled = b.Enabled
		if b.ConfirmCount != nil {
			result.ConfirmCount = *b.ConfirmCount
		}
		if b.IntervalSeconds != nil {
			result.BanConfirmIntervalSeconds = *b.IntervalSeconds
		}
	}
	if e := p.ErrorProbe; e != nil {
		result.ErrorTriggerProbeEnabled = e.Enabled
		if e.Threshold != nil {
			result.ErrorProbeThreshold = *e.Threshold
		}
		if e.WindowSeconds != nil {
			result.ErrorProbeWindowSeconds = *e.WindowSeconds
		}
	}
	if s := p.Speed; s != nil {
		result.SpeedEnabled = s.Enabled
		if s.Window != nil {
			result.SpeedWindow = *s.Window
		}
		if s.TierDiffPercent != nil {
			result.TierDiffPercent = *s.TierDiffPercent
		}
	}
	if d := p.DingTalk; d != nil {
		result.DingTalkEnabled = d.Enabled
		if d.WebhookURL != nil {
			result.DingTalkWebhookURL = *d.WebhookURL
			result.DingTalkSecret = ""
			if d.Secret != nil {
				result.DingTalkSecret = *d.Secret
			}
		}
	}
	return result
}
